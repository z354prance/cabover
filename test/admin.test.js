'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
const { main: cli } = require('../src/cli');
const { totpAt, totpMatch, base32 } = require('../src/admin');

const unbase32 = s => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, val = 0; const out = [];
  for (const c of s.replace(/\s/g, '')) { val = (val << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
};

test('authenticator codes match RFC 6238', () => {
  const secret = Buffer.from('12345678901234567890');
  assert.equal(totpAt(secret, Math.floor(59 / 30)), '287082');          // RFC test vector (last 6 digits)
  assert.equal(totpAt(secret, Math.floor(1111111109 / 30)), '081804');
  assert.equal(totpMatch(secret, '081804', 1111111109 * 1000), Math.floor(1111111109 / 30));
  assert.equal(totpMatch(secret, '000000', 1111111109 * 1000), null);
  assert.deepEqual(unbase32(base32(secret)), secret);
});

test('admin dashboard: setup with a code and an authenticator, sign-in, overview and fixes', async t => {
  const env = { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', CABOVER_NO_RESTART: '1' };
  const s = await start(env);
  t.after(s.stop);
  const adm = s.client('admin.cabover.test');
  assert.equal((await adm.get('/api/session')).json.setupNeeded, true);
  assert.equal((await adm.get('/api/overview')).status, 401);
  assert.match((await adm.get('/')).text, /Cabover admin/);
  assert.equal((await adm.get('/js/ui.mjs')).status, 200);

  // Workspace hosts don't serve the admin API.
  cli(['create', 'acme', 'Acme', 'Freight'], { ...env, DATA_DIR: s.dataDir }, () => {});
  assert.equal((await s.client('acme.cabover.test').get('/api/overview')).status, 401);

  const lines = [];
  cli(['admin-setup'], { ...env, DATA_DIR: s.dataDir }, l => lines.push(l));
  const code = lines.join('\n').match(/code within an hour: (\S+)/)[1];
  assert.equal((await adm.post('/api/setup/start', { code: 'WRONG-CODE0', username: 'boss', password: 'a long admin password' })).status, 401);
  let r = await adm.post('/api/setup/start', { code, username: 'boss', password: 'a long admin password' });
  assert.equal(r.status, 200, r.text);
  assert.match(r.json.uri, /^otpauth:\/\/totp\//);
  const secret = unbase32(r.json.key);
  const now = () => totpAt(secret, Math.floor(Date.now() / 30e3));
  assert.equal((await adm.post('/api/setup/finish', { token: r.json.token, code: '000000' })).status, 401);
  const setupCode = now();
  r = await adm.post('/api/setup/finish', { token: r.json.token, code: setupCode });
  assert.equal(r.status, 200, r.text);
  assert.match(r.headers['set-cookie'][0], /SameSite=Strict/);
  assert.equal((await adm.get('/api/session')).json.operator.username, 'boss');
  assert.equal((await adm.post('/api/setup/start', { code, username: 'eve', password: 'a long admin password' })).status, 401, 'setup codes are single use');

  // Server settings from the dashboard: saved encrypted, checked before saving, secrets never sent back.
  r = await adm.post('/api/action', { action: 'settings-email', host: 'mail.example.test', port: '465', security: 'ssl', user: 'notice@cabover.test', pass: 'mail-pass-SECRET', from: 'Cabover <notice@cabover.test>' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.restarting, false, 'tests don’t restart');
  r = await adm.get('/api/overview');
  assert.ok(!r.text.includes('mail-pass-SECRET'), 'the password never comes back');
  assert.deepEqual([r.json.health.settings.smtp.host, r.json.health.settings.smtp.security, r.json.health.settings.smtp.hasPassword], ['mail.example.test', 'ssl', true]);
  assert.equal(r.json.health.settings.fields.SMTP_URL.source, 'dashboard');
  assert.equal(r.json.health.settings.pendingRestart, true);
  assert.ok(!s.app.control.db.prepare("SELECT value FROM kv WHERE key='server_settings'").get().value.includes('mail-pass'), 'stored encrypted');
  r = await adm.post('/api/action', { action: 'settings-backup', local: true, s3Bucket: 'b', s3AccessKey: 'k' });
  assert.equal(r.status, 400, 'a bucket without its endpoint and secret is refused');
  r = await adm.post('/api/action', { action: 'settings-backup', local: true, keepLocal: '5' });
  assert.equal(r.status, 200, r.text);
  const { readSettings, merged } = require('../src/server-settings');
  const saved = readSettings(s.app.control);
  assert.equal(saved.BACKUP_LOCAL, 'on'); assert.match(saved.SMTP_URL, /^smtps:\/\/notice%40cabover\.test:mail-pass-SECRET@mail\.example\.test:465$/);
  assert.equal(require('../src/config').loadConfig(merged({ CABOVER_MODE: 'hosted', BASE_DOMAIN: 'x.test', DATA_DIR: s.dataDir }, saved)).backup.localDir, require('node:path').join(s.dataDir, 'backups'));
  r = await adm.post('/api/action', { action: 'settings-email', host: 'mail.example.test', port: '587', security: 'starttls', user: 'notice@cabover.test', from: 'Cabover <notice@cabover.test>' });
  assert.match(readSettings(s.app.control).SMTP_URL, /^smtp:\/\/notice%40cabover\.test:mail-pass-SECRET@/, 'a blank password keeps the saved one');
  await adm.post('/api/action', { action: 'settings-reset', group: 'email' });
  await adm.post('/api/action', { action: 'settings-reset', group: 'backup' });
  assert.deepEqual(readSettings(s.app.control), {});

  // Overview: health, workspaces and problems, but no customer records.
  r = await adm.get('/api/overview');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.workspaces[0].slug, 'acme');
  assert.ok(r.json.health.disk.total > 0);
  assert.ok(r.json.problems.some(p => /Email isn’t set up/.test(p.title)));
  assert.ok(r.json.problems.some(p => /master key is inside/.test(p.title)));
  assert.ok(!JSON.stringify(r.json).includes('"data"'), 'no record contents');

  // Fixes.
  r = await adm.post('/api/action', { action: 'set-status', slug: 'acme', status: 'readonly' });
  assert.equal(r.json.ok, true);
  assert.equal(s.app.control.bySlug('acme').status, 'readonly');
  r = await adm.post('/api/action', { action: 'test-email', to: 'me@example.com' });
  assert.match(r.json.message, /written to the log/);
  r = await adm.post('/api/action', { action: 'owner-reset', slug: 'acme' });
  assert.equal(r.status, 409, 'no owner yet');
  assert.equal((await adm.post('/api/action', { action: 'nope' })).status, 400);
  assert.equal((await adm.post('/api/action', { action: 'prune-signups' })).json.ok, true);
  // No offsite destination: backups are off, and the dashboard says so.
  r = await adm.post('/api/action', { action: 'backup-now' });
  assert.equal(r.json.ok, false);
  assert.match(r.json.message, /no destination is set up/);
  r = await adm.get('/api/overview');
  assert.ok(r.json.problems.some(p => p.title === 'Backups are off'));
  assert.equal((await adm.post('/api/action', { action: 'set-status', slug: 'acme', status: 'active' }, { Origin: 'https://evil.test' })).status, 403);
  r = await adm.get('/api/overview');
  assert.ok(r.json.log.some(l => /admin boss: acme status active -> readonly/.test(l.msg)), 'actions are logged');

  // Money: running costs saved and taken off; without Stripe it still works on costs alone.
  r = await adm.post('/api/action', { action: 'costs-save', items: [{ name: 'Server', amount: 4.54, every: 'month' }, { name: 'Domain', amount: 36, every: 'year' }] });
  assert.equal(r.status, 200, r.text); assert.match(r.json.message, /\$7\.54 a month/);
  assert.equal((await adm.post('/api/action', { action: 'costs-save', items: [{ name: '', amount: 3 }] })).status, 400);
  r = await adm.get('/api/money?tz=America/Chicago');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.stripe.connected, false); assert.equal(r.json.monthlyCosts, 7.54);
  assert.equal(r.json.months.length, 13); assert.equal(r.json.thisMonth.profit, -7.54); assert.equal(r.json.tz, 'America/Chicago');
  assert.equal((await adm.get('/api/money?tz=Not/AZone')).json.tz, 'UTC');

  // Updates: the button only leaves a request for the server's own update script, once it's set up.
  const updDir = require('node:path').join(s.dataDir, 'update');
  r = await adm.post('/api/action', { action: 'update-now' });
  assert.equal(r.status, 409); assert.match(r.json.error, /sudo cabover update once/);
  assert.equal((await adm.get('/api/update')).json.helper, false);
  require('node:fs').mkdirSync(updDir, { recursive: true });
  require('node:fs').writeFileSync(require('node:path').join(updDir, 'version.json'), JSON.stringify({ helper: true, commit: 'a'.repeat(40), date: '2026-12-07T10:00:00-06:00', branch: 'main', remote: '', title: 'Something' }));
  r = await adm.post('/api/action', { action: 'update-now' });
  assert.equal(r.status, 200, r.text);
  assert.ok(require('node:fs').existsSync(require('node:path').join(updDir, 'request')));
  assert.equal((await adm.post('/api/action', { action: 'update-now' })).status, 409, 'one at a time');
  r = await adm.get('/api/update');
  assert.deepEqual([r.json.helper, r.json.pending, r.json.running.commit], [true, true, 'aaaaaaa']);

  // Restore: nothing to list while backups are off; actions refuse.
  assert.equal((await adm.get('/api/restore/backups')).json.off, true);
  assert.equal((await adm.post('/api/action', { action: 'restore-all', where: 'local', name: 'x', confirm: 'restore all' })).status, 409);

  // Removing a customer for good: only once closed, not while Stripe can still charge them, and only with the address typed back.
  const gone = s.app.control.create({ slug: 'goner', name: 'Goner Freight' });
  const fs = require('node:fs');
  assert.ok(fs.existsSync(s.app.control.workspaceDir(gone.id)));
  r = await adm.post('/api/action', { action: 'remove-workspace', slug: 'goner', confirm: 'goner' });
  assert.equal(r.status, 409, 'still open');
  await adm.post('/api/action', { action: 'set-status', slug: 'goner', status: 'closed' });
  s.app.control.setBilling(gone.id, { email: 'g@example.test', customer: 'cus_1', subscription: 'sub_1', status: 'active' });
  r = await adm.post('/api/action', { action: 'remove-workspace', slug: 'goner', confirm: 'goner' });
  assert.equal(r.status, 409); assert.match(r.json.error, /Cancel it in Stripe first/);
  s.app.control.setBillingStatus(gone.id, 'canceled');
  assert.equal((await adm.post('/api/action', { action: 'remove-workspace', slug: 'goner', confirm: 'gone' })).status, 400, 'the address must be typed exactly');
  r = await adm.post('/api/action', { action: 'remove-workspace', slug: 'goner', confirm: 'goner' });
  assert.equal(r.status, 200, r.text);
  assert.equal(s.app.control.bySlug('goner'), null);
  assert.equal(s.app.control.billing(gone.id), null);
  assert.ok(!fs.existsSync(s.app.control.workspaceDir(gone.id)), 'its files are gone');
  assert.ok((await adm.get('/api/overview')).json.log.some(l => /removed workspace goner/.test(l.msg)));

  // Sign out, then sign in: password and a fresh code; a reused code is refused.
  await adm.post('/api/logout');
  assert.equal((await adm.get('/api/overview')).status, 401);
  const used = setupCode;
  assert.equal((await adm.post('/api/login', { username: 'boss', password: 'a long admin password', code: used })).status, 401, 'the code used at setup can’t be replayed');
  const later = totpAt(secret, Math.floor(Date.now() / 30e3) + 1); // the next step: allowed for clock drift, never used before
  assert.equal((await adm.post('/api/login', { username: 'boss', password: 'wrong password!!', code: later })).status, 401);
  r = await adm.post('/api/login', { username: 'boss', password: 'a long admin password', code: later });
  assert.equal(r.status, 200, r.text);
  assert.equal((await adm.get('/api/overview')).status, 200);
});
