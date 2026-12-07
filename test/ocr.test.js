'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('receipt text: total, date, gallons, price, where', async () => {
  const { parseReceipt } = await import('../public/js/ocr.mjs');
  const fuel = parseReceipt([
    "LOVE'S TRAVEL STOP", '#412', '3150 S RANGE LINE RD', 'Joplin, MO 64804', '03/06/2026 14:22', 'PUMP # 12 DIESEL',
    'GALLONS 142.610', 'PRICE/GAL $3.459', 'FUEL SALE $493.29', 'SUBTOTAL 493.29', 'TAX 0.00', 'TOTAL $493.29', 'CHANGE 0.00',
  ], '2026-03-10');
  assert.equal(fuel.total, 493.29); assert.equal(fuel.date, '2026-03-06');
  assert.equal(fuel.gallons, 142.61); assert.equal(fuel.ppg, 3.459);
  assert.equal(fuel.where, 'Joplin, MO'); assert.equal(fuel.fuel, true); assert.equal(fuel.vendor, "Love's Travel Stop");
  const lumper = parseReceipt(['CAPSTONE LOGISTICS', 'Dallas TX 75212', 'Date: 3/9/26', 'Unload fee 185.00', 'Service charge 10.00', 'Amount Due', '$195.00'], '2026-03-10');
  assert.equal(lumper.total, 195); assert.equal(lumper.date, '2026-03-09'); assert.equal(lumper.fuel, false); assert.equal(lumper.where, 'Dallas, TX');
  const future = parseReceipt(['TOTAL 12.00', '12/31/2030'], '2026-03-10');
  assert.equal(future.date, undefined, 'a future date is ignored');
  assert.equal(parseReceipt(['DEF 2.5 GAL 15.99', 'TOTAL 15.99'], '2026-03-10').fuelType, 'def');
});
