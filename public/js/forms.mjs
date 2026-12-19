// Add and edit forms: fuel, expense, trip, settlement week, the usual-week template, and a receipt.
import { h, icon, money, num, fmtDate, today, toast, field } from './ui.mjs';
import { store, save, remove, saveMeta } from './store.mjs';
import { api } from './api.mjs';
import * as C from './calc.mjs';
import * as P from './prefs.mjs';
import * as L from './loads.mjs';
import { IFTA_STATES, IFTA_RATES } from './ifta.mjs';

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
const money_ = (name, value, attrs = {}) => inp(name, value, { type: 'number', inputmode: 'decimal', step: '0.01', min: '0', 'data-money': '', ...attrs });
const miles_ = (name, value, attrs = {}) => inp(name, value, { type: 'number', inputmode: 'numeric', min: '0', step: '1', placeholder: '0', ...attrs });
const tripList = () => h('datalist', { id: 'tripnums' }, [...new Set(store.data.trips.map(t => C.tripKey(t.trip)).filter(Boolean))].slice(0, 60).map(t => h('option', { value: t })));
/** The trip number used most recently on anything (trips, fuel, expenses): new entries start with it. */
const group = (title, ...kids) => h('fieldset', { class: 'fgroup' }, title ? h('legend', {}, title) : null, ...kids);
const NOUN = { fuel: 'Fuel stop', expenses: 'Expense', trips: 'Trip', fixed: 'Settlement week', receipts: 'Receipt', students: 'Student', studentpay: 'Student pay' };
const KINDS = () => [['fuel', 'Fuel', 'fuel'], ['expenses', 'Expense', 'receipt'], ['trips', 'Trip', 'truck'], ['fixed', 'Settlement week', 'week'],
  ...(P.on('students') ? [['studentpay', 'Student pay', 'user']] : [])];

/** A switch at the top of a new entry: Fuel / Expense / Trip / … keeps the date you picked. */
function kindSwitch(ctx, kind) {
  if (!KINDS().some(k => k[0] === kind)) return null;
  return h('nav', { class: 'kinds', 'aria-label': 'What are you logging?' }, KINDS().map(([k, label, ic]) =>
    h('button', { type: 'button', 'aria-pressed': String(k === kind), onclick: e => {
      if (k === kind) return;
      const d = e.currentTarget.closest('.entry')?.querySelector('input[name=date]')?.value;
      ctx.go(`new/${k}${d && d !== today() ? '?date=' + d : ''}`, { replace: true });
    } }, icon(ic, 18), h('span', {}, label))));
}

/**
 * Every add/edit screen: a header, the form in groups, a live summary beside it (below on a phone),
 * and a save bar that stays at the bottom. Delete asks for a second tap, then offers Undo.
 */
function frame(ctx, kind, rec, body, onSave, opts = {}) {
  const err = h('p', { class: 'error', role: 'alert' });
  const ro = !ctx.canWrite;
  const home = kind === 'studentpay' || kind === 'students' ? 'students' : kind;
  const back = () => history.length > 1 ? history.back() : ctx.go(home);
  const yearNote = h('p', { class: 'yearnote', hidden: true, role: 'status' });
  let again = false;
  const form = h('form', { class: 'form entry-form', novalidate: true }, body, yearNote, err);
  const saveBtn = h('button', { type: 'submit', class: 'grow' }, rec ? 'Save changes' : `Save ${NOUN[kind].toLowerCase()}`);
  const anotherBtn = !rec && opts.another !== false ? h('button', { type: 'button', class: 'quiet', onclick: () => { again = true; form.requestSubmit(); } }, 'Save + add another') : null;
  let armed = 0;
  const delBtn = rec ? h('button', { type: 'button', class: 'danger-quiet', onclick: async e => {
    const b = e.currentTarget;
    if (!armed) { armed = setTimeout(() => { armed = 0; b.textContent = 'Delete'; b.classList.remove('armed'); }, 4000); b.textContent = 'Tap again to delete'; b.classList.add('armed'); return; }
    clearTimeout(armed);
    try {
      // Its receipt photos stay, back in Receipts to sort; Undo attaches them again.
      const pics = store.data.receipts.filter(x => x.expense === rec.id);
      await remove(kind, rec);
      for (const x of pics) await save('receipts', { ...x, expense: '', kind: '' });
      back();
      toast(pics.length ? `${NOUN[kind]} deleted. Its receipt is back in Receipts to sort.` : `${NOUN[kind]} deleted.`, { label: 'Undo', run: async () => {
        try { await save(kind, rec); for (const x of pics) await save('receipts', x); toast('Put back.'); } catch (x) { toast(x.message); }
      } });
    } catch (x) { err.textContent = x.message; }
  } }, 'Delete') : null;
  const bar = ro ? h('div', { class: 'formbar' }, h('p', { class: 'muted', style: 'margin:0' }, 'You can look at this but not change it.'))
    : h('div', { class: 'formbar' }, delBtn, anotherBtn, saveBtn);
  form.append(bar);
  if (ro) for (const el of form.querySelectorAll('input,select,textarea,button:not(.formbar button)')) el.disabled = true;
  const dateIn = () => form.elements.date;
  const checkYear = () => {
    const y = String(dateIn()?.value || '').slice(0, 4);
    yearNote.hidden = !y || y === store.year;
    yearNote.textContent = `Dated ${y}: this saves into your ${y} books, not ${store.year}.`;
  };
  form.addEventListener('input', checkYear); form.addEventListener('change', checkYear);
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    for (const b of bar.querySelectorAll('button')) b.disabled = true;
    try {
      // A slipped finger (an extra zero or three) shouldn't land in the books.
      const huge = [...form.querySelectorAll('input[data-money]')].find(i => Math.abs(+i.value) >= 1e6);
      if (huge) { huge.focus(); throw new Error(`${money(+huge.value)} looks like a typo. Check the amount and try again.`); }
      const d = Object.fromEntries(new FormData(form));
      const id = await onSave(d, form);
      if (opts.afterSave) await opts.afterSave(id, d);
      toast(rec ? 'Changes saved.' : `${NOUN[kind]} saved.`);
      if (again) ctx.go(`new/${kind}${d.date && d.date !== today() ? '?date=' + d.date : ''}`, { replace: true });
      else back();
    } catch (x) { err.textContent = x.message; err.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    finally { again = false; for (const b of bar.querySelectorAll('button')) b.disabled = false; }
  });
  queueMicrotask(checkYear);
  const sub = rec ? [fmtDate(rec.date), rec.trip ? 'Trip ' + rec.trip : ''].filter(Boolean).join(' · ') : null;
  return h('div', { class: 'entry' },
    h('div', { class: 'entry-head' },
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Back', onclick: back }, icon('back')),
      h('div', {}, h('h1', {}, rec ? `Edit ${NOUN[kind].toLowerCase()}` : `New ${NOUN[kind].toLowerCase()}`), sub ? h('p', { class: 'sub' }, sub) : null)),
    rec ? null : kindSwitch(ctx, kind),
    h('div', { class: 'entry-grid' }, form, opts.summary ? h('aside', { class: 'entry-side', 'aria-live': 'polite' }, opts.summary) : null),
    opts.extra || null);
}
const need = (cond, msg) => { if (!cond) throw new Error(msg); };
const oldYear = rec => (rec?.date ? rec.date.slice(0, 4) : null);

/** A summary panel: big figure on top, then label/value lines. Call paint() whenever the form changes. */
function summary(title) {
  const el = h('section', { class: 'sumcard' });
  return { el, paint: (big, bigLabel, lines = [], note) => el.replaceChildren(...[
    h('span', { class: 'sum-k' }, title),
    h('b', { class: 'sum-big' }, big), h('span', { class: 'sum-bl' }, bigLabel),
    lines.filter(Boolean).length ? h('dl', {}, lines.filter(Boolean).map(([k, v, cls]) => h('div', { class: cls || '' }, h('dt', {}, k), h('dd', {}, v)))) : null,
    note ? h('p', { class: 'sum-note' }, note) : null].filter(Boolean)) };
}

/**
 * The receipt box. On a saved entry, photos save straight away. On a new one, the photo is held
 * and saved with the entry (frame's afterSave calls box.commit(id)).
 */
function receiptBox(ctx, rec, kind, fromVault) {
  let held = null;
  const box = h('div', { class: 'rbox' });
  const pick = from => {
    const input = h('input', { type: 'file', accept: 'image/*,application/pdf', style: 'display:none' });
    if (from === 'camera') input.setAttribute('capture', 'environment');
    document.body.append(input);
    input.addEventListener('change', () => { const f = input.files[0]; input.remove(); if (!f) return;
      if (rec) ctx.saveReceiptFile(f, { id: rec.id, kind, date: rec.date, onSaved: paint });
      else { held = f; paint(); } });
    input.click();
  };
  const thumb = (src, name, isImg, href) => h(href ? 'a' : 'div', { class: 'rthumb', ...(href ? { href } : {}) },
    isImg ? h('img', { src, alt: '' }) : h('span', { class: 'rdoc' }, icon('doc', 22)), h('span', {}, name));
  function paint() {
    const list = rec ? store.data.receipts.filter(r => r.expense === rec.id) : [];
    const kids = [];
    if (fromVault) kids.push(thumb(`/api/files/${fromVault.asset}`, fromVault.name || 'Receipt', String(fromVault.type).startsWith('image/')));
    for (const r of list) kids.push(thumb(`/api/files/${r.asset}`, r.name || 'Receipt', String(r.type).startsWith('image/'), `#/edit/receipts/${r.id}`));
    if (held) kids.push(h('div', { class: 'rthumb' }, held.type.startsWith('image/') ? h('img', { src: URL.createObjectURL(held), alt: '' }) : h('span', { class: 'rdoc' }, icon('doc', 22)),
      h('span', {}, held.name), h('button', { type: 'button', class: 'rx', 'aria-label': 'Remove this photo', onclick: () => { held = null; paint(); } }, icon('close', 16))));
    const any = kids.length;
    box.replaceChildren(...[
      any ? h('div', { class: 'rthumbs' }, kids) : null,
      ctx.canWrite && !fromVault ? h('div', { class: 'rbtns' },
        h('button', { type: 'button', class: 'quiet', onclick: () => pick('camera') }, icon('camera', 18), any ? 'Another photo' : 'Take a photo'),
        h('button', { type: 'button', class: 'quiet', onclick: () => pick('file') }, icon('upload', 18), 'Upload')) : null,
      !any && !ctx.canWrite ? h('p', { class: 'hint', style: 'margin:0' }, 'No receipt.') : null].filter(Boolean));
  }
  paint();
  return { el: box, commit: async (id, date) => { if (held) await ctx.saveReceiptFile(held, { id, kind, date }); } };
}

/* ---------- fuel ---------- */
function fuelForm(ctx, rec, q = {}) {
  const receipt = q.receipt ? store.data.receipts.find(x => x.id === q.receipt && !x.expense) : null;
  const r = rec || { date: q.date || receipt?.date || today(), type: 'diesel', trip: '', partial: false };
  let type = r.type || 'diesel';
  const types = { ...P.fuelTypes(), ...(type === 'reefer' ? { reefer: C.FUEL_TYPES.reefer } : {}) };
  const seg = h('div', { class: 'seg wide', role: 'group', 'aria-label': 'Fuel type' }, Object.entries(types).map(([k, label]) =>
    h('button', { type: 'button', 'aria-pressed': String(k === type), onclick: e => { type = k; for (const b of seg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget)); update(); } }, label)));
  const gal = money_('gal', r.gal, { class: 'big', step: '0.001', placeholder: '0.0', 'data-money': null });
  const ppg = money_('ppg', r.ppg ?? (r.cost && r.gal ? (r.cost / r.gal).toFixed(3) : ''), { class: 'big', step: '0.001', placeholder: '0.000', 'data-money': null });
  const cost = money_('cost', r.cost, { class: 'big', placeholder: '0.00' });
  // Any two of gallons, price and total work out the third: whichever you typed longest ago is the one filled in.
  // On an edit the total is the one to work out (change the price or gallons and the total follows); change the total and the price follows.
  const order = rec ? ['cost', 'ppg', 'gal'] : [];
  const els = { gal, ppg, cost };
  for (const [k, el] of Object.entries(els)) el.addEventListener('input', () => {
    const i = order.indexOf(k); if (i >= 0) order.splice(i, 1); order.push(k);
    const [a, b] = order.slice(-2), out = ['gal', 'ppg', 'cost'].find(x => x !== a && x !== b);
    if (order.length >= 2 && +els[a].value && +els[b].value) {
      const G = +gal.value, Pp = +ppg.value, T = +cost.value;
      if (out === 'cost') cost.value = (G * Pp).toFixed(2);
      else if (out === 'ppg') ppg.value = (T / G).toFixed(3);
      else gal.value = (T / Pp).toFixed(3);
    }
    update();
  });
  const odo = inp('odo', r.odo, { type: 'number', inputmode: 'numeric', min: '0', placeholder: 'Optional' });
  const full = h('input', { type: 'checkbox', name: 'full', checked: !r.partial });
  const tripIn = inp('trip', r.trip, { list: 'tripnums', autocomplete: 'off' });
  for (const el of [odo, full, tripIn]) el.addEventListener('input', update);
  const sum = summary('This fill');
  function update() {
    const G = +gal.value, T = +cost.value;
    const miles = type === 'diesel' ? C.milesSinceLastFill(store.data.fuel, odo.value, r.date, r.id) : null;
    const k = C.tripKey(tripIn.value);
    const onTrip = k ? store.data.fuel.filter(f => C.tripKey(f.trip) === k && f.id !== r.id).reduce((a, f) => a + C.n(f.cost), 0) + T : 0;
    sum.paint(money(T, true), types[type] || 'Fuel', [
      ['Gallons', G ? num(G, 3) : '–'],
      ['Price per gallon', G && T ? '$' + (T / G).toFixed(3) : '–'],
      miles != null ? ['Miles since last full fill', num(miles)] : null,
      miles != null && full.checked && G ? ['Mileage', num(miles / G, 2) + ' mpg', 'hi'] : null,
      k ? [`Fuel on trip ${k}`, money(onTrip, true)] : null,
    ], type !== 'diesel' ? null : miles == null ? (odo.value ? 'No earlier full fill with an odometer reading yet, so mpg starts with the next one.' : 'Add the odometer to see your mpg.') : !full.checked ? 'Partial fill: mpg shows on the next full fill.' : null);
  }
  const locIn = inp('loc', r.loc, { placeholder: 'Pilot, Joplin, MO', autocomplete: 'off' });
  const readOut = h('p', { class: 'readout', 'aria-live': 'polite' });
  if (receipt) readReceiptInto(receipt, readOut, x => {
    const set = (el, v) => { if (v != null && v !== '' && !el.value) { el.value = v; el.dispatchEvent(new Event('input')); } };
    if (x.fuelType && types[x.fuelType]) seg.querySelector(`button:nth-child(${Object.keys(types).indexOf(x.fuelType) + 1})`)?.click();
    // Gallons and the total as printed; the price per gallon is worked out from them so the total stays exact.
    set(gal, x.gallons);
    if (x.total != null && !cost.value) { cost.value = x.total.toFixed(2); cost.dispatchEvent(new Event('input')); } else set(ppg, x.ppg);
    const form = gal.form; if (x.date && form) form.elements.date.value = x.date;
    set(locIn, [x.vendor, x.where].filter(Boolean).join(', '));
  });
  const here = P.on('byState') && navigator.geolocation ? h('button', { type: 'button', class: 'linkbtn', onclick: e => fillStateFromLocation(locIn, e.currentTarget) }, 'Use my location') : null;
  const rbox = receiptBox(ctx, rec, 'fuel', receipt);
  const view = frame(ctx, 'fuel', rec, [
    receipt ? readOut : null,
    group(null, seg,
      h('div', { class: 'three' }, field('Gallons', gal), field('Price / gal', ppg), field('Total', cost)),
      h('p', { class: 'hint' }, 'Type any two; the third fills in.')),
    group('Where and when',
      h('div', { class: 'two' }, field('Date', inp('date', r.date, { type: 'date', required: true })),
        h('label', {}, h('span', { class: 'lrow' }, 'Where', here), locIn)),
      P.on('byState') ? h('p', { class: 'hint' }, 'End with the state, like “, MO”, for fuel-by-state totals.') : null),
    group('Truck',
      h('div', { class: 'two' }, field('Odometer', odo), field('Trip', tripIn)), tripList(),
      h('label', { class: 'switch-row' }, h('span', {}, h('b', {}, 'Filled the tank'), h('small', {}, 'Turn off for a partial fill, so mpg stays right.')), full)),
    group('Receipt', rbox.el),
  ], async d => {
    need(+d.gal > 0 || +d.cost > 0, 'Enter the gallons and price, or the total.');
    need(d.date, 'Pick a date.');
    const miles = type === 'diesel' ? C.milesSinceLastFill(store.data.fuel, d.odo, d.date, r.id) : null;
    const id = await save('fuel', { ...(rec || {}), date: d.date, type, trip: d.trip.trim(), loc: d.loc.trim(), gal: +d.gal || null, cost: +d.cost || 0,
      ppg: +d.ppg || (d.cost && d.gal ? Math.round(d.cost / d.gal * 1000) / 1000 : null), odo: +d.odo || null,
      miles: type === 'reefer' ? null : (miles ?? (rec?.miles || null)), partial: !full.checked, ...(rec ? {} : { ts: Date.now() }) }, oldYear(rec));
    if (receipt) await save('receipts', { ...receipt, expense: id, kind: 'fuel' });
    return id;
  }, { summary: sum.el, afterSave: (id, d) => rbox.commit(id, d.date) });
  update();
  return view;
}

/* ---------- expense ---------- */
function expenseForm(ctx, rec, q) {
  const from = q.from ? store.data.expenses.find(e => e.id === q.from) : null;
  const receipt = q.receipt ? store.data.receipts.find(x => x.id === q.receipt && !x.expense) : null;
  const r = rec || { date: q.date || receipt?.date || today(), trip: '', cat: from?.cat || q.cat || '', cost: from?.cost, desc: from?.desc };
  let cat = r.cat;
  const catIn = h('input', { type: 'hidden', name: 'cat', value: cat });
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Category' });
  const paintChips = () => chips.replaceChildren(...P.catList(cat).map(c => h('button', { type: 'button', class: 'chip', 'aria-pressed': String(c === cat), onclick: () => { cat = c; catIn.value = c; paintChips(); update(); } }, P.catLabel(c))));
  paintChips();
  const cost = money_('cost', r.cost, { class: 'huge', placeholder: '0.00', required: true });
  const readOut = h('p', { class: 'readout', 'aria-live': 'polite' });
  const desc = inp('desc', r.desc, { maxlength: 120, placeholder: 'Lumper at Walmart DC, Tire on drive axle…' });
  const dateIn = inp('date', r.date, { type: 'date', required: true });
  if (receipt) setTimeout(() => readReceiptInto(receipt, readOut, x => {
    if (x.total != null && !cost.value) cost.value = x.total.toFixed(2);
    if (x.date) dateIn.value = x.date;
    if (x.vendor && !desc.value) desc.value = [x.vendor, x.where].filter(Boolean).join(', ');
    if (x.fuel) readOut.append(' ', h('a', { href: `#/new/fuel?receipt=${receipt.id}` }, 'This looks like fuel: log it as a fuel stop instead'));
    update();
  }), 0);
  const tripIn = inp('trip', r.trip, { list: 'tripnums', autocomplete: 'off' });
  for (const el of [cost, dateIn, tripIn]) el.addEventListener('input', () => update());
  const sum = summary('This expense');
  function update() {
    const amt = +cost.value || 0, mon = String(dateIn.value || '').slice(0, 7);
    const others = store.data.expenses.filter(e => e.id !== r.id && e.cat === cat);
    const inMonth = others.filter(e => String(e.date).startsWith(mon)).reduce((a, e) => a + C.n(e.cost), 0) + amt;
    const inYear = others.reduce((a, e) => a + C.n(e.cost), 0) + (String(dateIn.value).startsWith(store.year) ? amt : 0);
    const k = C.tripKey(tripIn.value);
    const onTrip = k ? store.data.expenses.filter(e => e.id !== r.id && C.tripKey(e.trip) === k).reduce((a, e) => a + C.n(e.cost), 0) + amt : 0;
    sum.paint(money(amt, true), cat ? P.catLabel(cat) : 'Pick a category', [
      cat && mon ? [`${P.catLabel(cat)} this month`, money(inMonth, true)] : null,
      cat ? [`${P.catLabel(cat)} in ${store.year}`, money(inYear, true)] : null,
      k ? [`Expenses on trip ${k}`, money(onTrip, true)] : null,
    ], 'The category decides where it lands on the tax worksheet.');
  }
  const rbox = receiptBox(ctx, rec, 'expenses', receipt);
  const view = frame(ctx, 'expenses', rec, [
    receipt ? readOut : null,
    group(null, field('Amount', cost), h('div', { class: 'catpick' }, h('span', { class: 'flabel' }, 'Category'), chips, catIn)),
    group('Details',
      h('div', { class: 'two' }, field('Date', dateIn), field('Trip', tripIn)), tripList(),
      field('What was it for?', desc),
      P.on('students') && store.data.students.length ? field('Student (if it was for one)', h('select', { name: 'student' }, h('option', { value: '' }, 'None'), store.data.students.map(s => h('option', { value: s.id, selected: s.id === r.student }, s.name)))) : null),
    group('Receipt', rbox.el),
  ], async d => {
    need(+d.cost > 0, 'Enter the amount.'); need(d.cat, 'Pick a category.'); need(d.date, 'Pick a date.');
    const id = await save('expenses', { ...(rec || {}), date: d.date, cost: +d.cost, cat: d.cat, desc: d.desc.trim(), trip: d.trip.trim(), ...(d.student !== undefined ? { student: d.student } : {}), ...(rec ? {} : { ts: Date.now() }) }, oldYear(rec));
    if (receipt) await save('receipts', { ...receipt, expense: id, kind: 'expenses' });
    return id;
  }, { summary: sum.el, afterSave: (id, d) => rbox.commit(id, d.date) });
  update();
  return view;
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
  return frame(ctx, 'students', rec, [group(null,
    field('Name', inp('name', r.name, { required: true, maxlength: 60, autocomplete: 'off' })),
    h('div', { class: 'two' }, field('Started', inp('start', r.start, { type: 'date', required: true })), field('Finished', inp('end', r.end, { type: 'date' }))),
    field('Notes', inp('notes', r.notes, { maxlength: 200, placeholder: 'Optional' })))], async d => {
    need(d.name.trim(), 'Enter the student’s name.'); need(d.start, 'Pick the start date.');
    if (!rec) need(!store.data.students.some(s => (s.name || '').toLowerCase() === d.name.trim().toLowerCase()), 'There’s already a student with that name.');
    await save('students', { ...(rec || {}), name: d.name.trim(), start: d.start, end: d.end, notes: d.notes.trim(), date: d.start }, oldYear(rec));
  });
}

function studentPayForm(ctx, rec, q) {
  const r = rec || { date: today(), student: q.student || '' };
  if (!store.data.students.length) return h('section', { class: 'panel' }, h('h1', {}, 'Add a student first'),
    h('p', {}, 'Student pay belongs to a student.'), h('a', { class: 'button', href: '#/new/students' }, 'Add a student'));
  const sum = summary('This week');
  const calc = form => {
    const v = k => +form.elements[k]?.value || 0;
    const cost = v('wages') + v('taxes') + v('workComp') + v('other');
    const net = v('trainingPay') - cost;
    sum.paint(money(Math.abs(net), true), net >= 0 ? 'left over after training pay' : 'this student costs you this week',
      [['Wages, taxes and fees', money(cost, true)], ['Training pay', money(v('trainingPay'), true)]]);
  };
  const body = [group(null,
    h('div', { class: 'two' }, field('Week ending (settlement date)', inp('date', r.date, { type: 'date', required: true })),
      field('Student', h('select', { name: 'student', required: true }, h('option', { value: '', disabled: true, selected: !r.student }, 'Pick the student'), store.data.students.map(s => h('option', { value: s.id, selected: s.id === r.student }, s.name))))),
    h('div', { class: 'two' }, field('Wages paid', money_('wages', r.wages)), field('Payroll taxes (FICA, FUTA, SUTA)', money_('taxes', r.taxes))),
    h('div', { class: 'two' }, field('Workers’ comp', money_('workComp', r.workComp)), field('Other (payroll fee…)', money_('other', r.other))),
    field('Training pay you received', money_('trainingPay', r.trainingPay)),
    field('Note', inp('note', r.note, { maxlength: 120, placeholder: 'Optional' })))];
  const view = frame(ctx, 'studentpay', rec, body, async d => {
    need(d.date, 'Pick the week.'); need(d.student, 'Pick the student.');
    const n = k => (d[k] === '' ? 0 : +d[k]);
    need(['wages', 'taxes', 'workComp', 'other', 'trainingPay'].some(k => n(k)), 'Enter at least one amount.');
    return save('studentpay', { ...(rec || {}), date: d.date, student: d.student, wages: n('wages'), taxes: n('taxes'), workComp: n('workComp'), other: n('other'), trainingPay: n('trainingPay'), note: d.note.trim() }, oldYear(rec));
  }, { summary: sum.el });
  const form = view.querySelector('form');
  form.addEventListener('input', () => calc(form)); calc(form);
  return view;
}

/* ---------- trip ---------- */
function tripForm(ctx, rec, q = {}) {
  // A trip read from load paperwork arrives as q.read: filled in, with what the reader wasn't sure of, to check before saving.
  // (Kept, not cleared: the route can render twice in a row.)
  if (q.read && !rec && L.pending.trip) q = { ...q, ...L.pending.trip };
  const r = rec || { date: q.date || today(), ...(q.fill || {}) };
  // Paid a share of line haul (a Landstar BCO, say): the booked line haul and your % work out your line haul.
  const share = P.payPct() < 100 || r.gross != null || (r.pct != null && +r.pct < 100);
  const gross = money_('gross', r.gross, { placeholder: '0.00' });
  const pctIn = inp('pct', r.pct ?? '', { type: 'number', inputmode: 'decimal', step: '0.1', min: '1', max: '100', placeholder: '%' });
  const lh = money_('lineHaul', r.lineHaul, { placeholder: '0.00' }), fsc = money_('fsc', r.fsc, { placeholder: '0.00' }), oth = money_('other', r.other ?? r.acc, { placeholder: '0.00' });
  const pay = money_('revenue', r.revenue, { class: 'huge', placeholder: '0.00' });
  let payTouched = rec && r.revenue != null && (r.lineHaul == null && r.fsc == null);
  let lhTouched = rec && r.lineHaul != null && r.gross == null;
  pay.addEventListener('input', () => { payTouched = pay.value !== ''; update(); });
  lh.addEventListener('input', () => { lhTouched = lh.value !== ''; });
  // Total pay adds up what's typed; on share-of-line-haul loads it waits for your line haul (so for your %).
  const addUp = () => { if (!payTouched) pay.value = share && lh.value === '' ? '' : ((+lh.value || 0) + (+fsc.value || 0) + (+oth.value || 0)).toFixed(2); };
  const shareUp = () => { if (share && !lhTouched && gross.value !== '' && +pctIn.value > 0) lh.value = (Math.round(+gross.value * +pctIn.value) / 100).toFixed(2); };
  for (const el of [gross, pctIn]) el.addEventListener('input', () => { shareUp(); addUp(); update(); });
  for (const el of [lh, fsc, oth]) el.addEventListener('input', () => { addUp(); update(); });
  const tripIn = inp('trip', r.trip, { autocomplete: 'off', placeholder: '48213' });
  const actual = miles_('actual', r.actual), disp = miles_('dispatch', r.dispatch), dead = miles_('deadhead', r.deadhead);
  const fuelOv = money_('fuelCost', r.fuelCost, { placeholder: 'From the fuel log' });
  for (const el of [tripIn, actual, disp, dead, fuelOv]) el.addEventListener('input', () => update());
  const sum = summary('This trip');
  function update() {
    const t = { trip: tripIn.value, revenue: pay.value === '' ? null : +pay.value, lineHaul: +lh.value || null, fsc: +fsc.value || null, other: +oth.value || null, actual: +actual.value || null, fuelCost: fuelOv.value === '' ? null : +fuelOv.value };
    const c = C.tripCalc(t, C.byTrip(store.data));
    const A = +actual.value || 0, D = +disp.value || 0, DH = +dead.value || 0, G = +gross.value || 0;
    sum.paint(money(c.kept, true), 'kept after fuel and expenses', [
      ['Pay', money(c.pay, true)],
      share && G ? ['Carrier & agent keep', money(G - (+lh.value || 0), true)] : null,
      ['Fuel', money(-c.fuel, true)],
      ['Expenses', money(-c.exp, true)],
      A ? ['Per mile', money(c.pay / A, true), 'hi'] : null,
      A && DH ? ['Per loaded mile', money(c.pay / Math.max(1, A - DH), true)] : null,
      D && A ? ['Out-of-route miles', num(A - D)] : null,
    ], C.tripKey(tripIn.value) ? `Fuel and expenses logged with trip ${C.tripKey(tripIn.value)} count here.` : 'Add the trip number to tie fuel and expenses to this load.');
  }
  const showLoadIds = P.carrier() !== 'prime' || r.load || r.agent;
  // Optional per-trip state miles for IFTA (never guessed; blank until the driver adds states).
  const smRows = Object.entries(r.stateMiles || {}).filter(([, v]) => C.n(v) > 0).map(([st, v]) => ({ st: st.toUpperCase(), mi: String(v) }));
  const smList = h('div', { class: 'ifta-trip-rows' });
  const smHint = h('span', { class: 'hint', style: 'margin:0' });
  const paintSm = () => {
    const tot = smRows.reduce((a, x) => a + (C.n(x.mi) > 0 ? C.n(x.mi) : 0), 0);
    const drv = +actual.value || 0;
    smHint.textContent = tot
      ? `State miles total: ${num(tot)} mi${drv ? (tot === drv ? ' (matches Miles driven)' : ` (${tot > drv ? '+' : ''}${num(tot - drv)} vs Miles driven)`) : ''}.`
      : 'Optional: log miles per state here, or enter quarterly totals from your ELD under Money & taxes → IFTA.';
    smList.replaceChildren(...smRows.map((row, idx) => h('div', { class: 'ifta-trip-row' },
      h('select', { 'aria-label': 'State', onchange: e => { row.st = e.target.value; } },
        h('option', { value: '' }, 'State…'),
        ...IFTA_STATES.map(s => h('option', { value: s, selected: s === row.st }, `${s} — ${IFTA_RATES[s].name}`))),
      h('input', { type: 'number', inputmode: 'numeric', min: '0', step: '1', placeholder: 'Miles', value: row.mi, 'aria-label': 'Miles in state', oninput: e => { row.mi = e.target.value; paintSm(); } }),
      h('button', { type: 'button', class: 'quiet small-btn', 'aria-label': 'Remove state', onclick: () => { smRows.splice(idx, 1); paintSm(); } }, '×'))));
  };
  paintSm();
  actual.addEventListener('input', paintSm);
  const view = frame(ctx, 'trips', rec, [
    q.warn?.length ? h('div', { class: 'note-box' }, h('b', {}, 'Check these: '), q.warn.join(' ')) : null,
    q.from ? h('p', { class: 'muted small', style: 'margin:0' }, `Read from ${q.from}. Check it, then save.`) : null,
    group('Load',
      h('div', { class: 'two' }, field(P.carrier() === 'landstar' ? 'Freight bill #' : 'Trip number', tripIn), field('Date', inp('date', r.date, { type: 'date', required: true }))),
      showLoadIds ? h('div', { class: 'two' }, field('Load #', inp('load', r.load, { placeholder: 'Optional' })), field(P.carrier() === 'landstar' ? 'Landstar agent' : 'Agent or broker', inp('agent', r.agent, { placeholder: 'Optional' }))) : null,
      h('div', { class: 'two' }, field('Customer', inp('customer', r.customer, { placeholder: 'Optional' })), field('Trailer', inp('trailer', r.trailer, { placeholder: 'Optional' })))),
    group('Route',
      h('div', { class: 'two route' }, field('Pickup', inp('pickup', r.pickup, { placeholder: 'Springdale, AR' })), field('Delivery', inp('delivery', r.delivery, { placeholder: 'Dallas, TX' }))),
      h('div', { class: 'three' }, field('Miles driven', actual), field('Dispatched', disp), field('Deadhead', dead)),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', name: 'mty', checked: !!r.mty }), 'Empty move (no load on)'),
      P.on('byState') ? h('details', { class: 'more', open: smRows.length > 0 }, h('summary', {}, 'Miles by state (IFTA)'),
        smList,
        h('div', { class: 'row', style: 'margin-top:6px' },
          h('button', { type: 'button', class: 'quiet small-btn', onclick: () => { smRows.push({ st: '', mi: '' }); paintSm(); } }, '+ Add state'),
          smHint)) : null),
    group('Pay',
      share ? h('div', { class: 'three' }, field('Load line haul', gross, 'As booked, before anyone’s cut'), field('Your %', pctIn, 'Of this load’s line haul'), field('Your line haul', lh)) : null,
      share ? h('div', { class: 'two' }, field('Fuel surcharge', fsc, 'Paid to you at 100%'), field('Accessorials & other pay', oth)) : h('div', { class: 'three' }, field('Line haul', lh), field('Fuel surcharge', fsc), field('Other pay', oth)),
      field('Total pay', pay, share ? 'Your line haul + fuel surcharge + accessorials, or type what the settlement paid.' : 'Adds up the three above, or type the total.'),
      h('details', { class: 'more', open: r.fuelCost != null && r.fuelCost !== '' }, h('summary', {}, 'Fuel cost for this trip'),
        field('Fuel cost', fuelOv, 'Leave blank to add up the fuel logged with this trip number. Fill it in only if the log is missing fuel.'))),
  ], async d => {
    need(d.date, 'Pick a date.');
    const parts = (+d.lineHaul || 0) + (+d.fsc || 0) + (+d.other || 0);
    const nz = k => (d[k] === '' || d[k] == null ? null : +d[k]);
    const stateMiles = {};
    for (const row of smRows) {
      const st = String(row.st || '').trim().toUpperCase(), mi = C.n(row.mi);
      if (/^[A-Z]{2}$/.test(st) && mi > 0) stateMiles[st] = (stateMiles[st] || 0) + mi;
    }
    const extra = { ...(share ? { gross: nz('gross'), pct: nz('pct') } : {}), ...(showLoadIds ? { load: (d.load || '').trim(), agent: (d.agent || '').trim() } : {}), mty: !!d.mty, stateMiles: Object.keys(stateMiles).length ? stateMiles : null };
    if (q.fill?.accLines?.length) extra.accLines = q.fill.accLines;
    return save('trips', { ...(rec || {}), trip: d.trip.trim(), date: d.date, pickup: d.pickup.trim(), delivery: d.delivery.trim(), customer: d.customer.trim(), trailer: d.trailer.trim(),
      lineHaul: nz('lineHaul'), fsc: nz('fsc'), other: nz('other'), revenue: d.revenue !== '' ? +d.revenue : parts, ...extra,
      actual: +d.actual || null, dispatch: +d.dispatch || null, deadhead: +d.deadhead || null, fuelCost: nz('fuelCost'), ...(rec ? {} : { ts: Date.now() }) }, oldYear(rec));
  }, { summary: sum.el });
  shareUp(); if (!rec && q.fill) addUp();
  update();
  return view;
}

/* ---------- settlement week ---------- */
function fixedForm(ctx, rec, q = {}) {
  const tpl = store.template.items || [];
  const r = rec || { date: q.date || today(), items: tpl.map(i => ({ ...i })), fuelDiscount: null, credits: [] };
  let items = (r.items || []).map(i => ({ ...i }));
  const rows = h('div', { class: 'lines' });
  const sum = summary('This week');
  const disc = money_('fuelDiscount', r.fuelDiscount, { placeholder: '0.00' });
  const cred = money_('credits', (r.credits || []).reduce((a, c) => a + C.n(c.amt), 0) || '', { placeholder: '0.00' });
  for (const el of [disc, cred]) el.addEventListener('input', () => paintSum());
  const draw = () => {
    rows.replaceChildren(...items.map((it, i) => h('div', { class: 'line' },
      h('input', { value: it.name || '', 'aria-label': 'Item', placeholder: 'Truck payment', oninput: e => { it.name = e.target.value; } }),
      h('input', { type: 'number', inputmode: 'decimal', step: '0.01', value: it.amt ?? '', placeholder: '0.00', 'aria-label': `${it.name || 'Item'} amount`, oninput: e => { it.amt = e.target.value === '' ? null : +e.target.value; paintSum(); } }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': `Remove ${it.name || 'item'}`, onclick: () => { items.splice(i, 1); draw(); } }, icon('close', 18)))));
    paintSum();
  };
  function paintSum() {
    const out = items.reduce((a, i) => a + C.n(i.amt), 0), back = (+disc.value || 0) + (+cred.value || 0);
    sum.paint(money(out, true), 'taken out this week', [
      ['Lines', String(items.filter(i => C.n(i.amt)).length)],
      back ? ['Fuel discount and other pay', money(back, true)] : null,
      back ? ['Net cost of the week', money(out - back, true), 'hi'] : null,
    ], tpl.length ? null : 'Set up your usual week under Costs & settlements, and every new week starts from it.');
  }
  draw();
  return frame(ctx, 'fixed', rec, [
    group(null, field('Week ending (settlement date)', inp('date', r.date, { type: 'date', required: true }))),
    group('Taken out this week', rows,
      h('button', { type: 'button', class: 'dashed', onclick: () => { items.push({ name: '', amt: null, group: 'Other fixed' }); draw(); rows.lastChild?.querySelector('input')?.focus(); } }, '+ Add a line')),
    group('Paid back',
      h('div', { class: 'two' }, field('Fuel discount received', disc), field('Other pay (bonuses, credits)', cred))),
    group(null, field('Note', inp('note', r.note, { maxlength: 200, placeholder: 'Optional' }))),
  ], async d => {
    need(d.date, 'Pick the week’s date.');
    const clean = items.filter(i => i.name || C.n(i.amt)).map(i => ({ name: (i.name || 'Item').trim(), amt: C.n(i.amt), group: i.group || 'Other fixed' }));
    const credits = +d.credits ? (rec?.credits?.length === 1 || !rec?.credits?.length ? [{ name: rec?.credits?.[0]?.name || 'Other pay', amt: +d.credits }] : rec.credits) : [];
    return save('fixed', { ...(rec || {}), date: d.date, items: clean, fuelDiscount: +d.fuelDiscount || 0, credits, note: d.note.trim(), source: rec?.source || 'manual', weeks: rec?.weeks || 1 }, oldYear(rec));
  }, { summary: sum.el });
}

/* ---------- the usual week ---------- */
function templateForm(ctx) {
  let items = (store.template.items || []).map(i => ({ ...i }));
  const rows = h('div', { class: 'lines' });
  const sum = summary('Your usual week');
  const paint = () => {
    const tot = items.reduce((a, i) => a + C.n(i.amt), 0), by = {};
    for (const i of items) by[i.group || 'Other fixed'] = (by[i.group || 'Other fixed'] || 0) + C.n(i.amt);
    sum.paint(money(tot, true), 'taken out every week', [...Object.entries(by).filter(x => x[1]).sort((a, b) => b[1] - a[1]).map(([g, v]) => [g, money(v, true)]), ['About a year', money(tot * 52), 'hi']],
      'Leave an amount blank for a line that changes every week, like a mileage charge.');
  };
  const draw = () => {
    // An empty usual week offers the carrier's usual deductions to start from (amounts left blank to fill in).
    const car = P.CARRIERS[P.carrier()];
    if (!items.length) {
      rows.replaceChildren(h('div', { class: 'tpl-start' },
        h('p', { class: 'muted', style: 'margin:0' }, `No lines yet. Start with the usual deductions for ${car.name === 'Another carrier' ? 'an owner-operator' : car.name}, then fill in your amounts and remove what you don’t pay.`),
        h('button', { type: 'button', class: 'quiet', onclick: () => { items = car.starter.map(x => ({ ...x })); draw(); } }, `Start with the usual ${car.name === 'Another carrier' ? '' : car.name.replace(/ \(BCO\)| Inc\./, '') + ' '}deductions`)));
      paint();
      return;
    }
    rows.replaceChildren(...items.map((it, i) => h('div', { class: 'line tpl' },
      h('input', { value: it.name || '', 'aria-label': 'Line', placeholder: 'Truck payment', oninput: e => { it.name = e.target.value; } }),
      h('select', { 'aria-label': 'Group', onchange: e => { it.group = e.target.value; paint(); } }, [...new Set([...P.groups(), it.group || 'Other fixed'])].map(g => h('option', { selected: g === (it.group || 'Other fixed') }, g))),
      h('input', { type: 'number', inputmode: 'decimal', step: '0.01', value: it.amt ?? '', placeholder: 'varies', 'aria-label': `${it.name || 'Line'} amount`, oninput: e => { it.amt = e.target.value === '' ? null : +e.target.value; paint(); } }),
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': `Remove ${it.name || 'line'}`, onclick: () => { items.splice(i, 1); draw(); } }, icon('close', 18)))));
    paint();
  };
  draw();
  const err = h('p', { class: 'error', role: 'alert' });
  return h('div', { class: 'entry' },
    h('div', { class: 'entry-head' }, h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Back', onclick: () => ctx.go('fixed') }, icon('back')),
      h('div', {}, h('h1', {}, 'Your usual week'), h('p', { class: 'sub' }, 'Each new settlement week starts from these; you change what’s different.'))),
    h('div', { class: 'entry-grid' },
      h('div', { class: 'form entry-form' },
        h('fieldset', { class: 'fgroup' }, h('legend', {}, 'Deductions every week'),
          h('div', { class: 'line tpl head', 'aria-hidden': 'true' }, h('span', {}, 'Line'), h('span', {}, 'Group'), h('span', {}, 'Amount'), h('span')),
          rows,
          h('button', { type: 'button', class: 'dashed', onclick: () => { items.push({ name: '', amt: null, group: 'Other fixed' }); draw(); rows.lastChild?.querySelector('input')?.focus(); } }, '+ Add a line')),
        err,
        ctx.canWrite ? h('div', { class: 'formbar' },
          h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go('fixed') }, 'Cancel'),
          h('button', { type: 'button', class: 'grow', onclick: async () => {
            try { await saveMeta('meta/fixedTemplate', { items: items.filter(i => i.name).map(i => ({ name: i.name.trim(), amt: C.n(i.amt) || (i.amt === 0 ? 0 : null), group: i.group || 'Other fixed' })) }); toast('Usual week saved.'); ctx.go('fixed'); }
            catch (x) { err.textContent = x.message; }
          } }, 'Save usual week')) : null),
      h('aside', { class: 'entry-side' }, sum.el)));
}

/* ---------- receipt ---------- */
function receiptView(ctx, rec) {
  const isImg = String(rec.type).startsWith('image/');
  const src = `/api/files/${rec.asset}`;
  const linked = rec.expense ? (store.data.expenses.find(e => e.id === rec.expense) || store.data.fuel.find(f => f.id === rec.expense)) : null;
  const linkKind = linked ? (store.data.fuel.includes(linked) ? 'fuel' : 'expenses') : null;
  const err = h('p', { class: 'error', role: 'alert' });
  const preview = isImg
    ? h('img', { src, alt: 'Receipt', class: 'rv-img', onerror: e => e.target.replaceWith(h('p', { class: 'muted' }, 'This receipt’s photo isn’t stored here (imported backups don’t include photos).')) })
    : h('a', { href: src, target: '_blank', rel: 'noopener', class: 'dropzone', style: 'min-height:160px;text-decoration:none' }, h('span', { class: 'dz-ic' }, icon('doc', 28)), h('b', {}, 'Open the PDF'));
  let armed = 0;
  const del = h('button', { type: 'button', class: 'danger-quiet', onclick: async e => {
    const b = e.currentTarget;
    if (!armed) { armed = setTimeout(() => { armed = 0; b.textContent = 'Delete receipt'; b.classList.remove('armed'); }, 4000); b.textContent = 'Tap again to delete'; b.classList.add('armed'); return; }
    clearTimeout(armed);
    try { await api(`/api/files/${rec.asset}`, { method: 'DELETE' }).catch(() => {}); await remove('receipts', rec); toast('Receipt deleted.'); history.back(); } catch (x) { err.textContent = x.message; }
  } }, 'Delete receipt');
  const what = linked ? (linkKind === 'fuel' ? `Fuel stop · ${linked.loc || ''}` : `${P.catLabel(linked.cat)}${linked.desc ? ' · ' + linked.desc : ''}`) : null;
  return h('div', { class: 'entry' },
    h('div', { class: 'entry-head' },
      h('button', { type: 'button', class: 'iconbtn', 'aria-label': 'Back', onclick: () => history.back() }, icon('back')),
      h('div', {}, h('h1', {}, rec.name || 'Receipt'), h('p', { class: 'sub' }, `${fmtDate(rec.date)} · ${linked ? 'attached' : 'waiting to sort'}`))),
    h('div', { class: 'entry-grid' },
      h('div', { class: 'rv-photo' }, preview),
      h('aside', { class: 'entry-side after' },
        h('section', { class: 'fgroup' },
          linked ? [h('span', { class: 'flabel' }, 'Attached to'),
            h('a', { class: 'item rv-link', href: `#/edit/${linkKind}/${linked.id}` }, h('span', { class: 'ic m' }, icon(linkKind === 'fuel' ? 'fuel' : 'receipt', 18)),
              h('span', { class: 't' }, h('b', {}, what), h('small', {}, fmtDate(linked.date))), h('span', { class: 'amt out' }, money(-C.n(linked.cost), true)))]
            : [h('b', {}, 'Turn it into an entry'), h('p', { class: 'hint', style: 'margin:0' }, 'Cabover reads the total, date and gallons from the photo; you check them before saving.'),
              ctx.canWrite ? h('div', { class: 'rv-acts' },
                h('button', { type: 'button', onclick: () => ctx.go(`new/fuel?receipt=${rec.id}`) }, icon('fuel', 18), ' Fuel stop from this'),
                h('button', { type: 'button', class: 'quiet', onclick: () => ctx.go(`new/expenses?receipt=${rec.id}`) }, icon('receipt', 18), ' Expense from this')) : null],
          h('dl', { class: 'rv-dl' },
            h('dt', {}, 'Saved'), h('dd', {}, fmtDate(rec.date)),
            h('dt', {}, 'File'), h('dd', {}, `${isImg ? 'Photo' : 'PDF'}${rec.size ? ` · ${Math.max(1, Math.round(rec.size / 1024))} KB` : ''}`),
            h('dt', {}, 'Stored'), h('dd', {}, 'encrypted, and printed in the tax package')),
          ctx.canWrite ? del : null, err))));
}
