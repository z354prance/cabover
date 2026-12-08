'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { start } = require('./helpers');
const { restore, s3Client } = require('../src/backup');
const { Control } = require('../src/control');
const { WorkspacePool } = require('../src/workspace');

const OWNER = { username: 'jerry', password: 'long enough password' };
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-bk-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const walk = d => fs.readdirSync(d, { recursive: true }).filter(f => fs.statSync(path.join(d, f)).isFile());
async function receipt(web, bytes) {
  const r = await web.raw('/api/files', { method: 'POST', body: bytes, headers: { 'Content-Type': 'image/webp', 'X-File-Name': 'r.webp' } });
  return JSON.parse(r.text).id;
}

test('backups are off without an offsite destination', async t => {
  const s = await start({ CABOVER_NO_SCHEDULE: '1' });
  t.after(s.stop);
  const st = await s.app.backups.run('test');
  assert.equal(st.skipped, true);
  assert.equal(s.app.backups.configured, false);
  assert.ok(!fs.existsSync(path.join(s.dataDir, 'backups')), 'nothing written on the server');
  // A wrong backup setting never stops Cabover from starting: that part is off, and the dashboard says why.
  const inside = require('../src/config').loadConfig({ DATA_DIR: s.dataDir, BACKUP_TO_DIR: path.join(s.dataDir, 'x') }).backup;
  assert.equal(inside.toDir, ''); assert.match(inside.problems[0], /can’t be inside Cabover’s data folder/);
  assert.match(require('../src/config').loadConfig({ BACKUP_DIR: '/tmp/x' }).backup.problems[0], /no longer used/);
  const badUrl = require('../src/config').loadConfig({ BACKUP_S3_BUCKET: 'b', BACKUP_S3_ENDPOINT: 'not a url', BACKUP_S3_ACCESS_KEY: 'k', BACKUP_S3_SECRET_KEY: 's', BACKUP_EVERY_HOURS: 'daily' }).backup;
  assert.equal(badUrl.s3, null); assert.equal(badUrl.everyHours, 24); assert.equal(badUrl.problems.length, 2);
  const b2 = require('../src/config').loadConfig({ BACKUP_S3_BUCKET: 'b', BACKUP_S3_ENDPOINT: 's3.us-west-004.backblazeb2.com', BACKUP_S3_REGION: 'us-east-1', BACKUP_S3_ACCESS_KEY: 'k', BACKUP_S3_SECRET_KEY: 's' }).backup.s3;
  assert.deepEqual([b2.endpoint, b2.region], ['https://s3.us-west-004.backblazeb2.com', 'us-west-004'], 'the address can skip https:// and names its region');
});

test('backups: incremental receipts, encrypted, restorable, deleted receipts pruned later', async t => {
  const off = tmp(t);
  const s = await start({ CABOVER_NO_SCHEDULE: '1', BACKUP_TO_DIR: off, BACKUP_KEEP_REMOTE: '2' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  await web.put('/api/doc?p=years/2026/trips/t1', { trip: 'MARKER-TRIP-777', revenue: 1234 });
  const photo = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.from('MARKER-PHOTO-BYTES'.repeat(50))]);
  const f1 = await receipt(web, photo);
  assert.match(f1 || '', /^[a-f0-9]{24}$/);
  // A live demo workspace with a receipt of its own: it's never backed up.
  const demo = s.app.control.create({ slug: 'demo', name: 'Red Oak Freight (demo)', allowReserved: true });
  const dws = s.app.pool.get(demo);
  dws.putDoc('years/2026/trips/d1', { trip: 'DEMO-TRIP' });
  dws.putFile(require('node:crypto').randomBytes(12).toString('hex'), Buffer.from('DEMO-PHOTO'), { type: 'image/webp' });

  let st = await s.app.backups.run('test');
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(st.newFiles, 1);
  const files1 = walk(off);
  assert.ok(files1.some(f => f.startsWith('snapshots/cabover-')));
  assert.ok(files1.includes(`files/${s.app.control.bySlug('default').id}/${f1}`));
  for (const f of files1) {
    const raw = fs.readFileSync(path.join(off, f));
    assert.ok(!raw.includes('MARKER') && !raw.includes('jerry') && !raw.includes('SQLite format'), `${f} is unreadable`);
  }

  // Second run: no new receipts sent; a new receipt is sent alone.
  await new Promise(r => setTimeout(r, 1100));
  st = await s.app.backups.run('test');
  assert.equal(st.newFiles, 0);
  const f2 = await receipt(web, Buffer.from('second receipt'));
  await new Promise(r => setTimeout(r, 1100));
  st = await s.app.backups.run('test');
  assert.equal(st.newFiles, 1);
  assert.equal(st.files, 2);
  assert.equal(walk(path.join(off, 'snapshots')).length, 2, 'BACKUP_KEEP_REMOTE snapshots kept');

  // Restore the latest into a new folder; the data and the receipt photo come back.
  const into = path.join(tmp(t), 'restored');
  const r = await restore({ from: off, intoDir: into, masterKey: s.app.control.masterKey });
  assert.equal(r.files, 2); assert.deepEqual(r.missing, []);
  assert.ok(!walk(into).some(f => /master\.key/.test(f)), 'the master key is never in a backup');
  const c = new Control(into, s.app.control.masterKey);
  const pool = new WorkspacePool(c);
  const ws = pool.get(c.bySlug('default'));
  assert.equal(ws.getDoc('years/2026/trips/t1').trip, 'MARKER-TRIP-777');
  assert.equal(c.bySlug('demo'), null, 'the demo isn’t in the backup');
  assert.ok(!fs.existsSync(path.join(off, 'files', demo.id)), 'nor its receipts');
  assert.ok(ws.getFile(f1).bytes.equals(photo));
  pool.closeAll(); c.close();

  // Wrong key and damage are caught.
  await assert.rejects(restore({ from: off, intoDir: path.join(tmp(t), 'x'), masterKey: Buffer.alloc(32, 7) }), /wrong master key/);
  const snap = walk(path.join(off, 'snapshots')).sort().pop(), sp = path.join(off, 'snapshots', snap);
  const good = fs.readFileSync(sp); fs.writeFileSync(sp, good.subarray(0, good.length - 40));
  await assert.rejects(restore({ from: off, intoDir: path.join(tmp(t), 'y'), masterKey: s.app.control.masterKey }), /incomplete|damaged/);
  fs.writeFileSync(sp, good);

  // A deleted receipt stays offsite while older snapshots may need it, then goes.
  await web.raw(`/api/files/${f2}`, { method: 'DELETE' });
  await s.app.backups.run('test');
  const wsId = s.app.control.bySlug('default').id;
  assert.ok(fs.existsSync(path.join(off, 'files', wsId, f2)), 'kept for now');
  s.app.control.db.prepare('UPDATE backup_gone SET since=0').run();
  await new Promise(r2 => setTimeout(r2, 1100));
  await s.app.backups.run('test');
  assert.ok(!fs.existsSync(path.join(off, 'files', wsId, f2)), 'removed once no snapshot needs it');
  assert.ok(fs.existsSync(path.join(off, 'files', wsId, f1)));
});

test('backups: S3 bucket destination, passphrase, failures reported', async t => {
  const store = new Map();
  const bucket = http.createServer((req, res) => {
    const chunks = []; req.on('data', d => chunks.push(d)); req.on('end', () => {
      assert.match(req.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=[a-z0-9;-]+, Signature=[a-f0-9]{64}$/);
      const u = new URL(req.url, 'http://x'), key = decodeURIComponent(u.pathname.replace(/^\/bk\//, ''));
      if (req.method === 'PUT') { store.set(key, Buffer.concat(chunks)); return res.end(); }
      if (req.method === 'DELETE') { store.delete(key); res.statusCode = 204; return res.end(); }
      if (req.method === 'GET' && u.searchParams.get('list-type')) {
        const keys = [...store.keys()].filter(k => k.startsWith(u.searchParams.get('prefix'))).sort();
        // Two pages, to check continuation.
        const startAt = Number(u.searchParams.get('continuation-token') || 0), page = keys.slice(startAt, startAt + 1), more = startAt + 1 < keys.length;
        return res.end(`<ListBucketResult>${page.map(k => `<Contents><Key>${k.replace(/&/g, '&amp;')}</Key></Contents>`).join('')}<IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${startAt + 1}</NextContinuationToken>` : ''}</ListBucketResult>`);
      }
      if (req.method === 'GET' && store.has(key)) return res.end(store.get(key));
      res.statusCode = 404; res.end('<Error>NoSuchKey</Error>');
    });
  });
  await new Promise(r => bucket.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => bucket.close(r)));
  const env = { CABOVER_NO_SCHEDULE: '1', BACKUP_PASSPHRASE: 'correct horse battery staple',
    BACKUP_S3_ENDPOINT: `http://127.0.0.1:${bucket.address().port}`, BACKUP_S3_REGION: 'auto', BACKUP_S3_BUCKET: 'bk', BACKUP_S3_ACCESS_KEY: 'AKID', BACKUP_S3_SECRET_KEY: 'secret' };
  const s = await start(env);
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  await receipt(web, Buffer.from('a')); await receipt(web, Buffer.from('b'));
  let st = await s.app.backups.run('test');
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(st.newFiles, 2);
  st = await s.app.backups.run('test');
  assert.equal(st.newFiles, 0, 'paged listing finds what is already there');
  assert.ok([...store.keys()].every(k => k.startsWith('cabover/')));

  const s3 = s3Client(s.app.config.backup.s3);
  await assert.rejects(restore({ from: s3, intoDir: path.join(tmp(t), 'a'), masterKey: s.app.control.masterKey }), /BACKUP_PASSPHRASE/);
  const r = await restore({ from: s3, intoDir: path.join(tmp(t), 'b'), masterKey: s.app.control.masterKey, passphrase: env.BACKUP_PASSPHRASE });
  assert.equal(r.files, 2);

  // A bucket that refuses is reported as a failure and logged for the dashboard.
  await new Promise(r2 => bucket.close(r2));
  const bad = await s.app.backups.run('test');
  assert.equal(bad.ok, false);
  assert.ok(s.app.control.logs(20).some(l => l.level === 'error' && /backup .* failed/.test(l.msg)));
});

test('backups on this server: kept a few at a time, downloaded as one .tar that restores', async t => {
  const s = await start({ CABOVER_NO_SCHEDULE: '1', BACKUP_LOCAL: 'on', BACKUP_KEEP_LOCAL: '2' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  await web.put('/api/doc?p=years/2026/trips/t1', { trip: 'LOCAL-TRIP-9', revenue: 50 });
  const f1 = await receipt(web, Buffer.from('a receipt kept on the server'));
  assert.equal(s.app.backups.local, true); assert.equal(s.app.backups.offsite, false);
  for (let i = 0; i < 3; i++) { assert.equal((await s.app.backups.run('test')).ok, true); await new Promise(r => setTimeout(r, 1100)); }
  const snaps = s.app.backups.localSnapshots();
  assert.equal(snaps.length, 2, 'only the newest two are kept');
  // Download, unpack, restore.
  const chunks = []; for await (const c of s.app.backups.localDownload('latest')) chunks.push(c);
  const tarBuf = Buffer.concat(chunks);
  assert.ok(!tarBuf.includes('LOCAL-TRIP-9'), 'still encrypted');
  const unpacked = tmp(t);
  let at = 0;
  while (at + 512 <= tarBuf.length) {
    const h = tarBuf.subarray(at, at + 512); if (h.every(b => b === 0)) break;
    const name = h.subarray(0, 100).toString().replace(/\0.*$/s, ''), size = parseInt(h.subarray(124, 136).toString().replace(/\0.*$/s, '').trim(), 8);
    fs.mkdirSync(path.dirname(path.join(unpacked, name)), { recursive: true });
    fs.writeFileSync(path.join(unpacked, name), tarBuf.subarray(at + 512, at + 512 + size));
    at += 512 + size + ((512 - (size % 512)) % 512);
  }
  const into = path.join(tmp(t), 'restored');
  const r = await restore({ from: unpacked, intoDir: into, masterKey: s.app.control.masterKey });
  assert.equal(r.files, 1); assert.deepEqual(r.missing, []);
  const c = new Control(into, s.app.control.masterKey); const pool = new WorkspacePool(c);
  try {
    const ws = pool.get(c.bySlug('default'));
    assert.equal(ws.getDoc('years/2026/trips/t1').trip, 'LOCAL-TRIP-9');
    assert.equal(ws.getFile(f1).bytes.toString(), 'a receipt kept on the server');
  } finally { pool.closeAll(); c.close(); }
});

test('restoring companies from the dashboard: one company back to a backup, a removed one brought back, the rest untouched', async t => {
  const off = tmp(t);
  const s = await start({ CABOVER_NO_SCHEDULE: '1', BACKUP_TO_DIR: off, BACKUP_LOCAL: 'on' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  await web.put('/api/doc?p=years/2026/trips/t1', { trip: 'BEFORE', revenue: 1000 });
  const photo = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.from('PHOTO'.repeat(40))]);
  const f1 = await receipt(web, photo);
  // A second company, with its own record.
  const other = s.app.control.create({ slug: 'acme', name: 'Acme Freight' });
  s.app.pool.get(other).putDoc('years/2026/trips/a1', { trip: 'ACME-1' });
  assert.equal((await s.app.backups.run('test')).ok, true);

  // Things change after the backup.
  await web.put('/api/doc?p=years/2026/trips/t1', { trip: 'AFTER', revenue: 1 });
  await web.put('/api/doc?p=years/2026/trips/t2', { trip: 'NEW-AFTER' });
  s.app.pool.get(other).putDoc('years/2026/trips/a1', { trip: 'ACME-CHANGED' });

  const B = s.app.backups;
  const { backups } = await B.catalog();
  assert.deepEqual([...new Set(backups.map(x => x.where))].sort(), ['folder', 'local'], 'every place is listed');
  const pick = backups.find(x => x.where === 'folder');
  assert.ok(pick.at > Date.now() - 60e3);
  const list = await B.contents(pick.where, pick.name);
  assert.deepEqual(list.map(c => [c.slug, c.receipts, c.now]), [['acme', 0, 'active'], ['default', 1, 'active']]);

  // Restore just the default company: its record and receipt come back; Acme keeps its change; the old state is set aside.
  const def = list.find(c => c.slug === 'default');
  let r = await B.restoreCompany(pick.where, pick.name, def.id);
  assert.equal(r.files, 1); assert.equal(r.fromBackup, 0, 'the receipt it still had is copied, not downloaded');
  assert.ok(fs.existsSync(path.join(r.setAside, 'workspace.db')));
  const ws = s.app.pool.get(s.app.control.bySlug('default'));
  assert.equal(ws.getDoc('years/2026/trips/t1').trip, 'BEFORE');
  assert.equal(ws.getDoc('years/2026/trips/t2'), undefined);
  assert.ok(ws.getFile(f1).bytes.equals(photo));
  assert.equal(s.app.pool.get(s.app.control.bySlug('acme')).getDoc('years/2026/trips/a1').trip, 'ACME-CHANGED');

  // Acme is removed for good, then brought back from the backup at its old address, receipts from the backup.
  s.app.pool.close(other.id); s.app.control.deleteWorkspaceRecord(other.id); fs.rmSync(s.app.control.workspaceDir(other.id), { recursive: true, force: true });
  assert.equal((await B.contents(pick.where, pick.name)).find(c => c.slug === 'acme').now, 'removed');
  r = await B.restoreCompany(pick.where, pick.name, other.id);
  assert.equal(r.cameBack, true);
  assert.equal(s.app.control.bySlug('acme').id, other.id);
  assert.equal(s.app.pool.get(s.app.control.bySlug('acme')).getDoc('years/2026/trips/a1').trip, 'ACME-1');

  // A backup place that isn't set up, or a made-up name, is refused.
  await assert.rejects(B.contents('bucket', pick.name), /isn’t set up/);
  await assert.rejects(B.contents('folder', '../etc/passwd'), /Pick a backup/);
  // Every place has the README explaining what's in it.
  assert.match(fs.readFileSync(path.join(off, 'README.txt'), 'utf8'), /Cabover backups/);
});
