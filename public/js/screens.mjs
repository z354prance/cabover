// The app's screens. Each takes the app context and returns an element.
import { h, icon, money, moneyK, signed, num, fmtDate, fmtLong, today, daysUntil, MONTHS, toast, field } from './ui.mjs';
import { store, load, saveMeta } from './store.mjs';
import { post, api } from './api.mjs';
import * as C from './calc.mjs';
import * as Fb from './feedback.mjs';
import * as P from './prefs.mjs';

import { serviceAlerts } from './tools.mjs';
import * as Dash from './dash.mjs';
import { IFTA_QUARTERS, IFTA_RATES, IFTA_STATES, calcIftaQuarter, quarterOf } from './ifta.mjs';
export { loadcheck, maintenance } from './tools.mjs';

const D = () => store.data;

function head(title, sub, ...right) {
  const kids = right.flat(Infinity).filter(Boolean);
  return h('div', { class: 'pagehead' },
    h('div', { class: 'ph-title' }, h('h1', {}, title), sub ? h('p', { class: 'sub' }, sub) : null),
    kids.length ? h('div', { class: 'row ph-acts', style: 'gap:8px' }, kids) : null);
}
// The year picker lives in the desktop sidebar and mobile bar now; add buttons live in each page header (desktop) and + FAB (phone).
const yearPicker = () => null;
const addBtn = () => null;
const empty = msg => h('div', { class: 'empty' }, msg);

function ledgerTabs(kind) {
  return h('div', { class: 'ledg-tabs', role: 'navigation', 'aria-label': 'Ledger views' },
    [['trips', 'Trips'], ['fuel', 'Fuel'], ['expenses', 'Expenses']].map(([id, lbl]) =>
      h('a', { href: `#/${id}`, class: kind === id ? 'on' : null, 'aria-current': kind === id ? 'page' : null }, lbl)));
}

/** Master-detail split ledger: left filterable list, right live inspector (phone taps open detail with Back). */
function splitLedger({ items, kind, noun, idOf = r => r.id, row, detail, amount, text, fmt = v => money(v, true), extraPills = null }) {
  let month = '', query = '', limit = 60, selId = items.length ? idOf(items[0]) : null;
  const months = [...new Set(items.map(r => String(r.date || '').slice(5, 7)).filter(Boolean))].sort().reverse();
  const sel = h('select', { class: 'pill', 'aria-label': 'Month', onchange: e => { month = e.target.value; limit = 60; draw(); } },
    h('option', { value: '' }, 'All months'), months.map(m => h('option', { value: m }, MONTHS[+m - 1])));
  const find = h('input', { type: 'search', class: 'lfind', placeholder: `Filter ${noun}…`, 'aria-label': `Filter ${noun}`, oninput: e => { query = e.target.value.trim().toLowerCase(); limit = 60; draw(); } });
  const line = h('p', { class: 'lsum', 'aria-live': 'polite' });
  const listOut = h('div', { class: 'sl-rows' });
  const inspOut = h('div', { class: 'sl-insp' });
  const root = h('div', { class: 'split-ledger' },
    h('div', { class: 'sl-list' },
      h('div', { class: 'ltools' }, extraPills, sel, find, line),
      listOut),
    h('div', { class: 'sl-detail' }, inspOut));

  function drawInspector(hit) {
    const picked = hit.find(r => idOf(r) === selId) || hit[0] || null;
    if (!picked) {
      inspOut.replaceChildren(h('div', { class: 'sl-empty' }, query || month ? `No ${noun} match your filter.` : `Select any ${noun.replace(/s$/, '')} or add a new one.`));
      return;
    }
    selId = idOf(picked);
    const back = h('button', { type: 'button', class: 'quiet sl-back', onclick: () => root.classList.remove('has-detail') },
      icon('back', 16), h('span', {}, `Back to ${noun}`));
    inspOut.replaceChildren(back, detail(picked));
  }

  function draw() {
    const hit = items.filter(r => (!month || String(r.date || '').slice(5, 7) === month) && (!query || text(r).toLowerCase().includes(query)));
    const tot = hit.reduce((a, r) => a + amount(r), 0);
    line.replaceChildren(h('b', {}, String(hit.length)), ` ${hit.length === 1 ? noun.replace(/s$/, '') : noun}`, ...(hit.length ? [' · ', h('b', {}, fmt(tot))] : []));
    if (!hit.length) {
      listOut.replaceChildren(h('div', { class: 'empty' }, query || month ? `No ${noun} match.` : `No ${noun} yet.`));
      drawInspector([]);
      return;
    }
    if (!hit.some(r => idOf(r) === selId)) selId = idOf(hit[0]);
    const shown = hit.slice(0, limit), groups = [];
    for (const r of shown) { const k = String(r.date || '').slice(0, 7); if (groups.at(-1)?.k !== k) groups.push({ k, rows: [] }); groups.at(-1).rows.push(r); }
    listOut.replaceChildren(...groups.map(g => {
      const all = hit.filter(r => String(r.date || '').startsWith(g.k));
      return h('section', { class: 'mgroup' },
        h('div', { class: 'mhead' }, h('span', {}, g.k ? `${MONTHS[+g.k.slice(5) - 1]} ${g.k.slice(0, 4)}` : 'No date'), h('span', {}, `${all.length} · ${fmt(all.reduce((a, r) => a + amount(r), 0))}`)),
        h('div', { class: 'list' }, g.rows.map(r => {
          const id = idOf(r);
          const btn = row(r, id === selId, () => {
            selId = id;
            for (const b of listOut.querySelectorAll('[data-sl-id]')) b.setAttribute('aria-current', b.dataset.slId === String(id) ? 'true' : 'false');
            root.classList.add('has-detail');
            drawInspector(hit);
          });
          btn.dataset.slId = String(id);
          if (id === selId) btn.setAttribute('aria-current', 'true');
          return btn;
        })));
    }), ...(hit.length > limit ? [h('button', { type: 'button', class: 'quiet more-btn', onclick: () => { limit += 120; draw(); } }, `Show ${Math.min(120, hit.length - limit)} more`)] : []));
    drawInspector(hit);
  }
  draw();
  return root;
}

/**
 * A list with a month menu and a quick filter, grouped by month with each month's count and total,
 * 60 rows at a time. Filtering redraws only the list, so the box you're typing in keeps its place.
 */
function monthList({ items, row, amount, text, noun, wrap = 'list', fmt = v => money(v, true) }) {
  let month = '', query = '', limit = 60;
  const months = [...new Set(items.map(r => String(r.date || '').slice(5, 7)).filter(Boolean))].sort().reverse();
  const sel = h('select', { class: 'pill', 'aria-label': 'Month', onchange: e => { month = e.target.value; limit = 60; draw(); } },
    h('option', { value: '' }, 'All months'), months.map(m => h('option', { value: m }, MONTHS[+m - 1])));
  const find = h('input', { type: 'search', class: 'lfind', placeholder: `Filter ${noun}…`, 'aria-label': `Filter ${noun}`, oninput: e => { query = e.target.value.trim().toLowerCase(); limit = 60; draw(); } });
  const line = h('p', { class: 'lsum', 'aria-live': 'polite' });
  const out = h('div', { class: 'mlist' });
  function draw() {
    const hit = items.filter(r => (!month || String(r.date || '').slice(5, 7) === month) && (!query || text(r).toLowerCase().includes(query)));
    const tot = hit.reduce((a, r) => a + amount(r), 0);
    line.replaceChildren(h('b', {}, String(hit.length)), ` ${hit.length === 1 ? noun.replace(/s$/, '') : noun}`, ...(hit.length ? [' · ', h('b', {}, fmt(tot))] : []));
    if (!hit.length) { out.replaceChildren(h('div', { class: 'empty' }, query || month ? `No ${noun} match.` : `No ${noun} yet.`)); return; }
    const shown = hit.slice(0, limit), groups = [];
    for (const r of shown) { const k = String(r.date || '').slice(0, 7); if (groups.at(-1)?.k !== k) groups.push({ k, rows: [] }); groups.at(-1).rows.push(r); }
    out.replaceChildren(...groups.map(g => {
      const all = hit.filter(r => String(r.date || '').startsWith(g.k));
      return h('section', { class: 'mgroup' },
        h('div', { class: 'mhead' }, h('span', {}, g.k ? `${MONTHS[+g.k.slice(5) - 1]} ${g.k.slice(0, 4)}` : 'No date'), h('span', {}, `${all.length} · ${fmt(all.reduce((a, r) => a + amount(r), 0))}`)),
        h('div', { class: wrap }, g.rows.map(row)));
    }), ...(hit.length > limit ? [h('button', { type: 'button', class: 'quiet more-btn', onclick: () => { limit += 120; draw(); } }, `Show ${Math.min(120, hit.length - limit)} more`)] : []));
  }
  draw();
  return [h('div', { class: 'ltools' }, sel, find, line), out];
}

function entryRow(ctx, kind, r) {
  const T = {
    fuel: () => ({ tag: r.type in C.FUEL_TYPES ? r.type : 'other', tagText: C.FUEL_TYPES[r.type] || 'Fuel', title: r.loc || 'Fuel stop', sub: [fmtDate(r.date), r.gal ? num(r.gal, 1) + ' gal' : '', r.gal && r.cost ? money(r.cost / r.gal, true) + '/gal' : '', r.trip ? 'Trip ' + r.trip : ''], amt: -C.n(r.cost) }),
    trips: () => ({ ic: 'truck', tone: 'g', title: `Trip ${r.trip || ''}${r.customer ? ' · ' + r.customer : ''}`, sub: [fmtDate(r.date), [r.pickup, r.delivery].filter(Boolean).join(' → '), r.actual ? num(r.actual) + ' mi' : ''], amt: C.tripRevenue(r) }),
    expenses: () => ({ ic: 'receipt', tone: 'm', title: r.desc ? `${P.catLabel(r.cat)} · ${r.desc}` : P.catLabel(r.cat), sub: [fmtDate(r.date), r.trip ? 'Trip ' + r.trip : '', r.student ? D().students.find(x => x.id === r.student)?.name : ''], amt: -C.n(r.cost) }),
    // A settlement shows what it took out, as a plain amount: load pay is on Trips, so this isn't money lost.
    fixed: () => ({ date: r.date, title: r.source === 'prime' ? 'Prime settlement' : r.source === 'statement' ? (r.note || 'Settlement').replace(/ \(from PDF\)$/, '') : 'Settlement week',
      sub: [C.fxDisc(r) ? `fuel discount ${money(C.fxDisc(r), true)}` : '', C.fxCred(r) ? `other pay ${money(C.fxCred(r), true)}` : ''].filter(Boolean).length
        ? [C.fxDisc(r) ? `fuel discount ${money(C.fxDisc(r), true)}` : '', C.fxCred(r) ? `other pay ${money(C.fxCred(r), true)}` : '']
        : [`${(r.items || []).length} lines`],
      plain: money(C.fxSum(r), true), note: r.source === 'prime' || r.source === 'statement' ? 'from PDF' : 'by hand' }),
  }[kind]();
  return h('button', { type: 'button', class: 'item', onclick: () => ctx.go(`edit/${kind}/${r.id}`) },
    T.date ? h('span', { class: 'ic dt', title: `Week ending ${fmtDate(T.date)}` }, h('small', {}, MONTHS[+T.date.slice(5, 7) - 1] || ''), String(+T.date.slice(8, 10) || '—'))
      : T.tag ? h('span', { class: `ftag ${T.tag}` }, T.tagText) : h('span', { class: `ic ${T.tone}` }, icon(T.ic, 18)),
    h('span', { class: 't' }, h('b', {}, T.title), h('small', {}, T.sub.filter(Boolean).join(' · '))),
    T.plain != null ? h('span', { class: 'amt plain' }, T.plain, h('small', {}, T.note)) : h('span', { class: 'amt ' + (T.amt >= 0 ? 'in' : 'out') }, signed(T.amt)),
    // Every row keeps a slot after the amount, so amounts line up down the page; a paperclip means a receipt is attached.
    h('span', { class: 'rc' }, (kind === 'fuel' || kind === 'expenses') && hasReceipt(r.id) ? h('span', { title: 'Receipt attached', 'aria-label': 'Receipt attached', role: 'img' }, icon('clip', 17)) : null));
}

/**
 * The top of a list page: one dark card with the main figure, a line under it and a split bar with its legend,
 * beside up to three small figure cards.
 */
function listHead({ k, big, meta, split = [], total, stats = [], fmt = v => money(v) }) {
  const sum = total || split.reduce((a, x) => a + x[1], 0) || 1;
  return h('section', { class: 'fuelhead' + (stats.filter(Boolean).length ? '' : ' solo') },
    h('div', { class: 'fh-main' },
      h('span', { class: 'fh-k' }, k), h('b', { class: 'fh-big' }, big), meta ? h('span', { class: 'fh-meta' }, meta) : null,
      split.length ? h('div', { class: 'split', role: 'img', 'aria-label': split.map(([l, v]) => `${l} ${fmt(v)}`).join(', ') },
        split.map(([, v, c]) => h('i', { style: `width:${(v / sum * 100).toFixed(2)}%;background:${c}` }))) : null,
      split.length ? h('ul', { class: 'dleg' }, split.map(([l, v, c]) => h('li', {}, h('i', { style: `background:${c}` }), h('span', {}, l), h('b', {}, fmt(v))))) : null),
    h('div', { class: 'fh-stats' }, stats.filter(Boolean).map(([kk, v, sub, cls]) => h('div', { class: 'fh-stat' }, h('span', {}, kk), h('b', {}, v), sub ? h('small', { class: cls || '' }, sub) : null))));
}
const SPLIT_COLORS = ['var(--c-chart1)', 'var(--c-chart2)', 'var(--c-chart3)', 'var(--c-chart4)', 'color-mix(in srgb,var(--c-chart2) 45%,var(--c-bg))', 'color-mix(in srgb,var(--c-muted) 60%,var(--c-bg))'];
const hasReceipt = id => D().receipts.some(r => r.expense === id);

/* ---------------- Home ---------------- */
/**
 * "Needs a look": one short strip under This week. The items roll across slowly and stop while you point
 * at or tab into them; with reduced motion they sit still and scroll sideways.
 */
function needsSidecar(items) {
  return h('section', { class: 'side-sec lamps', 'aria-label': 'Needs a look' },
    h('div', { class: 'side-hd' }, h('span', { class: 'kicker' }, 'Needs a look'),
      items.length ? h('span', { class: 'lamp-cnt' }, String(items.length)) : null),
    items.length
      ? h('div', { class: 'lamp-list' }, items.map(([text, href, urgent]) =>
          h('a', { href, class: 'lamp-row' + (urgent ? ' urgent' : '') },
            h('span', { class: 'lamp-txt' }, h('i', { 'aria-hidden': 'true' }), h('span', {}, text)),
            h('span', { class: 'lamp-go', 'aria-hidden': 'true' }, '→'))))
      : h('p', { class: 'muted small', style: 'margin:0' }, 'All checks look clear right now.'));
}

export function home(ctx) {
  const d = D(), T = C.totals(d);
  const isThisYear = store.year === today().slice(0, 4);
  const idx = C.byTrip(d);
  const BE = P.breakEven(T);
  const losing = d.trips.filter(t => { const c = C.tripCalc(t, idx); return BE && c.rpm != null && c.rpm < BE; });
  const loose = P.homeShows('receipts') ? d.receipts.filter(r => !r.expense) : [];
  const losingShown = P.homeShows('losing') ? losing : [];
  const recent = [...d.fuel.map(r => ['fuel', r]), ...d.trips.map(r => ['trips', r]), ...d.expenses.map(r => ['expenses', r]), ...d.fixed.map(r => ['fixed', r])]
    .sort((a, b) => String(b[1].date || '').localeCompare(String(a[1].date || ''))).slice(0, 8);
  const nothing = !d.trips.length && !d.fuel.length && !d.expenses.length && !d.fixed.length;
  const service = P.homeShows('service') ? serviceAlerts() : [];
  const wk = isThisYear && P.homeShows('week') && !nothing ? C.weekSummary(d, today()) : null;

  // Home's main column blocks inside the Floating Workspace Sheet (This week and Needs a look move to the Cab Sidecar).
  const blocks = {
    kpis: () => Dash.minis(d, T, store.year, today()),
    chart: () => Dash.inOut(d, store.year, today()),
    diesel: () => Dash.dieselPrice(d),
    goal: () => Dash.fixedGoal(d, store.year, today(), (store.template.items || []).reduce((a, i) => a + C.n(i.amt), 0)),
    split: () => Dash.haulSplit(d),
    fsc: () => Dash.fscVsFuel(d, store.year, today()),
    latest: () => h('section', { class: 'panel latest-panel' },
      h('div', { class: 'latest-hd' }, h('h2', {}, 'Latest activity'),
        h('div', { class: 'row', style: 'gap:10px' },
          recent.length ? h('span', { class: 'muted', style: 'font-size:12.5px;font-weight:600' }, `${recent.length} recent`) : null,
          h('a', { href: '#/trips', class: 'small', style: 'font-weight:700' }, 'Trips →'))),
      h('div', { class: 'list' }, recent.length ? recent.map(([k, r]) => entryRow(ctx, k, r)) : empty('Nothing logged yet.'))),
    cats: () => Dash.expenseBars(ctx, d),
  };
  const splitEl = P.homeShows('dollar') ? Dash.dollarSplit(T) : null;
  const gauge = (k, v) => h('div', { class: 'hero-g' }, h('span', {}, k), h('b', {}, v));
  const gauges = (T.keptPerMile != null || T.miles || T.mpg || BE) ? h('div', { class: 'hero-gauges' },
    T.keptPerMile != null ? gauge('Kept / mi', money(T.keptPerMile, true)) : null,
    T.miles ? gauge('Miles', num(T.miles)) : null,
    T.mpg ? gauge('Diesel mpg', num(T.mpg, 1)) : null,
    BE ? gauge('Break-even', `${money(BE, true)}/mi`) : null) : null;
  const arc = Dash.keepArc(T);
  const hero = h('section', { class: 'hero cockpit-hero' + (T.net < 0 ? ' neg' : '') },
    h('div', { class: 'hero-top' },
      h('div', { class: 'hero-main' },
        h('span', { class: 'k' }, 'You keep, after every cost'),
        h('span', { class: 'big' }, money(T.net)),
        h('span', { class: 'meta' },
          T.rev ? h('span', {}, h('b', {}, money(T.rev)), ' earned') : null,
          T.costs ? h('span', {}, h('b', {}, money(T.costs)), ' total costs') : null)),
      arc),
    gauges,
    splitEl);

  const lampItems = [
    ...service.map(({ i, s }) => [`${i.name}: ${s.state === 'over' ? 'overdue' : 'due soon'}${s.miles != null ? ` (${s.miles < 0 ? num(-s.miles) + ' mi over' : num(s.miles) + ' mi left'})` : ''}`, '#/maintenance', s.state === 'over']),
    loose.length ? [`${loose.length} receipt${loose.length > 1 ? 's' : ''} to sort`, '#/receipts'] : null,
    losingShown.length ? [`${losingShown.length} trip${losingShown.length > 1 ? 's' : ''} below break-even`, '#/trips?sort=worst'] : null,
  ].filter(Boolean);

  const sideBlocks = [
    !nothing && P.homeShows('needs') && lampItems.length ? needsSidecar(lampItems) : null,
    wk ? weekCard(ctx, wk) : null,
  ].filter(Boolean);

  // Combine all enabled Home charts & breakdowns into one full-width tabbed chart panel.
  const CHART_IDS = new Set(['chart', 'diesel', 'cats', 'goal', 'fsc']);
  const order = P.homeOrder().filter(id => id !== 'week' && id !== 'needs' && P.homeShows(id));
  const enabledCharts = order.filter(id => CHART_IDS.has(id));
  const usualWeek = (store.template.items || []).reduce((a, i) => a + C.n(i.amt), 0);
  let chartPlaced = false;
  const mainBlocks = nothing ? [] : order.map(id => {
    if (CHART_IDS.has(id)) {
      if (chartPlaced) return null;
      chartPlaced = true;
      const el = Dash.homeCharts(ctx, d, store.year, today(), { usualWeek, enabled: enabledCharts });
      if (el) el.classList.add('hg-full');
      return el;
    }
    const el = blocks[id]?.();
    if (!el) return null;
    el.classList.add('hg-' + P.homeSize(id));
    return el;
  }).filter(Boolean);

  return h('div', { style: 'display:flex;flex-direction:column;gap:16px' },
    head(store.company.name || ctx.session.workspace.name, isThisYear ? `${store.year} so far` : `${store.year} at a glance`, ctx.addBtn(null, 'Log entry')),
    ctx.session.feedback ? Fb.homeNote() : null,
    // "Welcome" only for a brand-new business; a new year for an existing one just says it's empty.
    nothing ? (store.years.filter(y => y !== store.year).length
      ? h('section', { class: 'panel note' }, h('h2', {}, `Nothing in ${store.year} yet`),
        h('p', { style: 'margin:0' }, ctx.canWrite ? 'Use + Log entry to record a fuel stop, trip or expense. Earlier years are in the year menu.' : 'Earlier years are in the year menu.'))
      : h('section', { class: 'panel note' }, h('h2', {}, 'Welcome to Cabover'),
        h('p', { style: 'margin:0' }, ctx.canWrite ? 'Use + Log entry to add your first fuel stop, trip or expense. Have a backup? Import it in Settings.' : 'Nothing has been logged for this year yet.'))) : null,
    h('div', { class: 'cockpit' + (sideBlocks.length ? '' : ' solo') },
      hero,
      sideBlocks.length ? h('aside', { class: 'cockpit-side', 'aria-label': 'Weekly summary and alerts' }, sideBlocks) : null,
      !nothing ? h('div', { class: 'cockpit-rest' }, h('div', { class: 'homegrid' }, mainBlocks)) : null));
}
/** This week so far, next to last week, in the right Cab Sidecar. */
function weekCard(ctx, w) {
  const a = w.now, b = w.before;
  const d = b.rev || b.costs ? a.net - b.net : null;
  return h('section', { class: 'side-sec week' },
    h('div', { class: 'side-hd' },
      h('span', { class: 'kicker' }, 'This week'),
      h('span', { class: 'muted', style: 'font-size:12.5px;font-weight:600' }, `${fmtDate(w.from)} – ${fmtDate(w.to)}`)),
    !a.rev && !a.costs ? h('p', { class: 'muted small', style: 'margin:0' }, `Nothing logged since Monday yet.${b.rev ? ` Last week you kept ${money(b.net)}.` : ''}`) : [
      h('div', { class: 'wk-body' },
        h('div', { class: 'wk-hero' },
          h('b', { class: 'wk-big' + (a.net < 0 ? ' neg' : '') }, money(a.net)),
          d != null ? h('span', { class: 'wk-delta ' + (d >= 0 ? 'up' : 'dn') }, `${d >= 0 ? '▲' : '▼'} ${money(Math.abs(d))} vs last wk (${money(b.net)})`) : null),
        h('div', { class: 'wk-grid' },
          h('div', {}, h('span', {}, 'Loads'), h('b', {}, String(w.loads)), a.miles ? h('small', {}, `${num(a.miles)} mi`) : null),
          h('div', {}, h('span', {}, 'Rate/mi'), h('b', {}, a.revPerMile ? money(a.revPerMile, true) : '—'), b.revPerMile ? h('small', {}, `vs ${money(b.revPerMile, true)}`) : null),
          h('div', {}, h('span', {}, 'Fuel'), h('b', {}, money(a.fuel)), a.mpg ? h('small', {}, `${num(a.mpg, 1)} mpg`) : null)),
        w.best ? h('a', { href: `#/edit/trips/${w.best.t.id}`, class: 'wk-best' },
          h('span', {}, `Best load: ${[w.best.t.pickup, w.best.t.delivery].filter(Boolean).join(' → ') || 'Trip ' + w.best.t.trip} · ${money(w.best.c.rpm, true)}/mi`),
          h('span', { 'aria-hidden': 'true' }, '→')) : null),
      !w.settled ? h('span', { class: 'hint', style: 'margin:0' }, 'Fixed costs show up once this week’s settlement is logged.') : null]);
}
const kpi = (k, v, s) => h('div', { class: 'kpi' }, h('span', {}, k), h('b', {}, v), s ? h('small', {}, s) : null);

/* ---------------- Trips (Concept A Master-Detail) ---------------- */
const recFor = id => D().receipts.find(r => r.expense === id);
function receiptPreviewCard(ctx, rec, kind, item) {
  if (rec) {
    return h('div', { class: 'sl-rec' },
      String(rec.type).startsWith('image/')
        ? h('a', { href: `#/edit/receipts/${rec.id}`, class: 'sl-rec-img' }, h('img', { src: `/api/files/${rec.asset}`, alt: rec.name || 'Receipt' }))
        : h('a', { href: `#/edit/receipts/${rec.id}`, class: 'sl-rec-doc' }, icon('doc', 20), h('span', {}, rec.name || 'Receipt PDF')),
      h('div', { class: 'sl-rec-info' },
        h('b', {}, rec.name || 'Attached receipt'),
        h('small', { class: 'muted' }, fmtDate(rec.date)),
        h('a', { href: `#/edit/receipts/${rec.id}`, class: 'small', style: 'font-weight:700' }, 'Open receipt →')));
  }
  if (!ctx.canWrite) return null;
  return h('div', { class: 'sl-rec empty' },
    h('span', { class: 'muted small' }, 'No receipt photo attached yet.'),
    h('button', { type: 'button', class: 'quiet small-btn', onclick: () => ctx.snapReceipt({ id: item.id, kind, date: item.date, from: 'file', onSaved: () => ctx.go(kind, { replace: true }) }) }, '+ Attach receipt'));
}

export function trips(ctx, q) {
  const d = D(), idx = C.byTrip(d), T = C.totals(d);
  const sort = q.sort || 'new';
  let list = d.trips.map(t => ({ t, c: C.tripCalc(t, idx), date: t.date }));
  if (sort === 'best') list.sort((a, b) => (b.c.rpm ?? -1) - (a.c.rpm ?? -1));
  else if (sort === 'worst') list.sort((a, b) => a.c.kept - b.c.kept);
  const BE = P.breakEven(T);
  const pill = (k, label) => h('button', { type: 'button', class: 'pill', 'aria-pressed': String(sort === k), onclick: () => ctx.go(`trips?sort=${k}`, { replace: true }) }, label);
  const tripRow = ({ t, c }, _on, pick) => {
    const bad = c.kept < 0 || (BE && c.rpm != null && c.rpm < BE);
    const route = [t.pickup, t.delivery].filter(Boolean).join(' → ') || `Trip ${t.trip || ''}`;
    const sub = [fmtDate(t.date), t.trip ? '#' + t.trip : '', t.customer, t.actual ? num(t.actual) + ' mi' : ''].filter(Boolean).join(' · ');
    return h('button', { type: 'button', class: 'item sl-row' + (bad ? ' bad' : ''), onclick: pick },
      h('span', { class: 't' }, h('b', {}, route), h('small', {}, sub)),
      h('span', { class: 'amt ' + (bad ? 'out' : 'in') }, money(c.kept),
        c.rpm != null ? h('small', { style: bad ? 'color:var(--c-negative)' : '' }, `${money(c.rpm, true)}/mi`) : null));
  };
  const tripDetail = ({ t, c }) => {
    const bad = c.kept < 0 || (BE && c.rpm != null && c.rpm < BE);
    const route = [t.pickup, t.delivery].filter(Boolean).join(' → ') || `Trip ${t.trip || ''}`;
    const k = C.tripKey(t.trip);
    const nFuel = k ? d.fuel.filter(f => C.tripKey(f.trip) === k).length : 0;
    const nExp = k ? d.expenses.filter(e => C.tripKey(e.trip) === k).length : 0;
    const qs = t.trip ? `?trip=${encodeURIComponent(t.trip)}` : '';
    return h('div', { class: 'sl-card' },
      h('div', { class: 'sl-head' },
        h('div', {},
          h('div', { class: 'sl-eyebrow' }, [fmtDate(t.date), t.trip ? `Trip #${t.trip}` : '', t.customer, t.load ? `Load ${t.load}` : ''].filter(Boolean).join(' · ')),
          h('h2', { class: 'sl-title' }, route)),
        c.rpm != null ? h('span', { class: 'chip ' + (bad ? 'bad' : 'ok') }, `${money(c.rpm, true)}/mi`) : null),
      h('div', { class: 'sl-metrics four' },
        h('div', { class: 'sl-m' }, h('span', {}, 'Pay'), h('b', {}, money(c.pay, true))),
        h('div', { class: 'sl-m' }, h('span', {}, 'Fuel'), h('b', { class: 'neg' }, `−${money(c.fuel, true)}`)),
        h('div', { class: 'sl-m' }, h('span', {}, 'Other'), h('b', {}, `−${money(c.exp, true)}`)),
        h('div', { class: 'sl-m keep' + (c.kept < 0 ? ' neg' : '') }, h('span', {}, c.kept < 0 ? 'Lost' : 'Kept'), h('b', {}, money(c.kept, true)))),
      h('div', { class: 'sl-kv' },
        h('div', {}, h('span', {}, 'Line haul: '), h('b', {}, money(C.n(t.lineHaul), true))),
        h('div', {}, h('span', {}, 'Fuel surcharge: '), h('b', {}, money(C.n(t.fsc), true))),
        t.other ? h('div', {}, h('span', {}, 'Accessorials: '), h('b', {}, money(C.n(t.other), true))) : null,
        h('div', {}, h('span', {}, 'Miles: '), h('b', {}, t.actual ? `${num(t.actual)} mi` : '—')),
        t.trailer ? h('div', {}, h('span', {}, 'Trailer: '), h('b', {}, t.trailer)) : null,
        k ? h('div', {}, h('span', {}, 'Linked entries: '), h('b', {}, `${nFuel} fuel · ${nExp} exp`)) : null),
      bad && BE && c.rpm != null && c.rpm < BE ? h('p', { class: 'warn', style: 'margin:0' }, `Paid ${money(c.rpm, true)}/mi, below your ${money(BE, true)}/mi break-even rate.`) : null,
      t.note ? h('div', { class: 'sl-note' }, h('b', {}, 'Note: '), t.note) : null,
      h('div', { class: 'row sl-acts' },
        h('button', { type: 'button', onclick: () => ctx.go(`edit/trips/${t.id}`) }, ctx.canWrite ? 'Edit trip' : 'Open trip'),
        ctx.canWrite ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go(`new/fuel${qs}`) }, '+ Add fuel') : null,
        ctx.canWrite ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go(`new/expenses${qs}`) }, '+ Add expense') : null));
  };
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Trips', store.year, ledgerTabs('trips'), ctx.addBtn('new/trips', 'Add trip')),
    d.trips.length ? (() => {
      const kept = list.reduce((a, x) => a + x.c.kept, 0), fuel = list.reduce((a, x) => a + x.c.fuel, 0), exp = list.reduce((a, x) => a + x.c.exp, 0);
      const best = [...list].filter(x => x.c.rpm != null).sort((a, b) => b.c.rpm - a.c.rpm)[0];
      const set = P.breakEvenRate() != null;
      const below = BE ? list.filter(x => x.c.rpm != null && x.c.rpm < BE).length : 0;
      return listHead({ k: `Pay from ${d.trips.length} loads in ${store.year}`, big: money(T.freight), meta: T.miles ? `${money(T.freight / T.miles, true)} a mile · ${num(T.miles)} miles · ${money(T.freight / d.trips.length)} a load` : '',
        split: [['Kept after fuel & expenses', Math.max(0, kept), 'var(--c-positive)'], ['Fuel', fuel, 'var(--c-chart1)'], ['Expenses', exp, 'var(--c-chart4)']], total: Math.max(T.freight, 1),
        stats: [
          BE ? ['Break-even', money(BE, true) + '/mi', set ? `your rate · books say ${T.breakEven ? money(T.breakEven, true) : '—'}` : 'every cost divided by miles'] : null,
          best ? ['Best rate', money(best.c.rpm, true) + '/mi', `${[best.t.pickup, best.t.delivery].filter(Boolean).join(' → ')} · ${fmtDate(best.t.date)}`] : null,
          ['Below break-even', String(below), below ? 'loads below break-even' : 'none this year', below ? 'up' : 'down']] });
    })() : null,
    splitLedger({
      items: list, kind: 'trips', noun: 'trips', idOf: x => x.t.id,
      row: tripRow, detail: tripDetail, amount: x => x.c.pay,
      text: ({ t }) => [t.trip, t.customer, t.pickup, t.delivery, t.trailer, t.revenue].join(' '),
      extraPills: h('div', { class: 'pills' }, pill('new', 'Newest'), pill('best', 'Best rate'), pill('worst', 'Least kept')),
    }),
    h('p', { class: 'muted', style: 'font-size:13px;margin:0' }, 'Kept is the trip’s pay minus its own fuel and expenses. Fixed costs are counted for the year, in the break-even rate.'));
}

/* ---------------- Fuel (Concept A Master-Detail) ---------------- */
function fuelHead(d, T) {
  if (!d.fuel.length) return null;
  const diesel = d.fuel.filter(f => f.type === 'diesel');
  // "Lately" counts back from the latest fill, so a past year shows its last month, not an empty one.
  const last = diesel.reduce((a, f) => (f.date > a ? f.date : a), '');
  const back = days => new Date(Date.parse(last || today()) - days * 864e5).toISOString().slice(0, 10);
  const recent = diesel.filter(f => f.date > back(30)), prev = diesel.filter(f => f.date <= back(30) && f.date > back(60));
  const ppgOf = list => { const g = list.reduce((a, f) => a + C.n(f.gal), 0); return g ? list.reduce((a, f) => a + C.n(f.cost), 0) / g : null; };
  const mpgOf = list => { const full = list.filter(f => !f.partial && C.n(f.miles) && C.n(f.gal)); const g = full.reduce((a, f) => a + C.n(f.gal), 0); return g ? full.reduce((a, f) => a + C.n(f.miles), 0) / g : null; };
  const p30 = ppgOf(recent), pPrev = ppgOf(prev), m30 = mpgOf(recent);
  const types = {};
  for (const f of d.fuel) { const k = f.type in C.FUEL_TYPES ? f.type : 'other'; types[k] = (types[k] || 0) + C.n(f.cost); }
  const TCOL = { diesel: 'var(--c-chart1)', reefer: 'var(--c-chart3)', def: 'var(--c-chart4)', other: 'var(--c-muted)' };
  const split = Object.entries(types).sort((a, b) => b[1] - a[1]);
  const chg = p30 != null && pPrev != null ? p30 - pPrev : null;
  const stat = (k, v, sub, cls) => h('div', { class: 'fh-stat' }, h('span', {}, k), h('b', {}, v), sub ? h('small', { class: cls || '' }, sub) : null);
  return h('section', { class: 'fuelhead' },
    h('div', { class: 'fh-main' },
      h('span', { class: 'fh-k' }, `Fuel in ${store.year}, after discounts`),
      h('b', { class: 'fh-big' }, money(T.fuel)),
      h('span', { class: 'fh-meta' }, T.miles ? [h('b', {}, money(T.fuel / T.miles, true)), ' a mile · '] : '', `${num(diesel.reduce((a, f) => a + C.n(f.gal), 0))} gal of diesel · ${d.fuel.length} stops`),
      h('div', { class: 'split', role: 'img', 'aria-label': split.map(([k, v]) => `${C.FUEL_TYPES[k] || 'Other'} ${money(v)}`).join(', ') },
        split.map(([k, v]) => h('i', { style: `width:${(v / T.fuelLog * 100).toFixed(2)}%;background:${TCOL[k]}` }))),
      h('ul', { class: 'dleg' }, split.map(([k, v]) => h('li', {}, h('i', { style: `background:${TCOL[k]}` }), h('span', {}, C.FUEL_TYPES[k] || 'Other'), h('b', {}, money(v)))))),
    h('div', { class: 'fh-stats' },
      stat('Diesel, latest 30 days', p30 != null ? '$' + p30.toFixed(3) : (T.ppg ? '$' + T.ppg.toFixed(3) : '—'),
        chg != null ? `${chg > 0 ? '▲' : chg < 0 ? '▼' : ''} ${Math.abs(chg * 100).toFixed(1)}¢ from the month before` : (T.ppg ? 'a gallon, this year' : ''), chg > 0.005 ? 'up' : chg < -0.005 ? 'down' : ''),
      stat('Mileage', m30 ? num(m30, 2) + ' mpg' : T.mpg ? num(T.mpg, 2) + ' mpg' : '—', m30 && T.mpg ? `latest 30 days · ${num(T.mpg, 2)} for the year` : 'full fills only'),
      T.disc ? stat('Fuel discounts', money(T.disc), `${Math.round(T.disc / (T.fuelLog || 1) * 100)}% off the pump, from settlements`) : stat('At the pump', money(T.fuelLog), 'before any discounts')));
}

export function fuel(ctx, q) {
  const d = D(), T = C.totals(d), type = q.type || 'all';
  const list = d.fuel.filter(f => type === 'all' || f.type === type);
  const byState = {};
  for (const f of d.fuel.filter(x => x.type === 'diesel')) { const st = (String(f.loc || '').match(/\b([A-Z]{2})\b\s*$/) || [])[1] || '—'; byState[st] = (byState[st] || 0) + C.n(f.gal); }
  const pill = (k, label) => h('button', { type: 'button', class: 'pill', 'aria-pressed': String(type === k), onclick: () => ctx.go(`fuel?type=${k}`, { replace: true }) }, label);
  const fuelRow = (r, _on, pick) => {
    const tag = r.type in C.FUEL_TYPES ? r.type : 'other';
    const sub = [fmtDate(r.date), r.gal ? num(r.gal, 1) + ' gal' : '', r.gal && r.cost ? money(r.cost / r.gal, true) + '/gal' : '', r.trip ? 'Trip ' + r.trip : ''].filter(Boolean).join(' · ');
    return h('button', { type: 'button', class: 'item sl-row', onclick: pick },
      h('span', { class: `ftag ${tag}` }, C.FUEL_TYPES[r.type] || 'Fuel'),
      h('span', { class: 't' }, h('b', {}, r.loc || 'Fuel stop'), h('small', {}, sub)),
      h('span', { class: 'amt out' }, signed(-C.n(r.cost))),
      h('span', { class: 'rc' }, hasReceipt(r.id) ? icon('clip', 16) : null));
  };
  const fuelDetail = r => {
    const rec = recFor(r.id), ppg = C.n(r.gal) ? C.n(r.cost) / C.n(r.gal) : C.n(r.ppg);
    const mpg = C.mpgOf(r);
    return h('div', { class: 'sl-card' },
      h('div', { class: 'sl-head' },
        h('div', {},
          h('div', { class: 'sl-eyebrow' }, [fmtDate(r.date), C.FUEL_TYPES[r.type] || 'Fuel', r.trip ? `Trip #${r.trip}` : ''].filter(Boolean).join(' · ')),
          h('h2', { class: 'sl-title' }, r.loc || 'Fuel stop')),
        h('span', { class: 'chip ' + (rec ? 'ok' : 'warn') }, rec ? 'Receipt saved' : 'No receipt')),
      h('div', { class: 'sl-metrics four' },
        h('div', { class: 'sl-m' }, h('span', {}, 'Total'), h('b', { class: 'neg' }, `−${money(C.n(r.cost), true)}`)),
        h('div', { class: 'sl-m' }, h('span', {}, 'Gallons'), h('b', {}, r.gal ? num(r.gal, 1) : '—')),
        h('div', { class: 'sl-m' }, h('span', {}, 'Price / gal'), h('b', {}, ppg ? money(ppg, true) : '—')),
        h('div', { class: 'sl-m' }, h('span', {}, 'MPG'), h('b', {}, mpg ? num(mpg, 2) : '—'))),
      h('div', { class: 'sl-kv' },
        h('div', {}, h('span', {}, 'Odometer: '), h('b', {}, r.odo ? `${num(r.odo)} mi` : '—')),
        h('div', {}, h('span', {}, 'Miles since fill: '), h('b', {}, r.miles ? `${num(r.miles)} mi` : '—')),
        h('div', {}, h('span', {}, 'Fill: '), h('b', {}, r.partial ? 'Partial' : 'Full tank')),
        r.trip ? h('div', {}, h('span', {}, 'Trip #: '), h('b', {}, r.trip)) : null),
      receiptPreviewCard(ctx, rec, 'fuel', r),
      h('div', { class: 'row sl-acts' },
        h('button', { type: 'button', onclick: () => ctx.go(`edit/fuel/${r.id}`) }, ctx.canWrite ? 'Edit fuel' : 'Open fuel')));
  };
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Fuel', store.year, ledgerTabs('fuel'), ctx.addBtn('new/fuel', 'Add fuel')),
    fuelHead(d, T),
    splitLedger({
      items: list, kind: 'fuel', noun: 'fuel stops', row: fuelRow, detail: fuelDetail, amount: r => C.n(r.cost),
      text: r => [r.loc, r.trip, r.type, r.cost, r.gal].join(' '),
      extraPills: h('div', { class: 'pills' }, pill('all', 'All'), pill('diesel', 'Diesel'), P.on('reefer') || d.fuel.some(f => f.type === 'reefer') ? pill('reefer', 'Reefer') : null, pill('def', 'DEF')),
    }),
    P.on('byState') && Object.keys(byState).length > 1 ? h('section', { class: 'panel' }, h('h2', {}, 'Diesel gallons by state'),
      h('div', { class: 'scroll' }, h('table', { class: 'ledger' }, h('tbody', {}, Object.entries(byState).sort((a, b) => b[1] - a[1]).map(([s, g]) => h('tr', {}, h('td', {}, s), h('td', {}, num(g, 1)))))))) : null);
}

/* ---------------- Expenses (Concept A Master-Detail) ---------------- */
export function expenses(ctx, q) {
  const d = D(), cat = q.cat || '';
  const list = d.expenses.filter(e => !cat || e.cat === cat);
  const by = {};
  for (const e of d.expenses) by[e.cat || 'Other'] = (by[e.cat || 'Other'] || 0) + C.n(e.cost);
  const total = d.expenses.reduce((a, e) => a + C.n(e.cost), 0), T = C.totals(d);
  const ranked = Object.entries(by).sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, 5), rest = ranked.slice(5).reduce((a, x) => a + x[1], 0);
  const split = [...top.map(([c, v], i) => [P.catLabel(c), v, SPLIT_COLORS[i]]), ...(rest ? [['Everything else', rest, SPLIT_COLORS[5]]] : [])];
  const withReceipt = d.expenses.filter(e => hasReceipt(e.id)).length;
  const big = d.expenses.reduce((a, e) => (C.n(e.cost) > C.n(a?.cost) ? e : a), null);
  const chip = (c, label) => h('button', { type: 'button', class: 'pill', 'aria-pressed': String(cat === c), onclick: () => ctx.go(c ? `expenses?cat=${encodeURIComponent(c)}` : 'expenses', { replace: true }) }, label);
  const expRow = (r, _on, pick) => {
    const sub = [fmtDate(r.date), r.trip ? 'Trip ' + r.trip : '', r.student ? d.students.find(x => x.id === r.student)?.name : ''].filter(Boolean).join(' · ');
    return h('button', { type: 'button', class: 'item sl-row', onclick: pick },
      h('span', { class: 't' }, h('b', {}, r.desc ? `${P.catLabel(r.cat)} · ${r.desc}` : P.catLabel(r.cat)), h('small', {}, sub)),
      h('span', { class: 'amt out' }, signed(-C.n(r.cost))),
      h('span', { class: 'rc' }, hasReceipt(r.id) ? icon('clip', 16) : null));
  };
  const expDetail = r => {
    const rec = recFor(r.id), stu = r.student ? d.students.find(x => x.id === r.student)?.name : '';
    return h('div', { class: 'sl-card' },
      h('div', { class: 'sl-head' },
        h('div', {},
          h('div', { class: 'sl-eyebrow' }, [fmtDate(r.date), P.catLabel(r.cat)].join(' · ')),
          h('h2', { class: 'sl-title' }, r.desc || P.catLabel(r.cat))),
        h('span', { class: 'chip ' + (rec ? 'ok' : 'bad') }, rec ? 'Receipt saved' : 'No receipt')),
      h('div', { class: 'sl-metrics' },
        h('div', { class: 'sl-m' }, h('span', {}, 'Amount'), h('b', { class: 'neg' }, `−${money(C.n(r.cost), true)}`)),
        h('div', { class: 'sl-m' }, h('span', {}, 'Category'), h('b', {}, P.catLabel(r.cat))),
        h('div', { class: 'sl-m' }, h('span', {}, 'Linked trip'), h('b', {}, r.trip ? '#' + r.trip : '—'))),
      stu ? h('div', { class: 'sl-note' }, h('b', {}, 'Student: '), stu) : null,
      receiptPreviewCard(ctx, rec, 'expenses', r),
      h('div', { class: 'row sl-acts' },
        h('button', { type: 'button', onclick: () => ctx.go(`edit/expenses/${r.id}`) }, ctx.canWrite ? 'Edit expense' : 'Open expense')));
  };
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Expenses', store.year, ledgerTabs('expenses'), ctx.addBtn('new/expenses', 'Add expense')),
    d.expenses.length ? listHead({ k: `Expenses in ${store.year}`, big: money(total), meta: [T.miles ? `${money(total / T.miles, true)} a mile · ` : '', `${d.expenses.length} expenses`].join(''), split, total,
      stats: [
        ['Biggest category', ranked[0] ? P.catLabel(ranked[0][0]) : '—', ranked[0] ? `${money(ranked[0][1])}, ${Math.round(ranked[0][1] / total * 100)}% of expenses` : ''],
        ['Receipts', `${withReceipt} of ${d.expenses.length}`, withReceipt === d.expenses.length ? 'every expense has one' : 'expenses with a receipt attached'],
        big ? ['Largest', money(big.cost), `${P.catLabel(big.cat)}${big.desc ? ' · ' + big.desc : ''} · ${fmtDate(big.date)}`] : null] }) : null,
    splitLedger({
      items: list, kind: 'expenses', noun: 'expenses', row: expRow, detail: expDetail, amount: r => C.n(r.cost),
      text: r => [P.catLabel(r.cat), r.desc, r.trip, r.cost].join(' '),
      extraPills: h('div', { class: 'pills scrollx' }, chip('', 'All'), ranked.map(([c, v]) => chip(c, `${P.catLabel(c)} ${moneyK(v)}`))),
    }));
}

/* ---------------- Search ---------------- */
let lastQuery = '';
export function search(ctx, q) {
  const d = D();
  const amt = v => { const x = C.n(v); return x ? [x.toFixed(2), String(Math.round(x)), money(x, true)] : []; };
  const stu = id => d.students.find(s => s.id === id)?.name || '';
  const kinds = [
    ['Trips', 'trips', r => [r.trip, r.customer, r.pickup, r.delivery, r.trailer, r.note, r.date, ...amt(C.tripRevenue(r))]],
    ['Fuel', 'fuel', r => [r.loc, r.trip, r.type, C.FUEL_TYPES[r.type], r.date, ...amt(r.cost), ...amt(r.gal)]],
    ['Expenses', 'expenses', r => [r.desc, r.cat, P.catLabel(r.cat), r.trip, r.date, stu(r.student), ...amt(r.cost)]],
    ['Settlement weeks', 'fixed', r => [r.note, r.source === 'prime' ? 'prime settlement' : 'settlement', r.date, ...(r.items || []).flatMap(i => [i.name, i.group, ...amt(i.amt)]), ...(r.credits || []).flatMap(c => [c.name, ...amt(c.amt)]), ...amt(C.fxSum(r))]],
    ['Receipts', 'receipts', r => [r.name, r.note, r.date]],
    ['Students', 'students', r => [r.name, r.notes]],
    ['Student pay', 'studentpay', r => [stu(r.student), r.note, r.date, ...amt(r.wages), ...amt(r.trainingPay)]],
  ];
  const results = h('div', { style: 'display:flex;flex-direction:column;gap:14px' });
  const draw = text => {
    lastQuery = text;
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) {
      // Something to tap: the latest trip number, a customer, a truck stop, a category, a student.
      const ideas = [...new Set([d.trips[0]?.trip, d.trips.find(t => t.customer)?.customer, String(d.fuel[0]?.loc || '').split(', ')[0], P.catLabel(d.expenses[0]?.cat), d.students[0]?.name].filter(x => x && x !== 'Other'))].slice(0, 6);
      results.replaceChildren(h('div', { class: 'search-empty' },
        h('p', {}, `Looks through everything in ${store.year}: trips, fuel, expenses, settlement weeks, receipts and students, by any word or amount. For another year, pick it at the top first.`),
        ideas.length ? h('div', { class: 'pills' }, h('span', { class: 'muted', style: 'font-size:13px;align-self:center' }, 'Try'), ideas.map(t => h('button', { type: 'button', class: 'pill', onclick: () => { input.value = t; draw(t); input.focus(); } }, t))) : null));
      return;
    }
    const groups = kinds.map(([title, kind, hay]) => {
      const hits = d[kind].filter(r => { const s = hay(r).filter(Boolean).join(' ').toLowerCase(); return words.every(w => s.includes(w)); }).slice(0, 30);
      if (!hits.length) return null;
      const rows = hits.map(r => ['fuel', 'trips', 'expenses', 'fixed'].includes(kind) ? entryRow(ctx, kind, r)
        : h('button', { type: 'button', class: 'item', onclick: () => ctx.go(`edit/${kind}/${r.id}`) },
          h('span', { class: 'ic' }, icon(kind === 'receipts' ? 'camera' : 'user', 18)),
          h('span', { class: 't' }, h('b', {}, r.name || stu(r.student) || 'Receipt'), h('small', {}, [fmtDate(r.date || r.start), r.note || r.notes || ''].filter(Boolean).join(' · '))),
          h('span', { class: 'amt' }, kind === 'studentpay' ? signed(C.n(r.trainingPay) - C.spCost(r)) : ''), h('span', { class: 'rc' })));
      return h('section', { class: 'mgroup' }, h('div', { class: 'mhead' }, h('span', {}, title), h('span', {}, `${hits.length}${hits.length === 30 ? '+' : ''} found`)), h('div', { class: 'list' }, rows));
    }).filter(Boolean);
    results.replaceChildren(...(groups.length ? groups : [empty(`Nothing in ${store.year} matches “${text}”.`)]));
  };
  const input = h('input', { type: 'search', class: 'big-search', value: q.q ?? lastQuery, placeholder: 'Trip #, place, customer, amount, note…', autocomplete: 'off', enterkeyhint: 'search', 'aria-label': 'Search', oninput: e => draw(e.target.value) });
  draw(input.value);
  setTimeout(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }, 0);
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' }, head('Search everything', store.year),
    h('label', { class: 'search-box' }, icon('search', 20), input), results);
}

/* ---------------- Students (trainer) ---------------- */
const SC = { w: 'var(--c-chart1)', t: 'var(--c-chart2)', e: 'var(--c-chart4)', p: 'var(--c-positive)' };
/** Students: what training cost after training pay, a card for each student, then the pay weeks and expenses. */
export function students(ctx) {
  const d = D();
  const isStu = e => e.student || e.cat === 'Students';
  const se = d.expenses.filter(isStu), seT = se.reduce((a, e) => a + C.n(e.cost), 0);
  const wages = d.studentpay.reduce((a, p) => a + C.n(p.wages), 0), cost = d.studentpay.reduce((a, p) => a + C.spCost(p), 0);
  const taxes = cost - wages, train = d.studentpay.reduce((a, p) => a + C.n(p.trainingPay), 0);
  const net = cost + seT - train;
  const name = id => d.students.find(s => s.id === id)?.name || 'Student';
  const t0 = today();
  const card = s => {
    const p = d.studentpay.filter(x => x.student === s.id);
    const w = p.reduce((a, x) => a + C.n(x.wages), 0), tx = p.reduce((a, x) => a + C.spCost(x), 0) - w;
    const ex = d.expenses.filter(e => e.student === s.id).reduce((a, e) => a + C.n(e.cost), 0), tp = p.reduce((a, x) => a + C.n(x.trainingPay), 0);
    const g = w + tx + ex || 1, n = w + tx + ex - tp, on = !s.end || s.end >= t0;
    const ini = (s.name || '?').split(/\s+/).map(x => x[0]).slice(0, 2).join('').toUpperCase();
    // Costs read as money out (−), training pay as money in (+), so the lines add up to the figure above.
    const dl = (c, label, v) => [h('dt', {}, h('i', { style: `background:${c}` }), label), h('dd', { class: v > 0 ? 'in' : '' }, signed(v))];
    return h('button', { type: 'button', class: 'stu', onclick: () => ctx.go(`edit/students/${s.id}`) },
      h('div', { class: 'stu-hd' }, h('span', { class: 'stu-av', 'aria-hidden': 'true' }, ini),
        h('span', { class: 'stu-nm' }, h('b', {}, s.name), h('small', {}, `${s.start ? fmtDate(s.start) : 'Start ?'} – ${s.end ? fmtDate(s.end) : 'now'} · ${p.length} week${p.length === 1 ? '' : 's'}`)),
        h('span', { class: 'stu-pill' + (on ? ' on' : '') }, on ? 'Training' : 'Done')),
      h('div', { class: 'stu-net' }, h('span', {}, n > 0 ? 'Net cost' : 'Training paid you'), h('b', { class: n > 0 ? 'out' : 'in' }, money(Math.abs(n)))),
      h('div', { class: 'split' }, [[w, SC.w], [tx, SC.t], [ex, SC.e]].map(([v, c]) => (v > 0 ? h('i', { style: `width:${v / g * 100}%;background:${c}` }) : null))),
      h('dl', {}, ...(tp ? dl(SC.p, 'Training pay', tp) : []), ...dl(SC.w, 'Wages', -w), ...dl(SC.t, 'Taxes, comp & fees', -tx), ...(ex ? dl(SC.e, 'Tagged expenses', -ex) : [])),
      s.notes ? h('small', { class: 'stu-note' }, s.notes) : null);
  };
  const list = [...d.students].sort((a, b) => String(b.start || '').localeCompare(String(a.start || '')));
  const payRows = [...d.studentpay].sort((a, b) => String(b.date).localeCompare(String(a.date)));
  const spRow = p => {
    const v = C.n(p.trainingPay) - C.spCost(p);
    return h('button', { type: 'button', class: 'item', onclick: () => ctx.go(`edit/studentpay/${p.id}`) },
      h('span', { class: 'ic m' }, icon('user', 18)),
      h('span', { class: 't' }, h('b', {}, name(p.student)), h('small', {}, [fmtDate(p.date), `wages ${money(p.wages, true)}`, `taxes & comp ${money(C.spCost(p) - C.n(p.wages), true)}`, p.trainingPay ? `training pay ${money(p.trainingPay, true)}` : '', String(p.id).startsWith('prime-') ? 'from statement' : ''].filter(Boolean).join(' · '))),
      h('span', { class: 'amt ' + (v >= 0 ? 'in' : 'out') }, signed(v)), h('span', { class: 'rc' }));
  };
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Students', store.year, ctx.canWrite ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('new/students') }, '+ Student') : null,
      ctx.canWrite && d.students.length ? h('button', { type: 'button', onclick: () => ctx.go('new/studentpay') }, '+ Student pay') : null),
    cost + seT || train ? listHead({ k: `${net > 0 ? 'Net cost of training' : 'Training paid you'} · ${store.year}`, big: money(Math.abs(net)),
      meta: `${d.students.length} student${d.students.length === 1 ? '' : 's'} · ${money(cost + seT)} spent${train ? ` · ${money(train)} back in training pay` : ''}`,
      split: [['Wages', wages, SC.w], ['Payroll taxes, comp & fees', taxes, SC.t], ['Student expenses', seT, SC.e]].filter(x => x[1] > 0) }) : null,
    list.length ? h('div', { class: 'stu-grid' }, list.map(card)) : empty('No students this year. Add one, or read a Prime statement with student pay and they’re added for you.'),
    payRows.length ? h('section', { class: 'mgroup' }, h('div', { class: 'mhead' }, h('span', {}, 'Student pay'), h('span', {}, `${payRows.length} weeks`)),
      h('div', { class: 'list' }, payRows.map(spRow))) : null,
    se.length ? h('section', { class: 'mgroup' }, h('div', { class: 'mhead' }, h('span', {}, 'Student expenses'), h('span', {}, money(seT))),
      h('div', { class: 'list' }, [...se].sort((a, b) => String(b.date).localeCompare(String(a.date))).map(e => entryRow(ctx, 'expenses', e)))) : null);
}

/* ---------------- Feedback ---------------- */
export function feedback(ctx, q) {
  // An old link to the feedback page: Home, with the Feedback dialog open.
  if (ctx.session.feedback) setTimeout(() => Fb.open());
  return home(ctx, q);
}

/* ---------------- Load paperwork (loaded when opened) ---------------- */
export function loads(ctx) {
  const root = h('div', {}, h('p', { class: 'muted' }, 'Loading…'));
  import('./loadview.mjs').then(m => root.replaceChildren(m.view(ctx, () => ctx.go('loads', { replace: true }))))
    .catch(e => root.replaceChildren(h('p', { class: 'error' }, `The paperwork reader didn’t load: ${e.message}`)));
  return root;
}

/* ---------------- Settlement statements (loaded when opened) ---------------- */
export function statements(ctx) {
  const root = h('div', {}, h('p', { class: 'muted' }, 'Loading…'));
  import('./stmtview.mjs').then(m => root.replaceChildren(m.view(ctx, () => ctx.go('statements', { replace: true }))))
    .catch(e => root.replaceChildren(h('p', { class: 'error' }, `The statement reader didn’t load: ${e.message}`)));
  return root;
}

/* ---------------- Costs & settlements ---------------- */
const GROUP_COLORS = ['var(--c-chart1)', 'var(--c-chart2)', 'var(--c-chart3)', 'var(--c-chart4)', 'var(--c-positive)', 'color-mix(in srgb,var(--c-chart1) 55%,var(--c-bg))', 'color-mix(in srgb,var(--c-chart2) 55%,var(--c-bg))', 'color-mix(in srgb,var(--c-muted) 70%,var(--c-bg))'];
/**
 * What comes out of each weekly settlement: the year's total split by group, a usual week against real weeks and
 * the money paid back, then the settlements (amounts taken out, not negative money) beside your usual week.
 */
export function fixed(ctx) {
  const d = D(), T = C.totals(d), tpl = store.template.items || [];
  const weekly = tpl.reduce((a, i) => a + C.n(i.amt), 0);
  const avg = T.weeks ? T.fixed / T.weeks : 0;
  const by = {};
  for (const w of d.fixed) for (const i of w.items || []) { const g = i.group || 'Other fixed'; by[g] = (by[g] || 0) + C.n(i.amt); }
  const gs = Object.entries(by).filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
  const color = i => GROUP_COLORS[i] || GROUP_COLORS.at(-1);
  const disc = d.fixed.reduce((a, w) => a + C.fxDisc(w), 0), cred = d.fixed.reduce((a, w) => a + C.fxCred(w), 0);
  const bar = (label, v, max, c) => h('div', { class: 'pm' }, h('span', {}, label), h('span', { class: 't' }, h('i', { style: `width:${v / (max || 1) * 100}%;background:${c}` })), h('b', {}, money(v)));

  const hero = T.fixed ? listHead({ k: `Fixed costs · ${store.year}`, big: money(T.fixed),
    meta: [`About ${money(avg)} a settlement week`, T.miles ? `${money(T.fixed / T.miles, true)} a mile` : '', T.rev ? `${Math.round(T.fixed / T.rev * 100)}¢ of every dollar earned` : ''].filter(Boolean).join(' · '),
    split: gs.map(([g, v], i) => [g, v, color(i)]), total: T.fixed }) : null;
  const pictures = T.fixed ? h('div', { class: 'minis two' },
    h('div', { class: 'mini' }, h('h3', {}, 'A week, usual vs real', h('small', {}, `${T.weeks} week${T.weeks === 1 ? '' : 's'}`)),
      bar('Usual', weekly, Math.max(avg, weekly), 'var(--c-chart2)'), bar('Real', avg, Math.max(avg, weekly), 'var(--c-accent)'),
      h('p', { class: 'muted small' }, !weekly ? 'Set up your usual week to compare.' : avg > weekly + 1 ? `Real weeks run ${money(avg - weekly)} over your usual week, mostly lines that change, like mileage charges and tolls.` : 'Real weeks are at or under your usual week.')),
    h('div', { class: 'mini' }, h('h3', {}, 'Money back', h('small', {}, money(disc + cred))),
      bar('Fuel discounts', disc, Math.max(disc, cred), 'var(--c-chart3)'), bar('Other pay', cred, Math.max(disc, cred), 'var(--c-positive)'),
      h('p', { class: 'muted small' }, 'Fuel discounts lower your fuel cost; other pay counts as money in.'))) : null;

  // Your usual week, grouped like a settlement: each group's colour, its lines, the weekly total and about a year.
  const tg = {};
  for (const i of tpl) (tg[i.group || 'Other fixed'] = tg[i.group || 'Other fixed'] || []).push(i);
  const gOrder = Object.entries(tg).map(([g, it]) => [g, it, it.reduce((a, i) => a + C.n(i.amt), 0)]).sort((a, b) => b[2] - a[2]);
  const gColor = g => { const i = gs.findIndex(x => x[0] === g); return i >= 0 ? color(i) : 'var(--c-muted)'; };
  const amtOf = i => (i.amt == null || i.amt === '' ? 'varies' : money(i.amt, true));
  const usual = h('section', { class: 'panel fx-usual' },
    h('div', { class: 'pagehead' }, h('h2', {}, 'Your usual week'), ctx.canWrite ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('edit/template/usual') }, 'Edit') : null),
    h('p', { class: 'muted small', style: 'margin:0' }, 'What comes out of every settlement. A week logged by hand starts from these amounts.'),
    tpl.length ? h('div', { class: 'tv' },
      gOrder.map(([g, it, t]) => h('div', { class: 'tv-g' },
        h('div', { class: 'tv-gh' }, h('i', { style: `background:${gColor(g)}` }), h('b', {}, g), h('span', {}, !t && it.some(i => i.amt == null || i.amt === '') ? 'varies' : money(t, true))),
        it.map(i => h('div', { class: 'tv-it' }, h('span', {}, i.name), h('span', {}, amtOf(i)))))),
      h('div', { class: 'tv-tot' }, h('span', {}, 'Every week'), h('b', {}, money(weekly, true))),
      h('small', { class: 'muted' }, `about ${money(weekly * 52)} a year`))
      : h('p', { class: 'muted', style: 'margin:0' }, 'No usual week yet. Tap Edit to list the deductions you pay every week (truck payment, insurance, permits…).'),
    ctx.canWrite ? h('div', { class: 'row' }, h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('new/fixed') }, 'Log a week by hand'),
      h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('statements') }, 'Read statements')) : null);

  const settlements = h('section', { class: 'fx-list' },
    h('div', { class: 'pagehead' }, h('h2', { style: 'font-size:17px;margin:0' }, 'Settlements')),
    monthList({ items: d.fixed, noun: 'settlements', row: r => entryRow(ctx, 'fixed', r), amount: r => C.fxSum(r), text: r => [r.note, r.source, ...(r.items || []).map(i => i.name)].join(' ') }));

  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Costs & settlements', 'Truck payment, insurance, permits and the other weekly deductions on your settlements. Load pay is under Trips.', ctx.addBtn('new/fixed', 'Add week')),
    hero, pictures,
    h('div', { class: 'fx-cols' }, settlements, usual));
}

/* ---------------- Receipts ---------------- */
export function receipts(ctx, q) {
  const d = D(), show = q.show || 'all';
  const list = d.receipts.filter(r => show === 'all' || (show === 'loose' ? !r.expense : !!r.expense));
  const pill = (k, label) => h('button', { type: 'button', class: 'pill', 'aria-pressed': String(show === k), onclick: () => ctx.go(`receipts?show=${k}`, { replace: true }) }, label);
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Receipts', store.year, ctx.canWrite ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.snapReceipt({ from: 'file' }) }, icon('upload', 18), ' Upload') : null,
      ctx.canWrite ? h('button', { type: 'button', onclick: () => ctx.snapReceipt() }, icon('camera', 18), ' Snap a receipt') : null),
    d.receipts.length ? (() => {
      const loose = d.receipts.filter(r => !r.expense).length, size = d.receipts.reduce((a, r) => a + C.n(r.size), 0);
      const withR = d.expenses.filter(e => hasReceipt(e.id)).length + d.fuel.filter(f => hasReceipt(f.id)).length;
      return listHead({ k: `Receipts in ${store.year}`, big: String(d.receipts.length), meta: `${size >= 1e6 ? (size / 1e6).toFixed(1) + ' MB' : Math.round(size / 1e3) + ' KB'} · photos shrunk and stored encrypted`,
        split: [['Attached to an entry', d.receipts.length - loose, 'var(--c-positive)'], ['Waiting to sort', loose, 'var(--c-chart2)']].filter(x => x[1]), fmt: v => String(v),
        stats: [
          ['Waiting to sort', String(loose), loose ? 'open one to turn it into a fuel stop or an expense' : 'everything is attached', loose ? 'up' : 'down'],
          ['Entries with a receipt', String(withR), `of ${d.expenses.length + d.fuel.length} fuel stops and expenses`],
          ['In the tax package', String(d.receipts.length), 'every receipt is printed inside it']] });
    })() : null,
    h('div', { class: 'pills' }, pill('all', 'All'), pill('loose', 'Waiting to sort'), pill('linked', 'Attached')),
    list.length ? h('div', { class: 'thumbs' }, list.map(r => h('button', { type: 'button', class: 'thumb', onclick: () => ctx.go(`edit/receipts/${r.id}`) },
      h('span', { class: 'img' }, String(r.type).startsWith('image/') ? h('img', { src: `/api/files/${r.asset}`, alt: '', loading: 'lazy', onerror: e => e.target.replaceWith(icon('doc', 32)) }) : icon('doc', 32)),
      h('b', { style: 'font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, r.name || 'Receipt'),
      h('small', {}, fmtDate(r.date), ' · ', r.expense ? 'attached' : h('span', { class: 'badge' }, 'to sort')))))
      : empty(show === 'loose' ? 'Nothing waiting to sort.' : 'No receipts yet. Snap one, or add a photo inside any expense or fuel stop.'));
}

/* ---------------- Money & taxes (Income & estimated taxes + IFTA fuel tax) ---------------- */
export { moneyScreen as money };
function moneyScreen(ctx, q = {}) {
  const tab = q.tab === 'ifta' ? 'ifta' : 'income';
  const tabs = h('div', { class: 'seg money-tabs', role: 'tablist', 'aria-label': 'Tax sections' },
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === 'income'), 'aria-pressed': String(tab === 'income'), onclick: () => ctx.go('money', { replace: true }) }, 'Income & estimated taxes'),
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(tab === 'ifta'), 'aria-pressed': String(tab === 'ifta'), onclick: () => ctx.go('money?tab=ifta', { replace: true }) }, 'IFTA fuel tax'));
  if (tab === 'ifta') return iftaScreen(ctx, q, tabs);
  const d = D(), tx = C.taxes(d, store.year, P.taxSettings()), T = tx.T, s = tx.settings;
  const parts = [['Fuel', T.fuel, 'var(--c-chart1)'], ['Fixed costs', T.fixed, 'var(--c-chart3)'], ['Expenses', T.exp, 'var(--c-chart4)'], ['Students', T.stud, 'var(--c-chart2)'], ['You keep', Math.max(0, T.net), 'var(--c-positive)']].filter(p => p[1] > 0);
  const rev = Math.max(T.rev, 1);
  const set = async (k, v) => {
    if (!ctx.canWrite) return;
    await saveMeta(`years/${store.year}/meta/settings`, { ...store.settings, [k]: v === '' ? null : +v }).catch(e => toast(e.message));
  };
  const num_ = (label, k, attrs, hint) => field(label, h('input', { type: 'number', inputmode: 'decimal', value: store.settings[k] ?? '', placeholder: String(k === 'days' ? tx.est : s[k]), disabled: !ctx.canWrite, onchange: e => set(k, e.target.value), ...attrs }), hint);
  const isThisYear = store.year === today().slice(0, 4);
  const next = isThisYear ? C.nextPayment(tx, today()) : null;
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Money & taxes', 'Planning numbers, not tax advice. Check them with your tax preparer.', tabs),
    listHead({ k: `Estimated profit in ${store.year}, after per diem`, big: money(tx.profit), meta: `${money(T.net)} kept before per diem · per diem takes off ${money(tx.perDiem)}`,
      split: parts.map(p => [p[0], p[1], p[2]]), total: rev,
      stats: [
        next ? [`Q${next.q} payment`, next.aside > 0 ? money(next.aside) : 'Nothing', `set aside by ${fmtLong(next.due)} · ${daysUntil(next.due)} days`] : null,
        ['Set aside for the year', money(tx.aside), `${s.set}% of profit`],
        ['Self-employment tax', money(tx.se), 'part of the set-aside, estimated']] }),
    h('div', { class: 'cols' },
      h('section', { class: 'panel' }, h('h2', {}, 'Estimated profit'),
        h('div', { class: 'scroll' }, h('table', { class: 'ledger' }, h('tbody', {},
          [['Freight revenue', T.freight], T.train ? ['+ Training pay', T.train] : null, T.cred ? ['+ Other Prime pay', T.cred] : null,
            ['− Fuel' + (T.disc ? ', after discounts' : ''), -T.fuel], ['− Expenses', -T.exp], ['− Fixed costs', -T.fixed], T.stud ? ['− Student wages & taxes', -T.stud] : null,
            [`− Per diem (${num(tx.days)} days × $${s.rate} × ${s.pct}%)`, -tx.perDiem], ['Estimated profit', tx.profit, 'tot'],
            ['Self-employment tax (est.)', tx.se], [`Set aside at ${s.set}%`, tx.aside, 'tot']].filter(Boolean)
            .map(([l, v, c]) => h('tr', { class: c || '' }, h('td', {}, l), h('td', {}, money(v))))))),
        h('p', { class: 'muted', style: 'font-size:13px;margin:0' }, 'Self-employment tax is 15.3% of 92.35% of profit. The set-aside covers that plus income tax at the rate you choose.')),
      h('section', { class: 'panel' }, h('h2', {}, 'Settings for ' + store.year),
        h('div', { class: 'form entry-form money-set' },
          num_('Days away from home', 'days', { min: 0, step: 1 }, `Estimated from your log: ${tx.est}. Use your logbook count if you have it.`),
          num_('Per diem rate per day ($)', 'rate', { step: 1 }, 'IRS transportation-industry meal rate; check the current year’s figure.'),
          num_('Per diem deductible share (%)', 'pct', { step: 1 }, '80% for drivers under DOT hours-of-service rules.'),
          num_('Set aside for all taxes (% of profit)', 'set', { step: 1 })))),
    h('section', { class: 'panel' }, h('h2', {}, 'Quarterly estimated payments'),
      h('div', { class: 'scroll' }, h('table', { class: 'ledger' },
        h('thead', {}, h('tr', {}, h('th', {}, 'Quarter'), h('th', {}, 'Months'), h('th', {}, 'Due'), h('th', {}, 'Profit after per diem'), h('th', {}, 'Set aside'))),
        h('tbody', {}, tx.quarters.map(x => h('tr', { class: next && x.q === next.q ? 'nextq' : '' }, h('td', {}, 'Q' + x.q), h('td', {}, x.period), h('td', {}, fmtLong(x.due)), h('td', {}, money(x.profit)), h('td', {}, h('b', {}, money(x.aside))))))))));
}

function iftaScreen(ctx, q = {}, tabs) {
  const isThisYear = store.year === today().slice(0, 4);
  let curQ = [1, 2, 3, 4].includes(+q.q) ? +q.q : (isThisYear ? quarterOf(today()) : 1);
  const body = h('div', { style: 'display:flex;flex-direction:column;gap:14px' });

  const saveQ = async mutate => {
    if (!ctx.canWrite) return;
    const key = `q${curQ}`;
    const nextMeta = structuredClone(store.ifta || {});
    nextMeta[key] = nextMeta[key] || { miles: {}, rates: {} };
    nextMeta[key].miles = nextMeta[key].miles || {};
    nextMeta[key].rates = nextMeta[key].rates || {};
    mutate(nextMeta[key]);
    try {
      await saveMeta(`years/${store.year}/meta/ifta`, nextMeta);
      paint();
    } catch (e) { toast(e.message); }
  };

  function paint() {
    const calc = calcIftaQuarter(D(), store.year, curQ, store.ifta);
    const qBar = h('div', { class: 'ifta-qbar' },
      h('div', { class: 'seg', role: 'tablist', 'aria-label': 'IFTA quarter' },
        IFTA_QUARTERS.map(x => h('button', {
          type: 'button', role: 'tab', 'aria-selected': String(x.q === curQ), 'aria-pressed': String(x.q === curQ),
          onclick: () => { curQ = x.q; history.replaceState(null, '', `#/money?tab=ifta&q=${curQ}`); paint(); },
        }, `${x.label} · ${x.period}`))),
      h('div', { class: 'row', style: 'gap:8px' },
        h('span', { class: 'muted', style: 'font-size:13px;font-weight:600' }, `Due ${fmtLong(calc.due)}`),
        h('a', { href: `#/reports?r=ifta&p=q${curQ}`, class: 'button quiet small-btn' }, 'Print / PDF worksheet →')));

    const balLabel = calc.fleetMpg > 0
      ? (calc.netBalance >= 0 ? `Estimated IFTA tax due (${calc.label})` : `Estimated IFTA credit (${calc.label})`)
      : `${calc.label} IFTA worksheet`;
    const balText = calc.fleetMpg > 0
      ? (calc.netBalance >= 0 ? `Owe ${money(calc.netBalance, true)}` : `Credit ${money(Math.abs(calc.netBalance), true)}`)
      : 'Enter miles by state';
    const metaLine = calc.fleetMpg > 0
      ? `${num(calc.totalMiles)} mi ÷ ${num(calc.totalGal, 2)} diesel gal = ${num(calc.fleetMpg, 2)} fleet mpg · tax ${money(calc.totalTaxDue, true)}${calc.totalSurchargeDue ? ` + surcharge ${money(calc.totalSurchargeDue, true)}` : ''}`
      : 'Tax-paid diesel gallons are pulled from your Fuel log. Enter miles per state below (or on individual trips) to calculate.';

    const hero = listHead({
      k: balLabel,
      big: balText,
      meta: metaLine,
      stats: [
        ['Fleet MPG', calc.fleetMpg ? `${num(calc.fleetMpg, 2)} mpg` : '—', calc.mpgOverride ? 'manual override' : 'total mi ÷ diesel gal'],
        ['Quarter miles', num(calc.totalMiles), calc.tripTotalMiles ? `${num(calc.tripTotalMiles)} mi logged on trips` : 'from ELD or trips'],
        ['Diesel purchased', `${num(calc.totalGal, 1)} gal`, calc.unknownFills ? `${calc.unknownFills} fill-up(s) missing state` : 'tax-paid highway diesel'],
      ],
    });

    const addStateSel = h('select', { 'aria-label': 'Add state' },
      h('option', { value: '' }, 'Add state…'),
      ...IFTA_STATES.filter(s => !calc.rows.some(r => r.state === s)).map(s => h('option', { value: s }, `${s} — ${IFTA_RATES[s].name}`)));
    const addMiIn = h('input', { type: 'number', inputmode: 'numeric', min: '0', step: '1', placeholder: 'Miles', 'aria-label': 'Miles for state', style: 'width:110px' });
    const addBtn = h('button', { type: 'button', class: 'quiet small-btn', disabled: !ctx.canWrite, onclick: () => {
      const st = addStateSel.value;
      if (!st) return;
      const mi = C.n(addMiIn.value);
      saveQ(qm => { qm.miles[st] = mi; });
    } }, '+ Add state');

    const tableRows = calc.rows.map(r => {
      const miIn = h('input', {
        type: 'number', inputmode: 'numeric', min: '0', step: '1', class: 'ifta-num',
        value: r.miles ? String(r.miles) : '', placeholder: '0', disabled: !ctx.canWrite, 'aria-label': `Miles in ${r.state}`,
        onchange: e => {
          const raw = e.target.value.trim();
          saveQ(qm => {
            if (raw === '') delete qm.miles[r.state];
            else qm.miles[r.state] = Math.max(0, +raw || 0);
          });
        },
      });
      const rateIn = h('input', {
        type: 'number', inputmode: 'decimal', min: '0', step: '0.0001', class: 'ifta-rate',
        value: r.rate.toFixed(4), disabled: !ctx.canWrite, 'aria-label': `Diesel tax rate for ${r.state}`,
        onchange: e => {
          const raw = e.target.value.trim();
          saveQ(qm => {
            if (raw === '') { if (qm.rates[r.state]) delete qm.rates[r.state].rate; }
            else { qm.rates[r.state] = { ...(qm.rates[r.state] || {}), rate: Math.max(0, +raw || 0) }; }
          });
        },
      });
      const surIn = h('input', {
        type: 'number', inputmode: 'decimal', min: '0', step: '0.0001', class: 'ifta-rate',
        value: r.surcharge ? r.surcharge.toFixed(4) : '', placeholder: '0.00', disabled: !ctx.canWrite, 'aria-label': `Surcharge rate for ${r.state}`,
        onchange: e => {
          const raw = e.target.value.trim();
          saveQ(qm => {
            if (raw === '') { if (qm.rates[r.state]) delete qm.rates[r.state].surcharge; }
            else { qm.rates[r.state] = { ...(qm.rates[r.state] || {}), surcharge: Math.max(0, +raw || 0) }; }
          });
        },
      });
      const srcTag = r.source === 'override'
        ? h('small', { class: 'muted' }, r.tripMiles ? `ELD · trips ${num(r.tripMiles)}` : 'manual')
        : r.source === 'trips' ? h('small', { class: 'muted' }, 'from trips')
        : h('small', { class: 'muted' }, 'fuel only');
      return h('tr', {},
        h('td', {}, h('b', {}, r.state), ' ', h('span', { class: 'muted', style: 'font-size:12.5px' }, r.name), h('div', {}, srcTag)),
        h('td', {}, miIn),
        h('td', { class: 'num' }, calc.fleetMpg ? num(r.taxableGal, 2) : '—'),
        h('td', { class: 'num' }, num(r.taxPaidGal, 2)),
        h('td', { class: 'num' }, calc.fleetMpg ? (r.netTaxableGal > 0 ? '+' : '') + num(r.netTaxableGal, 2) : '—'),
        h('td', {}, rateIn),
        h('td', {}, surIn),
        h('td', { class: 'num ' + (r.totalDue > 0 ? 'out' : r.totalDue < 0 ? 'in' : '') },
          calc.fleetMpg ? h('b', {}, (r.totalDue > 0 ? '+' : '') + money(r.totalDue, true)) : '—'));
    });

    const tbl = h('section', { class: 'panel' },
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:baseline' },
        h('h2', {}, `${calc.label} by state`),
        ctx.canWrite && calc.rows.some(r => r.customRate) ? h('button', { type: 'button', class: 'linkish', style: 'font-size:13px', onclick: () => saveQ(qm => { qm.rates = {}; }) }, 'Reset rates to defaults') : null),
      calc.unknownFills ? h('p', { class: 'warn', style: 'margin:0' },
        `${calc.unknownFills} diesel fill-up${calc.unknownFills === 1 ? '' : 's'} (${num(calc.unknownGal, 1)} gal) in ${calc.label} didn’t end with a 2-letter state (like “Joplin, MO”), so they count toward fleet MPG but can’t be credited to a state until you add the state on the Fuel screen.`) : null,
      h('div', { class: 'scroll' }, h('table', { class: 'ledger ifta-tbl' },
        h('thead', {}, h('tr', {},
          h('th', {}, 'State'), h('th', {}, 'Miles'), h('th', {}, 'Taxable gal'), h('th', {}, 'Tax-paid gal'),
          h('th', {}, 'Net gal'), h('th', {}, 'Rate $/gal'), h('th', {}, 'Surcharge'), h('th', {}, 'Tax / credit'))),
        h('tbody', {}, tableRows.length ? tableRows : [h('tr', {}, h('td', { colspan: 8, class: 'muted', style: 'text-align:center;padding:24px' }, `No diesel fill-ups or state miles logged in ${calc.label} yet. Add a state below to start.`))]),
        tableRows.length ? h('tfoot', {}, h('tr', { class: 'tot' },
          h('td', {}, 'Total'),
          h('td', {}, h('b', {}, num(calc.totalMiles))),
          h('td', { class: 'num' }, calc.fleetMpg ? num(calc.totalTaxableGal, 2) : '—'),
          h('td', { class: 'num' }, num(calc.totalTaxPaidGal, 2)),
          h('td', { class: 'num' }, calc.fleetMpg ? (calc.totalNetTaxableGal > 0 ? '+' : '') + num(calc.totalNetTaxableGal, 2) : '—'),
          h('td', {}, ''),
          h('td', { class: 'num' }, calc.totalSurchargeDue ? money(calc.totalSurchargeDue, true) : '—'),
          h('td', { class: 'num ' + (calc.netBalance > 0 ? 'out' : calc.netBalance < 0 ? 'in' : '') },
            calc.fleetMpg ? h('b', {}, (calc.netBalance > 0 ? '+' : '') + money(calc.netBalance, true)) : '—'))) : null)),
      ctx.canWrite ? h('div', { class: 'row ifta-add', style: 'padding-top:8px;border-top:1px solid var(--s-border)' }, addStateSel, addMiIn, addBtn) : null,
      h('p', { class: 'muted', style: 'font-size:12.5px;margin:0' },
        'Tax-paid gallons come automatically from highway diesel fill-ups (reefer and DEF excluded). Built-in US diesel tax rates are starting estimates — verify against the official IFTA rate matrix for your quarter before filing.'));

    body.replaceChildren(qBar, hero, tbl);
  }
  paint();
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Money & taxes', 'Quarterly IFTA fuel-tax worksheet. Planning numbers — verify rates before filing.', tabs),
    body);
}

/* ---------------- More (phone) ---------------- */
export function more(ctx) {
  const d = D(), T = C.totals(d);
  const loose = d.receipts.filter(r => !r.expense).length;
  const svc = serviceAlerts();
  const tile = (r, ic, label, sub, warn) => h('a', { href: '#/' + r, class: 'mtile' + (warn ? ' warn' : '') }, h('span', { class: 'mt-ic' }, icon(ic, 22)), h('b', {}, label), h('small', {}, sub));
  const row = (r, ic, label, sub) => h('a', { href: '#/' + r, class: 'item' }, h('span', { class: 'ic' }, icon(ic, 18)), h('span', { class: 't' }, h('b', {}, label), h('small', {}, sub)));
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('More', ctx.session.workspace.name),
    h('div', { class: 'mtiles' },
      tile('fuel', 'fuel', 'Fuel', T.fuel ? `${moneyK(T.fuel)} after discounts` : 'Fill-ups and mpg'),
      tile('expenses', 'receipt', 'Expenses', T.exp ? `${moneyK(T.exp)} this year` : 'Lumpers, tolls, repairs'),
      tile('fixed', 'week', 'Costs & settlements', T.fixed ? `${moneyK(T.fixed)} fixed costs this year` : 'Weekly deductions'),
      tile('receipts', 'camera', 'Receipts', d.receipts.length ? `${d.receipts.length} saved${loose ? ` · ${loose} to sort` : ''}` : 'Photos and PDFs', loose),
      tile('maintenance', 'wrench', 'Maintenance', svc.length ? `${svc.length} coming due` : 'Nothing due', svc.length),
      tile('loadcheck', 'calc', 'Load check', 'Is this load worth it?'),
      tile('reports', 'doc', 'Reports', 'P&L, fuel, tax package'),
      P.on('students') ? tile('students', 'user', 'Students', d.students.length ? `${d.students.length} this year` : 'Training costs') : null),
    h('div', { class: 'list' },
      row('settings', 'gear', 'Settings', 'Business, looks, features, people, your sign-in'),
      ctx.session.feedback ? h('button', { type: 'button', class: 'item', onclick: () => Fb.open() }, h('span', { class: 'ic' }, icon('chat', 18)), h('span', { class: 't' }, h('b', {}, 'Feedback'), h('small', {}, 'Something wrong, or an idea? Tell us; replies show up here')), Fb.badge()) : null,
      h('button', { type: 'button', class: 'item', onclick: () => import('./help.mjs').then(m => m.openHelp(ctx)) }, h('span', { class: 'ic' }, icon('help', 18)), h('span', { class: 't' }, h('b', {}, 'How Cabover works'), h('small', {}, 'A short guide to everything')))),
    appearance());
}
/** Light, dark, or match the device: on this device only (the same choice as the top bar's button on a computer). */
function appearance() {
  let mode = 'auto'; try { mode = localStorage.getItem('cabover-mode') || 'auto'; } catch {}
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Light or dark' });
  const paint = () => seg.replaceChildren(...[['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([m, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(m === mode), onclick: () => {
      mode = m; try { localStorage.setItem('cabover-mode', m); } catch {}
      if (m === 'auto') delete document.documentElement.dataset.mode; else document.documentElement.dataset.mode = m;
      paint();
    } }, label)));
  paint();
  return h('section', { class: 'appear' }, h('span', {}, h('b', {}, 'Light or dark'), h('small', {}, 'On this device only')), seg);
}

/* ---------------- Settings ---------------- */
const SET_TABS = [
  ['business', 'Business', 'Details printed on your reports and tax package'],
  ['appearance', 'Appearance', 'Recipes, colours, shape, layout, fonts and branding'],
  ['run', 'How you run', 'Features, expense categories and what Home shows'],
  ['people', 'People', 'Who can sign in, and what they can do'],
  ['account', 'Your sign-in', 'Email, password, authenticator and passkeys'],
  ['data', 'Your data', 'Backups, importing records and updates'],
];
export function settings(ctx, q = {}) {
  const tabs = ctx.demo ? SET_TABS.filter(([id]) => id === 'business' || id === 'appearance' || id === 'run')
    : SET_TABS.filter(([id]) => (id !== 'appearance' || ctx.isAdmin) && (id !== 'people' || ctx.isAdmin) && (id !== 'data' || ctx.isOwner || (ctx.isAdmin && ctx.session.workspace.mode === 'selfhost')));
  const tab = tabs.some(t => t[0] === q.s) ? q.s : tabs[0][0];
  const cards = ctx.cards;
  const slot = (promise) => { const el = h('div'); promise.then(c => el.replaceWith(c)).catch(() => el.remove()); return el; };
  let body = [];
  if (tab === 'business') {
    const c = store.company || {};
    const save = h('button', { type: 'submit', disabled: true }, 'Save business details');
    const co = h('form', { class: 'form', style: 'max-width:none', oninput: () => { save.disabled = false; } },
      field('Business name', h('input', { name: 'name', value: c.name || ctx.session.workspace.name, maxlength: 60, required: true }), ctx.isAdmin ? 'Shown in the app, on the sign-in page and on reports.' : 'Shown in the app and on reports.'),
      h('div', { class: 'two' }, field('USDOT number', h('input', { name: 'usdot', value: c.usdot || '', inputmode: 'numeric' })), field('MC number', h('input', { name: 'mc', value: c.mc || '' }))),
      field('Address', h('input', { name: 'address', value: c.address || '', autocomplete: 'street-address' })),
      h('div', { class: 'two' }, field('Phone', h('input', { name: 'phone', value: c.phone || '', autocomplete: 'tel', type: 'tel' })), field('Email on reports', h('input', { name: 'email', value: c.email || '', type: 'email' }))),
      ctx.canWrite ? h('div', { class: 'set-foot' }, save) : null);
    if (!ctx.canWrite) for (const el of co.elements) el.disabled = true;
    co.addEventListener('submit', async e => {
      e.preventDefault();
      try {
        const d = Object.fromEntries(new FormData(co));
        d.name = String(d.name || '').trim() || ctx.session.workspace.name;
        await saveMeta('meta/company', d);
        // One name everywhere: admins renaming the business also rename the workspace (sign-in page, page titles).
        if (ctx.isAdmin && !ctx.demo && d.name !== ctx.session.workspace.name) {
          const r = await post('/api/branding', { name: d.name }, 'PUT');
          ctx.session.workspace.name = r.name;
        }
        save.disabled = true; toast('Business details saved.');
      } catch (x) { toast(x.message); }
    });
    body = [h('section', { class: 'card' }, h('h2', {}, 'Business details'), h('p', { class: 'muted' }, 'Printed at the top of every report and the tax package.'), co),
      ctx.isAdmin || ctx.demo ? reportsCard(ctx) : null, cards.billingCard()];
  } else if (tab === 'appearance') {
    body = [slot(cards.brandingCard({ demo: ctx.demo }))];
  } else if (tab === 'run') body = howYouRunCards(ctx);
  else if (tab === 'people') body = [peopleCard(ctx)];
  else if (tab === 'account') body = [cards.emailCard(), cards.passwordCard(), slot(cards.securityCard())];
  else if (tab === 'data') body = [ctx.isOwner ? yourDataCard(ctx) : null, ctx.isOwner ? importCard(ctx) : null, ctx.isAdmin && ctx.session.workspace.mode === 'selfhost' ? updatesCard() : null];
  const u = ctx.session.user, role = ROLE_INFO[u.role]?.[0] || u.role;
  const who = h('div', { class: 'set-who' },
    h('span', { class: 'set-av', 'aria-hidden': 'true' }, (u.name || u.username).trim().slice(0, 1).toUpperCase()),
    h('div', {}, h('b', {}, u.name || u.username), h('small', {}, `@${u.username} · ${role} of ${ctx.session.workspace.name}`)),
    ctx.demo ? h('button', { type: 'button', class: 'quiet', onclick: ctx.exitDemo }, 'Exit demo') : h('button', { type: 'button', class: 'quiet', onclick: cards.signOut }, 'Sign out'));
  const nav = h('nav', { class: 'set-nav', 'aria-label': 'Settings sections' }, tabs.map(([id, label, note]) =>
    h('a', { href: `#/settings?s=${id}`, 'aria-current': id === tab ? 'page' : null }, h('b', {}, label), h('small', {}, note))));
  // Phones: the tabs scroll sideways; the right edge fades while there are more, and the open tab is scrolled into view.
  const edge = () => nav.classList.toggle('end', nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2);
  nav.addEventListener('scroll', edge, { passive: true });
  requestAnimationFrame(() => { const a = nav.querySelector('[aria-current]'); if (a && nav.scrollWidth > nav.clientWidth) nav.scrollLeft += a.getBoundingClientRect().left - nav.getBoundingClientRect().left - 16; edge(); });
  const cur = tabs.find(t => t[0] === tab);
  return h('div', { class: 'settings' },
    h('div', { class: 'pagehead' }, h('div', {}, h('h1', {}, 'Settings'))),
    who,
    h('div', { class: 'set-layout' }, nav,
      h('div', { class: 'set-body' }, h('div', { class: 'set-title' }, h('h2', {}, cur[1]), h('p', {}, cur[2])), body)));
}

/** Features on or off, expense categories (rename, hide, add), and what Home shows. */
function howYouRunCards(ctx) {
  const fc = h('section', { class: 'card' }), cc = h('section', { class: 'card' }), hc = h('section', { class: 'card' }), mc = h('section', { class: 'card' }), bc = h('section', { class: 'card' }), kc = h('section', { class: 'card' });
  const ro = !ctx.canWrite && !ctx.demo;
  const save = async (path, data, msg) => { try { await saveMeta(path, data); toast(msg || 'Saved.'); } catch (x) { toast(x.message); } paint(); };
  function paint() {
    const feats = store.prefs.features || {};
    const cfg = P.catsConfig();
    const home = store.prefs.home || {};
    const toggle = (label, note, checked, onflip) => h('label', { class: 'switch-row' },
      h('span', {}, h('b', {}, label), note ? h('small', {}, note) : null),
      h('input', { type: 'checkbox', checked, disabled: ro, onchange: e => onflip(e.target.checked) }));
    const used = new Set(D().expenses.map(e => e.cat));
    const catRow = key => {
      const hidden = cfg.hidden.includes(key), mine = cfg.custom.includes(key);
      const nameIn = h('input', { value: P.catLabel(key), 'aria-label': `Name for ${key}`, maxlength: 40, disabled: ro || key === 'Other', onchange: e => {
        const v = e.target.value.trim(); const renamed = { ...cfg.renamed };
        if (!v || v === key) delete renamed[key]; else renamed[key] = v;
        save('meta/categories', { ...cfg, renamed });
      } });
      return h('div', { class: `cat-row${hidden ? ' off' : ''}` }, nameIn,
        mine ? h('span', { class: 'muted', style: 'font-size:12px' }, 'yours') : null,
        key === 'Other' || ro ? null : h('button', { type: 'button', class: 'quiet small-btn', onclick: () => {
          if (mine && !used.has(key) && !hidden) return save('meta/categories', { ...cfg, custom: cfg.custom.filter(k => k !== key) }, 'Removed.');
          save('meta/categories', { ...cfg, hidden: hidden ? cfg.hidden.filter(k => k !== key) : [...cfg.hidden, key] });
        } }, hidden ? 'Show' : mine && !used.has(key) ? 'Remove' : 'Hide'));
    };
    const newCat = h('input', { placeholder: 'New category', maxlength: 40, 'aria-label': 'New category', disabled: ro });
    // Your carrier: fee groups, starter usual week, what the readers offer, and your usual share of line haul.
    const car = P.carrier(), pct = P.payPct();
    const pctIn = h('input', { type: 'number', min: '1', max: '100', step: '0.1', inputmode: 'decimal', value: pct, disabled: ro, 'aria-label': 'Your share of line haul, percent', style: 'max-width:110px' });
    kc.replaceChildren(...[h('h2', {}, 'Your carrier'),
      h('p', { class: 'muted' }, 'Sets the fee groups on settlement lines, the deductions a new usual week starts with, and which paperwork Cabover reads.'),
      h('div', { class: 'seg carrier-seg', role: 'group', 'aria-label': 'Your carrier' }, Object.entries(P.CARRIERS).map(([id, c]) => h('button', { type: 'button', disabled: ro, 'aria-pressed': String(car === id),
        onclick: () => save('meta/features', { ...feats, carrier: id, ...(feats.payPct == null && c.pct ? { payPct: c.pct } : {}) }, `Carrier set to ${c.name}.`) }, c.name))),
      h('p', { class: 'hint', style: 'margin:8px 0 0' }, P.CARRIERS[car].note),
      h('h3', { style: 'margin:14px 0 4px' }, 'Your share of line haul'),
      h('p', { class: 'muted', style: 'margin:0 0 8px' }, 'If you’re paid a percentage of each load’s line haul (a Landstar BCO, for example), set it under 100 and loads get Line haul booked and Your % fields. You type each load’s %; nothing is filled in for you. Fuel surcharge counts at 100%. Leave it at 100 if you keep the whole line haul.'),
      h('form', { class: 'row', style: 'gap:8px', onsubmit: e => {
        e.preventDefault();
        const v = Math.round(+pctIn.value * 10) / 10;
        if (!(v > 0 && v <= 100)) { toast('Enter a percent from 1 to 100.'); pctIn.focus(); return; }
        save('meta/features', { ...feats, payPct: v }, `Your share of line haul is ${v}%.`);
      } }, h('label', { class: 'row', style: 'gap:6px;font-weight:600' }, pctIn, '%'), ro ? null : h('button', { type: 'submit', class: 'quiet' }, 'Save'))].filter(Boolean));
    fc.replaceChildren(h('h2', {}, 'Features'),
      h('p', { class: 'muted' }, 'Turn on what fits how you run. Off hides the screens and report lines for it; nothing you’ve logged is lost.'),
      h('div', { class: 'switches' }, P.FEATURES.map(f => toggle(f.name, f.note, P.on(f.id), v => save('meta/features', { ...feats, [f.id]: v }, `${f.name} ${v ? 'on' : 'off'}.`)))));
    cc.replaceChildren(h('h2', {}, 'Expense categories'),
      h('p', { class: 'muted' }, 'Rename one to fit how you talk about it, hide what you never use, or add your own. Past entries keep their category.'),
      h('div', { class: 'cats' }, [...P.allCats().filter((k, i, a) => a.indexOf(k) === i && k !== 'Other' && (k !== 'Students' || P.on('students'))), 'Other'].map(catRow)),
      ro ? null : h('form', { class: 'row set-add', onsubmit: e => {
        e.preventDefault();
        const v = newCat.value.trim();
        if (!v) return;
        if (P.allCats().some(k => k.toLowerCase() === v.toLowerCase())) { toast('That category is already there.'); return; }
        save('meta/categories', { ...cfg, custom: [...cfg.custom, v] }, 'Category added.');
      } }, newCat, h('button', { type: 'submit', class: 'quiet' }, 'Add category')));
    // Break-even: worked out from the books, or a rate the business sets.
    const be = store.prefs.breakeven || {}, T = C.totals(D()), auto = T.breakEven, manual = be.mode === 'manual';
    const start = be.rate ?? (auto ? Math.round(auto * 100) / 100 : '');
    const rateIn = h('input', { type: 'number', step: '0.01', min: '0', inputmode: 'decimal', value: start, disabled: ro, 'aria-label': 'Your break-even rate, dollars a mile', style: 'max-width:140px' });
    bc.replaceChildren(...[h('h2', {}, 'Break-even'),
      h('p', { class: 'muted' }, 'The rate a load has to pay for every mile to cover your costs. Trips, Home, Load check and the profit and loss report use it.'),
      h('div', { class: 'seg be-seg', role: 'group', 'aria-label': 'Break-even' },
        h('button', { type: 'button', disabled: ro, 'aria-pressed': String(!manual), onclick: () => save('meta/breakeven', { ...be, mode: 'auto' }, 'Break-even is worked out from your books.') }, 'Work it out from my books'),
        h('button', { type: 'button', disabled: ro, 'aria-pressed': String(manual), onclick: () => {
          const rate = +be.rate > 0 ? +be.rate : +start > 0 ? +start : null;
          if (!rate) { toast('Type your rate below, then save it.'); save('meta/breakeven', { ...be, mode: 'manual' }); return; }
          save('meta/breakeven', { ...be, mode: 'manual', rate }, `Break-even set to ${money(rate, true)} a mile.`);
        } }, 'Use my own rate')),
      manual ? h('form', { class: 'row', style: 'gap:8px;margin-top:10px', onsubmit: e => {
        e.preventDefault();
        const v = Math.round(+rateIn.value * 1000) / 1000;
        if (!(v > 0) || v >= 20) { toast('Enter a rate a mile, like 1.85.'); rateIn.focus(); return; }
        save('meta/breakeven', { ...be, mode: 'manual', rate: v }, `Break-even set to ${money(v, true)} a mile.`);
      } }, h('label', { class: 'row', style: 'gap:6px;font-weight:600' }, '$', rateIn, 'a mile'), ro ? null : h('button', { type: 'submit', class: 'quiet' }, 'Save')) : null,
      h('p', { class: 'hint', style: 'margin:8px 0 0' }, auto
        ? `${manual ? 'For comparison, your' : 'Your'} ${store.year} books work out to ${money(auto, true)} a mile: every cost divided by ${num(T.miles)} miles.`
        : 'Once you log trips with miles, Cabover works it out from your books.')].filter(Boolean));

    // Home: what shows, in what order, how wide.
    const setHidden = (id, v) => { const hidden = new Set(home.hidden || []); if (v) hidden.delete(id); else hidden.add(id); save('meta/home', { ...home, hidden: [...hidden] }, v ? 'Shown on Home.' : 'Hidden from Home.'); };
    const order = P.homeOrder();
    const move = (list, i, by) => { const a = [...list]; const [x] = a.splice(i, 1); a.splice(i + by, 0, x); return a; };
    const arrows = (i, n, label, go) => ro ? null : h('span', { class: 'ord' },
      h('button', { type: 'button', class: 'quiet small-btn', 'aria-label': `Move ${label} up`, disabled: i === 0, onclick: () => go(-1) }, '↑'),
      h('button', { type: 'button', class: 'quiet small-btn', 'aria-label': `Move ${label} down`, disabled: i === n - 1, onclick: () => go(1) }, '↓'));
    const blockRow = (id, i) => {
      const b = P.HOME_BLOCKS.find(x => x.id === id), shown = P.homeShows(id);
      return h('div', { class: 'ord-row' + (shown ? '' : ' off') },
        h('label', { class: 'ord-name' }, h('input', { type: 'checkbox', checked: shown, disabled: ro, onchange: e => setHidden(id, e.target.checked) }),
          h('span', {}, h('b', {}, b.name), b.note ? h('small', {}, b.note) : null)),
        b.sizes ? h('div', { class: 'seg ord-size', role: 'group', 'aria-label': `${b.name} width` }, b.sizes.map(z => h('button', { type: 'button', disabled: ro, 'aria-pressed': String(P.homeSize(id) === z),
          onclick: () => save('meta/home', { ...home, sizes: { ...(home.sizes || {}), [id]: z } }, 'Width changed.') }, P.SIZE_NAMES[z]))) : h('span', { class: 'ord-sp' }),
        arrows(i, order.length, b.name, by => save('meta/home', { ...home, order: move(order, i, by) }, 'Moved.')));
    };
    const sub = ids => h('div', { class: 'switches two-col' }, ids.map(id => toggle(P.HOME_CARDS.find(c => c.id === id).name, '', P.homeShows(id), v => setHidden(id, v))));
    hc.replaceChildren(h('h2', {}, 'Home page'),
      h('p', { class: 'muted' }, '“You keep, after every cost” always stays at the top. Choose what shows under it, in what order, and how wide on a computer. One-third blocks sit side by side.'),
      sub(['dollar']),
      h('div', { class: 'ord-list' }, order.map(blockRow)),
      h('h3', { style: 'margin:6px 0 0' }, 'Needs a look shows'), sub(['service', 'receipts', 'losing']),
      ro ? null : h('div', { class: 'set-foot' }, h('button', { type: 'button', class: 'quiet', onclick: () => save('meta/home', {}, 'Home is back to how it started.') }, 'Reset Home')));

    // Menu: the sidebar's order and what's in it, and the three phone tabs beside +.
    const menu = store.prefs.menu || {};
    const items = P.menuItems({ all: true });
    const ids = items.map(m => m.id);
    const menuRow = (m, i) => {
      const hidden = P.menuHidden(m.id);
      return h('div', { class: 'ord-row' + (hidden ? ' off' : '') },
        h('span', { class: 'ord-name' }, icon(m.icon, 18), h('b', {}, m.name)),
        m.id === '' || ro ? h('span', { class: 'ord-sp' }) : h('button', { type: 'button', class: 'quiet small-btn', onclick: () => {
          const hid = new Set(menu.hidden || []); if (hidden) hid.delete(m.id); else hid.add(m.id);
          save('meta/menu', { ...menu, hidden: [...hid] }, hidden ? 'Back in the menu.' : 'Hidden from the menu. It’s still under More.');
        } }, hidden ? 'Show' : 'Hide'),
        arrows(i, items.length, m.name, by => save('meta/menu', { ...menu, order: move(ids, i, by) }, 'Moved.')));
    };
    const picks = P.tabPicks();
    const tabSel = (slot, label) => h('label', {}, label, h('select', { disabled: ro, onchange: e => {
      const t = [...picks]; t[slot] = e.target.value; save('meta/menu', { ...menu, tabs: t }, 'Phone tabs changed.');
    } }, P.menuItems({ all: true }).map(m => h('option', { value: m.id, selected: m.id === picks[slot] }, m.name))));
    mc.replaceChildren(h('h2', {}, 'Menu'),
      h('p', { class: 'muted' }, 'The order of the sidebar on a computer, and what’s in it. Hidden screens stay one tap away under More.'),
      h('div', { class: 'ord-list' }, items.map(menuRow)),
      h('h3', { style: 'margin:6px 0 0' }, 'Phone tabs'),
      h('p', { class: 'muted', style: 'margin:0' }, 'The three screens beside the + button at the bottom of a phone. More holds the rest.'),
      h('div', { class: 'three tabsel' }, tabSel(0, 'First'), tabSel(1, 'Second'), tabSel(2, 'After +')),
      ro ? null : h('div', { class: 'set-foot' }, h('button', { type: 'button', class: 'quiet', onclick: () => save('meta/menu', {}, 'Menu is back to how it started.') }, 'Reset menu')));
  }
  paint();
  return [kc, fc, bc, cc, hc, mc];
}

const ROLE_INFO = {
  owner: ['Owner', 'Everything, including billing and people'],
  admin: ['Admin', 'Everything but billing; manages people'],
  member: ['Member', 'Adds and edits entries'],
  viewer: ['Viewer', 'Sees everything, changes nothing'],
};

/** Who can use this business's Cabover: invite, change roles, switch off, send a password link. */
function peopleCard(ctx) {
  const list = h('div', { class: 'people' });
  const out = h('div', { 'aria-live': 'polite' });
  const card = h('section', { class: 'card' }, h('h2', {}, 'People'), h('p', { class: 'muted' }, 'Everyone signs in with their own username and password. Viewers can look; members can log; admins can also change settings.'), list);
  const showLink = (who, r, verb) => out.replaceChildren(h('div', { class: 'linkbox' },
    h('p', { style: 'margin:0' }, r.emailed ? `Emailed ${who} a link to ${verb}. You can also send it yourself:` : `Send ${who} this link to ${verb}. It works once, for ${r.hours === 24 ? '24 hours' : '7 days'}:`),
    h('input', { value: r.link, readonly: true, 'aria-label': 'Link', onfocus: e => e.target.select() }),
    h('div', { class: 'row' },
      h('button', { type: 'button', class: 'quiet', onclick: async e => { try { await navigator.clipboard.writeText(r.link); e.target.textContent = 'Copied'; } catch { e.target.previousSibling?.focus?.(); } } }, 'Copy link'),
      navigator.share ? h('button', { type: 'button', class: 'quiet', onclick: () => navigator.share({ text: `Your Cabover link for ${ctx.session.workspace.name}: ${r.link}` }).catch(() => {}) }, 'Share…') : null),
    h('p', { class: 'muted', style: 'margin:0' }, 'Anyone with the link can set the password, so send it only to them.')));

  async function refresh() {
    let d;
    try { d = await api('/api/users'); } catch (x) { list.replaceChildren(h('p', { class: 'error' }, x.message)); return; }
    const amOwner = ctx.session.user.role === 'owner';
    const roles = d.roles.slice().reverse().filter(r => r !== 'owner' || amOwner);
    list.replaceChildren(...d.users.map(u => {
      const me = u.id === d.me, locked = me || (u.role === 'owner' && !amOwner) || !ctx.canWrite;
      const err = h('p', { class: 'error', role: 'alert', style: 'margin:0' });
      const change = async body => { err.textContent = ''; try { await post(`/api/users/${u.id}`, body, 'PATCH'); refresh(); } catch (x) { err.textContent = x.message; refresh(); } };
      const roleSel = h('select', { 'aria-label': `Role for ${u.displayName}`, disabled: locked, onchange: e => change({ role: e.target.value }) },
        (locked && !roles.includes(u.role) ? [u.role, ...roles] : roles).map(r => h('option', { value: r, selected: r === u.role }, ROLE_INFO[r][0])));
      const tags = [me ? 'you' : '', u.invited ? 'hasn’t signed in yet' : '', u.disabled ? 'switched off' : '', u.twoFactor ? 'codes on' : '', u.passkeys ? `${u.passkeys} passkey${u.passkeys > 1 ? 's' : ''}` : ''].filter(Boolean);
      return h('div', { class: `person${u.disabled ? ' off' : ''}` },
        h('div', { class: 'pwho' }, h('b', {}, u.displayName), h('span', { class: 'muted' }, [`@${u.username}`, u.email, ...tags].filter(Boolean).join(' · '))),
        h('div', { class: 'row' }, roleSel,
          locked ? null : h('button', { type: 'button', class: 'quiet small-btn', disabled: u.disabled, onclick: async () => {
            try { showLink(u.displayName, await post(`/api/users/${u.id}/link`, {}), u.invited ? 'choose a password' : 'choose a new password'); } catch (x) { err.textContent = x.message; }
          } }, u.invited ? 'New invite link' : 'Password link'),
          locked ? null : h('button', { type: 'button', class: 'quiet small-btn', onclick: () => change({ disabled: !u.disabled }) }, u.disabled ? 'Switch on' : 'Switch off'),
          !locked && u.twoFactor ? h('button', { type: 'button', class: 'quiet small-btn', onclick: () => { if (confirm(`Turn off authenticator codes for ${u.displayName}? Do this if they lost their phone and recovery codes.`)) change({ twoFactorOff: true }); } }, 'Turn off codes') : null),
        err);
    }));
  }

  // Inviting someone: they choose their own password from the link.
  const roleOpts = Object.keys(ROLE_INFO).reverse().filter(r => r !== 'owner' || ctx.session.user.role === 'owner');
  const form = h('form', { class: 'invite' },
    h('h3', { style: 'margin:0' }, 'Add someone'),
    h('div', { class: 'row' },
      field('Name', h('input', { name: 'displayName', required: true, maxlength: 60, autocomplete: 'off' })),
      field('Username', h('input', { name: 'username', required: true, maxlength: 40, autocapitalize: 'none', autocomplete: 'off', pattern: '[a-z0-9][a-z0-9._\\-]{1,39}', title: 'Lowercase letters, numbers, dots, dashes or underscores' }))),
    h('div', { class: 'row' },
      h('label', {}, 'Role', h('select', { name: 'role' }, roleOpts.map(r => h('option', { value: r, selected: r === 'member' }, `${ROLE_INFO[r][0]}: ${ROLE_INFO[r][1]}`)))),
      field('Email (optional)', h('input', { name: 'email', type: 'email', maxlength: 200, autocomplete: 'off' }))),
    h('p', { class: 'error', role: 'alert', style: 'margin:0' }),
    h('button', { type: 'submit', disabled: !ctx.canWrite }, 'Add and get their link'));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const err = form.querySelector('.error'); err.textContent = '';
    const d = Object.fromEntries(new FormData(form));
    try {
      const r = await post('/api/users', { ...d, username: d.username.trim().toLowerCase() });
      form.reset();
      showLink(r.user.displayName, { ...r, hours: 168 }, 'choose a password and sign in');
      refresh();
    } catch (x) { err.textContent = x.message; }
  });
  card.append(out, form);
  refresh();
  return card;
}

/** Self-hosted: which version this is, whether a newer one is out, and the daily check's switch. */
function updatesCard() {
  const card = h('section', { class: 'card' }, h('h2', {}, 'Updates'), h('p', { class: 'muted' }, 'Checking…'));
  const paint = s => {
    const lines = [h('p', { style: 'margin:0' }, `You’re running Cabover ${s.current}.`)];
    if (s.off || !s.enabled) lines.push(h('p', { class: 'muted', style: 'margin:0' }, s.enabled ? 'The daily update check is off.' : 'Update checks are turned off on this server (UPDATE_CHECK=0).'));
    else if (s.newer) lines.push(h('p', { class: 'warn', style: 'margin:0' }, `Cabover ${s.latest} is out. `, s.download ? h('a', { href: s.download, target: '_blank', rel: 'noopener' }, 'Download it') : null,
      '. To update: stop Cabover, replace everything except the data folder with the new download, and start it again.'));
    else if (s.latest) lines.push(h('p', { class: 'ok', style: 'margin:0' }, '✓ Up to date.'));
    else if (s.error) lines.push(h('p', { class: 'muted', style: 'margin:0' }, 'Couldn’t reach cabover.cc to check. It will try again tomorrow.'));
    const sw = h('label', { class: 'switch-row' }, h('span', {}, h('b', {}, 'Check for updates once a day'), h('small', {}, 'Asks cabover.cc for the newest version number. Nothing about you or your records is sent.')),
      h('input', { type: 'checkbox', checked: !s.off, disabled: !s.enabled, onchange: async e => { await post('/api/update', { check: e.target.checked }, 'PUT'); load2(); } }));
    card.replaceChildren(h('h2', {}, 'Updates'), ...lines, sw,
      s.enabled && !s.off ? h('button', { type: 'button', class: 'quiet', onclick: async () => paint(await post('/api/update', {})) }, 'Check now') : null);
  };
  const load2 = () => api('/api/update').then(paint).catch(() => card.remove());
  load2();
  return card;
}

function yourDataCard(ctx) {
  const hosted = ctx.session.workspace.mode === 'hosted';
  const out = h('p', { 'aria-live': 'polite', style: 'margin:0' });
  const input = h('input', { type: 'file', accept: 'application/zip,.zip', style: 'min-height:0;padding:8px' });
  const btn = h('button', { type: 'button', class: 'quiet', disabled: !ctx.canWrite, onclick: async () => {
    const f = input.files[0];
    if (!f) { out.textContent = 'Choose a Cabover backup (.zip) first.'; return; }
    btn.disabled = true; out.textContent = 'Restoring…';
    try {
      const r = await fetch('/api/import/backup', { method: 'POST', body: f, headers: { 'Content-Type': 'application/zip' }, credentials: 'same-origin' });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.error || 'That backup couldn’t be restored.');
      out.textContent = `Restored ${num(body.records)} records and ${num(body.receipts)} receipt files.`;
      await load(store.year);
    } catch (x) { out.textContent = x.message; }
    finally { btn.disabled = false; }
  } }, 'Restore');
  const dl = (href, label, primary) => h('a', { class: `button${primary ? '' : ' quiet'}`, href, download: '', onclick: () => { out.textContent = 'Preparing your download. Large ones take a minute…'; } }, label);
  return h('section', { class: 'card' }, h('h2', {}, 'Backup and restore'),
    h('p', { class: 'muted' }, 'A backup is one zip with every record and your receipt photos, readable on any computer. It isn’t encrypted, so keep it somewhere private.'),
    h('div', { class: 'row' }, dl('/api/export/data', 'Download a backup', true)),
    h('p', { class: 'muted', style: 'margin:10px 0 0' }, 'Restore puts a backup back. Records with the same ID are replaced; nothing else is removed.'),
    h('div', { class: 'row' }, input, btn),
    hosted ? h('p', { class: 'muted', style: 'margin:10px 0 0' }, 'Prefer to run Cabover yourself? The self-host package is your own copy of the app with all your records, receipts and logins, plus step-by-step instructions for a computer or a home server. It’s free to run.') : null,
    hosted ? h('div', { class: 'row' }, dl('/api/export/selfhost', 'Download self-host package')) : null,
    ctx.session.desktop?.length ? h('p', { class: 'muted', style: 'margin:10px 0 0' }, 'Or get the desktop app, for subscribers: open it and Cabover runs on your computer with all of your data. Nothing to install or set up.') : null,
    ctx.session.desktop?.length ? h('div', { class: 'row' }, ctx.session.desktop.map(os => dl(`/api/export/desktop?os=${os}`, { windows: 'Desktop app for Windows', mac: 'Desktop app for Mac', linux: 'Desktop app for Linux' }[os]))) : null,
    out);
}

function importCard(ctx) {
  const out = h('p', { 'aria-live': 'polite', style: 'margin:0' });
  const input = h('input', { type: 'file', accept: 'application/json,.json', style: 'min-height:0;padding:8px' });
  const btn = h('button', { type: 'button', disabled: !ctx.canWrite, onclick: async () => {
    const f = input.files[0];
    if (!f) { out.textContent = 'Choose your backup file first.'; return; }
    btn.disabled = true; out.textContent = 'Importing…';
    try {
      const r = await post('/api/import/records', JSON.parse(await f.text()));
      out.textContent = `Imported ${num(r.imported)} records for ${r.years.join(', ')}. Receipt photos aren’t in these backups, so those receipts show as missing files.`;
      await load(r.years.at(-1) || store.year);
    } catch (x) { out.textContent = x instanceof SyntaxError ? 'That file isn’t a records backup (it isn’t JSON).' : x.message; }
    finally { btn.disabled = false; }
  } }, 'Import');
  return h('section', { class: 'card' }, h('h2', {}, 'Import records'),
    h('p', { class: 'muted' }, 'Choose a .json backup with records stored by year (years/2026/trips/…). Records with the same ID are replaced, so importing twice is safe.'),
    h('div', { class: 'row' }, input, btn), out);
}

/* ---------------- Reports: read it here, download it as a PDF ---------------- */
export function reports(ctx, q) {
  const list = ctx.reportList || [];
  const id = list.some(r => r.id === q.r) ? q.r : 'pl';
  const kind = q.p || 'year';
  const cust = { from: q.from || `${store.year}-01-01`, to: q.to || `${store.year}-12-31` };
  const go = (r, p, extra = '') => ctx.go(`reports?r=${r}&p=${p}${extra}`, { replace: true });
  const status = h('p', { class: 'muted', 'aria-live': 'polite', style: 'margin:0;min-height:1.4em;font-size:14px' });

  const reportSel = h('select', { class: 'pill rsel', 'aria-label': 'Report', onchange: e => go(e.target.value, kind) },
    list.map(r => h('option', { value: r.id, selected: r.id === id }, r.title)));
  const periodSel = h('select', { class: 'pill', 'aria-label': 'Period', onchange: e => go(id, e.target.value) },
    [['year', `All of ${store.year}`], ['q1', 'Q1 (Jan–Mar)'], ['q2', 'Q2 (Apr–Jun)'], ['q3', 'Q3 (Jul–Sep)'], ['q4', 'Q4 (Oct–Dec)'],
      ...MONTHS.map((m, i) => [String(i + 1).padStart(2, '0'), m]), ['custom', 'Custom dates']].map(([v, l]) => h('option', { value: v, selected: v === kind }, l)));
  const dates = kind === 'custom' ? h('div', { class: 'row' },
    h('input', { type: 'date', 'aria-label': 'From', value: cust.from, min: `${store.year}-01-01`, max: `${store.year}-12-31`, onchange: e => go(id, 'custom', `&from=${e.target.value}&to=${cust.to}`) }),
    h('span', { class: 'muted' }, 'to'),
    h('input', { type: 'date', 'aria-label': 'To', value: cust.to, min: `${store.year}-01-01`, max: `${store.year}-12-31`, onchange: e => go(id, 'custom', `&from=${cust.from}&to=${e.target.value}`) })) : null;

  const sheetBox = h('div', { class: 'rsheet-wrap' }, h('p', { class: 'muted' }, 'Putting the report together…'));
  let built = null; // { spec, base }
  const build = async () => {
    const [R, Pf] = await Promise.all([import('./reports.mjs'), import('./prefs.mjs')]);
    const p = R.period(store.year, kind, cust.from, cust.to);
    const spec = R.build(id, { data: store.data, settings: Pf.taxSettings(), ifta: store.ifta, catLabel: Pf.catLabel, byState: Pf.on('byState'), breakEvenSet: Pf.breakEvenRate(), company: { name: ctx.session.workspace.name, ...store.company }, period: p, generated: fmtLong(today()) });
    const base = `${(store.company.name || ctx.session.workspace.name).replace(/[^\w]+/g, '-')}-${id}-${p.key}`.replace(/-+/g, '-').toLowerCase();
    return { spec, base };
  };
  build().then(b => { built = b; sheetBox.replaceChildren(reportSheet(b.spec, ctx.session.logo)); })
    .catch(x => { console.error(x); sheetBox.replaceChildren(h('p', { class: 'error' }, 'This report couldn’t be put together: ' + x.message)); });

  const pdfBtn = h('button', { type: 'button', onclick: async e => {
    const btn = e.currentTarget; btn.disabled = true; status.textContent = 'Building the PDF…';
    try {
      const b = built || await build();
      const spec = { ...b.spec };
      if (spec.receipts) spec.images = await receiptImages(spec.receipts, status);
      spec.brand = await reportBrand(ctx);
      status.textContent = 'Building the PDF…';
      const P2 = await import('./pdf.mjs');
      download(new Blob([P2.renderReport(spec)], { type: 'application/pdf' }), b.base + '.pdf');
      status.textContent = `Downloaded ${spec.title} as a PDF.`;
    } catch (x) { console.error(x); status.textContent = 'The PDF didn’t work: ' + x.message; } finally { btn.disabled = false; }
  } }, icon('doc', 18), 'Download PDF');

  const meta = list.find(r => r.id === id);
  return h('div', { class: 'reports', style: 'display:flex;flex-direction:column;gap:14px' },
    head('Reports', 'Read any report here, and download it as a PDF to print or send.', yearPicker()),
    h('div', { class: 'rbar' }, h('div', { class: 'row' }, reportSel, periodSel, dates), pdfBtn),
    h('div', { class: 'rlayout' },
      h('nav', { class: 'rlist', 'aria-label': 'Reports' }, list.map(r => h('a', { href: `#/reports?r=${r.id}&p=${kind}${kind === 'custom' ? `&from=${cust.from}&to=${cust.to}` : ''}`, class: r.id === id ? 'on' : '', 'aria-current': r.id === id ? 'page' : null },
        h('b', {}, r.title), h('small', {}, r.desc)))),
      h('div', { style: 'display:flex;flex-direction:column;gap:8px;min-width:0' },
        meta ? h('p', { class: 'muted rdesc', style: 'margin:0' }, meta.desc) : null, status, sheetBox)));
}

/** A report laid out on the page the way the PDF lays it out: header, stripes, sections, tables. */
function reportSheet(spec, logoVersion) {
  const R = reportPrefs();
  const logo = logoVersion && R.logo !== 'none' ? h('img', { src: `/brand-logo?v=${logoVersion}`, alt: '', class: 'rlogo', onerror: e => e.currentTarget.remove() }) : null;
  // Columns of words (routes, customers, descriptions) get room to wrap onto two lines instead of a letter or two a line.
  const wideCol = c => (c.align ? '' : /route|customer|description|what|where|location|vendor|place|item|line|student|name|category|group|note/i.test(c.label || '') ? 'wide' : /^(date|week|month|trip|load|receipt|no\.?|#)/i.test(c.label || '') ? 'keep' : '');
  const right = c => (c?.align === 'right' ? 'num' : '');
  const secs = (spec.sections || []).map(sec => h('section', { class: 'rsec' },
    sec.h ? h('h3', {}, sec.h) : null,
    sec.text ? h('p', {}, sec.text) : null,
    sec.kv ? h('table', { class: 'rkv' }, h('tbody', {}, sec.kv.map(([k, v, kind]) => h('tr', { class: kind || '' }, h('td', {}, k), h('td', { class: 'num' }, v))))) : null,
    sec.cols ? h('div', { class: 'rtable' }, h('table', {},
      h('thead', {}, h('tr', {}, sec.cols.map(c => h('th', { class: right(c), scope: 'col' }, c.label)))),
      h('tbody', {}, sec.rows.length ? sec.rows.map(r => h('tr', {}, r.map((v, i) => h('td', { class: [right(sec.cols[i]), wideCol(sec.cols[i])].filter(Boolean).join(' ') }, v ?? ''))))
        : h('tr', {}, h('td', { colspan: sec.cols.length, class: 'muted' }, 'Nothing in this period.'))),
      sec.totals ? h('tfoot', {}, h('tr', {}, sec.totals.map((v, i) => h('td', { class: right(sec.cols[i]) }, v ?? '')))) : null)) : null,
    sec.note ? h('p', { class: 'rnote' }, sec.note) : null));
  const receipts = spec.receipts?.length ? h('section', { class: 'rsec' }, h('h3', {}, 'Receipt pictures'),
    h('p', { class: 'rnote' }, 'Each receipt gets its own page at the end of the PDF.'),
    h('div', { class: 'rpics' }, spec.receipts.map(r => h('figure', {},
      String(r.type).startsWith('image/') ? h('img', { src: `/api/files/${r.asset}`, alt: `Receipt ${r.no}`, loading: 'lazy', onerror: e => e.currentTarget.replaceWith(h('span', { class: 'muted' }, 'Picture not stored')) })
        : h('span', { class: 'muted' }, 'PDF file'),
      h('figcaption', {}, `${r.no} · ${fmtDate(r.date)}`))))) : null;
  return h('article', { class: 'rsheet', 'aria-label': `${spec.title}, ${spec.period}`, style: reportStyle(R) },
    h('header', { class: 'rhead' + (R.logo === 'right' ? ' logo-right' : '') }, logo,
      h('div', {}, h('b', { class: 'rbiz' }, spec.business?.name || ''),
        [spec.business?.ids, spec.business?.address].filter(Boolean).length ? h('small', {}, [spec.business.ids, spec.business.address].filter(Boolean).join(' · ')) : null)),
    h('h2', { class: 'rtitle' }, spec.title),
    h('p', { class: 'rperiod' }, spec.period, spec.generated ? h('span', {}, ` · made ${spec.generated}`) : null),
    reportBand(R),
    secs, receipts,
    h('p', { class: 'rfoot' }, [R.footer || 'Made with Cabover', spec.generated].filter(Boolean).join(' · ')));
}
/** The report's colours as CSS variables for the on-screen sheet (the PDF uses the same choices). */
function reportStyle(R) {
  const a = reportAccent(R);
  if (!a) return '';
  const mix = (t, to) => a.map((v, i) => Math.round(v + (to[i] - v) * t));
  return `--r-accent:rgb(${a});--r-s1:rgb(${a});--r-s2:rgb(${mix(0.45, [255, 255, 255])});--r-s3:rgb(${mix(0.3, [0, 0, 0])})`;
}
const reportBand = R => R.band === 'none' ? null : R.band === 'bar' ? h('div', { class: 'rband bar', 'aria-hidden': 'true' })
  : R.band === 'line' ? h('div', { class: 'rband line', 'aria-hidden': 'true' }) : h('div', { class: 'rstripes', 'aria-hidden': 'true' }, h('i'), h('i'), h('i'));

/** Settings → Business: how PDF reports look. A sample top of a report shows each choice as you make it. */
function reportsCard(ctx) {
  const card = h('section', { class: 'card' });
  const ro = !ctx.isAdmin && !ctx.demo;
  const paint = () => {
    const R = reportPrefs();
    const put = async (patch, msg) => { try { await saveMeta('meta/reports', { ...(store.prefs.reports || {}), ...patch }); toast(msg || 'Saved.'); } catch (x) { toast(x.message); } paint(); };
    const seg = (label, key, opts) => h('div', { class: 'lo-row' }, h('span', { class: 'lo-label' }, label),
      h('div', { class: 'seg', role: 'group', 'aria-label': label }, opts.map(([v, name]) => h('button', { type: 'button', disabled: ro, 'aria-pressed': String(R[key] === v), onclick: () => put({ [key]: v }) }, name))));
    const pick = h('input', { type: 'color', value: R.custom, disabled: ro, 'aria-label': 'Report colour', onchange: e => put({ color: 'custom', custom: e.target.value }) });
    const foot = h('input', { value: R.footer, maxlength: 90, placeholder: 'Made with Cabover', disabled: ro, 'aria-label': 'Footer line' });
    const sample = { title: 'Profit & loss', period: `${store.year} · made ${fmtLong(today())}`, business: { name: store.company.name || ctx.session.workspace.name, ids: [store.company.usdot ? 'USDOT ' + store.company.usdot : '', store.company.mc ? 'MC ' + store.company.mc : ''].filter(Boolean).join(' · ') } };
    const logo = ctx.session.logo && R.logo !== 'none' ? h('img', { src: `/brand-logo?v=${ctx.session.logo}`, alt: '', class: 'rlogo', onerror: e => e.currentTarget.remove() }) : null;
    card.replaceChildren(h('h2', {}, 'Reports'),
      h('p', { class: 'muted' }, 'How the top and bottom of every PDF report look: the profit and loss, the tax package and the rest.'),
      h('div', { class: 'rsample' }, h('article', { class: 'rsheet mini-sheet', style: reportStyle(R) },
        h('header', { class: 'rhead' + (R.logo === 'right' ? ' logo-right' : '') }, logo, h('div', {}, h('b', { class: 'rbiz' }, sample.business.name), sample.business.ids ? h('small', {}, sample.business.ids) : null)),
        h('h2', { class: 'rtitle' }, sample.title), h('p', { class: 'rperiod' }, sample.period), reportBand(R),
        h('p', { class: 'rfoot' }, [R.footer || 'Made with Cabover', fmtLong(today())].join(' · ')))),
      h('div', { class: 'layout-opts' },
        h('div', { class: 'lo-row' }, h('span', { class: 'lo-label' }, 'Colour'),
          h('div', { class: 'row', style: 'gap:8px;align-items:center' },
            h('div', { class: 'seg', role: 'group', 'aria-label': 'Colour' }, [['brand', 'Your look'], ['stripes', 'Cabover stripes'], ['mono', 'Black & white']].map(([v, n]) =>
              h('button', { type: 'button', disabled: ro, 'aria-pressed': String(R.color === v), onclick: () => put({ color: v }) }, n))),
            h('label', { class: 'swatch-btn custom' + (R.color === 'custom' ? ' on' : ''), title: 'Pick a colour' }, pick)),
          h('span', { class: 'hint', style: 'margin:0' }, 'Black & white prints cleanly on any printer.')),
        seg('Under the title', 'band', [['stripes', 'Three stripes'], ['bar', 'One bar'], ['line', 'Thin line'], ['none', 'Nothing']]),
        ctx.session.logo ? seg('Logo', 'logo', [['left', 'Left'], ['right', 'Right'], ['none', 'Don’t show']]) : h('p', { class: 'muted small', style: 'margin:0' }, 'Upload a logo under Look and layout and it prints at the top of reports too.'),
        h('div', { class: 'lo-row' }, h('span', { class: 'lo-label' }, 'Footer line'),
          ro ? foot : h('form', { class: 'row', style: 'gap:8px', onsubmit: e => { e.preventDefault(); put({ footer: foot.value.trim() }, 'Footer saved.'); } }, foot, h('button', { type: 'submit', class: 'quiet' }, 'Save')),
          h('span', { class: 'hint', style: 'margin:0' }, 'Printed at the bottom of every page, before the date. For example your phone number, or “Prepared for my tax preparer”.'))));
  };
  paint();
  return card;
}

function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30e3);
}

/** The business's report choices (Settings → Business → Reports), with defaults. */
export const REPORT_DEFAULTS = { color: 'brand', custom: '#b84a14', band: 'stripes', logo: 'left', footer: '' };
const reportPrefs = () => ({ ...REPORT_DEFAULTS, ...(store.prefs.reports || {}) });
/** The report colour as [r, g, b], or null for Cabover's own stripes. "Your look's colour" stays Cabover's stripes until the look is changed. */
function reportAccent(R = reportPrefs()) {
  if (R.color === 'stripes') return null;
  if (R.color === 'mono') return [40, 40, 40];
  if (R.color === 'custom' && /^#[0-9a-f]{6}$/i.test(R.custom || '')) return [1, 3, 5].map(i => parseInt(R.custom.slice(i, i + 2), 16));
  const probe = document.createElement('span');
  probe.style.cssText = 'color-scheme:light;color:var(--c-accent);position:absolute;visibility:hidden';
  document.body.append(probe);
  const m = getComputedStyle(probe).color.match(/\d+(\.\d+)?/g); probe.remove();
  return m && `${m.slice(0, 3)}` !== '184,74,20' ? m.slice(0, 3).map(Number) : null;
}
/** The business's logo (as a JPEG), colour, band, logo place and footer for the top and bottom of reports. */
async function reportBrand(ctx) {
  const R = reportPrefs();
  const brand = { accent: reportAccent(R), band: R.band, logoAt: R.logo, footer: String(R.footer || '').slice(0, 90) };
  let res = null;
  if (ctx.session.logo && R.logo !== 'none') try { res = await fetch(`/brand-logo?v=${ctx.session.logo}`); } catch {}
  if (res?.ok) {
    try {
      const bmp = await createImageBitmap(await res.blob());
      const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0);
      const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
      brand.logo = { jpeg: new Uint8Array(await blob.arrayBuffer()), pxW: c.width, pxH: c.height };
    } catch {}
  }
  return brand;
}

/** Loads each receipt and turns photos into JPEGs for the PDF. PDFs and missing files get a note instead. */
async function receiptImages(list, status) {
  const out = [];
  for (const [i, r] of list.entries()) {
    status.textContent = `Adding receipt ${i + 1} of ${list.length}…`;
    const caption = `${r.no} · ${fmtLong(r.date)} · ${r.name || 'Receipt'}`;
    if (!String(r.type).startsWith('image/')) { out.push({ caption, missing: 'This receipt is a PDF file. Download it from Receipts in Cabover and include it with this package.' }); continue; }
    try {
      const res = await fetch(`/api/files/${r.asset}`);
      if (!res.ok) throw new Error('missing');
      const bmp = await createImageBitmap(await res.blob());
      const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise(res2 => c.toBlob(res2, 'image/jpeg', 0.82));
      out.push({ caption, jpeg: new Uint8Array(await blob.arrayBuffer()), pxW: c.width, pxH: c.height });
    } catch { out.push({ caption, missing: 'The photo for this receipt isn’t stored in Cabover (for example, it came from an imported backup).' }); }
  }
  return out;
}
