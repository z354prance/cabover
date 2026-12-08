'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

// Text lines as pdf.js gives them (all names, numbers and amounts made up).
const RATECON = [
  'Landstar - ABC Customer Rate Confirmation Agreement',
  'FREIGHT BILL NUMBER: 1234567', 'Load Number: 9988776', 'Date: 03/02/2026',
  'Agency Information', 'Name: ABC Logistics',
  'Billing Information', 'Company: Acme Foods',
  'Load Origin Load Destination',
  'City, State ZIP: SPRINGDALE, AR 72762 City, State ZIP: DALLAS, TX 75201',
  'Pickup Date/Time: 03/03/2026 08:00',
  'Total Miles: 412',
  'Rate Summary', 'Invoice Line Haul Invoice Accessorial Total Revenue', '$1,800.00 $260.00 $2,060.00',
  'Accessorials', 'Description Amount', 'Fuel Surcharge $210.00', 'Detention $50.00', 'Total: $260.00',
  'Equipment', 'Trailer Type', 'VAN 53',
];
const DETAIL = [
  'BCO Load Detail', 'Freight Bill # 7654321', 'Posting Code: XYZ', 'Load # 5550001', 'Agency Name: XYZ Agency',
  'Equipment VAN, 53 ft', 'Total Distance: 980',
  'Stop # 1', 'Company Big Shipper', 'City ST Zip Joplin MO 64801', 'Appointment 04/10/2026 07:00',
  'Stop # 2', 'Company Receiver', 'City ST Zip Denver CO 80202', 'Appointment 04/11/2026 15:00',
  'Total Line Haul $2,500.00',
  'Fuel Surcharge $0.45 980 $441.00',
  'Total Customer Charges $2,941.00',
];
const BROKER = [
  'Speedy Brokerage Rate Confirmation', 'Load # SB-44120', 'Ship Date: 5/1/26',
  'Shipper:', 'Widget Co', 'Tulsa, OK 74103', 'Consignee:', 'Parts Inc', 'Memphis, TN 38103',
  'Miles: 401', 'Line Haul $1,200.00', 'Fuel Surcharge $150.00', 'Total Carrier Pay $1,400.00',
];

test('Landstar rate confirmation reads into a share-of-line-haul trip', async () => {
  const L = await import('../public/js/loads.mjs');
  const R = L.readPaper(RATECON);
  assert.equal(R.reader, 'landstar-ratecon');
  assert.equal(R.trip, '1234567');
  assert.equal(R.load, '9988776');
  assert.equal(R.agent, 'ABC');
  assert.equal(R.customer, 'Acme Foods');
  assert.equal(R.pickup, 'Springdale, AR');
  assert.equal(R.delivery, 'Dallas, TX');
  assert.equal(R.date, '2026-03-03');
  assert.equal(R.miles, 412);
  assert.equal(R.gross, 1800);
  assert.equal(R.fsc, 210);
  assert.equal(R.acc, 50);
  assert.deepEqual(R.warnings, []);
  const t = L.toTrip(R, 72);
  assert.equal(t.trip, 'ABC1234567');
  assert.equal(t.gross, 1800);
  assert.equal(t.pct, 72);
  assert.equal(t.lineHaul, 1296);
  assert.equal(t.revenue, 1296 + 210 + 50);
  assert.equal(t.trailer, 'VAN');
  // Only what's on the paper: miles are dispatched miles, and no % is assumed.
  assert.equal(t.dispatch, 412);
  assert.equal(t.actual, null);
  const noPct = L.toTrip(R, null, true);
  assert.equal(noPct.gross, 1800);
  assert.equal(noPct.pct, null);
  assert.equal(noPct.lineHaul, null);
  assert.equal(noPct.revenue, null);
  // Keeping the whole line haul: no share fields.
  const whole = L.toTrip(R, 100);
  assert.equal(whole.lineHaul, 1800);
  assert.equal(whole.gross, undefined);
});

test('Landstar BCO Load Detail works out fuel surcharge from rate × miles', async () => {
  const L = await import('../public/js/loads.mjs');
  const R = L.readPaper(DETAIL);
  assert.equal(R.reader, 'landstar-detail');
  assert.equal(R.trip, '7654321');
  assert.equal(R.code, 'XYZ');
  assert.equal(R.pickup, 'Joplin, MO');
  assert.equal(R.delivery, 'Denver, CO');
  assert.equal(R.date, '2026-04-10');
  assert.equal(R.customer, 'Big Shipper');
  assert.equal(R.gross, 2500);
  assert.equal(R.fsc, 441);
  assert.equal(R.miles, 980);
  assert.equal(L.toTrip(R, 75).trip, 'XYZ7654321');
});

test('any rate confirmation: the general reader finds the usual labels, and duplicates are spotted', async () => {
  const L = await import('../public/js/loads.mjs');
  const R = L.readPaper(BROKER);
  assert.equal(R.reader, 'general');
  assert.equal(R.trip, 'SB-44120');
  assert.equal(R.gross, 1200);
  assert.equal(R.fsc, 150);
  assert.equal(R.acc, 50);
  assert.equal(R.pickup, 'Tulsa, OK');
  assert.equal(R.delivery, 'Memphis, TN');
  assert.equal(R.date, '2026-05-01');
  assert.equal(R.miles, 401);
  assert.ok(R.warnings[0].includes('isn’t a format'));
  assert.ok(L.readPaper([]).warnings[0].includes('no readable text'));
  const LS = L.readPaper(RATECON);
  assert.equal(L.findDup(LS, [{ trip: 'ABC1234567' }])?.trip, 'ABC1234567');
  assert.equal(L.findDup(LS, [{ trip: '1234560' }]), null);
});
