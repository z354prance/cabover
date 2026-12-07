'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
const { sampleYear } = require('../src/demo');

test('the demo sample year adds up and stays inside the year', () => {
  const rows = sampleYear(2026, new Date(Date.UTC(2026, 11, 7)));
  const of = k => rows.filter(([p]) => p.split('/')[2] === k).map(([, d]) => d);
  const trips = of('trips'), fuel = of('fuel'), fixed = of('fixed'), exp = of('expenses');
  assert.ok(trips.length > 80 && fuel.length > 60 && fixed.length >= 48 && exp.length > 100, `${trips.length} ${fuel.length} ${fixed.length} ${exp.length}`);
  for (const [, d] of rows) assert.match(d.date, /^2026-(0[1-9]|1[0-2])-\d\d$/);
  assert.ok(rows.every(([, d]) => d.date <= '2026-12-07'));
  const rev = trips.reduce((a, t) => a + t.revenue, 0), miles = trips.reduce((a, t) => a + t.actual, 0);
  assert.ok(rev / miles > 1.5 && rev / miles < 2.2, 'about $1.60–2.00 a mile with fuel surcharge');
  const diesel = fuel.filter(f => f.type === 'diesel');
  assert.ok(diesel.every(f => f.miles > 0 && f.gal > 0 && f.miles / f.gal > 6 && f.miles / f.gal < 8.5));
  assert.ok(diesel.every((f, i) => i === 0 || f.odo > diesel[i - 1].odo), 'odometer only goes up');
  assert.deepEqual(sampleYear(2026, new Date(Date.UTC(2026, 11, 7))), rows, 'the same every time');
});

test('live demo: one click in, look around, change nothing', async t => {
  const s = await start({ CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', PUBLIC_URL: 'https://cabover.test', DEMO: 'on' });
  t.after(() => s.stop());
  const until = async fn => { for (let i = 0; i < 100 && !fn(); i++) await new Promise(r => setTimeout(r, 20)); return fn(); };
  assert.ok(await until(() => s.app.control.bySlug('demo')), 'the demo workspace is made at start');
  assert.match(s.app.control.slugProblem('demo'), /reserved/, 'nobody can sign up for the demo address');

  const site = s.client('cabover.test');
  let r = await site.get('/demo');
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, 'https://demo.cabover.test/api/demo');
  assert.match((await site.get('/')).text, /href="\/demo">Try the live demo/);

  const v = s.client('demo.cabover.test');
  r = await v.get('/api/session');
  assert.equal(r.json.user, null);
  assert.equal(r.json.demo.signup, 'https://cabover.test/signup');
  r = await v.get('/api/demo');
  assert.equal(r.status, 302); assert.equal(r.headers.location, '/');
  r = await v.get('/api/session');
  assert.equal(r.json.user.role, 'viewer');
  const year = new Date().getUTCFullYear();
  r = await v.get(`/api/collection?p=years/${year}/trips`);
  assert.equal(r.status, 200); assert.ok(r.json.length > 0, 'sample trips are there');

  // Nothing can be changed, downloaded or taken over.
  assert.equal((await v.put(`/api/doc?p=years/${year}/trips/x`, { trip: 'NOPE' })).status, 403);
  assert.equal((await v.del(`/api/doc?p=years/${year}/trips/d0t0`)).status, 403);
  assert.equal((await v.post('/api/password', { current: 'x', next: 'a long new password' })).status, 403);
  assert.equal((await v.post('/api/security/totp/start')).status, 403);
  assert.equal((await v.post('/api/login', { username: 'demo', password: 'x' })).status, 403);
  assert.equal((await v.get('/api/export/data')).status, 403);
  assert.equal((await v.post('/api/logout')).status, 200, 'leaving still works');

});
