'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const load = () => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'calc.mjs')).href);
const close = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.01, `${msg}: ${a} vs ${b}`);

const D = {
  trips: [
    { trip: '48213', date: '2026-12-01', revenue: 1240, actual: 362 },
    { trip: '48102', date: '2026-11-25', lineHaul: 900, fsc: 110, actual: 720 },
  ],
  fuel: [
    { id: 'a', date: '2026-11-20', type: 'diesel', gal: 100, cost: 350, odo: 480000, miles: 0, partial: false, trip: '48102' },
    { id: 'b', date: '2026-11-26', type: 'diesel', gal: 140, cost: 501, odo: 481000, miles: 1000, trip: '48102' },
    { id: 'c', date: '2026-12-02', type: 'diesel', gal: 150, cost: 462, odo: 482050, miles: 1050, partial: true, trip: '48213' },
    { id: 'd', date: '2026-12-02', type: 'def', gal: 5, cost: 20, trip: '48213' },
  ],
  expenses: [
    { date: '2026-12-01', cat: 'Lumper', cost: 85, trip: '48213' },
    { date: '2026-11-25', cat: 'Tolls', cost: 233, trip: '48102' },
  ],
  fixed: [{ date: '2026-11-29', items: [{ name: 'Truck payment', amt: 900 }, { name: 'Insurance', amt: 300 }], fuelDiscount: 40, credits: [{ name: 'Bonus', amt: 100 }] }],
  studentpay: [],
};

test('trip pay, kept and rate', async () => {
  const c = await load();
  const idx = c.byTrip(D);
  const a = c.tripCalc(D.trips[0], idx);
  assert.deepEqual([a.pay, a.fuel, a.exp, a.kept], [1240, 482, 85, 673]);
  close(a.rpm, 1240 / 362, 'rate');
  const b = c.tripCalc(D.trips[1], idx);
  assert.equal(b.pay, 1010, 'pay from line haul + fuel surcharge when there is no total');
  assert.equal(b.kept, 1010 - 851 - 233);
});

test('year totals, mpg, break-even and monthly', async () => {
  const c = await load();
  const T = c.totals(D);
  assert.equal(T.rev, 1240 + 1010 + 100);
  assert.equal(T.fuel, 350 + 501 + 462 + 20 - 40);
  assert.equal(T.fixed, 1200);
  assert.equal(T.net, T.rev - T.fuel - T.exp - T.fixed);
  close(T.mpg, 1000 / 140, 'only full fills with miles count for mpg');
  close(T.breakEven, T.costs / 1082, 'break-even');
  const m = c.monthly(D);
  close(m.reduce((a, x) => a + x.net, 0), T.net, 'months add up to the year');
});

test('miles since last full fill come from odometers', async () => {
  const c = await load();
  assert.equal(c.milesSinceLastFill(D.fuel, 482900, '2026-12-05'), 1900, 'the partial fill at 482,050 is skipped');
  assert.equal(c.milesSinceLastFill(D.fuel, 479000), null);
  assert.equal(c.milesSinceLastFill(D.fuel, ''), null);
});

test('taxes: per diem, self-employment tax, quarters', async () => {
  const c = await load();
  const t = c.taxes(D, '2026', { days: 10 });
  assert.equal(t.perDiem, 10 * 80 * 0.8);
  close(t.profit, c.totals(D).net - 640, 'profit after per diem');
  close(t.se, Math.max(0, t.profit * 0.9235 * 0.153), 'self-employment tax (none on a loss)');
  const big = c.taxes({ ...D, trips: [...D.trips, { date: '2026-06-01', revenue: 50000 }] }, '2026', { days: 10 });
  close(big.se, big.profit * 0.9235 * 0.153, 'self-employment tax');
  close(big.aside, big.profit * 0.25, 'set-aside');
  close(t.quarters.reduce((a, q) => a + q.profit, 0), t.profit, 'quarters add up to the year');
  assert.equal(t.quarters[3].due, '2027-01-15');
  assert.equal(c.nextPayment(t, '2026-12-06').q, 4);
  assert.ok(c.estDays(D) >= 4);
});
