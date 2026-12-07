'use strict';
// The business's own money, for the admin dashboard: what customers paid (from Stripe's balance transactions),
// Stripe's fees, refunds, and the running costs the operator types in. Profit = what landed − running costs.

// Stripe balance transaction types. Payouts and transfers only move money that's already counted, so they're skipped.
const PAID = new Set(['charge', 'payment']);
const FEE_ONLY = new Set(['stripe_fee', 'tax_fee', 'stripe_fx_fee', 'climate_order_purchase']);
const SKIP = new Set(['payout', 'payout_cancel', 'payout_failure', 'payout_minimum_balance_hold', 'payout_minimum_balance_release',
  'transfer', 'transfer_cancel', 'transfer_failure', 'transfer_refund', 'topup', 'topup_reversal', 'reserve_transaction', 'reserved_funds', 'connect_collection_transfer']);

/** 'YYYY-MM' for a time (seconds since 1970) in a time zone. */
function monthKey(sec, tz = 'UTC') {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(new Date(sec * 1000));
  return `${parts.find(p => p.type === 'year').value}-${parts.find(p => p.type === 'month').value}`;
}
/** The last `n` month keys, newest first, ending with this month. */
function lastMonths(n, now = Date.now(), tz = 'UTC') {
  const [y, m] = monthKey(Math.floor(now / 1000), tz).split('-').map(Number);
  return Array.from({ length: n }, (_, i) => { const d = new Date(Date.UTC(y, m - 1 - i, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; });
}

/** Adds Stripe balance transactions up by month (dollars). Other currencies are counted apart, not mixed in. */
function summarize(txns, tz = 'UTC') {
  const months = {}, other = new Set();
  for (const t of txns) {
    if (SKIP.has(t.type)) continue;
    if (t.currency && t.currency !== 'usd') { other.add(t.currency); continue; }
    const k = monthKey(t.created, tz);
    const m = months[k] || (months[k] = { paid: 0, refunds: 0, fees: 0, net: 0, payments: 0 });
    const amt = (t.amount || 0) / 100, fee = (t.fee || 0) / 100;
    if (FEE_ONLY.has(t.type)) m.fees += -amt + fee;
    else if (PAID.has(t.type)) { m.paid += amt; m.fees += fee; m.payments++; }
    else { m.refunds += amt; m.fees += fee; } // refunds, disputes and adjustments (negative when money went back)
    m.net += (t.net ?? (t.amount - (t.fee || 0))) / 100;
  }
  for (const m of Object.values(months)) for (const k of ['paid', 'refunds', 'fees', 'net']) m[k] = Math.round(m[k] * 100) / 100;
  return { months, otherCurrencies: [...other] };
}

/** Running costs as typed: [{name, amount, every: 'month'|'year'}]. Throws on anything odd. */
function validateCosts(list) {
  if (!Array.isArray(list)) throw bad('Send the running costs as a list.');
  if (list.length > 50) throw bad('That’s more than 50 running costs.');
  return list.map(c => {
    const name = String(c?.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
    const amount = Math.round(Number(c?.amount) * 100) / 100;
    const every = c?.every === 'year' ? 'year' : 'month';
    if (!name) throw bad('Give each running cost a name.');
    if (!(amount >= 0) || amount > 1e6) throw bad(`Check the amount for ${name}.`);
    return { name, amount, every };
  });
}
/** What the running costs come to in a month (yearly ones spread over twelve). */
const monthlyCost = list => Math.round(list.reduce((a, c) => a + (c.every === 'year' ? c.amount / 12 : c.amount), 0) * 100) / 100;

/**
 * The money view: each of the last 13 months (paid, fees, refunds, landed, running costs, profit), this month,
 * last month, the last 12 full months, and a typical month at today's paying customers.
 */
function moneyView({ summary, costs, paying, price, now = Date.now(), tz = 'UTC' }) {
  const monthly = monthlyCost(costs);
  const keys = lastMonths(13, now, tz);
  const rows = keys.map(k => {
    const m = summary?.months[k] || { paid: 0, refunds: 0, fees: 0, net: 0, payments: 0 };
    return { month: k, ...m, costs: monthly, profit: Math.round((m.net - monthly) * 100) / 100 };
  });
  const sum = list => list.reduce((a, r) => ({ paid: a.paid + r.paid, refunds: a.refunds + r.refunds, fees: a.fees + r.fees, net: a.net + r.net, costs: a.costs + r.costs, profit: a.profit + r.profit }),
    { paid: 0, refunds: 0, fees: 0, net: 0, costs: 0, profit: 0 });
  const year = sum(rows.slice(1, 13));
  // A typical month at today's customers: their payments, less fees at the rate Stripe has actually charged
  // (or its usual US card price plus Billing when there's no history yet), less running costs.
  const feeRate = year.paid > 0 ? year.fees / year.paid : null;
  const gross = paying * (price || 0);
  const fees = feeRate != null ? gross * feeRate : paying * ((price || 0) * 0.036 + 0.3);
  return {
    months: rows, thisMonth: rows[0], lastMonth: rows[1], year, monthlyCosts: monthly,
    typical: price ? { paying, price, gross, fees: Math.round(fees * 100) / 100, costs: monthly, profit: Math.round((gross - fees - monthly) * 100) / 100, feeRateFromStripe: feeRate != null } : null,
  };
}

function bad(message) { return Object.assign(new Error(message), { status: 400, expose: true }); }

module.exports = { summarize, validateCosts, monthlyCost, moneyView, monthKey, lastMonths };
