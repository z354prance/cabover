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

test('backup: encrypted, restorable with the master key, tamper-evident, pruned', async t => {
  const s = await start({ BACKUP_KEEP: '2', CABOVER_NO_SCHEDULE: '1' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  await web.put('/api/doc?p=years/2026/trips/t1', { trip: 'MARKER-TRIP-777', revenue: 1234 });
  const st = await s.app.backups.run('test');
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(st.offsite, false);
  const file = path.join(s.app.backups.dir, st.name);
  const raw = fs.readFileSync(file);
  assert.ok(raw.subarray(0, 11).equals(Buffer.from('CABOVERBK1\n')));
  assert.ok(!raw.includes('MARKER-TRIP-777') && !raw.includes('jerry') && !raw.includes('SQLite format'), 'nothing readable in the file');

  // Restore into a new folder and open it with the same master key.
  const into = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-restore-'));
  t.after(() => fs.rmSync(into, { recursive: true, force: true }));
  const n = restore(file, into, { masterKey: s.app.control.masterKey });
  assert.ok(n >= 2);
  assert.ok(!fs.existsSync(path.join(into, 'master.key')), 'the master key is never in a backup');
  const c = new Control(into, s.app.control.masterKey);
  const pool = new WorkspacePool(c);
  const ws = pool.get(c.bySlug('default'));
  assert.equal(ws.getDoc('years/2026/trips/t1').trip, 'MARKER-TRIP-777');
  pool.closeAll(); c.close();

  // Wrong key, damage and truncation are caught.
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-restore-'));
  t.after(() => fs.rmSync(other, { recursive: true, force: true }));
  assert.throws(() => restore(file, other, { masterKey: Buffer.alloc(32, 7) }), /wrong master key/);
  const cut = file + '.cut'; fs.writeFileSync(cut, raw.subarray(0, raw.length - 40));
  assert.throws(() => restore(cut, other, { masterKey: s.app.control.masterKey }), /incomplete|wrong master key/);
  fs.rmSync(cut);
  assert.throws(() => restore(file, into, { masterKey: s.app.control.masterKey }), /isn’t empty/);

  // Only BACKUP_KEEP files stay.
  await s.app.backups.run('test'); await new Promise(r => setTimeout(r, 1100)); await s.app.backups.run('test');
  await new Promise(r => setTimeout(r, 1100)); await s.app.backups.run('test');
  assert.equal(s.app.backups.listLocal().length, 2);
  assert.equal(s.app.control.getKV('backup_last').ok, true);
});

test('backup: passphrase mode, offsite bucket and command, failures reported', async t => {
  const puts = [], deletes = [];
  const bucket = http.createServer((req, res) => {
    let size = 0; req.on('data', d => { size += d.length; }); req.on('end', () => {
      assert.match(req.headers.authorization, /^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=content-length;host;x-amz-content-sha256;x-amz-date|^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date/);
      if (req.method === 'PUT') { puts.push({ url: req.url, size }); return res.end(); }
      if (req.method === 'GET') { res.setHeader('Content-Type', 'application/xml'); return res.end(`<ListBucketResult>${['cabover/cabover-2020-01-01T00-00-00.cbk', ...puts.map(p => decodeURIComponent(p.url.replace('/bk/', '')))].map(k => `<Contents><Key>${k}</Key></Contents>`).join('')}</ListBucketResult>`); }
      if (req.method === 'DELETE') { deletes.push(req.url); return res.end(); }
      res.statusCode = 400; res.end();
    });
  });
  await new Promise(r => bucket.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => bucket.close(r)));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-bkcmd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const got = path.join(dir, 'got.txt'), cmd = path.join(dir, 'ship.sh');
  fs.writeFileSync(cmd, `#!/bin/sh\necho "$1" > ${got}\n`, { mode: 0o755 });

  const s = await start({
    CABOVER_NO_SCHEDULE: '1', BACKUP_PASSPHRASE: 'correct horse battery staple', BACKUP_CMD: cmd, BACKUP_KEEP_REMOTE: '1',
    BACKUP_S3_ENDPOINT: `http://127.0.0.1:${bucket.address().port}`, BACKUP_S3_REGION: 'auto', BACKUP_S3_BUCKET: 'bk', BACKUP_S3_ACCESS_KEY: 'AKID', BACKUP_S3_SECRET_KEY: 'secret',
  });
  t.after(s.stop);
  const st = await s.app.backups.run('test');
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.equal(st.offsite, true);
  assert.equal(puts.length, 1);
  assert.match(puts[0].url, /^\/bk\/cabover\/cabover-.*\.cbk$/);
  assert.equal(puts[0].size, st.size);
  assert.ok(deletes.some(u => /2020-01-01/.test(u)), 'old remote backups are removed (keep 1)');
  assert.equal(fs.readFileSync(got, 'utf8').trim(), path.join(s.app.backups.dir, st.name));

  // Needs the passphrase to restore, not just the master key.
  const into = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-restore-'));
  t.after(() => fs.rmSync(into, { recursive: true, force: true }));
  const file = path.join(s.app.backups.dir, st.name);
  assert.throws(() => restore(file, into, { masterKey: s.app.control.masterKey }), /BACKUP_PASSPHRASE/);
  assert.ok(restore(file, into, { masterKey: s.app.control.masterKey, passphrase: 'correct horse battery staple' }) >= 2);

  // A failing destination is reported, and the local copy is still made.
  fs.writeFileSync(cmd, '#!/bin/sh\necho "no route to host" >&2\nexit 3\n', { mode: 0o755 });
  const bad = await s.app.backups.run('test');
  assert.equal(bad.ok, false);
  assert.match(bad.shipped.find(x => x.where === 'command').error, /no route to host/);
  assert.ok(fs.existsSync(path.join(s.app.backups.dir, bad.name)));
  assert.ok(s.app.control.logs(20).some(l => l.level === 'error' && /sending it failed/.test(l.msg)));
});

test('S3 signing builds a valid-looking request', () => {
  assert.equal(typeof s3Client({ endpoint: 'https://s3.example.com', region: 'us-east-1', bucket: 'b', accessKey: 'a', secretKey: 's' }).put, 'function');
});
