'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize, validateCosts, monthlyCost, moneyView, lastMonths } = require('../src/money');
const { createStripe } = require('../src/stripe');

const at = (y, m, d) => Math.floor(Date.UTC(y, m - 1, d, 12) / 1000);

test('Stripe balance transactions add up by month: paid, refunds, every fee, what landed; payouts skipped', () => {
  const s = summarize([
    { type: 'charge', amount: 1500, fee: 74, net: 1426, currency: 'usd', created: at(2026, 11, 3) },
    { type: 'charge', amount: 1500, fee: 74, net: 1426, currency: 'usd', created: at(2026, 11, 9) },
    { type: 'stripe_fee', amount: -21, fee: 0, net: -21, currency: 'usd', created: at(2026, 11, 10) },
    { type: 'refund', amount: -1500, fee: 0, net: -1500, currency: 'usd', created: at(2026, 11, 12) },
    { type: 'payout', amount: -1000, fee: 0, net: -1000, currency: 'usd', created: at(2026, 11, 15) },
    { type: 'charge', amount: 1200, fee: 60, net: 1140, currency: 'cad', created: at(2026, 11, 16) },
    { type: 'charge', amount: 1500, fee: 74, net: 1426, currency: 'usd', created: at(2026, 12, 1) },
  ], 'UTC');
  assert.deepEqual(s.months['2026-11'], { paid: 30, refunds: -15, fees: 1.69, net: 13.31, payments: 2 });
  assert.equal(s.months['2026-12'].paid, 15);
  assert.deepEqual(s.otherCurrencies, ['cad']);
  // The time zone decides the month: 9 pm in Chicago on Nov 30 is Dec 1 in UTC.
  const late = Math.floor(Date.UTC(2026, 11, 1, 3) / 1000);
  assert.ok(summarize([{ type: 'charge', amount: 100, fee: 0, net: 100, currency: 'usd', created: late }], 'America/Chicago').months['2026-11']);
});

test('running costs: monthly and yearly, checked, and profit takes them off', () => {
  const costs = validateCosts([{ name: ' Server ', amount: '4.54', every: 'month' }, { name: 'Domain', amount: 36, every: 'year' }]);
  assert.deepEqual(costs[0], { name: 'Server', amount: 4.54, every: 'month' });
  assert.equal(monthlyCost(costs), 7.54);
  assert.throws(() => validateCosts([{ name: '', amount: 1 }]), /name/);
  assert.throws(() => validateCosts([{ name: 'x', amount: -1 }]), /amount/);
  assert.throws(() => validateCosts('nope'), /list/);
  const now = Date.UTC(2026, 11, 7);
  const v = moneyView({ summary: { months: { '2026-12': { paid: 30, refunds: 0, fees: 2, net: 28, payments: 2 }, '2026-11': { paid: 60, refunds: 0, fees: 4, net: 56, payments: 4 } } }, costs, paying: 5, price: 15, now, tz: 'UTC' });
  assert.equal(v.months.length, 13);
  assert.equal(v.thisMonth.month, '2026-12'); assert.equal(v.thisMonth.profit, 20.46);
  assert.equal(v.lastMonth.profit, 48.46);
  assert.equal(Math.round(v.year.costs * 100) / 100, 90.48);
  assert.equal(v.typical.gross, 75); assert.equal(v.typical.fees, 5); assert.ok(v.typical.feeRateFromStripe);
  // No Stripe history: Stripe's usual price is assumed.
  const none = moneyView({ summary: null, costs: [], paying: 2, price: 15, now, tz: 'UTC' });
  assert.equal(none.typical.fees, 1.68); assert.equal(none.typical.feeRateFromStripe, false);
  assert.deepEqual(lastMonths(3, Date.UTC(2026, 0, 15)), ['2026-01', '2025-12', '2025-11']);
});

test('the Stripe client pages through balance transactions, read-only', async () => {
  const seen = [];
  const all = Array.from({ length: 230 }, (_, i) => ({ id: 'txn_' + i, type: 'charge', amount: 1500, fee: 74, net: 1426, currency: 'usd', created: 1000 + i }));
  const fetchImpl = async (url, opts) => {
    const u = new URL(url); seen.push({ method: opts?.method || 'GET', path: u.pathname, after: u.searchParams.get('starting_after') });
    const after = u.searchParams.get('starting_after'), from = after ? all.findIndex(t => t.id === after) + 1 : 0;
    const data = all.slice(from, from + 100);
    return { ok: true, json: async () => ({ data, has_more: from + 100 < all.length }) };
  };
  const got = await createStripe({ secretKey: 'sk_test', apiBase: 'https://stripe.test', fetchImpl }).balanceTransactions({ from: 0, to: 99999 });
  assert.equal(got.length, 230);
  assert.deepEqual(seen.map(s => s.after), [null, 'txn_99', 'txn_199']);
  assert.ok(seen.every(s => s.method === 'GET' && s.path === '/v1/balance_transactions'));
});
