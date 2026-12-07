'use strict';
// Encrypted backups of everything Cabover stores, except the master key (keep that somewhere else, on purpose).
//
// A backup is one file: a tar archive (consistent copies of control.db and every workspace.db, plus receipt files),
// gzipped, then encrypted in 1 MB chunks with AES-256-GCM. Each chunk is bound to its position and the last one is
// marked, so a cut-off or reordered file fails to restore instead of restoring silently wrong.
//
// Key: BACKUP_PASSPHRASE if set (scrypt), otherwise derived from the master key. Either way, restoring also needs
// the master key, because the workspaces inside are encrypted with it.
//
// Where backups go (any combination):
//   BACKUP_DIR            a local folder (default: DATA_DIR/backups); keeps BACKUP_KEEP files (default 7)
//   BACKUP_S3_*           an S3-compatible bucket (Backblaze B2, Cloudflare R2, Wasabi, AWS…)
//   BACKUP_CMD            an executable run as <cmd> <file> (e.g. a script calling rclone or rsync)
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const https = require('node:https');
const http = require('node:http');
const crypto = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { Readable, Transform } = require('node:stream');
const { execFile } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
const { seal, open } = require('./crypto');

const MAGIC = Buffer.from('CABOVERBK1\n');
const CHUNK = 1024 * 1024;

/* ---------------- keys ---------------- */
function backupKey(salt, { passphrase, masterKey }) {
  if (passphrase) return crypto.scryptSync(String(passphrase).normalize('NFKC'), salt, 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return Buffer.from(crypto.hkdfSync('sha256', masterKey, salt, 'cabover-backup', 32));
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
    const st = fs.statSync(e.file);
    yield tarHeader(e.name, st.size, st.mtimeMs);
    for await (const chunk of fs.createReadStream(e.file)) yield chunk;
    const pad = (512 - (st.size % 512)) % 512;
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

/* ---------------- chunked encryption ---------------- */
function encryptStream(key, salt, mode) {
  let pending = Buffer.alloc(0), index = 0, started = false;
  const frame = (t, chunk, last) => {
    const sealed = seal(key, chunk, `chunk:${index++}:${last ? 'last' : 'more'}`);
    const len = Buffer.alloc(4); len.writeUInt32BE(sealed.length);
    t.push(Buffer.concat([len, sealed]));
  };
  return new Transform({
    transform(data, _enc, cb) {
      if (!started) { this.push(Buffer.concat([MAGIC, Buffer.from([mode]), salt])); started = true; }
      pending = Buffer.concat([pending, data]);
      while (pending.length > CHUNK) { frame(this, pending.subarray(0, CHUNK), false); pending = pending.subarray(CHUNK); }
      cb();
    },
    flush(cb) {
      if (!started) this.push(Buffer.concat([MAGIC, Buffer.from([mode]), salt]));
      frame(this, pending, true); cb();
    },
  });
}
/** Decrypts a whole backup file into the gzipped tar. */
function decryptFile(file, secrets) {
  const b = fs.readFileSync(file);
  if (!b.subarray(0, MAGIC.length).equals(MAGIC)) throw new Error('That isn’t a Cabover backup file.');
  const mode = b[MAGIC.length], salt = b.subarray(MAGIC.length + 1, MAGIC.length + 17);
  if (mode === 2 && !secrets.passphrase) throw new Error('This backup was made with BACKUP_PASSPHRASE. Set it to restore.');
  const key = backupKey(salt, mode === 2 ? secrets : { masterKey: secrets.masterKey });
  const parts = [];
  let at = MAGIC.length + 17, index = 0, sawLast = false;
  while (at < b.length) {
    const len = b.readUInt32BE(at); at += 4;
    const sealed = b.subarray(at, at + len); at += len;
    let plain;
    try { plain = open(key, sealed, `chunk:${index}:last`); sawLast = true; } catch { plain = open(key, sealed, `chunk:${index}:more`); }
    parts.push(plain); index++;
    if (sawLast) break;
  }
  if (!sawLast || at !== b.length) throw new Error('This backup file is incomplete or damaged.');
  return zlib.gunzipSync(Buffer.concat(parts));
}

/* ---------------- S3-compatible upload (Signature V4, no SDK) ---------------- */
function s3Client({ endpoint, region, bucket, accessKey, secretKey, prefix = 'cabover/' }) {
  const base = new URL(endpoint);
  const hmac = (k, s) => crypto.createHmac('sha256', k).update(s).digest();
  const hash = s => crypto.createHash('sha256').update(s).digest('hex');
  const enc = s => encodeURIComponent(s).replace(/[!'()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  function request(method, key, { query = {}, body, size } = {}) {
    const p = '/' + [bucket, ...String(key || '').split('/').filter(Boolean)].map(enc).join('/') + (key === '' ? '/' : '');
    const qs = Object.keys(query).sort().map(k => `${enc(k)}=${enc(query[k])}`).join('&');
    const now = new Date(), amz = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''), day = amz.slice(0, 8);
    const payload = 'UNSIGNED-PAYLOAD';
    const headers = { host: base.host, 'x-amz-content-sha256': payload, 'x-amz-date': amz };
    if (size != null) headers['content-length'] = String(size);
    const names = Object.keys(headers).sort();
    const canonical = [method, p, qs, names.map(n => `${n}:${headers[n]}\n`).join(''), names.join(';'), payload].join('\n');
    const scope = `${day}/${region}/s3/aws4_request`;
    const toSign = ['AWS4-HMAC-SHA256', amz, scope, hash(canonical)].join('\n');
    const kSig = hmac(hmac(hmac(hmac('AWS4' + secretKey, day), region), 's3'), 'aws4_request');
    headers.authorization = `AWS4-HMAC-SHA256 Credential=${accessKey}/${scope}, SignedHeaders=${names.join(';')}, Signature=${hmac(kSig, toSign).toString('hex')}`;
    return new Promise((resolve, reject) => {
      const lib = base.protocol === 'http:' ? http : https;
      const req = lib.request({ method, host: base.hostname, port: base.port || undefined, path: p + (qs ? '?' + qs : ''), headers, timeout: 600e3 }, res => {
        const chunks = []; res.on('data', c => chunks.push(c));
        res.on('end', () => { const text = Buffer.concat(chunks).toString(); res.statusCode < 300 ? resolve(text) : reject(new Error(`bucket answered HTTP ${res.statusCode}: ${text.slice(0, 200)}`)); });
      });
      req.on('timeout', () => req.destroy(new Error('bucket timed out')));
      req.on('error', reject);
      if (body) body.pipe(req); else req.end();
    });
  }
  return {
    put: (file, name) => request('PUT', prefix + name, { body: fs.createReadStream(file), size: fs.statSync(file).size }),
    async list() {
      const xml = await request('GET', '', { query: { 'list-type': '2', prefix } });
      return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)].map(m => m[1].replace(/&amp;/g, '&'));
    },
    remove: key => request('DELETE', key),
  };
}

/* ---------------- the backup job ---------------- */
function createBackups({ config, control, pool, log = console.log }) {
  const dir = config.backup.dir;
  let running = null;

  const status = () => control.getKV('backup_last') || null;
  const listLocal = () => {
    try { return fs.readdirSync(dir).filter(f => /^cabover-.*\.cbk$/.test(f)).sort().reverse().map(f => ({ name: f, size: fs.statSync(path.join(dir, f)).size })); } catch { return []; }
  };

  async function make() {
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const name = `cabover-${stamp}.cbk`;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-bk-'));
    const sq = s => s.replace(/'/g, "''");
    try {
      // Consistent copies of the databases (VACUUM INTO works while they're in use).
      const entries = [];
      const ctl = path.join(tmp, 'control.db');
      control.db.exec(`VACUUM INTO '${sq(ctl)}'`);
      entries.push({ name: 'control.db', file: ctl });
      for (const w of control.list()) {
        const wsDir = control.workspaceDir(w.id), src = path.join(wsDir, 'workspace.db');
        if (!fs.existsSync(src)) continue;
        const copy = path.join(tmp, `${w.id}.db`);
        const open1 = pool.open.get(w.id);
        if (open1) open1.db.exec(`VACUUM INTO '${sq(copy)}'`);
        else { const d = new DatabaseSync(src); try { d.exec(`VACUUM INTO '${sq(copy)}'`); } finally { d.close(); } }
        entries.push({ name: `workspaces/${w.id}/workspace.db`, file: copy });
        const files = path.join(wsDir, 'files');
        if (fs.existsSync(files)) for (const f of fs.readdirSync(files)) entries.push({ name: `workspaces/${w.id}/files/${f}`, file: path.join(files, f) });
      }
      fs.mkdirSync(dir, { recursive: true });
      const out = path.join(dir, name), part = out + '.part';
      const salt = crypto.randomBytes(16), mode = config.backup.passphrase ? 2 : 1;
      const key = backupKey(salt, { passphrase: config.backup.passphrase, masterKey: control.masterKey });
      await pipeline(Readable.from(tarEntries(entries)), zlib.createGzip({ level: 6 }), encryptStream(key, salt, mode), fs.createWriteStream(part, { mode: 0o600 }));
      fs.renameSync(part, out);
      return { file: out, name, size: fs.statSync(out).size, workspaces: control.list().length, files: entries.length };
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  }

  async function ship(made) {
    const results = [];
    const b = config.backup;
    if (b.s3) {
      try {
        const s3 = s3Client(b.s3);
        await s3.put(made.file, made.name);
        const keys = (await s3.list()).filter(k => /cabover-.*\.cbk$/.test(k)).sort();
        for (const k of keys.slice(0, Math.max(0, keys.length - b.keepRemote))) await s3.remove(k).catch(() => {});
        results.push({ where: 'bucket', ok: true });
      } catch (e) { results.push({ where: 'bucket', ok: false, error: e.message }); }
    }
    if (b.cmd) {
      const r = await new Promise(res => execFile(b.cmd, [made.file], { timeout: 30 * 60e3 }, (err, _o, se) => res(err ? { where: 'command', ok: false, error: String(se || err.message).trim().slice(0, 300) } : { where: 'command', ok: true })));
      results.push(r);
    }
    return results;
  }

  function prune() {
    const all = listLocal();
    for (const f of all.slice(config.backup.keep)) fs.rmSync(path.join(dir, f.name), { force: true });
  }

  /** Makes a backup now and sends it wherever it's set up to go. Only one runs at a time. */
  function run(reason = 'scheduled') {
    if (running) return running;
    running = (async () => {
      const started = Date.now();
      try {
        const made = await make();
        const shipped = await ship(made);
        prune();
        const failed = shipped.filter(r => !r.ok);
        const st = { at: Date.now(), ok: !failed.length, took: Date.now() - started, size: made.size, name: made.name, reason, offsite: shipped.length > 0, shipped };
        control.setKV('backup_last', st);
        if (st.ok) { control.setKV('backup_last_ok', st); (log.note || log)(`backup ${made.name} (${Math.round(made.size / 1024)} KB)${shipped.length ? ' sent offsite' : ' kept on this server'}`); }
        else (log.error || log)(`backup ${made.name} made, but sending it failed: ${failed.map(f => `${f.where}: ${f.error}`).join('; ')}`);
        return st;
      } catch (e) {
        const st = { at: Date.now(), ok: false, error: e.message, reason };
        control.setKV('backup_last', st);
        (log.error || log)('backup failed:', e.message);
        return st;
      } finally { running = null; }
    })();
    return running;
  }

  /** Runs every BACKUP_EVERY_HOURS (first run 10 minutes after starting). */
  function schedule() {
    const every = config.backup.everyHours;
    if (!every) return () => {};
    const first = setTimeout(() => run(), 10 * 60e3); first.unref();
    const t = setInterval(() => run(), every * 3600e3); t.unref();
    return () => { clearTimeout(first); clearInterval(t); };
  }

  return { run, schedule, status, lastOk: () => control.getKV('backup_last_ok'), listLocal, dir };
}

/** Restores a backup file into an empty folder (to use as DATA_DIR). Needs the master key, and the passphrase if one was used. */
function restore(file, intoDir, secrets) {
  if (fs.existsSync(intoDir) && fs.readdirSync(intoDir).length) throw new Error(`${intoDir} isn’t empty. Restore into a new folder.`);
  let tar;
  try { tar = decryptFile(file, secrets); }
  catch (e) { throw /isn’t a Cabover|incomplete|BACKUP_PASSPHRASE/.test(e.message) ? e : new Error('Couldn’t unlock this backup: wrong master key or BACKUP_PASSPHRASE.'); }
  let n = 0;
  untar(tar, (name, data) => {
    const target = path.resolve(intoDir, name);
    if (!target.startsWith(path.resolve(intoDir) + path.sep)) throw new Error('unsafe path in backup: ' + name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, data, { mode: 0o600 });
    n++;
  });
  return n;
}

module.exports = { createBackups, restore, s3Client, decryptFile };
