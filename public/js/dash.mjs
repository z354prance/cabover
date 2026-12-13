// Home's charts and figures: where each dollar went, per mile, this month, fuel, money in and out by month,
// the diesel price, where expenses went, and the best and worst trips. Drawn as SVG sized to their box.
import { h, icon, money, moneyK, num, fmtDate, MONTHS, sheet } from './ui.mjs';
import * as C from './calc.mjs';
import * as P from './prefs.mjs';

const SERIES = [
  ['fuel', 'Fuel', 'var(--c-chart1)'], ['fixed', 'Fixed costs', 'var(--c-chart3)'],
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

/* ---------- inside the hero: SVG keep arc gauge & where each dollar went ---------- */
export function keepArc(T) {
  if (!T.rev) return null;
  const pct = Math.max(0, Math.min(100, Math.round(Math.max(0, T.net) / T.rev * 100)));
  const r = 42, cx = 56, cy = 52, circ = Math.PI * r, dash = circ * (pct / 100);
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 112 66');
  svg.setAttribute('class', 'keep-arc');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `${pct} cents kept per dollar`);
  svg.innerHTML = `<path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="color-mix(in srgb,currentColor 15%,transparent)" stroke-width="9" stroke-linecap="round"/><path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="var(--c-chart2)" stroke-width="9" stroke-linecap="round" stroke-dasharray="${dash.toFixed(1)} ${circ.toFixed(1)}"/><text x="${cx}" y="${cy - 6}" text-anchor="middle" font-size="18" font-weight="800" fill="currentColor">${pct}¢</text><text x="${cx}" y="${cy + 10}" text-anchor="middle" font-size="12" fill="currentColor" opacity="0.72">per $1</text>`;
  return svg;
}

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
      bar('Earned', earned, REV), bar('Spent', spent, 'var(--c-chart1)'), bar('Kept', kept, 'var(--c-chart4)')),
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
    for (let v = 0; v <= mx; v += step) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--c-line)" ${v ? 'stroke-dasharray="3 4" opacity="0.75"' : ''}/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--c-muted)">${v ? '$' + v / 1000 + 'k' : '0'}</text>`;
    ms.forEach((x, i) => {
      const cx = L + cw * i + cw / 2;
      g += `<rect x="${cx - bw - 1}" y="${y(x.rev)}" width="${bw}" height="${Math.max(0, y(0) - y(x.rev))}" fill="${REV}" rx="3.5"/>`;
      let base = 0;
      for (const [k, , color] of SERIES) { const v = Math.max(0, x[k]); if (!v) continue; g += `<rect x="${cx + 1}" y="${y(base + v)}" width="${bw}" height="${y(base) - y(base + v)}" fill="${color}" rx="1.5"/>`; base += v; }
      g += `<text x="${cx}" y="${H - 5}" text-anchor="middle" font-size="11" fill="var(--c-muted)">${narrow ? MONTHS[i][0] : MONTHS[i]}</text>`;
      if (!narrow || cw > 26) g += `<text x="${cx}" y="${Math.min(y(x.rev), y(cost(x))) - 6}" text-anchor="middle" font-size="11" font-weight="700" fill="${x.net < 0 ? 'var(--c-negative)' : 'var(--c-ink)'}">${(x.net < 0 ? '−' : '') + '$' + (Math.abs(x.net) / 1000).toFixed(1) + 'k'}</text>`;
      g += `<rect class="hit" data-month="${i}" x="${L + cw * i}" y="0" width="${cw}" height="${H}" rx="6" fill="transparent" tabindex="0" role="button" aria-label="What made up ${MONTHS[i]}: kept ${money(x.net)}"><title>${MONTHS[i]}: tap for details</title></rect>`;
    });
    return g;
  };
  return h('section', { class: 'panel' },
    h('h2', {}, 'Money in and out, by month'),
    h('div', { class: 'legend' }, h('span', {}, h('i', { style: `background:${REV}` }), 'Revenue'),
      SERIES.filter(([k]) => k !== 'stud' || ms.some(x => x.stud)).map(([, n, c]) => h('span', {}, h('i', { style: `background:${c}` }), n)),
      h('span', { class: 'muted' }, 'Kept above each month · tap a month for details')),
    figure('Revenue against fuel, fixed costs and expenses for each month', 200, draw, i => monthSheet(d, i)));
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
        ['− Fixed costs', -x.fixed], [`− Expenses (${exps.length})`, -x.exp], x.stud ? ['− Students', -x.stud] : null, ['= Kept', x.net, 'tot']]
        .filter(Boolean).map(([l, v, c]) => h('tr', { class: c || '' }, h('td', {}, l), h('td', {}, money(v, true)))))),
    top.length ? h('p', { class: 'muted', style: 'margin:0;font-size:14px' }, 'Biggest expenses: ' + top.map(([k, v]) => `${k} ${money(v)}`).join(', ') + '.') : null));
}

/* ---------- diesel price paid, by month ---------- */
export function dieselPrice(d, { height = 170 } = {}) {
  const a = Array.from({ length: 12 }, () => [0, 0]);
  for (const f of d.fuel) if (f.type === 'diesel' && f.date && C.n(f.gal)) { const i = +f.date.slice(5, 7) - 1; a[i][0] += C.n(f.cost); a[i][1] += C.n(f.gal); }
  const p = a.map((x, i) => (x[1] ? { i, v: x[0] / x[1] } : null)).filter(Boolean);
  if (!p.length) return null;
  const draw = (W, H) => {
    const lo = Math.floor(Math.min(...p.map(q => q.v)) * 4) / 4 - 0.1, hi = Math.ceil(Math.max(...p.map(q => q.v)) * 4) / 4 + 0.05;
    const L = 44, B = 22, T = 20, x = i => L + (W - L - 18) * i / 11, y = v => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
    const gid = 'dp-fill-' + Math.round(W);
    let g = `<defs><linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--c-chart1)" stop-opacity="0.22"/><stop offset="100%" stop-color="var(--c-chart1)" stop-opacity="0"/></linearGradient></defs>`;
    for (let v = Math.ceil(lo * 4) / 4; v <= hi; v += 0.25) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--c-line)" stroke-dasharray="3 4" opacity="0.75"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--c-muted)">$${v.toFixed(2)}</text>`;
    const pts = p.map(q => `${x(q.i)},${y(q.v)}`);
    if (p.length > 1) {
      const base = H - B;
      g += `<polygon fill="url(#${gid})" points="${x(p[0].i)},${base} ${pts.join(' ')} ${x(p[p.length - 1].i)},${base}"/>`;
    }
    g += `<polyline fill="none" stroke="var(--c-chart1)" stroke-width="2.75" stroke-linejoin="round" stroke-linecap="round" points="${pts.join(' ')}"/>`;
    g += p.map(q => `<circle cx="${x(q.i)}" cy="${y(q.v)}" r="4" fill="var(--c-chart1)" stroke="var(--c-panel)" stroke-width="2"><title>${MONTHS[q.i]}: $${q.v.toFixed(3)} a gallon</title></circle>`).join('');
    const ticks = W >= 480 ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [0, 3, 6, 9, 11];
    ticks.forEach(i => { g += `<text x="${x(i)}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--c-muted)">${MONTHS[i]}</text>`; });
    const lp = p[p.length - 1];
    g += `<text x="${Math.min(x(lp.i), W - 36)}" y="${y(lp.v) - 10}" text-anchor="middle" font-size="12" font-weight="700" fill="var(--c-ink)">$${lp.v.toFixed(2)}</text>`;
    return g;
  };
  return h('section', { class: 'panel' }, h('h2', {}, 'Diesel price paid, by month'),
    figure('Average price paid per gallon of diesel each month', height, draw));
}

/** Combined full-width Home chart card with a clean toggle across enabled charts & breakdowns. */
let activeChartTab = 'chart';
export function homeCharts(ctx, d, year, today, { usualWeek = 0, enabled = ['chart', 'diesel', 'cats', 'goal', 'fsc'] } = {}) {
  const specs = [
    ['chart', 'Money in & out', () => inOut(d, year, today)],
    ['diesel', 'Diesel price', () => dieselPrice(d, { height: 200 })],
    ['cats', 'Expenses', () => expenseBars(ctx, d)],
    ['goal', 'Fixed costs', () => fixedGoal(d, year, today, usualWeek, { height: 200 })],
    ['fsc', 'Fuel surcharge', () => fscVsFuel(d, year, today, { height: 200 })],
  ];
  const tabs = [];
  for (const id of enabled) {
    const sp = specs.find(s => s[0] === id);
    if (!sp) continue;
    const sec = sp[2]();
    if (!sec) continue;
    const h2 = sec.querySelector('h2');
    tabs.push([sp[0], sp[1], h2 ? h2.textContent : sp[1], [...sec.children].filter(el => el !== h2)]);
  }
  if (!tabs.length) return null;
  if (tabs.length === 1) {
    const [, , title, nodes] = tabs[0];
    return h('section', { class: 'panel home-chart-panel' }, h('h2', {}, title), h('div', { class: 'hc-body' }, ...nodes));
  }
  if (!tabs.some(t => t[0] === activeChartTab)) activeChartTab = tabs[0][0];

  const titleEl = h('h2', {});
  const bodyEl = h('div', { class: 'hc-body' });
  const seg = h('div', { class: 'seg hc-seg', role: 'tablist', 'aria-label': 'Choose chart' });
  const paint = () => {
    const cur = tabs.find(t => t[0] === activeChartTab) || tabs[0];
    titleEl.textContent = cur[2];
    seg.replaceChildren(...tabs.map(([id, label]) => h('button', {
      type: 'button', role: 'tab', 'aria-selected': String(id === activeChartTab), 'aria-pressed': String(id === activeChartTab),
      onclick: () => { activeChartTab = id; paint(); },
    }, label)));
    bodyEl.replaceChildren(...cur[3]);
  };
  paint();
  return h('section', { class: 'panel home-chart-panel' },
    h('div', { class: 'hc-head' }, titleEl, seg),
    bodyEl);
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


/* ---------- fixed-cost goal: did each month cover its fixed costs? ---------- */
/**
 * For each month: what was left after fuel and expenses (what pays the fixed costs), against that month's
 * fixed costs (the settlements logged, or the usual week spread over the month when none are in yet).
 */
export function fixedGoal(d, year, today, usualWeek, { height = 200 } = {}) {
  const m = C.monthly(d), last = lastMonth(m, year, today), ms = m.slice(0, last + 1);
  const days = i => new Date(year, i + 1, 0).getDate();
  const rows = ms.map((x, i) => {
    const goal = x.fixed || (usualWeek ? usualWeek * days(i) / 7 : 0);
    return { i, have: x.rev - x.fuel - x.exp - x.stud, goal, est: !x.fixed && !!usualWeek };
  });
  if (!rows.some(r => r.goal)) return null;
  const met = rows.filter(r => r.goal && r.have >= r.goal).length, withGoal = rows.filter(r => r.goal).length;
  const draw = (W, H) => {
    const mx = Math.max(1, ...rows.map(r => Math.max(r.have, r.goal)));
    const narrow = W < 520, L = narrow ? 34 : 46, B = 22, T = 18, cw = (W - L - 4) / rows.length, bw = Math.min(26, cw * 0.55);
    const y = v => T + (H - T - B) * (1 - Math.max(0, v) / mx);
    const step = mx > 40000 ? 20000 : mx > 20000 ? 10000 : mx > 8000 ? 5000 : 2000;
    let g = '';
    for (let v = 0; v <= mx; v += step) g += `<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--c-line)" ${v ? 'stroke-dasharray="3 4" opacity="0.75"' : ''}/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--c-muted)">${v ? '$' + v / 1000 + 'k' : '0'}</text>`;
    for (const r of rows) {
      const cx = L + cw * r.i + cw / 2, ok = r.have >= r.goal;
      g += `<rect x="${cx - bw / 2}" y="${y(r.have)}" width="${bw}" height="${Math.max(0, y(0) - y(r.have))}" rx="3.5" fill="${ok ? REV : 'var(--c-chart1)'}"><title>${MONTHS[r.i]}: ${money(r.have)} after fuel and expenses, ${money(r.goal)} fixed${r.est ? ' (from your usual week)' : ''}</title></rect>`;
      if (r.goal) g += `<line x1="${cx - bw / 2 - 4}" x2="${cx + bw / 2 + 4}" y1="${y(r.goal)}" y2="${y(r.goal)}" stroke="var(--c-ink)" stroke-width="2.5" stroke-linecap="round" ${r.est ? 'stroke-dasharray="4 3"' : ''}/>`;
      g += `<text x="${cx}" y="${H - 5}" text-anchor="middle" font-size="11" fill="var(--c-muted)">${narrow ? MONTHS[r.i][0] : MONTHS[r.i]}</text>`;
    }
    return g;
  };
  return h('section', { class: 'panel' },
    h('h2', {}, 'Covering your fixed costs'),
    h('div', { class: 'legend' },
      h('span', {}, h('i', { style: `background:${REV}` }), 'Covered'), h('span', {}, h('i', { style: 'background:var(--c-chart1)' }), 'Short'),
      h('span', {}, h('i', { style: 'background:var(--c-ink);height:3px' }), 'Fixed costs (dashed: your usual week)'),
      h('span', { class: 'muted' }, `${met} of ${withGoal} month${withGoal === 1 ? '' : 's'} covered`)),
    figure('What was left after fuel and expenses each month, against that month’s fixed costs', height, draw));
}

/* ---------- line haul split: your share against the carrier's and agent's ---------- */
export function haulSplit(d) {
  const shared = d.trips.filter(t => C.n(t.gross) > 0);
  if (!shared.length) return null;
  const gross = shared.reduce((a, t) => a + C.n(t.gross), 0), yours = shared.reduce((a, t) => a + C.n(t.lineHaul), 0);
  const fsc = shared.reduce((a, t) => a + C.n(t.fsc), 0), acc = shared.reduce((a, t) => a + C.n(t.other), 0);
  const cut = Math.max(0, gross - yours), all = gross + fsc + acc || 1;
  const parts = [['Your line haul', yours, REV], ['Fuel surcharge', fsc, 'var(--c-chart2)'], ['Accessorials', acc, 'var(--c-chart4)'], ['Carrier & agent', cut, 'var(--c-chart3)']].filter(p => p[1] > 0);
  const pct = gross ? yours / gross * 100 : 0;
  return h('section', { class: 'panel split-panel' },
    h('h2', {}, 'Who gets the load money'),
    h('p', { class: 'muted', style: 'margin:0 0 10px;font-size:13.5px' }, `${shared.length} load${shared.length === 1 ? '' : 's'} · you kept ${num(pct, 1)}% of ${money(gross)} line haul booked`),
    h('div', { class: 'split', role: 'img', 'aria-label': parts.map(p => `${p[0]} ${money(p[1])}`).join(', '), style: 'height:16px' },
      parts.map(p => h('i', { style: `width:${(p[1] / all * 100).toFixed(2)}%;background:${p[2]}` }))),
    h('ul', { class: 'dleg', style: 'margin-top:10px' }, parts.map(p => h('li', {}, h('i', { style: `background:${p[2]}` }), h('span', {}, p[0]), h('b', {}, `${Math.round(p[1] / all * 100)}%`), h('small', {}, moneyK(p[1]))))));
}

/* ---------- fuel surcharge against diesel bought ---------- */
export function fscVsFuel(d, year, today, { height = 170 } = {}) {
  const a = Array.from({ length: 12 }, () => ({ fsc: 0, fuel: 0 }));
  for (const t of d.trips) { const i = +String(t.date || '').slice(5, 7) - 1; if (i >= 0) a[i].fsc += C.n(t.fsc); }
  for (const f of d.fuel) { const i = +String(f.date || '').slice(5, 7) - 1; if (i >= 0 && f.type !== 'def') a[i].fuel += C.n(f.cost); }
  for (const w of d.fixed) { const i = +String(w.date || '').slice(5, 7) - 1; if (i >= 0) a[i].fuel -= C.fxDisc(w); }
  const fscAll = a.reduce((s, x) => s + x.fsc, 0), fuelAll = a.reduce((s, x) => s + Math.max(0, x.fuel), 0);
  if (!fscAll) return null;
  const last = Math.max(...a.map((x, i) => (x.fsc || x.fuel ? i : 0)), String(year) === today.slice(0, 4) ? +today.slice(5, 7) - 1 : 0);
  const ms = a.slice(0, last + 1);
  const draw = (W, H) => {
    const mx = Math.max(1, ...ms.map(x => Math.max(x.fsc, x.fuel)));
    const L = 40, B = 20, T = 14, cw = (W - L - 4) / ms.length, bw = Math.min(14, cw * 0.32), narrow = W < 420;
    const y = v => T + (H - T - B) * (1 - Math.max(0, v) / mx);
    let g = `<line x1="${L}" x2="${W}" y1="${y(0)}" y2="${y(0)}" stroke="var(--c-line)"/><line x1="${L}" x2="${W}" y1="${y(mx)}" y2="${y(mx)}" stroke="var(--c-line)" stroke-dasharray="3 4" opacity="0.75"/><text x="${L - 6}" y="${y(mx) + 4}" text-anchor="end" font-size="11" fill="var(--c-muted)">${moneyK(mx)}</text>`;
    ms.forEach((x, i) => {
      const cx = L + cw * i + cw / 2;
      g += `<rect x="${cx - bw - 1}" y="${y(x.fsc)}" width="${bw}" height="${y(0) - y(x.fsc)}" rx="3" fill="var(--c-chart2)"><title>${MONTHS[i]}: fuel surcharge ${money(x.fsc)}</title></rect>`;
      g += `<rect x="${cx + 1}" y="${y(x.fuel)}" width="${bw}" height="${y(0) - y(x.fuel)}" rx="3" fill="var(--c-chart1)"><title>${MONTHS[i]}: fuel ${money(x.fuel)}</title></rect>`;
      g += `<text x="${cx}" y="${H - 4}" text-anchor="middle" font-size="11" fill="var(--c-muted)">${narrow ? MONTHS[i][0] : MONTHS[i]}</text>`;
    });
    return g;
  };
  return h('section', { class: 'panel' },
    h('h2', {}, 'Fuel surcharge against fuel'),
    h('div', { class: 'legend' }, h('span', {}, h('i', { style: 'background:var(--c-chart2)' }), 'Fuel surcharge'), h('span', {}, h('i', { style: 'background:var(--c-chart1)' }), 'Fuel, after discounts'),
      h('span', { class: 'muted' }, fuelAll ? `Surcharge covered ${Math.round(fscAll / fuelAll * 100)}% of fuel` : '')),
    figure('Fuel surcharge paid against fuel bought, by month', height, draw));
}
