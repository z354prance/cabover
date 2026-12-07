'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { start } = require('./helpers');
const { main: cli } = require('../src/cli');
const { readZip } = require('../src/zip');

const OWNER = { username: 'jerry', password: 'long enough password', displayName: 'Jerry' };
const PHOTO = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(3000, 7)]);
const download = (port, host, url, cookie) => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port, path: url, headers: { Host: host, Cookie: cookie } }, res => {
    const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) }));
  }).on('error', reject);
});

async function hostedWithData(t) {
  const env = { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', CABOVER_NO_SCHEDULE: '1' };
  const s = await start(env);
  t.after(s.stop);
  const setup = async (slug, marker) => {
    const lines = [];
    cli(['create', slug, `${slug} Freight`], { ...env, DATA_DIR: s.dataDir }, l => lines.push(l));
    const code = lines.join('\n').match(/Setup code \(valid 7 days\): (\S+)/)[1];
    const web = s.client(`${slug}.cabover.test`);
    assert.equal((await web.post('/api/setup', { ...OWNER, code })).status, 200);
    await web.put('/api/doc?p=years/2026/trips/t1', { trip: marker, revenue: 2500 });
    await web.put('/api/doc?p=meta/company', { name: `${slug} Freight LLC`, usdot: '123' });
    const up = await web.raw('/api/files', { method: 'POST', body: PHOTO, headers: { 'Content-Type': 'image/webp', 'X-File-Name': 'fuel.webp' } });
    const fid = up.json.id;
    await web.put(`/api/doc?p=years/2026/receipts/r1`, { asset: fid, type: 'image/webp', name: 'fuel.webp', date: '2026-03-01' });
    return { web, fid };
  };
  const acme = await setup('acme', 'ACME-ONLY-TRIP');
  await setup('bravo', 'BRAVO-SECRET-TRIP');
  return { s, env, ...acme };
}

test('data backup: owner-only zip of records and original receipts, and restore', async t => {
  const { s, web, fid } = await hostedWithData(t);
  // A member can't download it.
  const add = await web.post('/api/users', { username: 'sam', password: 'another long password', role: 'member' });
  assert.equal(add.status, 200, add.text);
  const sam = s.client('acme.cabover.test');
  await sam.post('/api/login', { username: 'sam', password: 'another long password' });
  assert.equal((await download(s.port, 'acme.cabover.test', '/api/export/data', sam.cookie)).status, 403);

  const r = await download(s.port, 'acme.cabover.test', '/api/export/data', web.cookie);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-disposition'], /attachment; filename="cabover-backup-acme-freight-\d{4}-\d\d-\d\d\.zip"/);
  const entries = readZip(r.body), names = entries.map(e => e.name);
  assert.ok(names.includes('cabover-data.json') && names.includes('README.txt'));
  const data = JSON.parse(entries.find(e => e.name === 'cabover-data.json').data());
  assert.equal(data.records['years/2026/trips/t1'].trip, 'ACME-ONLY-TRIP');
  assert.ok(!JSON.stringify(data).includes('BRAVO'), 'only this workspace');
  assert.ok(!JSON.stringify(data).includes('scrypt') && !JSON.stringify(data).includes('pw_hash'), 'no password hashes');
  assert.ok(entries.find(e => e.name === `receipts/${fid}.webp`).data().equals(PHOTO));

  // Restore after losing records and the receipt.
  await web.del('/api/doc?p=years/2026/trips/t1');
  await web.raw(`/api/files/${fid}`, { method: 'DELETE' });
  const back = await web.raw('/api/import/backup', { method: 'POST', body: r.body, headers: { 'Content-Type': 'application/zip' } });
  assert.equal(back.status, 200, back.text);
  assert.equal((await web.get('/api/doc?p=years/2026/trips/t1')).json.data.trip, 'ACME-ONLY-TRIP');
  const img = await download(s.port, 'acme.cabover.test', `/api/files/${fid}`, web.cookie);
  assert.ok(img.body.equals(PHOTO));
  // Junk is refused politely.
  const junk = await web.raw('/api/import/backup', { method: 'POST', body: Buffer.from('not a zip'), headers: { 'Content-Type': 'application/zip' } });
  assert.equal(junk.status, 400);
});

test('self-host package: just this business, re-keyed, runs on its own with the same login and branding', async t => {
  const { s, web, fid } = await hostedWithData(t);
  const theme = (await web.get('/api/branding')).json.theme;
  theme.colors.accent = ['#1f6f43', '#5fd39a'];
  assert.equal((await web.put('/api/branding', { theme, name: 'Acme Freight' })).status, 200);

  const r = await download(s.port, 'acme.cabover.test', '/api/export/selfhost', web.cookie);
  assert.equal(r.status, 200, r.body.toString().slice(0, 200));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-pkg-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const entries = readZip(r.body);
  for (const e of entries) {
    assert.ok(e.name.startsWith('cabover/') && !e.name.includes('..'));
    const out = path.join(dir, e.name); fs.mkdirSync(path.dirname(out), { recursive: true }); fs.writeFileSync(out, e.data());
  }
  const root = path.join(dir, 'cabover'), names = entries.map(e => e.name.slice(8));

  // Only the single-business app.
  for (const gone of ['src/signup.js', 'src/stripe.js', 'src/proxy.js', 'src/admin.js', 'src/backup.js', 'public/site/index.html', 'public/admin/index.html', 'deploy/caddy.json'])
    assert.ok(!names.includes(gone), `${gone} isn't in the package`);
  for (const need of ['README.md', 'docker-compose.yml', 'Dockerfile', 'start.sh', 'start.cmd', 'LICENSE', 'src/index.js', 'public/index.html', 'data/master.key', 'data/control.db'])
    assert.ok(names.includes(need), `${need} is in the package`);
  for (const e of entries) assert.ok(!/github\.com/.test(e.data().toString('latin1')), `${e.name} doesn't point at the repo`);
  assert.match(fs.readFileSync(path.join(root, 'README.md'), 'utf8'), /Cabover for Acme Freight/);
  const pkgKey = fs.readFileSync(path.join(root, 'data/master.key'), 'utf8').trim();
  assert.notEqual(pkgKey, s.app.control.masterKey.toString('base64'), 'a new master key, not the server’s');
  for (const e of entries) assert.ok(!e.data().includes(s.app.control.masterKey.toString('base64')));
  const wsDirs = fs.readdirSync(path.join(root, 'data/workspaces'));
  assert.equal(wsDirs.length, 1, 'one workspace only');

  // It runs by itself, and the owner signs in with the same password.
  const port = 20000 + Math.floor(Math.random() * 20000);
  const child = spawn(process.execPath, ['src/index.js'], { cwd: root, env: { ...process.env, DATA_DIR: path.join(root, 'data'), PORT: String(port), NODE_NO_WARNINGS: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => child.kill());
  let log = ''; child.stdout.on('data', d => { log += d; }); child.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 100 && !/listening/.test(log); i++) await new Promise(r2 => setTimeout(r2, 50));
  assert.match(log, /Cabover \(selfhost\) listening/, log);
  assert.doesNotMatch(log, /setup code/i, 'already set up');
  const req = (method, url, body, cookie) => new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const q = http.request({ host: '127.0.0.1', port, method, path: url, headers: { ...(cookie ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}) } }, res => {
      const c = []; res.on('data', d => c.push(d)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(c) }));
    });
    q.on('error', reject); q.end(data);
  });
  const login = await req('POST', '/api/login', { username: OWNER.username, password: OWNER.password });
  assert.equal(login.status, 200, login.body.toString());
  const cookie = login.headers['set-cookie'][0].split(';')[0];
  assert.equal(JSON.parse((await req('GET', '/api/doc?p=years/2026/trips/t1', null, cookie)).body).data.trip, 'ACME-ONLY-TRIP');
  assert.ok((await req('GET', `/api/files/${fid}`, null, cookie)).body.equals(PHOTO));
  assert.match((await req('GET', '/theme.css')).body.toString(), /#1f6f43/i, 'their branding came along');
  const sess = JSON.parse((await req('GET', '/api/session', null, cookie)).body);
  assert.equal(sess.workspace.name, 'Acme Freight');
  assert.equal((await req('GET', '/api/export/selfhost', null, cookie)).status, 404, 'no package-of-a-package');

  // Not offered outside hosted mode, and logged for the operator.
  assert.ok(s.app.control.logs(20).some(l => /acme: jerry downloaded a self-host package/.test(l.msg)));
});
