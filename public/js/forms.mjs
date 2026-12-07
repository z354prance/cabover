// Add and edit forms: fuel, expense, trip, settlement week, the usual-week template, and a receipt.
import { h, icon, money, num, fmtDate, today, toast, field } from './ui.mjs';
import { store, save, remove, saveMeta } from './store.mjs';
import { api } from './api.mjs';
import * as C from './calc.mjs';
import * as P from './prefs.mjs';

const TITLES = { fuel: 'fuel', expenses: 'expense', trips: 'trip', fixed: 'settlement week', receipts: 'receipt', students: 'student', studentpay: 'student pay' };

export function open(ctx, kind, id, q = {}) {
  if (kind === 'template') return templateForm(ctx);
  const rec = id ? store.data[kind]?.find(r => r.id === id) : null;
  if (id && !rec) return h('section', { class: 'panel' }, h('h1', {}, 'Not found'), h('p', {}, 'That entry isn’t in ' + store.year + '. It may have been deleted, or it belongs to another year.'), h('a', { href: '#/' }, 'Back home'));
  const build = { fuel: fuelForm, expenses: expenseForm, trips: tripForm, fixed: fixedForm, receipts: receiptView, students: studentForm, studentpay: studentPayForm }[kind];
  if (!build) return h('p', {}, 'Unknown form.');
  return build(ctx, rec, q);
}

/* ---------- shared pieces ---------- */
const inp = (name, value, attrs = {}) => h('input', { name, value: value ?? '', ...attrs });
const money_ = (name, value, attrs = {}) => inp(name, value, { type: 'number', inputmode: 'decimal', step: '0.01', min: '0', ...attrs });
const tripList = () => h('datalist', { id: 'tripnums' }, [...new Set(store.data.trips.map(t => C.tripKey(t.trip)).filter(Boolean))].slice(0, 60).map(t => h('option', { value: t })));
const lastTrip = () => store.data.trips[0]?.trip || '';

function frame(ctx, kind, rec, body, onSave, extra) {
  const err = h('p', { class: 'error', role: 'alert' });
  const ro = !ctx.canWrite;
  const back = () => history.length > 1 ? history.back() : ctx.go(kind === 'studentpay' ? 'students' : kind);
  const form = h('form', { class: 'form', novalidate: true }, body, err,
    ro ? h('p', { class: 'muted' }, 'You can view this but not change it.') :
      h('div', { class: 'actions' },
        h('button', { type: 'submit', class: 'grow', style: 'min-height:56px;font-size:17px' }, rec ? 'Save changes' : `Save ${TITLES[kind]}`),
        rec ? h('button', { type: 'button', class: 'danger', onclick: async () => {
          if (!confirm(`Delete this ${TITLES[kind]}? This can’t be undone.`)) return;
          try { await remove(kind, rec); toast('Deleted.'); back(); } catch (x) { err.textContent = x.message; }
        } }, 'Delete') : null));
  if (ro) for (const el of form.querySelectorAll('input,select,textarea,button:not([type=button])')) el.disabled = true;
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
    try { await onSave(Object.fromEntries(new FormData(form)), form); toast('Saved.'); back(); }
    catch (x) { err.textContent = x.message; }
    finally { btn.disabled = false; }
  });
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
    h('div', { class: 'pagehead', style: 'justify-content:flex-start' },
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Back', onclick: back }, icon('back')),
      h('h1', {}, rec ? `Edit ${TITLES[kind]}` : `Log ${TITLES[kind]}`)),
    form, extra || null);
}
const need = (cond, msg) => { if (!cond) throw new Error(msg); };
const oldYear = rec => (rec?.date ? rec.date.slice(0, 4) : null);

function receiptsFor(ctx, rec, kind) {
  if (!rec) return h('p', { class: 'hint', style: 'margin:0' }, 'Save first, then attach a receipt photo.');
  const list = store.data.receipts.filter(r => r.expense === rec.id);
  return h('div', { style: 'display:flex;flex-direction:column;gap:8px' },
    list.map(r => h('a', { href: `#/edit/receipts/${r.id}`, class: 'row' }, icon('doc', 18), r.name || 'Receipt')),
    ctx.canWrite ? h('button', { type: 'button', class: 'dashed', onclick: () => ctx.snapReceipt({ id: rec.id, kind, date: rec.date, onSaved: () => ctx.go(`edit/${kind}/${rec.id}`, { replace: true }) }) }, icon('camera', 20), list.length ? 'Add another receipt' : 'Add receipt photo') : null);
}

/* ---------- fuel ---------- */
function fuelForm(ctx, rec, q = {}) {
  const receipt = q.receipt ? store.data.receipts.find(x => x.id === q.receipt && !x.expense) : null;
  const r = rec || { date: receipt?.date || today(), type: 'diesel', trip: lastTrip(), partial: false };
  let type = r.type || 'diesel';
  const types = { ...P.fuelTypes(), ...(type === 'reefer' ? { reefer: C.FUEL_TYPES.reefer } : {}) };
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Fuel type' }, Object.entries(types).map(([k, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(k === type), onclick: e => { type = k; for (const b of seg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); update(); } }, label)));
  const gal = money_('gal', r.gal, { class: 'huge', step: '0.001', placeholder: '0.0' });
  const ppg = money_('ppg', r.ppg ?? (r.cost && r.gal ? (r.cost / r.gal).toFixed(3) : ''), { class: 'huge', step: '0.001', placeholder: '$0.000' });
  const cost = money_('cost', r.cost, { placeholder: '0.00' });
  const odo = inp('odo', r.odo, { type: 'number', inputmode: 'numeric', min: '0' });
  const full = h('input', { type: 'checkbox', name: 'full', checked: !r.partial });
  const hint = h('p', { class: 'hint' });
  let costTouched = !!rec;
  cost.addEventListener('input', () => { costTouched = true; if (+gal.value && +cost.value) ppg.value = (cost.value / gal.value).toFixed(3); update(); });
  for (const el of [gal, ppg]) el.addEventListener('input', () => { if (+gal.value && +ppg.value && (!costTouched || el === ppg || el === gal)) cost.value = (gal.value * ppg.value).toFixed(2); update(); });
  for (const el of [odo, full]) el.addEventListener('input', update);
  const totalOut = h('b', {}, money(r.cost, true));
  function update() {
    totalOut.textContent = money(cost.value, true);
    const miles = C.milesSinceLastFill(store.data.fuel, odo.value, r.date, r.id);
    hint.textContent = type !== 'diesel' ? '' : miles == null ? 'Add the odometer to track your mpg.'
      : full.checked && +gal.value ? `Last full fill was ${num(miles)} mi ago, so this works out to ${num(miles / gal.value, 1)} mpg.` : `${num(miles)} mi since your last full fill.`;
  }
  update();
  const locIn = inp('loc', r.loc, { placeholder: 'Pilot, Joplin, MO', autocomplete: 'off' });
  const readOut = h('p', { class: 'hint', 'aria-live': 'polite', style: 'margin:0' });
  if (receipt) readReceiptInto(receipt, readOut, x => {
    const set = (el, v) => { if (v != null && v !== '' && !el.value) { el.value = v; el.dispatchEvent(new Event('input')); } };
    if (x.fuelType && types[x.fuelType]) seg.querySelector(`button:nth-child(${Object.keys(types).indexOf(x.fuelType) + 1})`)?.click();
    set(gal, x.gallons); set(ppg, x.ppg);
    if (x.total != null && !cost.value) { cost.value = x.total.toFixed(2); costTouched = true; cost.dispatchEvent(new Event('input')); }
    const form = gal.form; if (x.date && form) form.elements.date.value = x.date;
    set(locIn, [x.vendor, x.where].filter(Boolean).join(', '));
  });
  const here = P.on('byState') && navigator.geolocation ? h('button', { type: 'button', class: 'quiet small-btn', onclick: e => fillStateFromLocation(locIn, e.currentTarget) }, 'Use my location for the state') : null;
  return frame(ctx, 'fuel', rec, [
    receipt ? readOut : null,
    seg,
    h('div', { class: 'two' }, field('Gallons', gal), field('Price per gallon', ppg)),
    h('div', { class: 'total' }, h('span', { style: 'font-weight:600' }, 'Total'), totalOut),
    field('Total paid (if different)', cost),
    h('div', { class: 'two' }, field('Date', inp('date', r.date, { type: 'date', required: true })), field('Where', locIn)),
    P.on('byState') ? h('div', { class: 'row', style: 'align-items:center' }, h('p', { class: 'hint', style: 'margin:0;flex:1 1 200px' }, 'End “Where” with the state, like “, MO”, to get fuel-by-state totals.'), here) : null,
    h('div', { class: 'two' }, field('Odometer', odo), field('Trip', inp('trip', r.trip, { list: 'tripnums', autocomplete: 'off' }))), tripList(),
    h('label', { class: 'check' }, 'Filled the tank', full), hint,
    receipt ? h('p', { class: 'hint', style: 'margin:0' }, `The receipt “${receipt.name || 'Receipt'}” will be attached.`) : receiptsFor(ctx, rec, 'fuel'),
  ], async d => {
    need(+d.gal > 0 || +d.cost > 0, 'Enter the gallons and price, or the total.');
    need(d.date, 'Pick a date.');
    const miles = type === 'diesel' ? C.milesSinceLastFill(store.data.fuel, d.odo, d.date, r.id) : null;
    const id = await save('fuel', { ...(rec || {}), date: d.date, type, trip: d.trip.trim(), loc: d.loc.trim(), gal: +d.gal || null, cost: +d.cost || 0,
      ppg: +d.ppg || (d.cost && d.gal ? Math.round(d.cost / d.gal * 1000) / 1000 : null), odo: +d.odo || null,
      miles: type === 'reefer' ? null : (miles ?? (rec?.miles || null)), partial: !full.checked }, oldYear(rec));
    if (receipt) await save('receipts', { ...receipt, expense: id, kind: 'fuel' });
  });
}

/* ---------- expense ---------- */
function expenseForm(ctx, rec, q) {
  const from = q.from ? store.data.expenses.find(e => e.id === q.from) : null;
  const receipt = q.receipt ? store.data.receipts.find(x => x.id === q.receipt && !x.expense) : null;
  const r = rec || { date: receipt?.date || today(), trip: lastTrip(), cat: from?.cat || 'Lumper', cost: from?.cost, desc: from?.desc };
  const readOut = h('p', { class: 'hint', 'aria-live': 'polite', style: 'margin:0' });
  if (receipt) setTimeout(() => readReceiptInto(receipt, readOut, x => {
    const f = readOut.closest('form');
    if (!f) return;
    if (x.total != null && !f.elements.cost.value) f.elements.cost.value = x.total.toFixed(2);
    if (x.date) f.elements.date.value = x.date;
    if (x.vendor && !f.elements.desc.value) f.elements.desc.value = [x.vendor, x.where].filter(Boolean).join(', ');
    if (x.fuel) readOut.append(' ', h('a', { href: `#/new/fuel?receipt=${receipt.id}` }, 'This looks like fuel: log it as a fuel stop instead'));
  }), 0);
  return frame(ctx, 'expenses', rec, [
    receipt ? readOut : null,
    field('Amount', money_('cost', r.cost, { class: 'huge', placeholder: '$0.00', required: true })),
    h('div', { class: 'two' }, field('Category', h('select', { name: 'cat' }, P.catList(r.cat).map(c => h('option', { value: c, selected: c === r.cat }, P.catLabel(c))))), field('Date', inp('date', r.date, { type: 'date', required: true }))),
    field('What was it for?', inp('desc', r.desc, { maxlength: 120, placeholder: 'Optional' })),
    field('Trip', inp('trip', r.trip, { list: 'tripnums', autocomplete: 'off' })), tripList(),
    P.on('students') && store.data.students.length ? field('Student (if it was for one)', h('select', { name: 'student' }, h('option', { value: '' }, 'None'), store.data.students.map(s => h('option', { value: s.id, selected: s.id === r.student }, s.name)))) : null,
    receipt ? h('p', { class: 'hint', style: 'margin:0' }, `The receipt “${receipt.name || 'Receipt'}” will be attached.`) : receiptsFor(ctx, rec, 'expenses'),
  ], async d => {
    need(+d.cost > 0, 'Enter the amount.'); need(d.date, 'Pick a date.');
    const id = await save('expenses', { ...(rec || {}), date: d.date, cost: +d.cost, cat: d.cat, desc: d.desc.trim(), trip: d.trip.trim(), ...(d.student !== undefined ? { student: d.student } : {}) }, oldYear(rec));
    if (receipt) await save('receipts', { ...receipt, expense: id, kind: 'expenses' });
  });
}

/* ---------- reading a receipt photo, and the state from the phone's location ---------- */
/** Reads a receipt photo on this device and hands what it found to fill(). Says what happened in `out`. */
async function readReceiptInto(receipt, out, fill) {
  if (!String(receipt.type).startsWith('image/')) return;
  out.textContent = 'Reading the receipt photo…';
  try {
    const { readImage, parseReceipt } = await import('./ocr.mjs');
    const blob = await (await fetch(`/api/files/${receipt.asset}`)).blob();
    const lines = await readImage(blob, p => { out.textContent = `Reading the receipt photo… ${Math.round(p * 100)}%`; });
    const x = parseReceipt(lines);
    const got = [x.total != null && 'the total', x.date && 'the date', x.gallons != null && 'the gallons', x.where && 'where'].filter(Boolean);
    const list = got.length > 1 ? `${got.slice(0, -1).join(', ')} and ${got.at(-1)}` : got[0];
    out.textContent = got.length ? `Filled in ${list} from the photo. Check before saving.` : 'Couldn’t read this photo clearly. Fill it in by hand.';
    fill(x);
  } catch (e) { console.error(e); out.textContent = 'Couldn’t read the photo here. Fill it in by hand.'; }
}

/** Adds ", ST" to the Where field from the phone's location (worked out on this device; the location isn't sent). */
async function fillStateFromLocation(input, btn) {
  btn.disabled = true; const label = btn.textContent; btn.textContent = 'Finding you…';
  try {
    const pos = await new Promise((ok, bad) => navigator.geolocation.getCurrentPosition(ok, bad, { enableHighAccuracy: false, timeout: 15000, maximumAge: 300000 }));
    const { stateAt } = await import('./geo.mjs');
    const st = await stateAt(pos.coords.longitude, pos.coords.latitude);
    if (!st) { toast('Couldn’t tell which state you’re in.'); return; }
    const v = input.value.trim().replace(/,?\s*\b[A-Z]{2}$/, '');
    input.value = v ? `${v}, ${st}` : `, ${st}`.replace(/^, /, '');
    input.dispatchEvent(new Event('input'));
    toast(`State: ${st}`);
  } catch (e) { toast(e.code === 1 ? 'Location is turned off for this site.' : 'Couldn’t get your location.'); }
  finally { btn.disabled = false; btn.textContent = label; }
}

/* ---------- students (trainer) ---------- */
function studentForm(ctx, rec) {
  const r = rec || { start: today() };
  return frame(ctx, 'students', rec, [
    field('Name', inp('name', r.name, { required: true, maxlength: 60, autocomplete: 'off' })),
    h('div', { class: 'two' }, field('Started', inp('start', r.start, { type: 'date', required: true })), field('Finished', inp('end', r.end, { type: 'date' }))),
    field('Notes', inp('notes', r.notes, { maxlength: 200, placeholder: 'Optional' })),
  ], async d => {
    need(d.name.trim(), 'Enter the student’s name.'); need(d.start, 'Pick the start date.');
    if (!rec) need(!store.data.students.some(s => (s.name || '').toLowerCase() === d.name.trim().toLowerCase()), 'There’s already a student with that name.');
    await save('students', { ...(rec || {}), name: d.name.trim(), start: d.start, end: d.end, notes: d.notes.trim(), date: d.start }, oldYear(rec));
  });
}

function studentPayForm(ctx, rec, q) {
  const r = rec || { date: today(), student: q.student || store.data.students[0]?.id || '' };
  if (!store.data.students.length) return h('section', { class: 'panel' }, h('h1', {}, 'Add a student first'),
    h('p', {}, 'Student pay belongs to a student.'), h('a', { href: '#/new/students' }, 'Add a student'));
  const out = h('div', { class: 'total' });
  const calc = form => {
    const v = k => +form.elements[k]?.value || 0;
    const cost = v('wages') + v('taxes') + v('workComp') + v('other');
    const net = v('trainingPay') - cost;
    out.replaceChildren(h('span', {}, net >= 0 ? 'Training pay covers it, with this left over' : 'This week’s student costs you'), h('b', {}, money(Math.abs(net), true)));
  };
  const body = [
    h('div', { class: 'two' }, field('Week ending (settlement date)', inp('date', r.date, { type: 'date', required: true })),
      field('Student', h('select', { name: 'student', required: true }, store.data.students.map(s => h('option', { value: s.id, selected: s.id === r.student }, s.name))))),
    h('div', { class: 'two' }, field('Wages paid', money_('wages', r.wages)), field('Payroll taxes (FICA, FUTA, SUTA)', money_('taxes', r.taxes))),
    h('div', { class: 'two' }, field('Workers’ comp', money_('workComp', r.workComp)), field('Other (payroll fee…)', money_('other', r.other))),
    field('Training pay you received', money_('trainingPay', r.trainingPay)),
    out,
    field('Note', inp('note', r.note, { maxlength: 120, placeholder: 'Optional' })),
  ];
  const view = frame(ctx, 'studentpay', rec, body, async d => {
    need(d.date, 'Pick the week.'); need(d.student, 'Pick the student.');
    const n = k => (d[k] === '' ? 0 : +d[k]);
    need(['wages', 'taxes', 'workComp', 'other', 'trainingPay'].some(k => n(k)), 'Enter at least one amount.');
    await save('studentpay', { ...(rec || {}), date: d.date, student: d.student, wages: n('wages'), taxes: n('taxes'), workComp: n('workComp'), other: n('other'), trainingPay: n('trainingPay'), note: d.note.trim() }, oldYear(rec));
  });
  const form = view.querySelector('form');
  form.addEventListener('input', () => calc(form)); calc(form);
  return view;
}

/* ---------- trip ---------- */
function tripForm(ctx, rec) {
  const r = rec || { date: today() };
  const lh = money_('lineHaul', r.lineHaul), fsc = money_('fsc', r.fsc), oth = money_('other', r.other);
  const pay = money_('revenue', r.revenue, { class: 'huge', placeholder: '$0.00' });
  let payTouched = rec && r.revenue != null && (r.lineHaul == null && r.fsc == null);
  pay.addEventListener('input', () => { payTouched = true; });
  for (const el of [lh, fsc, oth]) el.addEventListener('input', () => { if (!payTouched) pay.value = ((+lh.value || 0) + (+fsc.value || 0) + (+oth.value || 0)).toFixed(2); });
  return frame(ctx, 'trips', rec, [
    h('div', { class: 'two' }, field('Trip number', inp('trip', r.trip, { autocomplete: 'off', placeholder: '48213' })), field('Date', inp('date', r.date, { type: 'date', required: true }))),
    h('div', { class: 'two' }, field('Pickup', inp('pickup', r.pickup, { placeholder: 'Springdale, AR' })), field('Delivery', inp('delivery', r.delivery, { placeholder: 'Dallas, TX' }))),
    h('div', { class: 'two' }, field('Customer', inp('customer', r.customer)), field('Trailer', inp('trailer', r.trailer))),
    h('div', { class: 'three' }, field('Line haul', lh), field('Fuel surcharge', fsc), field('Other pay', oth)),
    field('Total pay', pay, 'Adds up the three above, or type the total.'),
    field('Miles driven', inp('actual', r.actual, { type: 'number', inputmode: 'numeric', min: '0', placeholder: '0' })),
  ], async d => {
    need(d.date, 'Pick a date.');
    const parts = (+d.lineHaul || 0) + (+d.fsc || 0) + (+d.other || 0);
    await save('trips', { ...(rec || {}), trip: d.trip.trim(), date: d.date, pickup: d.pickup.trim(), delivery: d.delivery.trim(), customer: d.customer.trim(), trailer: d.trailer.trim(),
      lineHaul: d.lineHaul === '' ? null : +d.lineHaul, fsc: d.fsc === '' ? null : +d.fsc, other: d.other === '' ? null : +d.other,
      revenue: d.revenue !== '' ? +d.revenue : parts, actual: +d.actual || null }, oldYear(rec));
  }, rec ? tripSummary(rec) : null);
}
function tripSummary(t) {
  const c = C.tripCalc(t, C.byTrip(store.data));
  return h('section', { class: 'panel' }, h('h2', {}, 'This trip'),
    h('table', { class: 'ledger' }, h('tbody', {},
      [['Pay', c.pay], ['− Fuel on this trip', -c.fuel], ['− Expenses on this trip', -c.exp], ['Kept', c.kept, 'tot']].map(([l, v, k]) => h('tr', { class: k || '' }, h('td', {}, l), h('td', {}, money(v, true)))))),
    c.rpm != null ? h('p', { class: 'muted', style: 'margin:0' }, `${money(c.rpm, true)} per mile.`) : null);
}

/* ---------- settlement week ---------- */
function fixedForm(ctx, rec) {
  const tpl = store.template.items || [];
  const r = rec || { date: today(), items: tpl.map(i => ({ ...i })), fuelDiscount: null, credits: [] };
  let items = (r.items || []).map(i => ({ ...i }));
  const rows = h('div', { style: 'display:flex;flex-direction:column;gap:8px' });
  const total = h('b', {});
  const draw = () => {
    rows.replaceChildren(...items.map((it, i) => h('div', { style: 'display:grid;grid-template-columns:minmax(0,1fr) 120px 44px;gap:8px;align-items:center' },
      h('input', { value: it.name || '', 'aria-label': 'Item', placeholder: 'Truck payment', oninput: e => { it.name = e.target.value; } }),
      h('input', { type: 'number', inputmode: 'decimal', step: '0.01', value: it.amt ?? '', 'aria-label': `${it.name || 'Item'} amount`, oninput: e => { it.amt = e.target.value === '' ? null : +e.target.value; sum(); } }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': `Remove ${it.name || 'item'}`, onclick: () => { items.splice(i, 1); draw(); } }, icon('close', 18)))));
    sum();
  };
  const sum = () => { total.textContent = money(items.reduce((a, i) => a + C.n(i.amt), 0), true); };
  draw();
  const cred = (r.credits || []).reduce((a, c) => a + C.n(c.amt), 0);
  return frame(ctx, 'fixed', rec, [
    field('Week ending', inp('date', r.date, { type: 'date', required: true })),
    h('div', { class: 'pagehead' }, h('span', { class: 'kicker' }, 'Fixed costs this week'), total),
    tpl.length || items.length ? null : h('p', { class: 'hint', style: 'margin:0' }, 'Tip: set up your usual week under Truck & fixed costs, and every new week starts from it.'),
    rows,
    h('button', { type: 'button', class: 'dashed', onclick: () => { items.push({ name: '', amt: null, group: 'Other fixed' }); draw(); } }, '+ Add a line'),
    h('div', { class: 'two' }, field('Fuel discount received', money_('fuelDiscount', r.fuelDiscount)), field('Other pay (bonuses, credits)', money_('credits', cred || ''))),
    field('Note', inp('note', r.note, { maxlength: 200 })),
  ], async d => {
    need(d.date, 'Pick the week’s date.');
    const clean = items.filter(i => i.name || C.n(i.amt)).map(i => ({ name: (i.name || 'Item').trim(), amt: C.n(i.amt), group: i.group || 'Other fixed' }));
    const credits = +d.credits ? (rec?.credits?.length === 1 || !rec?.credits?.length ? [{ name: rec?.credits?.[0]?.name || 'Other pay', amt: +d.credits }] : rec.credits) : [];
    await save('fixed', { ...(rec || {}), date: d.date, items: clean, fuelDiscount: +d.fuelDiscount || 0, credits, note: d.note.trim(), source: rec?.source || 'manual', weeks: rec?.weeks || 1 }, oldYear(rec));
  });
}

/* ---------- the usual week ---------- */
function templateForm(ctx) {
  let items = (store.template.items || []).map(i => ({ ...i }));
  const rows = h('div', { style: 'display:flex;flex-direction:column;gap:8px' });
  const draw = () => rows.replaceChildren(...items.map((it, i) => h('div', { style: 'display:grid;grid-template-columns:minmax(0,1fr) 110px 44px;gap:8px;align-items:center' },
    h('div', { style: 'display:flex;flex-direction:column;gap:4px' },
      h('input', { value: it.name || '', 'aria-label': 'Item', placeholder: 'Truck payment', oninput: e => { it.name = e.target.value; } }),
      h('select', { 'aria-label': 'Group', style: 'min-height:40px;font-size:13px', onchange: e => { it.group = e.target.value; } }, [...new Set([...P.groups(), it.group || 'Other fixed'])].map(g => h('option', { selected: g === (it.group || 'Other fixed') }, g)))),
    h('input', { type: 'number', inputmode: 'decimal', step: '0.01', value: it.amt ?? '', 'aria-label': 'Amount', oninput: e => { it.amt = e.target.value === '' ? null : +e.target.value; } }),
    h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Remove', onclick: () => { items.splice(i, 1); draw(); } }, icon('close', 18)))));
  draw();
  const err = h('p', { class: 'error', role: 'alert' });
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px;max-width:620px' },
    h('div', { class: 'pagehead', style: 'justify-content:flex-start' }, h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Back', onclick: () => ctx.go('fixed') }, icon('back')), h('h1', {}, 'Your usual week')),
    h('p', { class: 'muted', style: 'margin:0' }, 'The deductions you pay every week. Each new settlement week starts with these, and you adjust what changed.'),
    rows,
    h('button', { type: 'button', class: 'dashed', onclick: () => { items.push({ name: '', amt: null, group: 'Other fixed' }); draw(); } }, '+ Add a line'),
    err,
    h('button', { type: 'button', style: 'min-height:56px', disabled: !ctx.canWrite, onclick: async () => {
      try { await saveMeta('meta/fixedTemplate', { items: items.filter(i => i.name).map(i => ({ name: i.name.trim(), amt: C.n(i.amt), group: i.group || 'Other fixed' })) }); toast('Saved.'); ctx.go('fixed'); }
      catch (x) { err.textContent = x.message; }
    } }, 'Save usual week'));
}

/* ---------- receipt ---------- */
function receiptView(ctx, rec) {
  const isImg = String(rec.type).startsWith('image/');
  const src = `/api/files/${rec.asset}`;
  const linked = rec.expense ? (store.data.expenses.find(e => e.id === rec.expense) || store.data.fuel.find(f => f.id === rec.expense)) : null;
  const linkKind = linked ? (store.data.fuel.includes(linked) ? 'fuel' : 'expenses') : null;
  const err = h('p', { class: 'error', role: 'alert' });
  const preview = isImg
    ? h('img', { src, alt: 'Receipt', style: 'max-width:100%;max-height:70vh;border-radius:12px;align-self:flex-start;background:var(--c-panel)', onerror: e => e.target.replaceWith(h('p', { class: 'muted' }, 'This receipt’s photo isn’t stored here (imported backups don’t include photos).')) })
    : h('a', { href: src, target: '_blank', rel: 'noopener', class: 'row' }, icon('doc', 20), 'Open the PDF');
  return h('div', { style: 'display:flex;flex-direction:column;gap:12px;max-width:720px' },
    h('div', { class: 'pagehead', style: 'justify-content:flex-start' }, h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Back', onclick: () => history.back() }, icon('back')), h('h1', {}, rec.name || 'Receipt')),
    h('p', { class: 'muted', style: 'margin:0' }, fmtDate(rec.date), linked ? [' · attached to ', h('a', { href: `#/edit/${linkKind}/${linked.id}` }, linkKind === 'fuel' ? 'a fuel stop' : `${linked.cat || 'an expense'} ${money(linked.cost, true)}`)] : ' · not attached yet'),
    preview,
    ctx.canWrite ? h('div', { class: 'actions' },
      !linked ? h('button', { type: 'button', onclick: () => ctx.go(`new/fuel?receipt=${rec.id}`) }, 'Fuel stop from this') : null,
      !linked ? h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go(`new/expenses?receipt=${rec.id}`) }, 'Expense from this') : null,
      h('button', { type: 'button', class: 'danger', onclick: async () => {
        if (!confirm('Delete this receipt and its photo? This can’t be undone.')) return;
        try { await api(`/api/files/${rec.asset}`, { method: 'DELETE' }).catch(() => {}); await remove('receipts', rec); toast('Deleted.'); history.back(); } catch (x) { err.textContent = x.message; }
      } }, 'Delete')) : null,
    err);
}
