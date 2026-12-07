// Home's charts and figures: where each dollar went, per mile, this month, fuel, money in and out by month,
// the diesel price, where expenses went, and the best and worst trips. Drawn as SVG sized to their box.
import { h, icon, money, moneyK, num, fmtDate, MONTHS, sheet } from './ui.mjs';
import * as C from './calc.mjs';
import * as P from './prefs.mjs';

const SERIES = [
  ['fuel', 'Fuel', 'var(--c-chart1)'], ['fixed', 'Truck & fixed', 'var(--c-chart3)'],
  ['exp', 'Expenses', 'var(--c-chart4)'], ['stud', 'Students', 'var(--c-chart2)'],
];
const REV = 'var(--c-positive)';
const cents = (v, of) => `${Math.round(v / (of || 1) * 100)}¢`;

/** A box whose SVG is redrawn at its real size (so text stays readable on phones and wide screens). */
function figure(label, height, draw, onPick) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', label);
  const box = h('div', { class: 'fig', style: `height:${height}px` }, svg);
  const paint = () => { const W = box.clientWidth; if (W) { svg.setAttribute('viewBox', `0 0 ${W} ${height}`); svg.setAttribute('width', W); svg.setAttribute('height', height); svg.innerHTML = draw(W, height); } };
  new ResizeObserver(paint).observe(box);
  if (onPick) {
    const pick = e => { const t = e.target.closest('[data-month]'); if (t) onPick(+t.dataset.month); };
    svg.addEventListener('click', pick);
    svg.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.closest('[data-month]')) { e.preventDefault(); pick(e); } });
  }
  return box;
}
const lastMonth = (m, year, today) => {
  if (today.slice(0, 4) === String(year)) return +today.slice(5, 7) - 1;
  let i = 11; while (i > 0 && !m[i].rev && !m[i].fuel && !m[i].exp && !m[i].fixed) i--; return i;
};

/* ---------- inside the hero: where each dollar went ---------- */
export function dollarSplit(T) {
  const rev = T.rev || 1;
  const parts = [...SERIES.map(([k, n, c]) => [n, T[k], c]), ['You keep', Math.max(0, T.net), REV]].filter(p => p[1] > 0);
  if (!T.rev) return null;
  return h('div', { class: 'dollar' },
    h('span', { class: 'k' }, `You kept ${cents(Math.max(0, T.net), rev)} of every dollar · ${money(T.rev)} earned`),
    h('div', { class: 'split', role: 'img', 'aria-label': 'Where each dollar went: ' + parts.map(p => `${p[0]} ${cents(p[1], rev)}`).join(', ') },
      parts.map(p => h('i', { style: `width:${(p[1] / rev * 100).toFixed(2)}%;background:${p[2]}` }))),
    h('ul', { class: 'dleg' }, parts.map(p => h('li', {}, h('i', { style: `background:${p[2]}` }), h('span', {}, p[0]), h('b', {}, cents(p[1], rev)), h('small', {}, moneyK(p[1]))))));
}

/* ---------- three small figures: per mile, this month, fuel ---------- */
export function minis(d, T, year, today) {
  const m = C.monthly(d), cm = lastMonth(m, year, today), cur = m[cm], prev = cm ? m[cm - 1] : null;
  const mi = T.miles || 0, earned = mi ? T.rev / mi : 0, spent = mi ? T.costs / mi : 0, kept = earned - spent, top = Math.max(earned, spent, 0.01);
  const diesel = d.fuel.filter(f => f.type === 'diesel');
  const bar = (label, v, color) => h('div', { class: 'pm' }, h('span', {}, label), h('span', { class: 't' }, h('i', { style: `width:${Math.max(0, v) / top * 100}%;background:${color}` })), h('b', {}, mi ? money(v, true) : '—'));
  const diff = prev ? cur.net - prev.net : 0;
  return h('section', { class: 'minis' },
    h('div', { class: 'mini' }, h('h3', {}, 'Per mile', h('small', {}, `${num(mi)} mi`)),
      bar('Earned', earned, REV), bar('Spent', spent, 'var(--c-chart1)'), bar('Kept', kept, 'var(--c-accent)')),
    h('div', { class: 'mini' }, h('h3', {}, `${MONTHS[cm]} so far`, h('small', {}, `${money(cur.rev)} earned`)),
      h('b', { class: 'big' + (cur.net < 0 ? ' neg' : '') }, money(cur.net)),
      prev ? h('span', { class: 'delta ' + (diff >= 0 ? 'up' : 'dn') }, `${diff >= 0 ? '▲' : '▼'} ${money(Math.abs(diff))} vs ${MONTHS[cm - 1]}`) : null,
      h('small', { class: 'muted' }, 'Kept after fuel, fixed costs and expenses')),
    h('div', { class: 'mini' }, h('h3', {}, 'Fuel, after discounts', h('small', {}, money(T.fuel))),
      h('div', { class: 'fs' },
        h('div', {}, h('b', {}, T.mpg ? num(T.mpg, 1) : '—'), h('span', {}, 'diesel mpg')),
        h('div', {}, h('b', {}, diesel.length && T.ppg ? money(T.ppg, true) : '—'), h('span', {}, 'avg per gallon')),
        h('div', {}, h('b', {}, money(T.disc)), h('span', {}, P.on('prime') ? 'Prime discounts' : 'discounts')))));
}

/* ---------- money in and out, by month ---------- */
export function inOut(d, year, today) {
  const m = C.monthly(d), last = lastMonth(m, year, today), ms = m.slice(0, last + 1);
  const cost = x => x.fuel + x.fixed + x.exp + x.stud;
  const draw = (W, H) => {
    const mx = Math.max(1, ...ms.map(x => Math.max(x.rev, cost(x))));
    const narrow = W < 520, L = narrow ? 34 : 46, B = 22, T = 22, cw = (W - L - 4) / ms.length, bw = Math.min(20, cw * 0.34);
    const y = v => T + (H - T - B) * (1 - v / mx);
    const step = mx > 40000 ? 20000 : mx > 20000 ? 10000 : mx > 8000 ? 5000 : 2000;
    let g = '';
    for (let v = 0; v <= mx; v += step) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--c-line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--c-muted)">${v ? '$' + v / 1000 + 'k' : '0'}</text>`;
    ms.forEach((x, i) => {
      const cx = L + cw * i + cw / 2;
      g += `<rect x="${cx - bw - 1}" y="${y(x.rev)}" width="${bw}" height="${Math.max(0, y(0) - y(x.rev))}" fill="${REV}" rx="2"/>`;
      let base = 0;
      for (const [k, , color] of SERIES) { const v = Math.max(0, x[k]); if (!v) continue; g += `<rect x="${cx + 1}" y="${y(base + v)}" width="${bw}" height="${y(base) - y(base + v)}" fill="${color}"/>`; base += v; }
      g += `<text x="${cx}" y="${H - 5}" text-anchor="middle" font-size="11" fill="var(--c-muted)">${narrow ? MONTHS[i][0] : MONTHS[i]}</text>`;
      if (!narrow || cw > 26) g += `<text x="${cx}" y="${Math.min(y(x.rev), y(cost(x))) - 6}" text-anchor="middle" font-size="11" font-weight="700" fill="${x.net < 0 ? 'var(--c-negative)' : 'var(--c-ink)'}">${(x.net < 0 ? '−' : '') + '$' + (Math.abs(x.net) / 1000).toFixed(1) + 'k'}</text>`;
      g += `<rect class="hit" data-month="${i}" x="${L + cw * i}" y="0" width="${cw}" height="${H}" fill="transparent" tabindex="0" role="button" aria-label="What made up ${MONTHS[i]}: kept ${money(x.net)}"><title>${MONTHS[i]}: tap for details</title></rect>`;
    });
    return g;
  };
  return h('section', { class: 'panel' },
    h('h2', {}, 'Money in and out, by month'),
    h('div', { class: 'legend' }, h('span', {}, h('i', { style: `background:${REV}` }), 'Revenue'),
      SERIES.filter(([k]) => k !== 'stud' || ms.some(x => x.stud)).map(([, n, c]) => h('span', {}, h('i', { style: `background:${c}` }), n)),
      h('span', { class: 'muted' }, 'Kept above each month · tap a month for details')),
    figure('Revenue against fuel, fixed costs and expenses for each month', 230, draw, i => monthSheet(d, i)));
}

/** What made up one month. */
function monthSheet(d, i) {
  const x = C.monthly(d)[i];
  const pre = `-${String(i + 1).padStart(2, '0')}-`;
  const trips = d.trips.filter(t => (t.date || '').includes(pre)).length;
  const fills = d.fuel.filter(f => (f.date || '').includes(pre)).length;
  const exps = d.expenses.filter(e => (e.date || '').includes(pre));
  const top = Object.entries(exps.reduce((a, e) => ({ ...a, [P.catLabel(e.cat)]: (a[P.catLabel(e.cat)] || 0) + C.n(e.cost) }), {})).sort((a, b) => b[1] - a[1]).slice(0, 4);
  sheet(`${MONTHS[i]}: what made it up`, () => h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('table', { class: 'ledger' }, h('tbody', {},
      [[`Revenue (${trips} trip${trips === 1 ? '' : 's'})`, x.rev], [`− Fuel (${fills} stop${fills === 1 ? '' : 's'}, after discounts)`, -x.fuel],
        ['− Truck & fixed costs', -x.fixed], [`− Expenses (${exps.length})`, -x.exp], x.stud ? ['− Students', -x.stud] : null, ['= Kept', x.net, 'tot']]
        .filter(Boolean).map(([l, v, c]) => h('tr', { class: c || '' }, h('td', {}, l), h('td', {}, money(v, true)))))),
    top.length ? h('p', { class: 'muted', style: 'margin:0;font-size:14px' }, 'Biggest expenses: ' + top.map(([k, v]) => `${k} ${money(v)}`).join(', ') + '.') : null));
}

/* ---------- diesel price paid, by month ---------- */
export function dieselPrice(d) {
  const a = Array.from({ length: 12 }, () => [0, 0]);
  for (const f of d.fuel) if (f.type === 'diesel' && f.date && C.n(f.gal)) { const i = +f.date.slice(5, 7) - 1; a[i][0] += C.n(f.cost); a[i][1] += C.n(f.gal); }
  const p = a.map((x, i) => (x[1] ? { i, v: x[0] / x[1] } : null)).filter(Boolean);
  if (!p.length) return null;
  const draw = (W, H) => {
    const lo = Math.floor(Math.min(...p.map(q => q.v)) * 4) / 4 - 0.1, hi = Math.ceil(Math.max(...p.map(q => q.v)) * 4) / 4 + 0.05;
    const L = 40, B = 20, T = 16, x = i => L + (W - L - 16) * i / 11, y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    let g = '';
    for (let v = Math.ceil(lo * 4) / 4; v <= hi; v += 0.25) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--c-line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--c-muted)">$${v.toFixed(2)}</text>`;
    g += `<polyline fill="none" stroke="var(--c-chart1)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" points="${p.map(q => x(q.i) + ',' + y(q.v)).join(' ')}"/>`;
    g += p.map(q => `<circle cx="${x(q.i)}" cy="${y(q.v)}" r="3.5" fill="var(--c-chart1)"><title>${MONTHS[q.i]}: $${q.v.toFixed(3)} a gallon</title></circle>`).join('');
    [0, 3, 6, 9, 11].forEach(i => { g += `<text x="${x(i)}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--c-muted)">${MONTHS[i]}</text>`; });
    const lp = p[p.length - 1];
    g += `<text x="${Math.min(x(lp.i), W - 36)}" y="${y(lp.v) - 10}" text-anchor="middle" font-size="12" font-weight="700" fill="var(--c-ink)">$${lp.v.toFixed(2)}</text>`;
    return g;
  };
  return h('section', { class: 'panel' }, h('h2', {}, 'Diesel price paid, by month'),
    figure('Average price paid per gallon of diesel each month', 170, draw));
}

/* ---------- where expenses went ---------- */
export function expenseBars(ctx, d) {
  const by = {};
  for (const e of d.expenses) { const k = P.catLabel(e.cat); by[k] = (by[k] || 0) + C.n(e.cost); }
  const rows = Object.entries(by).sort((a, b) => b[1] - a[1]);
  if (!rows.length) return null;
  const top = rows[0][1] || 1;
  return h('section', { class: 'panel' }, h('h2', {}, 'Where expenses went'),
    h('div', { class: 'bars' }, rows.slice(0, 8).map(([k, v]) => h('div', { class: 'r' }, h('span', {}, k), h('span', { class: 't' }, h('i', { style: `width:${v / top * 100}%` })), h('b', {}, money(v))))),
    rows.length > 8 ? h('a', { href: '#/expenses' }, `All ${rows.length} categories`) : null);
}

/* ---------- trips: best and worst ---------- */
export function bestWorst(ctx, d) {
  const idx = C.byTrip(d);
  const list = d.trips.map(t => ({ t, c: C.tripCalc(t, idx) })).sort((a, b) => b.c.kept - a.c.kept);
  if (list.length < 2) return null;
  const n = Math.min(3, Math.floor(list.length / 2));
  const row = ({ t, c }) => h('button', { type: 'button', class: 'item', onclick: () => ctx.go(`edit/trips/${t.id}`) },
    h('span', { class: 't' }, h('b', {}, [t.pickup, t.delivery].filter(Boolean).join(' → ') || `Trip ${t.trip || ''}`),
      h('small', {}, [fmtDate(t.date), t.customer, c.rpm != null ? money(c.rpm, true) + '/mi' : ''].filter(Boolean).join(' · '))),
    h('span', { class: 'amt ' + (c.kept >= 0 ? 'in' : 'out') }, money(c.kept)));
  return h('section', { class: 'panel' }, h('h2', {}, 'Trips: best and worst'),
    h('div', { class: 'list bw' },
      h('div', { class: 'lh' }, h('span', {}, 'Best'), h('span', {}, 'kept')), list.slice(0, n).map(row),
      h('div', { class: 'lh' }, h('span', {}, 'Lowest'), h('span', {}, 'kept')), list.slice(-n).reverse().map(row)),
    h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'Kept per trip is after that trip’s fuel and expenses. Fixed costs count for the year, not per trip.'));
}
