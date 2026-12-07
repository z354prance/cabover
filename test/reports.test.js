'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const load = f => import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', f)).href);

const data = {
  trips: [{ id: 't1', trip: '100', date: '2026-02-03', pickup: 'Joplin, MO', delivery: 'Dallas, TX', customer: 'Tyson Foods', revenue: 1200, actual: 400 },
    { id: 't2', trip: '101', date: '2026-05-10', customer: 'Tyson Foods', revenue: 800, actual: 300 }],
  fuel: [{ id: 'f1', date: '2026-02-03', type: 'diesel', loc: 'Pilot, Joplin, MO', gal: 100, cost: 360, trip: '100', miles: 700 }],
  expenses: [{ id: 'e1', date: '2026-02-03', cat: 'Lumper', desc: 'Unload “dock 4”', cost: 85, trip: '100' }, { id: 'e2', date: '2026-07-01', cat: 'Tolls', cost: 12.5 }],
  fixed: [{ id: 'w1', date: '2026-02-07', items: [{ name: 'Truck payment', amt: 650, group: 'Truck payment & lease' }], fuelDiscount: 20, credits: [] }],
  receipts: [{ id: 'r1', date: '2026-02-03', asset: 'a', type: 'image/webp', name: 'lumper.webp', expense: 'e1' }, { id: 'r2', date: '2026-02-04', asset: 'b', type: 'application/pdf', name: 'scale.pdf', expense: '' }],
  students: [], studentpay: [],
};

test('periods', async () => {
  const R = await load('reports.mjs');
  assert.deepEqual([R.period('2026', 'q1').from, R.period('2026', 'q1').to], ['2026-01-01', '2026-03-31']);
  assert.equal(R.period('2024', '02').to, '2024-02-29');
  assert.equal(R.period('2026', 'year').label, '2026');
});

test('every report builds, filters by period, and numbers receipts', async () => {
  const R = await load('reports.mjs');
  const p = R.period('2026', 'q1');
  for (const r of R.REPORTS) {
    const spec = R.build(r.id, { data, period: p, company: { name: 'Brewer Hauling', usdot: '123' } });
    assert.ok(spec.sections.length, r.id);
  }
  const ex = R.build('expenses', { data, period: p });
  assert.equal(ex.sections[0].rows.length, 1, 'July toll is outside Q1');
  assert.equal(ex.sections[0].rows[0][4], 'R1');
  const pkg = R.build('taxpkg', { data, period: R.period('2026', 'year') });
  assert.deepEqual(pkg.receipts.map(r => r.no), ['R1', 'R2']);
  assert.equal(data.receipts[0].no, undefined, 'records are not changed');
  const trips = R.build('trips', { data, period: R.period('2026', 'year') });
  assert.equal(R.toCSV, undefined, 'reports are PDF only');
  assert.ok(trips.sections[0].rows.some(r => r.includes('Joplin, MO → Dallas, TX')));
});

test('the PDF writer makes a valid file with tables across pages', async () => {
  const P = await load('pdf.mjs');
  const R = await load('reports.mjs');
  const many = { ...data, expenses: Array.from({ length: 120 }, (_, i) => ({ id: 'x' + i, date: '2026-03-0' + (1 + i % 9), cat: 'Tolls', desc: 'Toll ' + i + ' — Turnpike', cost: 5 + i })) };
  const spec = R.build('expenses', { data: many, period: R.period('2026', 'year'), company: { name: 'Brewer Hauling' }, generated: 'Dec 6, 2026' });
  const bytes = P.renderReport(spec);
  const text = Buffer.from(bytes).toString('latin1');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.trimEnd().endsWith('%%EOF'));
  const pages = Number(text.match(/\/Count (\d+)/)[1]);
  assert.ok(pages >= 3, 'a long table continues on more pages');
  assert.match(text, /Page 1 of \d+/);
  // Every xref offset points at the start of its object.
  const start = Number(text.match(/startxref\n(\d+)/)[1]);
  const entries = text.slice(start).split('\n').slice(3).filter(l => / n $/.test(l));
  entries.forEach((l, i) => assert.equal(text.slice(Number(l.slice(0, 10)), Number(l.slice(0, 10)) + String(i + 1).length + 6), `${i + 1} 0 obj`));
  require('node:fs').writeFileSync(require('node:path').join(require('node:os').tmpdir(), 'cabover-test-report.pdf'), bytes);
});

test('Helvetica width tables cover printable ASCII', async () => {
  const P = await load('pdf.mjs');
  assert.ok(P.textWidth('Truck', 10) > 20);
  assert.equal(P.textWidth(' ', 1000), 278);
  assert.equal(P.textWidth('~', 1000), 584);
  assert.equal(P.textWidth('~', 1000, true), 584);
});
