'use strict';
// Encrypted, incremental, offsite backups. Nothing is backed up until there's somewhere offsite to send it:
// a copy that lives only on the same server doesn't survive losing the server.
//
// Each run sends:
//   snapshots/cabover-<time>.cbk   every database (small): the customer list and each workspace, plus a manifest
//                                  of which receipt files each workspace had. Gzipped, encrypted in chunks.
//   files/<workspace>/<file>       each receipt file, once. Receipts never change, so later runs only send new ones.
// A receipt deleted in Cabover stays offsite until every snapshot that could still list it has been pruned.
//
// Encryption: AES-256-GCM, key from BACKUP_PASSPHRASE (scrypt) if set, otherwise derived from the master key.
// The master key itself is never sent. Restoring always needs it, because the workspaces are encrypted with it.
//
// Destinations (one or both):
//   BACKUP_S3_*      an S3-compatible bucket (Backblaze B2, Cloudflare R2, Wasabi, AWS…)
//   BACKUP_TO_DIR    a folder that is really somewhere else: a mounted network share, sshfs, rclone mount, NAS
//   BACKUP_LOCAL=on  also keep the newest few on this server (DATA_DIR/backups), to download from the admin
//                    dashboard. On its own it isn't a backup (it goes with the server), so download one now and then.
const DEMO = 'demo'; // the live demo's address (src/demo.js)
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const https = require('node:https');
const http = require('node:http');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Readable, Transform } = require('node:stream');
const { DatabaseSync } = require('node:sqlite');
const { seal, open } = require('./crypto');

const MAGIC = Buffer.from('CABOVERBK1\n');      // snapshot
const FMAGIC = Buffer.from('CABOVERBF1\n');     // one receipt file
const CHUNK = 1024 * 1024;
const PARALLEL = 4;

/** Written into every backup place, so whoever opens the bucket or folder knows what they're looking at. */
const README = `Cabover backups
===============

Everything here is encrypted (AES-256-GCM). It can only be opened with your Cabover master key (or the
backup passphrase, if you set BACKUP_PASSPHRASE). Keep the master key in your password manager.

snapshots/cabover-<date and time>.cbk
    One backup: every company's records, the customer list and which receipts each company had.
    The newest are kept (BACKUP_KEEP_REMOTE, 30 by default).

files/<company id>/<receipt id>
    Receipt photos and PDFs, each sent once. Receipts never change, so later backups only add new ones,
    and every snapshot shares them. That keeps backups fast and the bucket small.

To restore one company or all of them: Cabover's admin dashboard, Restore.
To rebuild a whole server: sudo cabover backup-restore latest <new folder>   (see docs/HOSTING.md).
`;

/* ---------------- keys ---------------- */
function backupKey(salt, { passphrase, masterKey }) {
  if (passphrase) return crypto.scryptSync(String(passphrase).normalize('NFKC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return Buffer.from(crypto.hkdfSync('sha256', masterKey, salt, 'cabover-backup', 32));
}
/** Remembers keys by salt, so a restore of thousands of files derives each key once. */
function keyCache(secrets) {
  const m = new Map();
  return (mode, salt) => {
    if (mode === 2 && !secrets.passphrase) throw new Error('These backups were made with BACKUP_PASSPHRASE. Set it to restore.');
    const id = mode + salt.toString('hex');
    if (!m.has(id)) m.set(id, backupKey(salt, mode === 2 ? secrets : { masterKey: secrets.masterKey }));
    return m.get(id);
  };
}

/* ---------------- tar (ustar), enough for regular files ---------------- */
function tarHeader(name, size, mtime) {
  const h = Buffer.alloc(512);
  const put = (s, off, len) => h.write(s, off, len, 'utf8');
  const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  put(name, 0, 100); put(oct(0o600, 8), 100, 8); put(oct(0, 8), 108, 8); put(oct(0, 8), 116, 8);
  put(oct(size, 12), 124, 12); put(oct(Math.floor(mtime / 1000), 12), 136, 12);
  put('        ', 148, 8); put('0', 156, 1); put('ustar\0', 257, 6); put('00', 263, 2);
  let sum = 0; for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}
async function* tarEntries(entries) {
  for (const e of entries) {
    if (Buffer.byteLength(e.name) > 99) throw new Error('path too long for backup: ' + e.name);
    const size = e.data ? e.data.length : fs.statSync(e.file).size;
    yield tarHeader(e.name, size, Date.now());
    if (e.data) yield e.data; else for await (const chunk of fs.createReadStream(e.file)) yield chunk;
    const pad = (512 - (size % 512)) % 512;
    if (pad) yield Buffer.alloc(pad);
  }
  yield Buffer.alloc(1024);
}
function untar(buf, onFile) {
  let at = 0;
  while (at + 512 <= buf.length) {
    const h = buf.subarray(at, at + 512);
    if (h.every(b => b === 0)) break;
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(h.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim(), 8);
    at += 512;
    onFile(name, buf.subarray(at, at + size));
    at += size + ((512 - (size % 512)) % 512);
  }
}

/* ---------------- encryption ---------------- */
function encryptStream(key, salt, mode) {
  let pending = Buffer.alloc(0), index = 0, started = false;
  const head = () => Buffer.concat([MAGIC, Buffer.from([mode]), salt]);
  const frame = (t, chunk, last) => {
    const sealed = seal(key, chunk, `chunk:${index++}:${last ? 'last' : 'more'}`);
    const len = Buffer.alloc(4); len.writeUInt32BE(sealed.length);
    t.push(Buffer.concat([len, sealed]));
  };
  return new Transform({
    transform(data, _enc, cb) {
      if (!started) { this.push(head()); started = true; }
      pending = Buffer.concat([pending, data]);
      while (pending.length > CHUNK) { frame(this, pending.subarray(0, CHUNK), false); pending = pending.subarray(CHUNK); }
      cb();
    },
    flush(cb) { if (!started) this.push(head()); frame(this, pending, true); cb(); },
  });
}
/** Decrypts a snapshot (a Buffer) into its tar. */
function decryptSnapshot(b, keys) {
  if (!b.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('That isn’t a Cabover backup snapshot.');
  const mode = b[MAGIC.length], salt = b.subarray(MAGIC.length + 1, MAGIC.length + 17);
  const key = keys(mode, salt);
  const parts = [];
  let at = MAGIC.length + 17, index = 0, sawLast = false;
  try {
    while (at + 4 <= b.length) {
      const len = b.readUInt32BE(at); at += 4;
      if (at + len > b.length) throw Object.assign(new Error('This backup snapshot is incomplete or damaged.'), { cut: true });
      const sealed = b.subarray(at, at + len); at += len;
      let plain;
      try { plain = open(key, sealed, `chunk:${index}:last`); sawLast = true; } catch { plain = open(key, sealed, `chunk:${index}:more`); }
      parts.push(plain); index++;
      if (sawLast) break;
    }
  } catch (e) { throw e.cut ? e : new Error(index ? 'This backup snapshot is damaged.' : 'Couldn’t unlock this backup: wrong master key or BACKUP_PASSPHRASE.'); }
  if (!sawLast || at !== b.length) throw new Error('This backup snapshot is incomplete or damaged.');
  return zlib.gunzipSync(Buffer.concat(parts));
}
function sealFile(key, mode, salt, wsId, id, bytes) {
  return Buffer.concat([FMAGIC, Buffer.from([mode]), salt, seal(key, bytes, `file:${wsId}:${id}`)]);
}
function openFile(b, keys, wsId, id) {
  if (!b.subarray(0, FMAGIC.length).equals(FMAGIC)) throw new Error('not a Cabover backup file');
  const mode = b[FMAGIC.length], salt = b.subarray(FMAGIC.length + 1, FMAGIC.length + 17);
  return open(keys(mode, salt), b.subarray(FMAGIC.length + 17), `file:${wsId}:${id}`);
}

/* ---------------- destinations ---------------- */
/** An S3-compatible bucket, signed with AWS Signature V4 (no SDK). */
function s3Client({ endpoint, region, bucket, accessKey, secretKey, prefix = 'cabover/' }) {
  const base = new URL(endpoint);
  const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
  const hash = s => crypto.createHash('sha256').update(s).digest('hex');
  const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const unxml = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  function request(method, key, { query = {}, body } = {}) {
    const p = '/' + [bucket, ...String(key).split('/').filter(Boolean)].map(enc).join('/') + (key === '' ? '/' : '');
    const qs = Object.keys(query).sort().map(k => `${enc(k)}=${enc(query[k])}`).join('&');
    const amz = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), day = amz.slice(0, 8);
    const payload = 'UNSIGNED-PAYLOAD';
    const headers = { host: base.host, 'x-amz-content-sha256': payload, 'x-amz-date': amz };
    if (body) headers['content-length'] = String(body.length);
    const names = Object.keys(headers).sort();
    const canonical = [method, p, qs, names.map(n => `${n}:${headers[n]}\n`).join(''), names.join(';'), payload].join('\n');
    const scope = `${day}/${region}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amz, scope, hash(canonical)].join('\n');
    const kSig = hmac(hmac(hmac(hmac('AWS4' + secretKey, day), region), 's3'), 'aws4_request');
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${hmac(kSig, toSign).toString('hex')}`;
    return new Promise((resolve, reject) => {
      const lib = base.protocol === 'http:' ? http : https;
      const req = lib.request({ method, host: base.hostname, port: base.port || undefined, path: p + (qs ? '?' + qs : ''), headers, timeout: 300e3 }, res => {
        const chunks = []; res.on('data', c => chunks.push(c));
        res.on('error', reject); res.on('aborted', () => reject(new Error('the bucket closed the connection')));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          if (res.statusCode < 300) return resolve(buf);
          const e = new Error(`bucket answered HTTP ${res.statusCode}: ${buf.toString().slice(0, 200)}`); e.status = res.statusCode; reject(e);
        });
      });
      req.on('timeout', () => req.destroy(new Error('bucket timed out')));
      req.on('error', reject);
      req.end(body);
    });
  }
  return {
    where: 'bucket',
    id: `s3:${base.host}/${bucket}/${prefix}`,
    put: (key, body) => request('PUT', prefix + key, { body }),
    get: key => request('GET', prefix + key),
    remove: key => request('DELETE', prefix + key),
    async list(sub) {
      const out = []; let token;
      do {
        const query = { 'list-type': '2', prefix: prefix + sub };
        if (token) query['continuation-token'] = token;
        const xml = (await request('GET', '', { query })).toString();
        for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) out.push(unxml(m[1]).slice(prefix.length));
        token = /<IsTruncated>true<\/IsTruncated>/.test(xml) ? unxml((xml.match(/<NextContinuationToken>([^<]+)</) || [])[1] || '') || null : null;
      } while (token);
      return out;
    },
  };
}
/** A folder that's really elsewhere (a mounted share), or a downloaded copy of the bucket. Same layout. */
function folderDest(root) {
  const base = path.resolve(root);
  const full = key => {
    const p = path.resolve(base, key);
    if (p !== base && !p.startsWith(base + path.sep)) throw new Error('bad backup path');
    return p;
  };
  return {
    where: 'folder',
    id: `dir:${base}`,
    async put(key, body) { const p = full(key); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p + '.part', body); fs.renameSync(p + '.part', p); },
    async get(key) { return fs.readFileSync(full(key)); },
    async remove(key) { fs.rmSync(full(key), { force: true }); },
    async list(sub) {
      const out = [];
      const walk = (dir, rel) => {
        let names; try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const d of names) {
          const r = `${rel}/${d.name}`;
          if (d.isDirectory()) walk(path.join(dir, d.name), r); else if (!d.name.endsWith('.part')) out.push(r);
        }
      };
      const s = sub.replace(/\/$/, '');
      walk(full(s), s);
      return out;
    },
  };
}
function destinations(b) {
  const out = [];
  if (b.s3) { try { out.push(s3Client(b.s3)); } catch (e) { (b.problems || []).push(`The bucket is off: ${e.message}`); } }
  if (b.toDir) out.push(folderDest(b.toDir));
  if (b.localDir) out.push({ ...folderDest(b.localDir), where: 'this server', local: true, keep: b.keepLocal });
  return out;
}

async function inParallel(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

/* ---------------- the backup job ---------------- */
function createBackups({ config, control, pool, log = console.log }) {
  const b = config.backup;
  const dests = destinations(b);
  const work = path.join(config.dataDir, '.backup-work');
  control.db.exec('CREATE TABLE IF NOT EXISTS backup_gone(dest TEXT NOT NULL, key TEXT NOT NULL, since INTEGER NOT NULL, PRIMARY KEY(dest, key))');
  let running = null;

  /** Consistent copies of every database plus the manifest, as one encrypted snapshot file. */
  async function makeSnapshot(stamp, key, salt, mode) {
    fs.rmSync(work, { recursive: true, force: true });
    fs.mkdirSync(work, { recursive: true, mode: 0o700 });
    const sq = s => s.replace(/'/g, "''");
    const entries = [], manifest = { version: 1, at: Date.now(), workspaces: {} };
    const ctl = path.join(work, 'control.db');
    control.db.exec(`VACUUM INTO '${sq(ctl)}'`);
    // The live demo isn't backed up: it's made-up data that Cabover rebuilds by itself on start. Its row comes out
    // of the copied control database too, so a server rebuilt from a backup simply makes a fresh demo.
    { const d = new DatabaseSync(ctl); try { const ids = d.prepare('SELECT id FROM workspaces WHERE slug=?').all(DEMO).map(r => r.id);
      for (const id of ids) { for (const t of ['billing', 'proxy_state', 'feedback']) try { d.prepare(`DELETE FROM ${t} WHERE workspace_id=?`).run(id); } catch {} d.prepare('DELETE FROM workspaces WHERE id=?').run(id); }
      if (ids.length) d.exec('VACUUM'); } finally { d.close(); } }
    entries.push({ name: 'control.db', file: ctl });
    for (const w of control.list()) {
      if (w.slug === DEMO) continue;
      const wsDir = control.workspaceDir(w.id), src = path.join(wsDir, 'workspace.db');
      if (!fs.existsSync(src)) continue;
      const copy = path.join(work, `${w.id}.db`);
      const live = pool.open.get(w.id);
      if (live) live.db.exec(`VACUUM INTO '${sq(copy)}'`);
      else { const d = new DatabaseSync(src); try { d.exec(`VACUUM INTO '${sq(copy)}'`); } finally { d.close(); } }
      entries.push({ name: `workspaces/${w.id}/workspace.db`, file: copy });
      let files = [];
      try { files = fs.readdirSync(path.join(wsDir, 'files')).filter(f => /^[a-f0-9]{24}$/.test(f)); } catch {}
      manifest.workspaces[w.id] = files;
    }
    entries.push({ name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest)) });
    const out = path.join(work, `cabover-${stamp}.cbk`);
    await pipeline(Readable.from(tarEntries(entries)), zlib.createGzip({ level: 6 }), encryptStream(key, salt, mode), fs.createWriteStream(out, { mode: 0o600 }));
    return { file: out, manifest };
  }

  /** Sends the snapshot and any receipt files the destination doesn't have yet, then prunes old ones. */
  async function sendTo(dest, snap, name, key, salt, mode) {
    const r = { where: dest.where, ok: false, newFiles: 0, newBytes: 0, removed: 0 };
    const snapBody = fs.readFileSync(snap.file);
    await dest.put(`snapshots/${name}`, snapBody);
    await dest.put('README.txt', Buffer.from(README)).catch(() => {});
    r.snapshotSize = snapBody.length;

    const have = new Set(await dest.list('files/'));
    const local = new Set(), todo = [];
    for (const [wsId, ids] of Object.entries(snap.manifest.workspaces)) for (const id of ids) {
      const k = `files/${wsId}/${id}`; local.add(k);
      if (!have.has(k)) todo.push({ wsId, id, k });
    }
    await inParallel(todo, PARALLEL, async t => {
      let bytes;
      try { bytes = fs.readFileSync(path.join(control.workspaceDir(t.wsId), 'files', t.id)); } catch { return; } // deleted meanwhile
      const body = sealFile(key, mode, salt, t.wsId, t.id, bytes);
      await dest.put(t.k, body);
      r.newFiles++; r.newBytes += body.length;
    });
    r.totalFiles = local.size;

    // Old snapshots: keep the newest BACKUP_KEEP_REMOTE.
    const snaps = (await dest.list('snapshots/')).filter(k => /cabover-.*\.cbk$/.test(k)).sort();
    for (const k of snaps.slice(0, Math.max(0, snaps.length - (dest.keep || b.keepRemote)))) { await dest.remove(k).catch(() => {}); r.removed++; }

    // Receipts deleted in Cabover: remove once no kept snapshot can still need them.
    const now = Date.now(), keepFor = b.keepRemote * Math.max(b.everyHours, 1) * 3600e3 + 86400e3;
    const q = {
      add: control.db.prepare('INSERT OR IGNORE INTO backup_gone(dest,key,since) VALUES(?,?,?)'),
      del: control.db.prepare('DELETE FROM backup_gone WHERE dest=? AND key=?'),
      all: control.db.prepare('SELECT key, since FROM backup_gone WHERE dest=?'),
    };
    for (const k of have) if (!local.has(k)) q.add.run(dest.id, k, now);
    for (const row of q.all.all(dest.id)) {
      if (local.has(row.key) || !have.has(row.key)) { q.del.run(dest.id, row.key); continue; }
      if (now - row.since > keepFor) { await dest.remove(row.key).catch(() => {}); q.del.run(dest.id, row.key); r.removed++; }
    }
    r.ok = true;
    return r;
  }

  /** Makes a backup now and sends it offsite. Only one runs at a time. Does nothing without a destination. */
  function run(reason = 'scheduled') {
    if (!dests.length) return Promise.resolve({ skipped: true, ok: false, error: 'Backups are off: no destination is set up (a bucket, a mounted folder, or on this server).' });
    if (running) return running;
    running = (async () => {
      const started = Date.now();
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19), name = `cabover-${stamp}.cbk`;
      try {
        const salt = crypto.randomBytes(16), mode = b.passphrase ? 2 : 1;
        const key = backupKey(salt, { passphrase: b.passphrase, masterKey: control.masterKey });
        const snap = await makeSnapshot(stamp, key, salt, mode);
        const shipped = [];
        for (const d of dests) {
          try { shipped.push(await sendTo(d, snap, name, key, salt, mode)); }
          catch (e) { shipped.push({ where: d.where, ok: false, error: e.message }); }
        }
        const failed = shipped.filter(x => !x.ok), good = shipped.find(x => x.ok) || {};
        const st = { at: Date.now(), ok: !failed.length, took: Date.now() - started, name, reason, size: good.snapshotSize || 0,
          files: good.totalFiles || 0, newFiles: good.newFiles || 0, newBytes: good.newBytes || 0, shipped };
        control.setKV('backup_last', st);
        if (st.ok) {
          control.setKV('backup_last_ok', st);
          (log.note || log)(`backup ${name} sent to ${shipped.map(x => x.where).join(' + ')}: ${st.newFiles} new receipt files (${Math.round(st.newBytes / 1024)} KB)`);
        } else (log.error || log)(`backup ${name} failed for ${failed.map(f => `${f.where}: ${f.error}`).join('; ')}`);
        return st;
      } catch (e) {
        const st = { at: Date.now(), ok: false, error: e.message, reason, name };
        control.setKV('backup_last', st);
        (log.error || log)('backup failed:', e.message);
        return st;
      } finally {
        fs.rmSync(work, { recursive: true, force: true });
        running = null;
      }
    })();
    return running;
  }

  /** Runs every BACKUP_EVERY_HOURS (the first one 10 minutes after starting), only with a destination. */
  function schedule() {
    if (!dests.length || !b.everyHours) return () => {};
    const first = setTimeout(() => run(), 10 * 60e3); first.unref();
    const t = setInterval(() => run(), b.everyHours * 3600e3); t.unref();
    return () => { clearTimeout(first); clearInterval(t); };
  }

  async function listSnapshots() {
    if (!dests.length) return [];
    return (await dests[0].list('snapshots/')).filter(k => /cabover-.*\.cbk$/.test(k)).map(k => k.slice('snapshots/'.length)).sort().reverse();
  }

  const local = dests.find(d => d.local);
  /** The snapshots kept on this server, newest first, with their size and time. */
  function localSnapshots() {
    if (!local) return [];
    const dir = path.join(b.localDir, 'snapshots');
    let names = []; try { names = fs.readdirSync(dir).filter(n => /^cabover-.*\.cbk$/.test(n)); } catch {}
    return names.sort().reverse().map(n => { const st = fs.statSync(path.join(dir, n)); return { name: n, size: st.size, at: st.mtimeMs }; });
  }
  /**
   * One snapshot from this server and every receipt file, as a .tar stream: the same layout as a bucket, so it
   * restores with `backup-restore latest <new-dir> --from <unpacked folder>`. Still encrypted throughout.
   */
  async function* localDownload(name) {
    if (!local) throw new Error('Backups on this server are off.');
    const snap = localSnapshots().find(x => x.name === name) || (name === 'latest' && localSnapshots()[0]);
    if (!snap) throw new Error('That backup isn’t on this server.');
    const entries = [{ name: `snapshots/${snap.name}`, file: path.join(b.localDir, 'snapshots', snap.name) }];
    for (const k of await local.list('files/')) entries.push({ name: k, file: path.join(b.localDir, k) });
    yield* tarEntries(entries);
  }

  /* ---- restoring companies from the admin dashboard ---- */
  const placeOf = d => (d.local ? 'local' : d.where === 'bucket' ? 'bucket' : 'folder');
  const nice = (m, status = 409) => Object.assign(new Error(m), { status, expose: true });
  const stampTime = n => { const m = n.match(/^cabover-(\d{4}-\d\d-\d\d)T(\d\d)-(\d\d)-(\d\d)/); return m ? Date.parse(`${m[1]}T${m[2]}:${m[3]}:${m[4]}Z`) : null; };
  /** Every backup in every place, newest first. */
  async function catalog() {
    const out = [], problems = [];
    for (const d of dests) {
      try {
        for (const k of await d.list('snapshots/')) if (/cabover-.*\.cbk$/.test(k)) { const name = k.slice('snapshots/'.length); out.push({ where: placeOf(d), label: d.where, name, at: stampTime(name) }); }
      } catch (e) { problems.push(`${d.where}: ${e.message}`); }
    }
    return { backups: out.sort((a, x) => (x.at || 0) - (a.at || 0)), problems };
  }
  let opened = null; // the last backup opened, kept ten minutes so restoring several companies reads it once
  async function openBackup(where, name) {
    const d = dests.find(x => placeOf(x) === where);
    if (!d) throw nice('That backup place isn’t set up.');
    if (!/^cabover-[\w-]+\.cbk$/.test(String(name))) throw nice('Pick a backup from the list.', 400);
    if (opened && opened.where === where && opened.name === name && Date.now() - opened.at < 10 * 60e3) return opened;
    const keys = keyCache({ masterKey: control.masterKey, passphrase: b.passphrase });
    let tar;
    try { tar = decryptSnapshot(await d.get(`snapshots/${name}`), keys); } catch (e) { throw nice(e.message); }
    const files = new Map();
    untar(tar, (n, data) => files.set(n, Buffer.from(data)));
    if (!files.get('control.db')) throw nice('This backup has no customer list in it.');
    const tmp = path.join(config.dataDir, `.restore-${crypto.randomBytes(6).toString('hex')}.db`);
    fs.writeFileSync(tmp, files.get('control.db'), { mode: 0o600 });
    let rows, bills;
    const db = new DatabaseSync(tmp, { readOnly: true });
    try { rows = db.prepare('SELECT id, slug, name, status, wrapped_key, created FROM workspaces').all(); bills = db.prepare('SELECT * FROM billing').all(); }
    finally { db.close(); fs.rmSync(tmp, { force: true }); }
    opened = { where, name, at: Date.now(), d, keys, files, rows, bills, manifest: JSON.parse((files.get('manifest.json') || '{}').toString()) };
    return opened;
  }
  /** The companies in a backup, and how each stands now. */
  async function contents(where, name) {
    const o = await openBackup(where, name);
    return o.rows.filter(r => r.slug !== 'demo').map(r => {
      const now = control.byId(r.id), taken = !now ? control.bySlug(r.slug) : null;
      const db = o.files.get(`workspaces/${r.id}/workspace.db`);
      return { id: r.id, slug: r.slug, name: r.name, statusThen: r.status, receipts: (o.manifest.workspaces?.[r.id] || []).length, size: db ? db.length : 0, hasRecords: !!db,
        now: now ? now.status : 'removed', takenBy: taken ? taken.name : null };
    }).sort((a, x) => a.name.localeCompare(x.name));
  }
  /**
   * Restores one company from a backup: its records and receipts replace what it has now, which is set aside in
   * DATA_DIR/replaced/ first (kept 30 days). A removed company comes back at its old address with its old record.
   */
  async function restoreCompany(where, name, wsId) {
    if (running) throw nice('A backup is running. Try again in a minute.');
    const o = await openBackup(where, name);
    const row = o.rows.find(r => r.id === wsId);
    if (!row || row.slug === 'demo') throw nice('That company isn’t in this backup.', 404);
    const dbBuf = o.files.get(`workspaces/${wsId}/workspace.db`);
    if (!dbBuf) throw nice('This backup has no records for that company.');
    const had = control.byId(wsId), dir = control.workspaceDir(wsId);
    const replacedRoot = path.join(config.dataDir, 'replaced');
    try { for (const n of fs.readdirSync(replacedRoot)) if (Date.now() - fs.statSync(path.join(replacedRoot, n)).mtimeMs > 30 * 864e5) fs.rmSync(path.join(replacedRoot, n), { recursive: true, force: true }); } catch {}
    if (!had && control.bySlug(row.slug)) throw nice(`The address ${row.slug} is now used by ${control.bySlug(row.slug).name}. Remove or rename that one first.`);
    pool.close(wsId);
    let setAside = null;
    if (had && fs.existsSync(dir)) {
      setAside = path.join(replacedRoot, `${row.slug}-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`);
      fs.mkdirSync(replacedRoot, { recursive: true, mode: 0o700 });
      fs.renameSync(dir, setAside);
    }
    try {
      const rec = control.restoreRecord(row, o.bills.find(x => x.workspace_id === wsId));
      fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
      fs.writeFileSync(path.join(dir, 'workspace.db'), dbBuf, { mode: 0o600 });
      // Receipts never change, so one it still had is copied across; the rest come from the backup.
      const ids = (o.manifest.workspaces?.[wsId] || []).filter(id => /^[a-f0-9]{24}$/.test(id));
      let files = 0, fromBackup = 0; const missing = [];
      await inParallel(ids, PARALLEL, async id => {
        const to = path.join(dir, 'files', id), old = setAside && path.join(setAside, 'files', id);
        try {
          if (old && fs.existsSync(old)) fs.copyFileSync(old, to);
          else { fs.writeFileSync(to, openFile(await o.d.get(`files/${wsId}/${id}`), o.keys, wsId, id), { mode: 0o600 }); fromBackup++; }
          files++;
        } catch { missing.push(id); }
      });
      (log.note || log)(`restored ${row.slug} from backup ${name} (${where}): ${files} receipts${missing.length ? `, ${missing.length} missing` : ''}${setAside ? `; what it had is in ${setAside}` : '; it had been removed'}`);
      return { workspace: rec, files, fromBackup, missing: missing.length, setAside, cameBack: !had };
    } catch (e) {
      // Put things back as they were.
      fs.rmSync(dir, { recursive: true, force: true });
      if (setAside) fs.renameSync(setAside, dir);
      else if (!had) control.deleteWorkspaceRecord(wsId);
      throw e;
    }
  }

  return {
    catalog, contents, restoreCompany,
    run, schedule, listSnapshots, localSnapshots, localDownload,
    local: !!local, offsite: dests.some(d => !d.local),
    status: () => control.getKV('backup_last') || null,
    lastOk: () => control.getKV('backup_last_ok'),
    destinations: dests.map(d => d.where),
    firstDestination: dests[0] || null,
    configured: dests.length > 0,
  };
}

/**
 * Restores a snapshot ('latest' or a name) and its receipt files into an empty folder, to use as DATA_DIR.
 * `from` is a destination object, or a folder path holding a destination's layout (e.g. a downloaded bucket).
 */
async function restore({ from, snapshot = 'latest', intoDir, masterKey, passphrase }) {
  const dest = typeof from === 'string' ? folderDest(from) : from;
  if (fs.existsSync(intoDir) && fs.readdirSync(intoDir).length) throw new Error(`${intoDir} isn’t empty. Restore into a new folder.`);
  let name = snapshot;
  if (name === 'latest') {
    const all = (await dest.list('snapshots/')).filter(k => /cabover-.*\.cbk$/.test(k)).sort();
    if (!all.length) throw new Error('There are no backup snapshots there.');
    name = all[all.length - 1].slice('snapshots/'.length);
  }
  const keys = keyCache({ masterKey, passphrase });
  const tar = decryptSnapshot(await dest.get(`snapshots/${name}`), keys);
  const root = path.resolve(intoDir);
  const write = (rel, data) => {
    const target = path.resolve(root, rel);
    if (!target.startsWith(root + path.sep)) throw new Error('unsafe path in backup: ' + rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { mode: 0o600 });
  };
  let manifest = null, databases = 0;
  untar(tar, (n, data) => { if (n === 'manifest.json') manifest = JSON.parse(data.toString()); else { write(n, data); databases++; } });
  const todo = [];
  for (const [wsId, ids] of Object.entries(manifest?.workspaces || {})) {
    if (!/^[a-z0-9]+$/i.test(wsId)) throw new Error('unsafe workspace id in backup');
    for (const id of ids) if (/^[a-f0-9]{24}$/.test(id)) todo.push({ wsId, id });
  }
  let files = 0; const missing = [];
  await inParallel(todo, PARALLEL, async t => {
    try { write(`workspaces/${t.wsId}/files/${t.id}`, openFile(await dest.get(`files/${t.wsId}/${t.id}`), keys, t.wsId, t.id)); files++; }
    catch (e) { missing.push(`${t.wsId}/${t.id}: ${e.message}`); }
  });
  return { snapshot: name, databases, files, missing };
}

module.exports = { createBackups, restore, destinations, s3Client, folderDest };
