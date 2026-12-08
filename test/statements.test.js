'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// Text lines as pdf.js gives them for a Prime settlement statement (amounts made up).
const PRIME = [
  'PRIME INC. SETTLEMENT STATEMENT', 'SETTLEMENTS DATE: 26/03/06', 'REVENUE SECTION',
  'RV 1234567 0302 TRIP REVENUE 912 2,450.00', 'SPRINGFIELD MO E DALLAS TX', 'FS 1234567 0302 FUEL SURCHARGE 410.25',
  'DT 0304 DETENTION 75.00', 'TOTAL REVENUE 2,935.25',
  'DEDUCTIONS SECTION',
  'NP 0306 TRUCK PAYMENT 0.00 850.00', 'OW 0306 OCCUPATIONAL ACCIDENT 0.00 42.10', 'MG 0306 MILEAGE CHARGE 0.00 91.20',
  'UF 0303 FUEL PURCHASE 0.00 600.00', 'UD 0303 FUEL DISCOUNT 0.00 35.40-', 'ZQ 0306 NEW THING PRIME ADDED 0.00 12.00',
  'TOTAL DEDUCTIONS FROM TRUCK 1,559.90',
  'REIMBURSEMENT SECTION', 'PC 0000000 00 1 0305 PETTY CASH REIM A896934 .00 59.25', 'TOTAL REIMBURSED: 59.25',
  'ACCOUNTS', 'SETTLEMENT .00 79.74 EXCESS MILE/TIRE AMOUNT: 79.74- *',
];

test('Prime: date, fixed costs, fuel discount, trips, totals check, unknown codes', async () => {
  const S = await import('../public/js/statements.mjs');
  assert.equal(S.looksPrime(PRIME), true);
  const r = S.parsePrime(PRIME, 'statement.pdf');
  assert.equal(r.date, '2026-03-06');
  const fx = Object.fromEntries(r.fixed.map(i => [i.name, i.amt]));
  assert.equal(fx['Truck payment'], 850); assert.equal(fx['Occupational accident insurance'], 42.1); assert.equal(fx['Mileage charge'], 91.2);
  assert.ok(!('Fuel purchase' in fx), 'fuel is in your own log, skipped');
  assert.equal(r.fuelDiscount, 35.4);
  assert.deepEqual(r.credits.find(c => c.name === 'Detention'), { name: 'Detention', amt: 75 });
  const t = r.trips['1234567'];
  assert.equal(t.lineHaul, 2450); assert.equal(t.fsc, 410.25); assert.equal(t.miles, 912);
  assert.deepEqual(S.routeParts(t.route), { pickup: 'SPRINGFIELD MO', delivery: 'DALLAS TX' });
  assert.deepEqual(r.unknown.map(u => u.key), ['ded:ZQ']);
  assert.ok(r.check.length === 3 && r.check.every(c => c.ok), JSON.stringify(r.check));
  assert.equal(r.credits.find(c => c.name === 'Petty cash reimbursed')?.amt, 59.25);
  assert.equal(fx['Tire fund (excess mile/tire)'], 79.74);
  // Once you've said what ZQ is, it's handled without asking.
  const again = S.parsePrime(PRIME, 'x.pdf', { 'ded:ZQ': { as: 'fixed', group: 'Prime fees & services' } });
  assert.equal(again.unknown.length, 0);
  assert.equal(again.fixed.find(i => i.name === 'NEW THING PRIME ADDED').group, 'Prime fees & services');
  // Totals that don't add up are flagged.
  const off = S.parsePrime(PRIME.map(l => l.replace('TOTAL REVENUE 2,935.25', 'TOTAL REVENUE 2,999.25')), 'x.pdf');
  assert.equal(off.check.find(c => c.name === 'Revenue').ok, false);
});

// Another carrier's statement, laid out its own way, with a year-to-date column.
const OTHER = [
  'ACME LOGISTICS DRIVER SETTLEMENT', 'Pay Period Ending: 03/13/2026', 'Description Current YTD',
  'Load 884512 Linehaul 2,100.00 18,400.00', 'Load 884512 Fuel Surcharge 320.50 2,900.00', 'Truck Lease Payment (1.00) 900.00 8,100.00',
  'Insurance - Bobtail 38.00 342.00', 'ELD Fee 15.00 135.00', 'Fuel Advance 400.00 3,200.00', 'Net Pay 1,067.50 9,523.00',
];

test('any carrier: lines with amounts, the right column, remembered choices', async () => {
  const S = await import('../public/js/statements.mjs');
  assert.equal(S.looksPrime(OTHER), false);
  const r = S.parseGeneric(OTHER, 'acme.pdf');
  assert.equal(r.date, '2026-03-13');
  assert.equal(r.amountCol, 'beforeLast', 'a YTD column: the amount before it');
  const by = Object.fromEntries(r.lines.map(l => [l.label, l]));
  assert.equal(by['LOAD LINEHAUL'].amount, 2100); assert.equal(by['LOAD LINEHAUL'].ref, '884512');
  assert.equal(by['TRUCK LEASE PAYMENT'].amount, 900);
  assert.equal(by['NET PAY'].as, 'skip', 'totals skipped by default');
  assert.equal(by['ELD FEE'].as, '', 'unknown until you say');
  // Say what they are, import, and next week fills itself in.
  for (const l of r.lines) l.as = { 'LOAD LINEHAUL': 'trip', 'LOAD FUEL SURCHARGE': 'trip', 'TRUCK LEASE PAYMENT': 'fixed', 'INSURANCE BOBTAIL': 'fixed', 'ELD FEE': 'fixed', 'FUEL ADVANCE': 'skip', 'NET PAY': 'skip' }[l.label] || 'skip';
  by['INSURANCE BOBTAIL'].group = 'Insurance';
  const res = S.genericResult(r, 'acme');
  assert.deepEqual(res.trips, [{ trip: '884512', lineHaul: 2100, fsc: 320.5, other: 0, route: 'Load 884512 Linehaul' }]);
  assert.equal(res.items.length, 3);
  assert.equal(res.items.find(i => /Insurance/.test(i.name)).group, 'Insurance');
  const next = S.parseGeneric(OTHER.map(l => l.replace('884512', '884999').replace('03/13/2026', '03/20/2026')), 'acme2.pdf', { rules: res.rules, amountCol: 'beforeLast' });
  assert.ok(next.lines.every(l => l.known), 'every line remembered, even with a new load number');
  assert.equal(next.date, '2026-03-20');
  assert.equal(next.lines.find(l => l.label === 'INSURANCE BOBTAIL').group, 'Insurance');
});
