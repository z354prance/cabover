'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
const { main: cli } = require('../src/cli');

const OWNER = { username: 'jerry', password: 'long enough password', displayName: 'Jerry' };

test('self-hosted: setup, sign-in, records, roles and branding', async t => {
  const s = await start();
  t.after(s.stop);
  const web = s.client();

  assert.equal((await web.get('/api/health')).json.ok, true);
  let r = await web.get('/api/session');
  assert.equal(r.json.setupNeeded, true);
  assert.equal(r.json.user, null);

  // Setup needs the printed code.
  r = await web.post('/api/setup', { ...OWNER, code: 'WRONG-CODE1' });
  assert.equal(r.status, 401);
  assert.equal((await web.get('/api/doc?p=fuel/1')).status, 401);
  const code = s.app.setupCodes.default;
  assert.match(code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  r = await web.post('/api/setup', { ...OWNER, code: code.toLowerCase().replace('-', ' '), workspaceName: 'Brewer Hauling' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.user.role, 'owner');
  assert.match(r.headers['set-cookie'][0], /HttpOnly; SameSite=Lax/);
  assert.equal((await web.post('/api/setup', { ...OWNER, code })).status, 409, 'setup only works once');
  assert.equal((await web.get('/api/session')).json.workspace.name, 'Brewer Hauling');

  // Records.
  assert.equal((await web.put('/api/doc?p=fuel/f1', { gallons: 140, state: 'KS' })).status, 200);
  assert.deepEqual((await web.get('/api/doc?p=fuel/f1')).json, { exists: true, data: { gallons: 140, state: 'KS' } });
  assert.equal((await web.get('/api/collection?p=fuel')).json.length, 1);
  assert.equal((await web.put('/api/doc?p=../etc/passwd', { a: 1 })).status, 400);
  assert.equal((await web.put('/api/doc?p=fuel/f2', [1, 2])).status, 400);

  // A request from another site can't change anything.
  r = await web.put('/api/doc?p=fuel/f3', { a: 1 }, { Origin: 'https://evil.example' });
  assert.equal(r.status, 403);

  // A viewer can read but not write.
  r = await web.post('/api/users', { username: 'tax-lady', password: 'another long one', role: 'viewer' });
  assert.equal(r.status, 200, r.text);
  const viewer = s.client();
  assert.equal((await viewer.post('/api/login', { username: 'tax-lady', password: 'another long one' })).status, 200);
  assert.equal((await viewer.get('/api/doc?p=fuel/f1')).json.exists, true);
  assert.equal((await viewer.put('/api/doc?p=fuel/f1', { gallons: 1 })).status, 403);
  assert.equal((await viewer.get('/api/users')).status, 403);
  assert.equal((await viewer.put('/api/branding', { theme: {} })).status, 403);

  // Branding changes /theme.css; bad colours are refused.
  r = await web.get('/api/branding');
  const theme = r.json.theme; theme.colors.accent = ['#123456', '#abcdef'];
  r = await web.put('/api/branding', { name: 'Brewer Hauling LLC', theme });
  assert.equal(r.status, 200, r.text);
  assert.match((await web.get('/theme.css')).text, /--c-accent:light-dark\(#123456,#abcdef\)/);
  theme.colors.accent = ['url(x)', '#abcdef'];
  assert.equal((await web.put('/api/branding', { theme })).status, 400);
  assert.equal((await web.get('/manifest.webmanifest')).json.name, 'Brewer Hauling LLC');

  // Sessions: sign out ends them; the cookie is only a hash in the database.
  const raw = viewer.cookie.split('=')[1];
  const stored = s.app.pool.open.values().next().value.db.prepare('SELECT token_hash FROM sessions').all().map(x => x.token_hash);
  assert.ok(!stored.includes(raw), 'raw session tokens are never stored');
  await viewer.post('/api/logout');
  assert.equal((await viewer.get('/api/doc?p=fuel/f1')).status, 401);

  // Changing the password signs out other devices.
  const other = s.client();
  await other.post('/api/login', { username: 'jerry', password: OWNER.password });
  assert.equal((await web.post('/api/password', { current: OWNER.password, next: 'a brand new password' })).status, 200);
  assert.equal((await other.get('/api/doc?p=fuel/f1')).status, 401);
  assert.equal((await web.get('/api/doc?p=fuel/f1')).status, 200);

  // Pages and assets.
  assert.match((await web.get('/')).text, /<title>Cabover<\/title>/);
  assert.equal((await web.get('/brand/cabover-logo.svg')).status, 200);
  assert.equal((await web.get('/../src/app.js')).status, 404);
  assert.match((await web.get('/')).headers['content-security-policy'], /script-src 'self'/);
});

test('guessing limits hold even with a spoofed X-Forwarded-For', async t => {
  const s = await start();
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  const attacker = s.client();
  let last;
  for (let i = 0; i < 9; i++) last = await attacker.post('/api/login', { username: 'jerry', password: 'guess ' + i }, { 'X-Forwarded-For': `198.51.100.${i}` });
  assert.equal(last.status, 429, 'changing the forwarded address must not reset the count');
  const right = await attacker.post('/api/login', { username: 'jerry', password: OWNER.password });
  assert.equal(right.status, 429, 'the account stays locked for the window');
});

test('hosted: workspaces by subdomain, setup codes from the CLI, read-only status', async t => {
  const env = { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test' };
  const s = await start(env);
  t.after(s.stop);
  const lines = [];
  assert.equal(cli(['create', 'acme', 'Acme', 'Freight'], { ...env, DATA_DIR: s.dataDir }, l => lines.push(l)), 0);
  const code = lines.join('\n').match(/Setup code \(valid 7 days\): (\S+)/)[1];

  const nobody = s.client('nope.cabover.test');
  assert.equal((await nobody.get('/api/session')).status, 404);
  assert.equal((await s.client('cabover.test').get('/api/session')).status, 404);

  const acme = s.client('acme.cabover.test:443');
  assert.equal((await acme.get('/api/session')).json.workspace.name, 'Acme Freight');
  assert.equal((await acme.post('/api/setup', { ...OWNER, code })).status, 200);
  assert.equal((await acme.put('/api/doc?p=trips/t1', { miles: 900 })).status, 200);

  // The session cookie for one workspace means nothing in another.
  cli(['create', 'bravo'], { ...env, DATA_DIR: s.dataDir }, () => {});
  const bravo = s.client('bravo.cabover.test');
  bravo.cookie = acme.cookie;
  assert.equal((await bravo.get('/api/doc?p=trips/t1')).status, 401);

  // Read-only: everything can be viewed, nothing changed.
  cli(['status', 'acme', 'readonly'], { ...env, DATA_DIR: s.dataDir }, () => {});
  assert.equal((await acme.get('/api/doc?p=trips/t1')).json.data.miles, 900);
  assert.equal((await acme.put('/api/doc?p=trips/t1', { miles: 1 })).status, 423);
  cli(['status', 'acme', 'closed'], { ...env, DATA_DIR: s.dataDir }, () => {});
  assert.equal((await acme.get('/api/session')).status, 404);
});

test('receipt files are encrypted on disk; JSON record backups import', async t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const s = await start();
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });

  // Upload a "photo" with a recognizable marker and read it back.
  const http = require('node:http');
  const marker = Buffer.from('RECEIPT-MARKER-0123456789');
  const up = await new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/api/files', headers: { Cookie: web.cookie, 'Content-Type': 'image/webp', 'X-File-Name': encodeURIComponent('lumper ticket.webp'), 'Content-Length': marker.length } },
      res => { let b = ''; res.on('data', d => b += d); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(b) })); });
    r.on('error', reject); r.end(marker);
  });
  assert.equal(up.status, 200);
  assert.match(up.json.id, /^[a-f0-9]{24}$/);
  const got = await web.get('/api/files/' + up.json.id);
  assert.equal(got.status, 200);
  assert.equal(got.headers['content-type'], 'image/webp');
  assert.match(got.headers['content-security-policy'], /sandbox/);
  assert.equal(got.text, marker.toString());
  const wsDir = s.app.control.workspaceDir(s.app.control.bySlug('default').id);
  const raw = fs.readFileSync(path.join(wsDir, 'files', up.json.id));
  assert.ok(!raw.includes(marker), 'file is encrypted on disk');
  assert.equal((await web.get('/api/collection?p=files')).status, 403, 'file records are server-managed');
  assert.equal((await web.post('/api/files', {}, { 'Content-Type': 'text/html' })).status, 415);
  assert.equal((await web.del('/api/files/' + up.json.id)).status, 200);
  assert.equal((await web.get('/api/files/' + up.json.id)).status, 404);

  // Import: only record paths are taken.
  const backup = {
    'years/2026/fuel/f1': { date: '2026-03-01', type: 'diesel', gal: 100, cost: 359 },
    'years/2026/trips/t1': { trip: '1', date: '2026-03-01', revenue: 900, actual: 400 },
    'meta/company': { name: 'Old Co' },
    'evil/../path': { a: 1 }, 'years/2026/fuel': { a: 1 }, 'meta/other': { a: 1 },
  };
  let r = await web.post('/api/import/records', backup);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.imported, 3);
  assert.deepEqual(r.json.years, ['2026']);
  assert.equal((await web.get('/api/doc?p=years/2026/trips/t1')).json.data.revenue, 900);
  assert.equal((await web.post('/api/import/records', { nope: 1 })).status, 400);
  r = await web.post('/api/users', { username: 'helper', password: 'another long one', role: 'member' });
  const member = s.client();
  await member.post('/api/login', { username: 'helper', password: 'another long one' });
  assert.equal((await member.post('/api/import/records', backup)).status, 403, 'only the owner imports');
  assert.equal((await web.get('/js/main.mjs')).headers['content-type'], 'text/javascript; charset=utf-8');
});

test('the offline helper (service worker) is served from the root', async t => {
  const { start } = require('./helpers');
  const s = await start({}); t.after(() => s.stop());
  const r = await s.client().get('/sw.js');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /javascript/);
  assert.match(r.text, /KEEP_API/);
  for (const f of ['/js/outbox.mjs', '/js/tools.mjs']) assert.equal((await s.client().get(f)).status, 200, f);
});
