// Driver tools: "Is this load worth it?" and the maintenance log.
import { h, icon, money, num, fmtLong, today, toast, field } from './ui.mjs';
import { store, saveMeta } from './store.mjs';
import * as C from './calc.mjs';
import * as P from './prefs.mjs';

const head = (title, sub) => h('div', { class: 'pagehead' }, h('div', {}, h('h1', {}, title), sub ? h('p', { class: 'sub' }, sub) : null));
const numIn = (name, value, attrs = {}) => h('input', { name, type: 'number', inputmode: 'decimal', step: 'any', min: '0', value: value ?? '', ...attrs });

/* ---------------- Is this load worth it? ---------------- */
export function loadcheck(ctx) {
  const r = C.costRates(store.data);
  const has = r.year.miles > 0;
  // A break-even set in Settings: fixed costs a mile is whatever's left once fuel and running costs are counted,
  // so the four numbers add up to that rate.
  const set = P.breakEvenRate();
  if (set && r.price && r.mpg) r.fixed = Math.max(0, Math.round((set - r.price / r.mpg - C.n(r.running)) * 1000) / 1000);
  const grp = (title, ...kids) => h('fieldset', { class: 'fgroup' }, title ? h('legend', {}, title) : null, ...kids);
  const costs = [
    ['mpg', 'Miles per gallon', r.mpg ?? 6.5, '0.1', 'your full fills'],
    ['price', 'Diesel per gallon', r.price ?? '', '0.001', 'after fuel discounts'],
    ['running', 'Running costs a mile', r.running ?? 0, '0.001', 'road costs, reefer fuel, DEF'],
    ['fixed', 'Fixed costs a mile', r.fixed ?? '', '0.001', 'truck, insurance, weekly costs'],
  ];
  const side = h('aside', { class: 'entry-side lc-side', 'aria-live': 'polite' });
  // One form whose parts sit in a grid: the load, then the answer (beside it on a computer, under it on a phone),
  // then the costs it uses.
  const form = h('form', { class: 'form entry-form lc-grid', onsubmit: e => e.preventDefault() },
    grp('The load',
      h('div', { class: 'two' },
        field('What it pays', numIn('pay', '', { class: 'big', placeholder: '0.00', autofocus: true })),
        field('Loaded miles', numIn('loaded', '', { class: 'big', placeholder: '0', step: '1' }))),
      h('div', { class: 'two' },
        field('Empty miles to get to it', numIn('deadhead', '', { placeholder: '0', step: '1' })),
        field('Lumper, tolls, other', numIn('extra', '', { placeholder: '0.00' })))),
    side,
    grp(has ? `Your costs, from ${store.year}` : 'Your costs',
      h('p', { class: 'hint' }, set
        ? `Your break-even is set to ${money(set, true)}/mi in Settings. ${has ? 'Fuel and running costs come from your books; fixed costs a mile makes up the rest.' : 'Fill in your fuel and running costs; fixed costs a mile makes up the rest.'} Change any of them to try another case.`
        : has ? `Worked out from ${num(r.year.miles)} miles you’ve logged this year. Change any of them to try another case.` : 'Nothing logged yet to work these out from, so fill them in.'),
      h('div', { class: 'two' }, costs.slice(0, 2).map(([n, l, v, st, sub]) => field(l, numIn(n, v, { step: st }), sub))),
      h('div', { class: 'two' }, costs.slice(2).map(([n, l, v, st, sub]) => field(l, numIn(n, v, { step: st }), sub)))));
  const paint = () => {
    const d = Object.fromEntries(new FormData(form));
    const L = C.loadCheck(d, d);
    const be = C.n(d.price) / (C.n(d.mpg) || 1) + C.n(d.running) + C.n(d.fixed);
    // Without a diesel price there's no honest answer: fuel would count as free.
    if (!C.n(d.price)) {
      side.replaceChildren(h('section', { class: 'sumcard full' },
        h('span', { class: 'sum-k' }, 'Break-even on your numbers'),
        h('b', { class: 'sum-big' }, '—'),
        h('p', { class: 'sum-note' }, 'Fill in your diesel price and costs a mile under Your costs. Once you log fuel and settlement weeks, Cabover fills these in for you.')));
      return;
    }
    if (!C.n(d.pay) || !L.miles) {
      side.replaceChildren(h('section', { class: 'sumcard full' },
        h('span', { class: 'sum-k' }, set ? 'Break-even' : 'Break-even on your numbers'),
        h('b', { class: 'sum-big' }, money(be, true) + '/mi'),
        h('span', { class: 'sum-bl' }, 'the least a load has to pay for every mile you drive, empty miles included'),
        h('p', { class: 'sum-note' }, 'Enter what the load pays and its miles to see what you’d keep.')));
      return;
    }
    const good = L.kept >= 0;
    const verdict = good ? (L.beforeFixed > 0 && L.kept < L.beforeFixed * 0.15 ? 'It pays its way, just barely.' : 'Worth it on your numbers.')
      : L.beforeFixed > 0 ? 'Covers fuel and road costs, not its share of the truck.' : 'Doesn’t cover fuel and road costs.';
    const row = (k, v, cls) => h('div', { class: cls || '' }, h('dt', {}, k), h('dd', {}, money(v, true)));
    side.replaceChildren(h('section', { class: 'sumcard full' + (good ? '' : ' bad') },
      h('span', { class: 'sum-k' }, good ? 'You’d keep, after every cost' : 'You’d lose, after every cost'),
      h('b', { class: 'sum-big' }, money(Math.abs(L.kept), true)),
      h('span', { class: 'sum-bl' }, verdict),
      h('dl', {},
        row('Pays', C.n(d.pay)),
        row(`Fuel${L.gal ? `, about ${num(L.gal)} gal` : ''}`, -L.fuel),
        row('Running costs', -L.running),
        L.extra ? row('Lumper, tolls, other', -L.extra) : null,
        row('Before fixed costs', L.beforeFixed, 'hi'),
        row('Share of fixed costs', -L.fixed),
        h('div', { class: 'tot' }, h('dt', {}, 'Kept'), h('dd', {}, money(L.kept, true)))),
      h('dl', { class: 'sum-rates' },
        h('div', {}, h('dt', {}, 'Per mile'), h('dd', {}, money(L.perMile, true))),
        L.perLoaded != null && C.n(d.deadhead) ? h('div', {}, h('dt', {}, 'Per loaded mile'), h('dd', {}, money(L.perLoaded, true))) : null,
        h('div', {}, h('dt', {}, 'Needs at least'), h('dd', {}, money(L.breakEvenPay)))),
      ctx.canWrite ? h('button', { type: 'button', class: 'sum-act', onclick: () => ctx.go('new/trips') }, 'Took it? Log the trip') : null));
  };
  form.addEventListener('input', paint);
  paint();
  return h('div', { class: 'entry' },
    head('Is this load worth it?', 'Before you take it: what it covers and what you’d keep.'),
    form);
}

/* ---------------- Maintenance ---------------- */
const items = () => store.prefs.maintenance?.items || [];
const saveItems = list => saveMeta('meta/maintenance', { items: list });
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

function dueText(s) {
  const parts = [];
  if (s.state === 'over') { // whichever came first: say only what's overdue
    if (s.miles != null && s.miles < 0) parts.push(`${num(-s.miles)} mi overdue`);
    if (s.days != null && s.days < 0) parts.push(`${num(-s.days)} days overdue`);
    return parts.join(' · ');
  }
  if (s.miles != null) parts.push(s.miles < 0 ? `${num(-s.miles)} mi overdue` : `due in ${num(s.miles)} mi`);
  if (s.days != null) parts.push(s.days < 0 ? `${num(-s.days)} days overdue` : s.days === 0 ? 'due today' : `due in ${num(s.days)} days`);
  return parts.join(' · ') || 'Enter when it was last done';
}

/** Items due soon or overdue, for Home's "Needs a look". */
export function serviceAlerts() {
  const odo = C.lastOdometer(store.data), t = today();
  return items().map(i => ({ i, s: C.serviceDue(i, odo, t) })).filter(x => x.s.state === 'over' || x.s.state === 'soon');
}

export function maintenance(ctx) {
  const odo = C.lastOdometer(store.data), t = today();
  const list = items().map(i => ({ i, s: C.serviceDue(i, odo, t) }))
    .sort((a, b) => ({ over: 0, soon: 1, unknown: 3, ok: 2 }[a.s.state] - { over: 0, soon: 1, unknown: 3, ok: 2 }[b.s.state]) || (a.s.miles ?? 1e9) - (b.s.miles ?? 1e9));
  const tone = { over: 'bad', soon: 'warn', ok: 'ok', unknown: '' };
  const label = { over: 'Overdue', soon: 'Due soon', ok: 'OK', unknown: 'No history' };
  const view = h('div', { style: 'display:flex;flex-direction:column;gap:14px' });
  const done = async (i, b) => {
    b.disabled = true;
    try { await saveItems(items().map(x => (x.id === i.id ? { ...x, lastOdo: odo || x.lastOdo || null, lastDate: t } : x))); toast(`${i.name}: marked done today${odo ? ` at ${num(odo)} mi` : ''}.`); ctx.go('maintenance', { replace: true }); }
    catch (x) { toast(x.message); b.disabled = false; }
  };
  const count = st => list.filter(x => x.s.state === st).length;
  // How far through its interval each item is: miles or months, whichever is further along.
  const used = ({ i, s }) => {
    const f = [];
    if (s.miles != null && C.n(i.everyMiles)) f.push(1 - s.miles / C.n(i.everyMiles));
    if (s.days != null && C.n(i.everyMonths)) f.push(1 - s.days / (C.n(i.everyMonths) * 30.44));
    return f.length ? Math.max(0, Math.min(1, Math.max(...f))) : null;
  };
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  view.append(
    head('Maintenance', 'What’s coming due, counted down from your odometer.'),
    list.length ? h('section', { class: 'fuelhead' },
      h('div', { class: 'fh-main' }, h('span', { class: 'fh-k' }, 'Odometer, from your latest fuel stop'),
        h('b', { class: 'fh-big' }, odo ? `${num(odo)} mi` : '—'),
        h('span', { class: 'fh-meta' }, odo ? `${list.length} item${list.length === 1 ? '' : 's'} tracked` : 'Add the odometer to fuel stops and Cabover counts down the miles.')),
      h('div', { class: 'fh-stats' },
        h('div', { class: 'fh-stat' }, h('span', {}, 'Overdue'), h('b', { class: count('over') ? 'neg' : '' }, String(count('over'))), h('small', {}, count('over') ? 'do these first' : 'nothing overdue')),
        h('div', { class: 'fh-stat' }, h('span', {}, 'Due soon'), h('b', {}, String(count('soon'))), h('small', {}, 'within 14 days or the last tenth of the miles')),
        h('div', { class: 'fh-stat' }, h('span', {}, 'All good'), h('b', {}, String(count('ok'))), h('small', {}, count('unknown') ? `${count('unknown')} with no history yet` : 'up to date')))) : null,
    list.length ? h('div', { class: 'list mlist-svc' }, list.map(x => { const { i, s } = x, u = used(x); return h('div', { class: 'item svc ' + s.state },
      h('span', { class: 'ic ' + (s.state === 'over' ? 'bad' : s.state === 'ok' ? 'g' : 'm') }, icon('wrench', 18)),
      h('button', { type: 'button', class: 't svc-t', onclick: () => ctx.go('maintenance?edit=' + i.id) },
        h('b', {}, i.name),
        h('small', {}, [dueText(s), i.lastDate ? `last ${fmtLong(i.lastDate)}${i.lastOdo ? ` at ${num(i.lastOdo)} mi` : ''}` : ''].filter(Boolean).join(' · ')),
        u != null ? h('span', { class: 'svc-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${(u * 100).toFixed(1)}%` })) : null),
      h('span', { class: 'chip ' + tone[s.state] }, label[s.state]),
      ctx.canWrite ? h('button', { type: 'button', class: 'quiet small-btn', title: `Mark ${i.name} done today`, onclick: e => done(i, e.currentTarget) }, 'Done today') : null); }))
      : h('section', { class: 'panel' }, h('h2', {}, 'Nothing tracked yet'),
        h('p', { style: 'margin:0' }, 'Add what you service and how often. Cabover counts down from your odometer and puts anything coming due on Home.'),
        ctx.canWrite ? h('button', { type: 'button', onclick: async e => {
          e.currentTarget.disabled = true;
          try { await saveItems(C.SERVICE_STARTERS.map(x => ({ ...x, id: newId(), lastOdo: null, lastDate: null }))); toast('Added. Set when each was last done.'); ctx.go('maintenance', { replace: true }); }
          catch (x) { toast(x.message); }
        } }, 'Start with the usual list') : null,
        h('p', { class: 'hint', style: 'margin:0' }, 'The usual list is a starting point for an over-the-road tractor. Check your truck’s manual and change the intervals to match.')),
    ctx.canWrite ? (q.get('edit') || q.get('add') || !list.length ? editor(ctx, odo)
      : h('button', { type: 'button', class: 'dashed', onclick: () => ctx.go('maintenance?add=1', { replace: true }) }, '+ Track something else')) : null);
  return view;
}

function editor(ctx, odo) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const cur = items().find(i => i.id === q.get('edit')) || null;
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'form entry-form', style: 'max-width:none' },
    field('What', h('input', { name: 'name', value: cur?.name || '', required: true, maxlength: 60, placeholder: 'Oil and filters', autofocus: true })),
    h('div', { class: 'two' },
      field('Every … miles', numIn('everyMiles', cur?.everyMiles, { step: '1', placeholder: '25000' })),
      field('or every … months (whichever first)', numIn('everyMonths', cur?.everyMonths, { step: '1', placeholder: '6' }))),
    h('div', { class: 'two' },
      field('Last done at (odometer)', numIn('lastOdo', cur?.lastOdo, { step: '1', placeholder: odo ? String(odo) : '' })),
      field('Last done on', h('input', { name: 'lastDate', type: 'date', value: cur?.lastDate || '' }))),
    err,
    h('div', { class: 'actions' },
      h('button', { type: 'submit' }, cur ? 'Save changes' : 'Add it'),
      cur ? h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!confirm(`Stop tracking ${cur.name}?`)) return;
        try { await saveItems(items().filter(x => x.id !== cur.id)); toast('Removed.'); ctx.go('maintenance', { replace: true }); } catch (x) { err.textContent = x.message; }
      } }, 'Remove') : null,
      items().length ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('maintenance', { replace: true }) }, 'Cancel') : null));
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    const d = Object.fromEntries(new FormData(form));
    if (!d.name.trim()) { err.textContent = 'Say what it is.'; return; }
    if (!C.n(d.everyMiles) && !C.n(d.everyMonths)) { err.textContent = 'Enter how often: miles, months, or both.'; return; }
    const item = { id: cur?.id || newId(), name: d.name.trim(), everyMiles: C.n(d.everyMiles) || null, everyMonths: C.n(d.everyMonths) || null, lastOdo: C.n(d.lastOdo) || null, lastDate: d.lastDate || null };
    try { await saveItems(cur ? items().map(x => (x.id === cur.id ? item : x)) : [...items(), item]); toast('Saved.'); ctx.go('maintenance', { replace: true }); }
    catch (x) { err.textContent = x.message; }
  });
  return h('fieldset', { class: 'fgroup' }, h('legend', {}, cur ? `Edit ${cur.name}` : 'Track something else'), form);
}
