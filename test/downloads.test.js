'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
const { main: cli } = require('../src/cli');

test('self-host downloads are counted: anonymous from the home page, by business and person from inside', async t => {
  const env = { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test' };
  const s = await start(env);
  t.after(s.stop);
  const home = s.client('cabover.test');
  const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36';
  let r = await home.get('/selfhost/cabover-selfhost.zip', { 'User-Agent': WIN });
  assert.equal(r.status, 200);
  await home.get('/selfhost/cabover-selfhost.zip', { 'User-Agent': 'Wget/1.21' });
  await home.get('/selfhost/cabover-selfhost.zip', { 'User-Agent': 'Mozilla/5.0 (compatible; Googlebot/2.1)' }); // not counted
  await home.raw('/selfhost/cabover-selfhost.zip', { method: 'HEAD', headers: { 'User-Agent': WIN } }); // not counted

  const lines = [];
  cli(['create', 'acme'], { ...env, DATA_DIR: s.dataDir }, l => lines.push(l));
  const code = lines.join('\n').match(/Setup code \(valid 7 days\): (\S+)/)[1];
  const acme = s.client('acme.cabover.test');
  await acme.post('/api/setup', { username: 'jerry', password: 'long enough password', code });
  r = await acme.get('/api/export/selfhost');
  assert.equal(r.status, 200);
  await acme.get('/api/export/data');

  const D = s.app.control.downloads();
  assert.equal(D.home.all, 2);
  assert.deepEqual(D.rows.filter(x => x.source === 'home').map(x => x.detail).sort(), ['Command line (wget)', 'Windows · Chrome']);
  assert.equal(D.app.all, 2);
  assert.equal(D.app.businesses, 1);
  const pkg = D.rows.find(x => x.source === 'app' && x.kind === 'selfhost');
  assert.equal(pkg.workspace.slug, 'acme');
  assert.equal(pkg.user, 'jerry');
  assert.ok(D.rows.some(x => x.kind === 'backup'));
  // Nothing that identifies a home-page visitor is stored.
  const raw = s.app.control.db.prepare("SELECT * FROM downloads WHERE source='home'").all();
  assert.ok(raw.every(x => x.workspace_id === null && x.user_name === null));

  // Removing the business removes its download history.
  s.app.control.deleteWorkspaceRecord(s.app.control.bySlug('acme').id);
  assert.equal(s.app.control.downloads().app.all, 0);
});
