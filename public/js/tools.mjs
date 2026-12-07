// Driver tools: "Is this load worth it?" and the maintenance log.
import { h, icon, money, num, fmtLong, today, toast, field } from './ui.mjs';
import { store, saveMeta } from './store.mjs';
import * as C from './calc.mjs';

const head = (title, sub) => h('div', { class: 'pagehead' }, h('div', {}, h('h1', {}, title), sub ? h('p', { class: 'sub' }, sub) : null));
const numIn = (name, value, attrs = {}) => h('input', { name, type: 'number', inputmode: 'decimal', step: 'any', min: '0', value: value ?? '', ...attrs });

/* ---------------- Is this load worth it? ---------------- */
export function loadcheck(ctx) {
  const r = C.costRates(store.data);
  const has = r.year.miles > 0;
  const form = h('form', { class: 'form', style: 'max-width:none', onsubmit: e => e.preventDefault() },
    h('div', { class: 'two' },
      field('What it pays', numIn('pay', '', { class: 'huge', placeholder: '$0', autofocus: true })),
      field('Loaded miles', numIn('loaded', '', { class: 'huge', placeholder: '0', step: '1' }))),
    h('div', { class: 'two' },
      field('Empty miles to get to it', numIn('deadhead', '', { placeholder: '0', step: '1' })),
      field('Lumper, tolls, other costs', numIn('extra', '', { placeholder: '$0' }))),
    h('details', { open: !has },
      h('summary', {}, has ? `Your costs (from your ${store.year} numbers; change any of them)` : 'Your costs (fill these in: there’s nothing logged yet to work them out from)'),
      h('div', { class: 'two', style: 'margin-top:10px' },
        field('Miles per gallon', numIn('mpg', r.mpg ?? 6.5, { step: '0.1' })),
        field('Diesel price per gallon', numIn('price', r.price ?? '', { step: '0.001' }), 'after fuel discounts')),
      h('div', { class: 'two' },
        field('Running costs per mile', numIn('running', r.running ?? 0, { step: '0.001' }), 'road expenses, reefer fuel and DEF'),
        field('Fixed costs per mile', numIn('fixed', r.fixed ?? '', { step: '0.001' }), 'truck, insurance and other weekly costs, spread over your miles'))));
  const out = h('div', { 'aria-live': 'polite', style: 'display:flex;flex-direction:column;gap:14px' });
  const paint = () => {
    const d = Object.fromEntries(new FormData(form));
    const L = C.loadCheck(d, d);
    if (!C.n(d.pay) || !L.miles) {
      out.replaceChildren(h('p', { class: 'muted', style: 'margin:0' }, 'Enter what the load pays and its miles to see what you’d keep.'));
      return;
    }
    const good = L.kept >= 0;
    const line = (label, v, k) => h('tr', { class: k || '' }, h('td', {}, label), h('td', {}, money(v, true)));
    out.replaceChildren(
      h('section', { class: 'hero' + (good ? '' : ' neg') },
        h('span', { class: 'k' }, good ? 'You’d keep, after every cost' : 'You’d lose, after every cost'),
        h('span', { class: 'big' }, money(Math.abs(L.kept))),
        h('span', { class: 'meta' },
          h('span', {}, h('b', {}, money(L.perMile, true)), ' per mile'),
          L.perLoaded != null && C.n(d.deadhead) ? h('span', {}, h('b', {}, money(L.perLoaded, true)), ' per loaded mile') : null,
          h('span', {}, h('b', {}, money(L.breakEvenRate, true)), ' break-even')),
        h('span', { class: 'bar', 'aria-hidden': 'true' })),
      h('section', { class: 'panel' + (good ? '' : ' note') },
        h('b', { style: 'font-size:16px' }, good
          ? (L.beforeFixed > 0 && L.kept < L.beforeFixed * 0.15 ? 'It pays its way, just barely.' : 'Worth it on your numbers.')
          : L.beforeFixed > 0 ? 'It covers fuel and road costs but not its share of the truck.' : 'It doesn’t even cover fuel and road costs.'),
        h('span', { class: 'muted', style: 'font-size:14px' }, `To break even it needs to pay at least ${money(L.breakEvenPay)}.`)),
      h('section', { class: 'panel' }, h('h2', {}, 'How it’s worked out'),
        h('table', { class: 'ledger' }, h('tbody', {},
          line('Pays', C.n(d.pay)),
          line(`− Fuel${L.gal ? ` (about ${num(L.gal)} gal for ${num(L.miles)} mi)` : ''}`, -L.fuel),
          line('− Running costs', -L.running),
          L.extra ? line('− Lumper, tolls, other', -L.extra) : null,
          line('= Before fixed costs', L.beforeFixed, 'sub'),
          line('− Share of fixed costs', -L.fixed),
          line('= Kept', L.kept, 'tot')))),
      ctx.canWrite ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('new/trips') }, 'Took it? Log the trip') : null);
  };
  form.addEventListener('input', paint);
  paint();
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
    head('Is this load worth it?', has ? `Using your ${store.year} costs: ${num(r.year.miles)} miles so far` : 'Using the costs you enter below'),
    h('div', { class: 'cols', style: 'align-items:start' }, h('div', { class: 'panel' }, form), out));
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
  view.append(
    head('Maintenance', odo ? `Odometer ${num(odo)} mi, from your latest fuel stop` : 'Add the odometer to fuel stops and Cabover counts down the miles'),
    list.length ? h('div', { class: 'list' }, list.map(({ i, s }) => h('div', { class: 'item', style: 'cursor:default' },
      h('span', { class: 'ic ' + (s.state === 'over' ? 'bad' : s.state === 'ok' ? 'g' : 'm') }, icon('gear', 18)),
      h('button', { type: 'button', class: 't', style: 'background:none;border:0;padding:0;color:inherit;font:inherit;text-align:left;min-height:0;cursor:pointer', onclick: () => ctx.go('maintenance?edit=' + i.id) },
        h('b', {}, i.name),
        h('small', {}, [dueText(s), i.lastDate ? `last ${fmtLong(i.lastDate)}${i.lastOdo ? ` at ${num(i.lastOdo)} mi` : ''}` : ''].filter(Boolean).join(' · '))),
      h('span', { class: 'chip ' + tone[s.state] }, label[s.state]),
      ctx.canWrite ? h('button', { type: 'button', class: 'quiet small-btn', onclick: e => done(i, e.currentTarget) }, 'Done') : null)))
      : h('section', { class: 'panel' }, h('h2', {}, 'Nothing tracked yet'),
        h('p', { style: 'margin:0' }, 'Add what you service and how often. Cabover counts down from your odometer and puts anything coming due on Home.'),
        ctx.canWrite ? h('button', { type: 'button', onclick: async e => {
          e.currentTarget.disabled = true;
          try { await saveItems(C.SERVICE_STARTERS.map(x => ({ ...x, id: newId(), lastOdo: null, lastDate: null }))); toast('Added. Set when each was last done.'); ctx.go('maintenance', { replace: true }); }
          catch (x) { toast(x.message); }
        } }, 'Start with the usual list') : null,
        h('p', { class: 'hint', style: 'margin:0' }, 'The usual list is a starting point for an over-the-road tractor. Check your truck’s manual and change the intervals to match.')),
    ctx.canWrite ? editor(ctx, odo) : null);
  return view;
}

function editor(ctx, odo) {
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  const cur = items().find(i => i.id === q.get('edit')) || null;
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', { class: 'form', style: 'max-width:none' },
    field('What', h('input', { name: 'name', value: cur?.name || '', required: true, maxlength: 60, placeholder: 'Oil and filters' })),
    h('div', { class: 'two' },
      field('Every … miles', numIn('everyMiles', cur?.everyMiles, { step: '1', placeholder: '25000' })),
      field('or every … months (whichever first)', numIn('everyMonths', cur?.everyMonths, { step: '1', placeholder: '6' }))),
    h('div', { class: 'two' },
      field('Last done at (odometer)', numIn('lastOdo', cur?.lastOdo, { step: '1', placeholder: odo ? String(odo) : '' })),
      field('Last done on', h('input', { name: 'lastDate', type: 'date', value: cur?.lastDate || '' }))),
    err,
    h('div', { class: 'actions' },
      h('button', { type: 'submit', class: 'grow' }, cur ? 'Save changes' : 'Add it'),
      cur ? h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!confirm(`Stop tracking ${cur.name}?`)) return;
        try { await saveItems(items().filter(x => x.id !== cur.id)); toast('Removed.'); ctx.go('maintenance', { replace: true }); } catch (x) { err.textContent = x.message; }
      } }, 'Remove') : null,
      cur ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('maintenance', { replace: true }) }, 'Cancel') : null));
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    const d = Object.fromEntries(new FormData(form));
    if (!d.name.trim()) { err.textContent = 'Say what it is.'; return; }
    if (!C.n(d.everyMiles) && !C.n(d.everyMonths)) { err.textContent = 'Enter how often: miles, months, or both.'; return; }
    const item = { id: cur?.id || newId(), name: d.name.trim(), everyMiles: C.n(d.everyMiles) || null, everyMonths: C.n(d.everyMonths) || null, lastOdo: C.n(d.lastOdo) || null, lastDate: d.lastDate || null };
    try { await saveItems(cur ? items().map(x => (x.id === cur.id ? item : x)) : [...items(), item]); toast('Saved.'); ctx.go('maintenance', { replace: true }); }
    catch (x) { err.textContent = x.message; }
  });
  return h('section', { class: 'panel' }, h('h2', {}, cur ? `Edit ${cur.name}` : 'Track something else'), form);
}
