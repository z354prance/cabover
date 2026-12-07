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

test('week summary, load check and service due', async () => {
  const C = await load();
  assert.deepEqual(C.weekOf('2026-12-07'), { from: '2026-12-07', to: '2026-12-13' }, 'a Monday starts its own week');
  assert.deepEqual(C.weekOf('2026-12-06'), { from: '2026-11-30', to: '2026-12-06' }, 'Sunday ends the week');
  const W = {
    trips: [{ trip: 'A', date: '2026-12-08', revenue: 2000, actual: 1000 }, { trip: 'B', date: '2026-12-09', revenue: 900, actual: 400 },
      { trip: 'C', date: '2026-12-02', revenue: 1500, actual: 800 }],
    fuel: [{ date: '2026-12-08', type: 'diesel', trip: 'A', gal: 150, cost: 600, miles: 1000, odo: 401000 }],
    expenses: [{ date: '2026-12-09', cost: 100, trip: 'B' }], fixed: [], studentpay: [], receipts: [],
  };
  const w = C.weekSummary(W, '2026-12-10');
  assert.equal(w.loads, 2); assert.equal(w.now.rev, 2900); assert.equal(w.before.rev, 1500);
  assert.equal(w.best.t.trip, 'B', 'B pays $2.25/mi before costs against A’s $2.00');
  assert.equal(w.settled, false);

  const r = { mpg: 6.5, price: 3.9, running: 0.12, fixed: 0.55 };
  const L = C.loadCheck({ pay: 2600, loaded: 1100, deadhead: 100, extra: 75 }, r);
  close(L.miles, 1200, 'miles'); close(L.fuel, 1200 / 6.5 * 3.9, 'fuel'); close(L.running, 144, 'running'); close(L.fixed, 660, 'fixed');
  close(L.kept, 2600 - 720 - 144 - 660 - 75, 'kept'); close(L.perLoaded, 2600 / 1100, 'per loaded mile');
  close(L.breakEvenPay, 720 + 144 + 660 + 75, 'lowest pay that breaks even');
  assert.equal(C.loadCheck({ pay: 0, loaded: 0 }, r).perMile, null);

  const rates = C.costRates(W);
  close(rates.price, 4, 'diesel price after discounts'); assert.equal(rates.mpg, 6.7);

  assert.equal(C.lastOdometer(W), 401000);
  const oil = { everyMiles: 25000, lastOdo: 380000, everyMonths: 6, lastDate: '2026-09-01' };
  let s = C.serviceDue(oil, 401000, '2026-12-10');
  assert.equal(s.miles, 4000); assert.equal(s.state, 'ok');
  s = C.serviceDue(oil, 404500, '2026-12-10'); assert.equal(s.state, 'soon', 'within 10% of the interval');
  s = C.serviceDue({ ...oil, lastDate: '2026-05-01' }, 401000, '2026-12-10'); assert.equal(s.state, 'over', 'six months passed');
  assert.equal(C.serviceDue({ name: 'x' }, 401000, '2026-12-10').state, 'unknown');
});
