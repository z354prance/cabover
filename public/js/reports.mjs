// Report builders: each turns one year's records and a date range into a report spec that pdf.mjs prints
// (and toCSV() turns into a spreadsheet). Pure functions, testable in Node.
import * as C from './calc.mjs';

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
const M = v => usd.format(+v || 0).replace('-', '−');
const N = (v, d = 0) => (+v || 0).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const D = d => (d ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}, ${d.slice(0, 4)}` : '');
const short = d => (d ? `${MON[+d.slice(5, 7) - 1]} ${+d.slice(8, 10)}` : '');
const sum = (list, fn) => list.reduce((a, x) => a + (+fn(x) || 0), 0);
const R = { align: 'right' };

export const REPORTS = [
  { id: 'pl', title: 'Profit & loss', desc: 'Income, every cost, what you kept, and month by month.' },
  { id: 'trips', title: 'Trip profitability', desc: 'Each trip’s pay, its fuel and expenses, what it kept and its rate per mile.' },
  { id: 'customers', title: 'Revenue by customer', desc: 'Trips, miles, pay and rate per mile for each customer.' },
  { id: 'fuel', title: 'Fuel by month and state', desc: 'Gallons and cost by month and by state, and every fill-up.' },
  { id: 'expenses', title: 'Expense detail', desc: 'Every expense with its category, trip and receipt number.' },
  { id: 'fixed', title: 'Truck & fixed costs', desc: 'Each settlement week and totals by group.' },
  { id: 'students', title: 'Students & training', desc: 'Student wages, payroll costs and training pay.', module: 'students' },
  { id: 'tax', title: 'Tax worksheet', desc: 'Profit after per diem, self-employment tax and the set-aside.' },
  { id: 'taxpkg', title: 'Tax package', desc: 'Everything your tax preparer needs, with every receipt printed inside.' },
];

/** Periods for the picker. `kind`: year | q1..q4 | 01..12 | custom. */
export function period(year, kind, from, to) {
  const y = String(year);
  const end = m => `${y}-${String(m).padStart(2, '0')}-${String(new Date(+y, m, 0).getDate()).padStart(2, '0')}`;
  if (kind === 'year') return { from: `${y}-01-01`, to: `${y}-12-31`, label: y, key: y };
  const q = /^q([1-4])$/.exec(kind);
  if (q) { const s = (q[1] - 1) * 3 + 1; return { from: `${y}-${String(s).padStart(2, '0')}-01`, to: end(s + 2), label: `Q${q[1]} ${y} (${MON[s - 1]}–${MON[s + 1]})`, key: `${y}-Q${q[1]}` }; }
  if (/^\d{2}$/.test(kind)) { const m = +kind; return { from: `${y}-${kind}-01`, to: end(m), label: `${new Date(+y, m - 1, 1).toLocaleString('en-US', { month: 'long' })} ${y}`, key: `${y}-${kind}` }; }
  const a = from || `${y}-01-01`, b = to || `${y}-12-31`;
  return { from: a, to: b, label: `${D(a)} – ${D(b)}`, key: `${a}_to_${b}` };
}

/** Only the records dated inside the period. */
export function slice(data, p) {
  const inR = r => r.date && r.date >= p.from && r.date <= p.to;
  const out = {};
  for (const [k, v] of Object.entries(data)) out[k] = Array.isArray(v) ? v.filter(inR) : v;
  out.students = data.students || [];
  return out;
}

/** Receipts in the period, numbered R1, R2… by date, with what each is attached to. */
export function numberReceipts(Dp) {
  const list = [...(Dp.receipts || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)) || String(a.ts).localeCompare(String(b.ts)))
    .map((r, i) => ({ ...r, no: `R${i + 1}` }));
  const byOwner = {};
  for (const r of list) if (r.expense) (byOwner[r.expense] = byOwner[r.expense] || []).push(r.no);
  return { list, byOwner };
}

function plSections(Dp) {
  const T = C.totals(Dp);
  const kv = [
    ['Freight revenue', M(T.freight)],
    T.train ? ['Training pay', M(T.train)] : null,
    T.cred ? ['Other Prime pay (bonuses, credits)', M(T.cred)] : null,
    ['Total income', M(T.rev), 'tot'],
    ['Fuel (' + M(T.fuelLog) + ' bought' + (T.disc ? `, less ${M(T.disc)} in discounts` : '') + ')', M(-T.fuel)],
    ['Expenses', M(-T.exp)], ['Truck & fixed costs', M(-T.fixed)],
    T.stud ? ['Student wages & payroll costs', M(-T.stud)] : null,
    ['Net profit (before per diem and taxes)', M(T.net), 'tot'],
  ].filter(Boolean);
  const stats = [['Miles (from trips)', N(T.miles)], ['Revenue per mile', T.revPerMile != null ? M(T.revPerMile) : '—'],
    ['Cost per mile (break-even)', T.breakEven != null ? M(T.breakEven) : '—'], ['Kept per mile', T.keptPerMile != null ? M(T.keptPerMile) : '—'],
    ['Diesel mpg (full fills)', T.mpg ? N(T.mpg, 2) : '—'], ['Average diesel price', T.ppg ? M(T.ppg) + ' / gal' : '—']];
  const cats = {};
  for (const e of Dp.expenses) cats[LABEL(e.cat)] = (cats[LABEL(e.cat)] || 0) + C.n(e.cost);
  const groups = {};
  for (const d of Dp.fixed) for (const i of d.items || []) groups[i.group || 'Other fixed'] = (groups[i.group || 'Other fixed'] || 0) + C.n(i.amt);
  const m = C.monthly(Dp);
  const months = m.map((x, i) => [x, i]).filter(([x]) => x.rev || x.fuel || x.exp || x.fixed || x.stud);
  return [
    { h: 'Summary', kv },
    { h: 'Per mile', kv: stats },
    { h: 'Expenses by category', cols: [{ label: 'Category' }, { label: 'Amount', ...R }], rows: Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, M(v)]), totals: ['Total', M(T.exp)] },
    { h: 'Truck & fixed costs by group', cols: [{ label: 'Group' }, { label: 'Amount', ...R }], rows: Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, M(v)]), totals: ['Total', M(T.fixed)] },
    { h: 'Month by month', cols: [{ label: 'Month' }, { label: 'Income', ...R }, { label: 'Fuel', ...R }, { label: 'Expenses', ...R }, { label: 'Fixed', ...R }, { label: 'Students', ...R }, { label: 'Net', ...R }],
      rows: months.map(([x, i]) => [MON[i], M(x.rev), M(x.fuel), M(x.exp), M(x.fixed), M(x.stud), M(x.net)]),
      totals: ['Total', M(T.rev), M(T.fuel), M(T.exp), M(T.fixed), M(T.stud), M(T.net)] },
  ];
}

function taxSections(Dp, settings, p) {
  const s = { ...C.TAX_DEFAULTS, ...settings };
  const T = C.totals(Dp);
  const fullYear = p.from.endsWith('-01-01') && p.to.endsWith('-12-31');
  const est = C.estDays(Dp);
  const days = fullYear && s.days != null && s.days !== '' ? C.n(s.days) : est;
  const perDiem = days * C.n(s.rate) * C.n(s.pct) / 100, profit = T.net - perDiem;
  const se = Math.max(0, profit * 0.9235 * 0.153), aside = Math.max(0, profit * C.n(s.set) / 100);
  return [{ h: 'Tax estimate', kv: [
    ['Total income', M(T.rev)], ['Total costs', M(-T.costs)],
    [`Per diem: ${N(days)} days × ${M(s.rate)} × ${s.pct}%`, M(-perDiem)],
    ['Estimated profit', M(profit), 'tot'],
    ['Self-employment tax: 15.3% × 92.35% of profit', M(se)],
    [`Set aside at ${s.set}% of profit`, M(aside), 'tot'],
  ], note: (fullYear ? '' : 'For part of a year, per diem days are estimated from days with a fuel or expense entry. ') + 'Rough planning numbers, not tax advice. Use your logbook for days away from home when filing.' }];
}

function expenseTable(Dp, byOwner) {
  return { h: 'Expense detail', cols: [{ label: 'Date' }, { label: 'Category' }, { label: 'Description' }, { label: 'Trip' }, { label: 'Receipt' }, { label: 'Amount', ...R }],
    rows: [...Dp.expenses].sort((a, b) => a.date.localeCompare(b.date)).map(e => [short(e.date), LABEL(e.cat), e.desc || '', e.trip || '', (byOwner[e.id] || []).join(' '), M(e.cost)]),
    totals: ['Total', '', '', '', '', M(sum(Dp.expenses, e => e.cost))] };
}

function fuelSections(Dp, byOwner = {}) {
  const months = Array.from({ length: 12 }, () => ({ gal: 0, cost: 0, dgal: 0, dcost: 0 }));
  const states = {};
  for (const f of Dp.fuel) {
    const i = +f.date.slice(5, 7) - 1;
    months[i].gal += C.n(f.gal); months[i].cost += C.n(f.cost);
    if (f.type === 'diesel') {
      months[i].dgal += C.n(f.gal); months[i].dcost += C.n(f.cost);
      const st = (String(f.loc || '').match(/\b([A-Z]{2})\b\s*$/) || [])[1] || 'Unknown';
      const x = states[st] = states[st] || { gal: 0, cost: 0, n: 0 }; x.gal += C.n(f.gal); x.cost += C.n(f.cost); x.n++;
    }
  }
  const T = C.totals(Dp);
  return [
    { h: 'By month', cols: [{ label: 'Month' }, { label: 'Diesel gal', ...R }, { label: 'Diesel $/gal', ...R }, { label: 'All fuel cost', ...R }],
      rows: months.map((x, i) => [x, i]).filter(([x]) => x.cost).map(([x, i]) => [MON[i], N(x.dgal, 1), x.dgal ? M(x.dcost / x.dgal) : '—', M(x.cost)]),
      totals: ['Total', N(sum(months, x => x.dgal), 1), T.ppg ? M(T.ppg) : '—', M(T.fuelLog)] },
    BY_STATE && { h: 'Diesel by state', cols: [{ label: 'State' }, { label: 'Fill-ups', ...R }, { label: 'Gallons', ...R }, { label: 'Cost', ...R }],
      rows: Object.entries(states).sort((a, b) => b[1].gal - a[1].gal).map(([s, x]) => [s, N(x.n), N(x.gal, 1), M(x.cost)]),
      note: 'The state is read from the end of each fill-up’s location, like “Joplin, MO”. Gallons by state help with fuel-tax (IFTA) reporting; Cabover doesn’t file it for you.' },
    { h: 'Every fill-up', cols: [{ label: 'Date' }, { label: 'Type' }, { label: 'Location' }, { label: 'Trip' }, { label: 'Gallons', ...R }, { label: '$/gal', ...R }, { label: 'Cost', ...R }, { label: 'Rcpt' }],
      rows: [...Dp.fuel].sort((a, b) => a.date.localeCompare(b.date)).map(f => [short(f.date), C.FUEL_TYPES[f.type] || f.type || '', f.loc || '', f.trip || '', N(f.gal, 1), f.gal ? M(C.n(f.cost) / C.n(f.gal)) : '', M(f.cost), (byOwner[f.id] || []).join(' ')]),
      totals: ['Total', '', '', '', N(sum(Dp.fuel, f => f.gal), 1), '', M(T.fuelLog), ''] },
  ];
}

/** Builds a report spec. `ctx` = {data (one year), settings, company, period} */
// Set per build: how this business names its categories, and whether it tracks fuel by state.
let LABEL = k => k || 'Other', BY_STATE = true;

export function build(id, { data, settings = {}, company = {}, period: p, generated = '', catLabel, byState = true }) {
  LABEL = catLabel || (k => k || 'Other'); BY_STATE = byState;
  const Dp = slice(data, p);
  const business = { name: company.name || '', ids: [company.usdot ? 'USDOT ' + company.usdot : '', company.mc ? 'MC ' + company.mc : ''].filter(Boolean).join(' · '), address: [company.address, company.phone, company.email].filter(Boolean).join(' · ') };
  const meta = REPORTS.find(r => r.id === id);
  if (!meta) throw new Error('Unknown report');
  const spec = { id, title: meta.title, period: p.label, business, generated, sections: [] };
  const idx = C.byTrip(Dp);
  const { list: receipts, byOwner } = numberReceipts(Dp);

  if (id === 'pl') spec.sections = plSections(Dp);
  if (id === 'tax') spec.sections = taxSections(Dp, settings, p);
  if (id === 'expenses') spec.sections = [expenseTable(Dp, byOwner)];
  if (id === 'fuel') spec.sections = fuelSections(Dp, byOwner).filter(Boolean);
  if (id === 'trips') {
    const rows = [...Dp.trips].sort((a, b) => a.date.localeCompare(b.date)).map(t => ({ t, c: C.tripCalc(t, idx) }));
    spec.sections = [{ h: 'Trips', cols: [{ label: 'Date' }, { label: 'Trip' }, { label: 'Route' }, { label: 'Customer' }, { label: 'Miles', ...R }, { label: 'Pay', ...R }, { label: 'Fuel', ...R }, { label: 'Other', ...R }, { label: 'Kept', ...R }, { label: '$/mi', ...R }],
      rows: rows.map(({ t, c }) => [short(t.date), t.trip || '', [t.pickup, t.delivery].filter(Boolean).join(' → '), t.customer || '', N(t.actual), M(c.pay), M(c.fuel), M(c.exp), M(c.kept), c.rpm != null ? M(c.rpm) : '']),
      totals: ['Total', `${rows.length} trips`, '', '', N(sum(rows, r => r.t.actual)), M(sum(rows, r => r.c.pay)), M(sum(rows, r => r.c.fuel)), M(sum(rows, r => r.c.exp)), M(sum(rows, r => r.c.kept)), ''],
      note: 'Kept is the trip’s pay minus its own fuel and expenses. Truck & fixed costs are counted for the whole period, not per trip.' }];
  }
  if (id === 'customers') {
    const by = {};
    for (const t of Dp.trips) { const c = C.tripCalc(t, idx), k = t.customer || 'No customer'; const x = by[k] = by[k] || { n: 0, miles: 0, pay: 0, kept: 0 }; x.n++; x.miles += C.n(t.actual); x.pay += c.pay; x.kept += c.kept; }
    const rows = Object.entries(by).sort((a, b) => b[1].pay - a[1].pay);
    spec.sections = [{ h: 'Customers', cols: [{ label: 'Customer' }, { label: 'Trips', ...R }, { label: 'Miles', ...R }, { label: 'Pay', ...R }, { label: '$/mi', ...R }, { label: 'Kept', ...R }],
      rows: rows.map(([k, x]) => [k, N(x.n), N(x.miles), M(x.pay), x.miles ? M(x.pay / x.miles) : '', M(x.kept)]),
      totals: ['Total', N(sum(rows, r => r[1].n)), N(sum(rows, r => r[1].miles)), M(sum(rows, r => r[1].pay)), '', M(sum(rows, r => r[1].kept))] }];
  }
  if (id === 'fixed') {
    const groups = {};
    for (const d of Dp.fixed) for (const i of d.items || []) groups[i.group || 'Other fixed'] = (groups[i.group || 'Other fixed'] || 0) + C.n(i.amt);
    const weeks = [...Dp.fixed].sort((a, b) => a.date.localeCompare(b.date));
    spec.sections = [
      { h: 'By group', cols: [{ label: 'Group' }, { label: 'Amount', ...R }], rows: Object.entries(groups).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, M(v)]), totals: ['Total', M(sum(weeks, C.fxSum))] },
      { h: 'Settlement weeks', cols: [{ label: 'Week of' }, { label: 'Source' }, { label: 'Items', ...R }, { label: 'Fixed costs', ...R }, { label: 'Fuel discount', ...R }, { label: 'Other pay', ...R }],
        rows: weeks.map(d => [short(d.date), d.source === 'prime' ? 'Prime statement' : d.source === 'statement' ? 'Statement' : d.est ? 'From YTD totals' : 'Entered', N((d.items || []).length), M(C.fxSum(d)), M(C.fxDisc(d)), M(C.fxCred(d))]),
        totals: ['Total', '', '', M(sum(weeks, C.fxSum)), M(sum(weeks, C.fxDisc)), M(sum(weeks, C.fxCred))] },
    ];
  }
  if (id === 'students') {
    const name = sid => (Dp.students.find(s => s.id === sid) || {}).name || 'Student';
    const pay = [...(Dp.studentpay || [])].sort((a, b) => a.date.localeCompare(b.date));
    spec.sections = [{ h: 'Student pay', cols: [{ label: 'Date' }, { label: 'Student' }, { label: 'Wages', ...R }, { label: 'Payroll taxes', ...R }, { label: 'Workers’ comp', ...R }, { label: 'Other', ...R }, { label: 'Training pay', ...R }],
      rows: pay.map(p2 => [short(p2.date), name(p2.student), M(p2.wages), M(p2.taxes), M(p2.workComp), M(p2.other), M(p2.trainingPay)]),
      totals: ['Total', '', M(sum(pay, x => x.wages)), M(sum(pay, x => x.taxes)), M(sum(pay, x => x.workComp)), M(sum(pay, x => x.other)), M(sum(pay, x => x.trainingPay))] }];
  }
  if (id === 'taxpkg') {
    spec.sections = [
      { h: 'What’s in this package', text: `Profit & loss, a tax estimate, every expense and fill-up, and ${receipts.length} receipt${receipts.length === 1 ? '' : 's'} (R1–R${receipts.length || 1}), each on its own page at the end. Receipt numbers appear next to the entries they belong to.` },
      ...plSections(Dp), ...taxSections(Dp, settings, p), expenseTable(Dp, byOwner), ...fuelSections(Dp, byOwner),
      { h: 'Receipts', cols: [{ label: 'No.' }, { label: 'Date' }, { label: 'File' }, { label: 'Attached to' }],
        rows: receipts.map(r => [r.no, short(r.date), r.name || 'Receipt', attachedTo(r, Dp)]) },
    ];
    spec.receipts = receipts; // the browser adds the pictures
  }
  return spec;
}

function attachedTo(r, Dp) {
  if (!r.expense) return 'Not attached';
  const e = Dp.expenses.find(x => x.id === r.expense);
  if (e) return `${e.cat ? LABEL(e.cat) : 'Expense'} ${M(e.cost)}, ${short(e.date)}`;
  const f = Dp.fuel.find(x => x.id === r.expense);
  if (f) return `Fuel ${M(f.cost)}, ${short(f.date)}`;
  return 'An entry outside this period';
}

/** All of a report's tables as CSV, one block per table. */
export function toCSV(spec) {
  // Money goes out as plain numbers so spreadsheets can add them up.
  const q = v => {
    let s = String(v ?? '');
    if (/^[−-]?\$[\d,]+\.\d{2}$/.test(s)) s = (s.startsWith('−') || s.startsWith('-') ? '-' : '') + s.replace(/[^\d.]/g, '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [[spec.business.name, spec.title, spec.period].filter(Boolean).map(q).join(',')];
  for (const sec of spec.sections) {
    if (sec.kv) { lines.push('', q(sec.h)); for (const [k, v] of sec.kv) lines.push([q(k), q(v)].join(',')); }
    if (sec.cols) {
      lines.push('', q(sec.h), sec.cols.map(c => q(c.label)).join(','));
      for (const r of sec.rows) lines.push(r.map(q).join(','));
      if (sec.totals) lines.push(sec.totals.map(q).join(','));
    }
  }
  return lines.join('\r\n') + '\r\n';
}
