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
  assert.ok(rev / miles > 1.8 && rev / miles < 2.4, 'about $2 a mile with fuel surcharge');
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

test('the demo shows every feature: students each year, reefer, partial fills, receipts with pictures', () => {
  const { demoReceipts } = require('../src/demo');
  const now = new Date(Date.UTC(2026, 11, 7, 15));
  const rows = [...sampleYear(2024, new Date(Date.UTC(2024, 11, 31)), 2), ...sampleYear(2025, new Date(Date.UTC(2025, 11, 31)), 1), ...sampleYear(2026, now)];
  for (const y of ['2024', '2025', '2026']) {
    assert.ok(rows.some(([p]) => p.startsWith(`years/${y}/students/`)), `a student in ${y}`);
    assert.ok(rows.some(([p]) => p.startsWith(`years/${y}/studentpay/`)), `student pay in ${y}`);
  }
  const fuel = rows.filter(([p]) => p.includes('/fuel/')).map(([, d]) => d);
  assert.ok(fuel.some(f => f.type === 'reefer') && fuel.some(f => f.type === 'def') && fuel.some(f => f.partial));
  assert.ok(rows.some(([p, d]) => p.includes('/expenses/') && d.student), 'expenses tagged to a student');
  assert.ok(rows.some(([p, d]) => p.includes('/trips/') && d.dispatch && d.deadhead));
  const [files, docs] = demoReceipts(rows, 2026, now);
  assert.ok(files.length >= 15);
  for (const [id, bytes, meta] of files) { assert.match(id, /^[a-f0-9]{24}$/); assert.equal(bytes.subarray(1, 4).toString(), 'PNG'); assert.equal(meta.type, 'image/png'); }
  const ids = new Set(rows.map(([p]) => p.split('/')[3]));
  const linked = docs.filter(([, d]) => d.expense), loose = docs.filter(([, d]) => !d.expense);
  assert.ok(linked.every(([, d]) => ids.has(d.expense)), 'attached receipts point at real entries');
  assert.equal(loose.length, 2, 'two receipts waiting to be sorted');
});
