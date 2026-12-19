'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

test('IFTA quarter calculation: fleet MPG, tax-paid diesel, surcharges, credits, and non-diesel exclusion', async () => {
  const { calcIftaQuarter, parseState, quarterOf, IFTA_RATES } = await import('../public/js/ifta.mjs');

  assert.equal(parseState('Pilot, Joplin, MO'), 'MO');
  assert.equal(parseState('Love’s, Amarillo, tx '), 'TX');
  assert.equal(parseState('Unknown truck stop'), null);
  assert.equal(quarterOf('2026-01-15'), 1);
  assert.equal(quarterOf('2026-06-30'), 2);
  assert.equal(quarterOf('2026-09-01'), 3);
  assert.equal(quarterOf('2026-12-19'), 4);

  const data = {
    fuel: [
      { date: '2026-01-10', type: 'diesel', loc: 'Pilot, Joplin, MO', gal: 120, cost: 420 },
      { date: '2026-02-14', type: 'diesel', loc: 'TA, Effingham, IL', gal: 80, cost: 310 },
      // Reefer and DEF must be excluded from IFTA highway diesel!
      { date: '2026-02-15', type: 'reefer', loc: 'TA, Effingham, IL', gal: 40, cost: 140 },
      { date: '2026-02-16', type: 'def', loc: 'TA, Effingham, IL', gal: 10, cost: 35 },
      // Q2 fill-up must be excluded from Q1!
      { date: '2026-04-02', type: 'diesel', loc: 'Love’s, Dallas, TX', gal: 100, cost: 340 },
    ],
    trips: [
      // Per-trip state miles in Q1
      { date: '2026-01-12', actual: 900, stateMiles: { MO: 500, IL: 400 } },
      { date: '2026-02-20', actual: 600, stateMiles: { KY: 300, OR: 300 } },
    ],
  };

  // Total Q1 miles = 1500, total Q1 diesel = 200 gal -> Fleet MPG = 7.50
  const q1 = calcIftaQuarter(data, '2026', 1, {});
  assert.equal(q1.totalMiles, 1500);
  assert.equal(q1.totalGal, 200);
  assert.equal(q1.fleetMpg, 7.5);
  assert.equal(q1.due, '2026-04-30');
  assert.equal(q1.unknownFills, 0);

  const by = Object.fromEntries(q1.rows.map(r => [r.state, r]));
  // MO: 500 / 7.5 = 66.6667 taxable - 120 paid = -53.3333 net -> credit at MO rate
  assert.equal(by.MO.source, 'trips');
  assert.ok(Math.abs(by.MO.taxableGal - 500 / 7.5) < 1e-6);
  assert.equal(by.MO.taxPaidGal, 120);
  assert.ok(by.MO.totalDue < 0, 'MO bought more fuel than burned -> credit');

  // KY: 300 / 7.5 = 40 taxable, 0 paid -> tax + surcharge both apply!
  assert.equal(by.KY.taxPaidGal, 0);
  assert.ok(Math.abs(by.KY.taxDue - 40 * IFTA_RATES.KY.rate) < 1e-6);
  assert.ok(Math.abs(by.KY.surchargeDue - 40 * IFTA_RATES.KY.surcharge) < 1e-6);

  // OR: weight-mile state -> $0 IFTA diesel tax
  assert.equal(by.OR.rate, 0);
  assert.equal(by.OR.totalDue, 0);

  // Manual quarterly ELD override & custom rate override take precedence over trip sums & defaults
  const q1Ov = calcIftaQuarter(data, '2026', 1, {
    q1: {
      miles: { MO: 700 },
      rates: { MO: { rate: 0.30, surcharge: 0 } },
    },
  });
  const moOv = q1Ov.rows.find(r => r.state === 'MO');
  assert.equal(moOv.miles, 700);
  assert.equal(moOv.source, 'override');
  assert.equal(moOv.rate, 0.30);
  assert.equal(moOv.customRate, true);
  assert.equal(q1Ov.totalMiles, 1700); // 700 + 400 + 300 + 300
});

test('IFTA flags diesel fills missing a state and builds printable report', async () => {
  const { calcIftaQuarter } = await import('../public/js/ifta.mjs');
  const R = await import('../public/js/reports.mjs');
  const data = {
    fuel: [
      { date: '2026-03-05', type: 'diesel', loc: 'Cash stop', gal: 50, cost: 180 },
      { date: '2026-03-08', type: 'diesel', loc: 'Pilot, Tulsa, OK', gal: 100, cost: 340 },
    ],
    trips: [{ date: '2026-03-08', actual: 1050, stateMiles: { OK: 600, TX: 450 } }],
    expenses: [], fixed: [], receipts: [],
  };
  const c = calcIftaQuarter(data, '2026', 1, {});
  assert.equal(c.unknownFills, 1);
  assert.equal(c.unknownGal, 50);
  assert.equal(c.totalGal, 150);
  assert.equal(c.fleetMpg, 7);

  const specQ = R.build('ifta', { data, period: R.period('2026', 'q1') });
  assert.equal(specQ.id, 'ifta');
  assert.equal(specQ.sections.length, 2);
  assert.match(specQ.sections[0].note, /1 diesel fill-up/);

  const specYr = R.build('ifta', { data, period: R.period('2026', 'year') });
  assert.ok(specYr.sections.length >= 3, 'year report includes 4-quarter summary + active quarter detail');
});
