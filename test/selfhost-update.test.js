'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { start } = require('./helpers');
const { newer, VERSION } = require('../src/update');

test('update check: the site says the version; a self-hosted copy compares, and can be switched off', async t => {
  assert.equal(require('../package.json').version, VERSION, 'package.json and src/version.js agree');
  assert.ok(newer('0.10.0', '0.9.9') && !newer('0.5.0', '0.5.0') && !newer('0.4.9', '0.5.0'));
  const hosted = await start({ CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', CABOVER_NO_SCHEDULE: '1' });
  t.after(hosted.stop);
  const v = (await hosted.client('cabover.test').get('/api/version')).json;
  assert.equal(v.version, VERSION); assert.match(v.download, /\/selfhost$/);

  let hits = 0;
  const fake = http.createServer((req, res) => { hits++; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ version: '99.0.0', download: 'https://cabover.test/selfhost' })); });
  await new Promise(r => fake.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => fake.close(r)));
  const s = await start({ CABOVER_NO_SCHEDULE: '1', UPDATE_URL: `http://127.0.0.1:${fake.address().port}/api/version` });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { username: 'jerry', password: 'long enough password', displayName: 'Jerry', code: s.app.setupCodes.default });
  let r = (await web.post('/api/update', {})).json;
  assert.equal(r.current, VERSION); assert.equal(r.latest, '99.0.0'); assert.equal(r.newer, true);
  await web.put('/api/update', { check: false });
  const before = hits;
  r = (await web.post('/api/update', {})).json;
  assert.equal(r.off, true); assert.equal(hits, before, 'switched off: no request made');
  assert.equal((await hosted.client('x.cabover.test').get('/api/update')).status, 404);
});
