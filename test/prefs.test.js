'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');

test('features, categories and Home cards', async () => {
  const { store } = await import('../public/js/store.mjs');
  const P = await import('../public/js/prefs.mjs');
  // Defaults: everything on except trainer & students until there's student data.
  assert.equal(P.on('reefer'), true); assert.equal(P.on('students'), false);
  assert.ok(!P.catList().includes('Students'));
  store.data.studentpay = [{ id: 'a' }];
  assert.equal(P.on('students'), true); assert.ok(P.catList().includes('Students'));
  store.prefs.features = { students: false, reefer: false, perDiem: false, prime: false };
  assert.equal(P.on('students'), false);
  assert.deepEqual(Object.keys(P.fuelTypes()), ['diesel', 'def']);
  assert.ok(!P.groups().includes('Prime fees & services'));
  store.settings = { rate: 80, pct: 80 };
  assert.equal(P.taxSettings().rate, 0, 'per diem off');
  // Categories: renamed (label only), hidden, custom; Other last; a hidden one stays for an entry using it.
  store.prefs.categories = { renamed: { Lumper: 'Unloading' }, hidden: ['Washout'], custom: ['Truck wash'] };
  const list = P.catList();
  assert.equal(P.catLabel('Lumper'), 'Unloading'); assert.equal(P.catLabel(''), 'Other');
  assert.ok(list.includes('Lumper') && !list.includes('Washout') && list.includes('Truck wash'));
  assert.equal(list.at(-1), 'Other');
  assert.ok(P.catList('Washout').includes('Washout'));
  store.prefs.home = { hidden: ['chart'] };
  assert.equal(P.homeShows('chart'), false); assert.equal(P.homeShows('kpis'), true);
});

test('only owners and admins change how the business runs', async t => {
  const s = await start({ CABOVER_NO_SCHEDULE: '1' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { username: 'jerry', password: 'long enough password', displayName: 'Jerry', code: s.app.setupCodes.default });
  await web.post('/api/users', { username: 'sam', displayName: 'Sam', role: 'member', password: 'sam has a password' });
  const sam = s.client(); await sam.post('/api/login', { username: 'sam', password: 'sam has a password' });
  for (const p of ['meta/features', 'meta/categories', 'meta/home', 'meta/menu', 'meta/reports', 'meta/breakeven']) {
    assert.equal((await sam.put(`/api/doc?p=${p}`, { x: 1 })).status, 403, p);
    assert.equal((await web.put(`/api/doc?p=${p}`, { x: 1 })).status, 200, p);
    assert.equal((await sam.get(`/api/doc?p=${p}`)).json.data.x, 1, 'members can read them');
  }
  assert.equal((await sam.put('/api/doc?p=meta/company', { name: 'x' })).status, 200, 'other records unchanged');
  assert.equal((await sam.put('/api/doc?p=meta/carriers', { list: {} })).status, 200, 'members import statements, so they teach it lines');
});
