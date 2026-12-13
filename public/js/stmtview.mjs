// The settlement statement screen: choose the carrier and PDFs, review what was read, import.
import { h, icon, money, fmtLong, toast, field } from './ui.mjs';
import { store, save, saveMeta } from './store.mjs';
import * as C from './calc.mjs';
import * as P from './prefs.mjs';
import * as S from './statements.mjs';

// Kept outside the screen so a live refresh while reviewing doesn't lose the review.
let state = { results: null, carrier: null, busy: '', queued: null };
export function queue(files) { state.results = null; state.queued = [...files]; }
const routeText = r => { const p = S.routeParts(r); const cap = s => s.toLowerCase().replace(/\b\w/g, c => c.toUpperCase()).replace(/\b([A-Z][a-z])$/, m => m.toUpperCase()); return p.delivery ? `${cap(p.pickup)} → ${cap(p.delivery)}` : cap(r); };
const carriers = () => (store.prefs.carriers?.list || {});
const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'carrier';
const sameDay = (a, b) => Math.abs(new Date(a + 'T12:00:00') - new Date(b + 'T12:00:00')) <= 3 * 864e5;
/** A Prime shop repair already logged as an expense (same amount within 30 days) isn't counted twice. */
const repDup = (i, d) => i.group === 'Repairs (Prime shop)' && i.amt > 0 && store.data.expenses.some(e => /Repairs|Tires/.test(e.cat || '') && Math.abs((+e.cost || 0) - i.amt) < 0.005 && Math.abs(new Date(e.date) - new Date(d)) <= 30 * 864e5);

export function view(ctx, rerender) {
  if (!ctx.canWrite) return h('section', { class: 'panel' }, h('h1', {}, 'Settlement statements'), h('p', {}, 'Your role can’t add entries.'));
  if (state.results) return review(ctx, rerender);
  return choose(ctx, rerender);
}

/* ---------- step 1: which carrier, which files ---------- */
function choose(ctx, rerender) {
  const list = carriers();
  const opts = [...(P.on('prime') ? [['prime', 'Prime Inc. (reads automatically)']] : []), ...Object.entries(list).map(([id, c]) => [id, `${c.name} (learned)`]), ['new', 'Another company…']];
  let pick = state.carrier && opts.some(o => o[0] === state.carrier) ? state.carrier : opts[0][0];
  const nameIn = h('input', { name: 'carrierName', maxlength: 40, placeholder: 'Company name, e.g. Landstar', autocomplete: 'off' });
  const nameRow = field('Company name', nameIn);
  nameRow.hidden = pick !== 'new';
  const sel = h('select', { 'aria-label': 'Carrier', onchange: e => { pick = e.target.value; nameRow.hidden = pick !== 'new'; } }, opts.map(([v, l]) => h('option', { value: v, selected: v === pick }, l)));
  const status = h('p', { class: 'muted', 'aria-live': 'polite', style: 'margin:0' }, state.busy);
  const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, hidden: true });
  const readFiles = async files => {
    if (!files.length) return;
    let carrier = pick;
    if (pick === 'new') {
      const name = nameIn.value.trim();
      if (!name) { status.textContent = 'Enter the company name first.'; nameIn.focus(); return; }
      carrier = slug(name);
      if (!carriers()[carrier]) await saveMeta('meta/carriers', { ...(store.prefs.carriers || {}), list: { ...carriers(), [carrier]: { name, rules: {}, amountCol: null } } });
    }
    state.carrier = carrier;
    const out = [];
    for (const [n, f] of files.entries()) {
      status.textContent = `Reading ${n + 1} of ${files.length}…`;
      try {
        let lines = await S.readPdf(f), scan = false;
        if (lines.join('').length < 200) {
          // A scan (a picture of paper): read the page images on this device.
          scan = true;
          const { readScannedPdf } = await import('./ocr.mjs');
          lines = await readScannedPdf(f, (pg, all) => { status.textContent = `Reading ${n + 1} of ${files.length}: scanned, page ${pg} of ${all}… (the first time takes longer)`; });
          if (lines.join('').length < 100) { out.push({ file: f.name, failed: 'This scan couldn’t be read clearly. Enter the week by hand.' }); continue; }
        }
        if (carrier === 'prime' || (S.looksPrime(lines) && P.on('prime'))) out.push({ file: f.name, ...S.parsePrime(lines, f.name, store.prefs.primeCodes || {}), carrier: 'prime', scan });
        else { const c = carriers()[carrier]; out.push({ file: f.name, ...S.parseGeneric(lines, f.name, { rules: c.rules || {}, amountCol: c.amountCol }), carrier, raw: lines, scan }); }
      } catch (e) { console.error(e); out.push({ file: f.name, failed: 'This PDF couldn’t be read.' }); }
    }
    state.results = out; state.busy = '';
    rerender();
  };
  input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; readFiles(files); });
  if (state.queued?.length) { const q = state.queued; state.queued = null; queueMicrotask(() => readFiles(q)); }
  const pickFiles = () => { if (pick === 'new' && !nameIn.value.trim()) { status.textContent = 'Enter the company name first.'; nameIn.focus(); return; } input.click(); };
  // Drop PDFs anywhere on the box, or click it.
  const drop = h('button', { type: 'button', class: 'dropzone', onclick: pickFiles },
    h('span', { class: 'dz-ic' }, icon('doc', 30)), h('b', {}, 'Choose statement PDFs'), h('small', {}, 'or drop them here · one or a whole year at once'));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => {
    e.preventDefault(); drop.classList.remove('over');
    const files = [...e.dataTransfer.files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
    if (!files.length) { status.textContent = 'Those aren’t PDFs.'; return; }
    if (pick === 'new' && !nameIn.value.trim()) { status.textContent = 'Enter the company name first.'; nameIn.focus(); return; }
    const dt = new DataTransfer(); files.forEach(f => dt.items.add(f)); input.files = dt.files; input.dispatchEvent(new Event('change'));
  });
  const step = (n, t, d) => h('li', {}, h('span', { class: 'st-n' }, String(n)), h('span', {}, h('b', {}, t), h('small', {}, d)));
  return h('div', { class: 'entry' },
    h('div', { class: 'pagehead' }, h('div', {}, h('h1', {}, 'Read settlement statements'), h('p', { class: 'sub' }, 'Your weekly deductions, fuel discounts and other pay, filled in from the PDF.'))),
    h('div', { class: 'entry-grid' },
      h('div', { class: 'form entry-form' },
        h('fieldset', { class: 'fgroup' }, h('legend', {}, 'Whose statements'), h('label', {}, 'Company', sel), nameRow),
        drop, input, status),
      h('aside', { class: 'entry-side after' }, h('section', { class: 'sumcard full' },
        h('span', { class: 'sum-k' }, 'How it works'),
        h('ol', { class: 'steps' },
          step(1, 'Read on this device', 'The PDF never leaves your browser. Scanned pages are read too, more slowly.'),
          step(2, P.on('prime') ? 'Checked for you' : 'Teach it once', P.on('prime') ? 'Prime statements are matched to Prime’s printed totals. For another company, you say what each line is the first week.' : 'Say what each line is the first week; Cabover remembers that company’s lines.'),
          step(3, 'You review, then save', 'Nothing is saved until you look it over. Reading the same week again replaces it.'))))));
}

/* ---------- step 2: review ---------- */
function review(ctx, rerender) {
  const list = state.results;
  const unknownCodes = {};
  for (const r of list) for (const u of r.unknown || []) { const o = unknownCodes[u.key] || (unknownCodes[u.key] = { ...u, total: 0, n: 0, choice: u.sec === 'ded' ? 'fixed:Other fixed' : 'income' }); o.total += u.amt; o.n++; }
  const codeChoice = {};
  const groupOpts = (cur, onch) => h('select', { 'aria-label': 'Group', onchange: e => onch(e.target.value) }, P.groups().map(g => h('option', { selected: g === cur }, g)));

  const cards = list.map((r, n) => {
    if (r.failed) return h('section', { class: 'card' }, h('h2', {}, r.file), h('p', { class: 'error' }, r.failed));
    r.import ??= true;
    const warn = [...(r.scan && !((r.check || []).length && r.check.every(c => c.ok)) ? ['Read from a scan: check every amount against the paper before importing.'] : []), ...(r.warnings || []), ...(r.check || []).filter(c => !c.ok).map(c => `${c.name} adds up to ${money(c.got, true)}, but the statement’s total says ${money(c.want, true)}. Import it and check this week, or enter it by hand.`)];
    const id = r.carrier === 'prime' ? `prime-${(r.date || '').replace(/-/g, '')}` : `stmt-${r.carrier}-${(r.date || '').replace(/-/g, '')}`;
    const again = r.date && store.data.fixed.some(d => d.id === id);
    const okChk = (r.check || []).length && (r.check || []).every(c => c.ok);
    const dateIn = h('input', { type: 'date', value: r.date || '', required: true, onchange: e => { r.date = e.target.value; } });
    const head = h('div', { class: 'row', style: 'justify-content:space-between;align-items:center' },
      h('h2', { style: 'margin:0' }, r.carrier === 'prime' ? 'Prime settlement' : `${carriers()[r.carrier]?.name || 'Settlement'}`),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: r.import, onchange: e => { r.import = e.target.checked; } }), 'Import'));
    const parts = [head, h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, r.file), field('Settlement date', dateIn)];
    if (okChk) parts.push(h('p', { class: 'ok', style: 'margin:0' }, `✓ Matches Prime’s printed totals${r.scan ? ' (read from a scan)' : ''}.`));
    if (again) parts.push(h('p', { class: 'warn', style: 'margin:0' }, 'Already imported. Importing again replaces it.'));
    for (const w of warn) parts.push(h('p', { class: 'warn', style: 'margin:0' }, w));

    if (r.kind === 'prime') {
      const fxT = r.fixed.filter(i => !repDup(i, r.date) && !i.code).reduce((a, i) => a + i.amt, 0);
      const rows = [
        ...r.fixed.filter(i => !i.code).map(i => repDup(i, r.date)
          ? h('tr', { class: 'muted' }, h('td', {}, h('s', {}, i.name), ' · already in your expenses, skipped'), h('td', {}, h('s', {}, money(i.amt, true))))
          : h('tr', {}, h('td', {}, i.name, h('small', { class: 'muted' }, ` · ${i.group}`)), h('td', {}, money(i.amt, true)))),
        h('tr', { class: 'tot' }, h('td', {}, 'Fixed costs this week'), h('td', {}, money(fxT, true))),
        r.fuelDiscount ? h('tr', {}, h('td', {}, 'Fuel discounts (lower your fuel cost)'), h('td', {}, money(r.fuelDiscount, true))) : null,
        ...r.credits.filter(c => !c.code).map(c => h('tr', {}, h('td', {}, `Other pay: ${c.name}`), h('td', {}, money(c.amt, true)))),
        r.student && P.on('students') ? h('tr', {}, h('td', {}, `Student pay: ${r.student.name}`, h('small', { class: 'muted' }, ` · wages ${money(r.student.wages, true)}, taxes ${money(r.student.taxes, true)}, work comp ${money(r.student.workComp, true)}`)),
          h('td', {}, money(r.student.wages + r.student.taxes + r.student.workComp + r.student.other, true))) : null,
      ];
      parts.push(h('div', { class: 'scroll' }, h('table', { class: 'ledger' }, h('tbody', {}, rows))));
      const trips = Object.values(r.trips).filter(t => t.lineHaul > 0);
      if (trips.length) {
        parts.push(h('h3', { style: 'margin:6px 0 0' }, 'Trips on this statement'));
        for (const t of trips) {
          const have = store.data.trips.some(x => C.tripKey(x.trip) === t.trip);
          t.add ??= !have;
          parts.push(have ? h('p', { class: 'muted', style: 'margin:0;font-size:14px' }, `✓ #${t.trip} ${routeText(t.route)} · already in Trips`)
            : h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: t.add, onchange: e => { t.add = e.target.checked; } }), `#${t.trip} ${routeText(t.route)} · ${money(t.lineHaul + t.fsc + t.other, true)} · add to Trips`));
        }
      }
    } else {
      const colSel = h('select', { 'aria-label': 'Which amount', onchange: e => {
        const c = carriers()[r.carrier];
        Object.assign(r, S.parseGeneric(r.raw, r.file, { rules: c.rules || {}, amountCol: e.target.value }), { date: r.date });
        rerender();
      } }, [['last', 'The last amount on each line'], ['beforeLast', 'The amount before a year-to-date column']].map(([v, l]) => h('option', { value: v, selected: v === r.amountCol }, l)));
      parts.push(h('label', {}, 'Use', colSel));
      const learned = r.lines.filter(l => l.known).length;
      parts.push(h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, learned ? `${learned} of ${r.lines.length} lines filled in from last time. Pick what the rest are, or Skip.` : 'Pick what each line is. Totals, advances and things already in your logs (like fuel you logged yourself): Skip. Cabover remembers your choices for this company.'));
      parts.push(h('div', { class: 'stmt-lines' }, r.lines.map(l => {
        const kindSel = h('select', { 'aria-label': `What is ${l.text}`, class: l.as ? '' : 'needs', onchange: e => { l.as = e.target.value; rerender(); } },
          Object.entries(S.KIND_LABELS).map(([v, lab]) => h('option', { value: v, selected: v === l.as, disabled: v === '' }, lab)));
        return h('div', { class: `stmt-line${l.as === 'skip' ? ' off' : ''}` },
          h('span', { class: 'txt' }, l.text, l.known ? h('small', { class: 'muted' }, ' · remembered') : null),
          h('b', { class: 'amt' }, money(l.amount, true)),
          h('div', { class: 'row' }, kindSel, l.as === 'fixed' ? groupOpts(l.group, g => { l.group = g; }) : null));
      })));
    }
    return h('section', { class: 'card' }, parts);
  });

  const unk = Object.values(unknownCodes);
  const unkCard = unk.length ? h('section', { class: 'card' },
    h('h2', {}, `${unk.length} kind${unk.length === 1 ? '' : 's'} of line not seen before`),
    h('p', { class: 'muted', style: 'margin:0' }, 'Prime may have added or renamed something. Pick what each one is; Cabover remembers it.'),
    unk.map(u => h('label', { class: 'unk' }, h('span', {}, h('b', {}, u.code), ` ${u.desc} · ${u.sec === 'ded' ? 'deducted' : u.sec === 'rev' ? 'paid to you' : 'reimbursed'} · ${money(u.total, true)}`),
      h('select', { onchange: e => { codeChoice[u.key] = e.target.value; } },
        [...P.groups().map(g => ['fixed:' + g, 'Fixed cost · ' + g]), ['income', 'Pay to you (or a refund)'], ['ignore', 'Ignore (advance, transfer, savings)']]
          .map(([v, l]) => h('option', { value: v, selected: v === u.choice }, l)))))) : null;

  const err = h('p', { class: 'error', role: 'alert' });
  const go = h('button', { type: 'button', onclick: () => doImport(ctx, codeChoice, unk, go, err) }, 'Import');
  return h('div', { style: 'display:flex;flex-direction:column;gap:14px;max-width:760px' },
    h('div', { class: 'pagehead' }, h('h1', {}, `Review ${list.length} statement${list.length === 1 ? '' : 's'}`)),
    unkCard, ...cards,
    h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'Fuel, DEF and washes on Prime statements are skipped: they’re already in your own logs.'),
    err,
    h('div', { class: 'row' }, go, h('button', { type: 'button', class: 'quiet', onclick: () => { state = { results: null, carrier: state.carrier, busy: '' }; rerender(); } }, 'Cancel')));
}

/* ---------- step 3: save ---------- */
async function doImport(ctx, codeChoice, unk, btn, err) {
  err.textContent = '';
  const list = state.results.filter(r => !r.failed && r.import);
  const missing = list.find(r => !r.date);
  if (missing) { err.textContent = `Enter the settlement date for ${missing.file}.`; return; }
  const undecided = list.find(r => r.kind === 'generic' && r.lines.some(l => !l.as));
  if (undecided) { err.textContent = `Pick what each line is on ${undecided.file} (or Skip).`; return; }
  btn.disabled = true;
  let weeks = 0, trips = 0;
  try {
    // Prime codes you named: apply to these statements and remember them.
    const map = {};
    for (const u of unk) { const v = codeChoice[u.key] || u.choice; map[u.key] = v.startsWith('fixed:') ? { as: 'fixed', group: v.slice(6) } : { as: v }; }
    if (Object.keys(map).length) await saveMeta('meta/primeCodes', { ...(store.prefs.primeCodes || {}), ...map });
    const carrierUpdates = {};
    for (const r of list) {
      btn.textContent = `Importing ${weeks + 1} of ${list.length}…`;
      const ds = r.date.replace(/-/g, '');
      if (r.kind === 'prime') {
        const F = [], Cr = [];
        for (const i of r.fixed) { const m = i.code && map[i.code]; const { code, ...it } = i; if (!m || m.as === 'fixed') F.push(m ? { ...it, group: m.group } : it); else if (m.as === 'income') Cr.push({ name: it.name, amt: -it.amt }); }
        for (const c of r.credits) { const m = c.code && map[c.code]; const { code, ...it } = c; if (!m || m.as === 'income') Cr.push(it); else if (m.as === 'fixed') F.push({ name: it.name, group: m.group, amt: -it.amt }); }
        await save('fixed', { id: `prime-${ds}`, date: r.date, note: 'Prime settlement (from PDF)', source: 'prime', items: F.filter(i => !repDup(i, r.date)), fuelDiscount: r.fuelDiscount || 0, credits: Cr, weeks: 1, ts: Date.now() });
        if (r.student && P.on('students')) {
          let s = store.data.students.find(x => (x.name || '').toLowerCase() === r.student.name.toLowerCase());
          const sid = s?.id || await save('students', { name: r.student.name, start: r.date, end: '', notes: 'Added from a Prime statement', date: r.date });
          await save('studentpay', { id: `prime-${ds}`, date: r.date, student: sid, wages: r.student.wages, taxes: r.student.taxes, workComp: r.student.workComp, other: r.student.other, trainingPay: 0, note: 'From Prime statement' });
        }
        for (const t of Object.values(r.trips)) {
          if (!t.add || t.lineHaul <= 0 || store.data.trips.some(x => C.tripKey(x.trip) === t.trip)) continue;
          const rp = S.routeParts(t.route);
          const date = t.mmdd ? `${r.date.slice(0, 4)}-${t.mmdd.slice(0, 2)}-${t.mmdd.slice(2)}` : r.date;
          await save('trips', { date, trip: t.trip, pickup: rp.pickup, delivery: rp.delivery, customer: '', actual: t.miles, lineHaul: t.lineHaul, fsc: t.fsc, other: t.other, revenue: Math.round((t.lineHaul + t.fsc + t.other) * 100) / 100 });
          trips++;
        }
      } else {
        const c = carriers()[r.carrier];
        const res = S.genericResult(r, r.carrier);
        await save('fixed', { id: `stmt-${r.carrier}-${ds}`, date: r.date, note: `${c.name} settlement (from PDF)`, source: 'statement', carrier: r.carrier, items: res.items, fuelDiscount: res.fuelDiscount, credits: res.credits, weeks: 1, ts: Date.now() });
        for (const t of res.trips) {
          if (t.trip && store.data.trips.some(x => C.tripKey(x.trip) === t.trip)) continue;
          await save('trips', { date: r.date, trip: t.trip, pickup: '', delivery: '', customer: '', lineHaul: t.lineHaul, fsc: t.fsc, revenue: Math.round((t.lineHaul + t.fsc) * 100) / 100, note: t.route });
          trips++;
        }
        const u = carrierUpdates[r.carrier] || (carrierUpdates[r.carrier] = { ...c, rules: { ...(c.rules || {}) } });
        Object.assign(u.rules, res.rules); u.amountCol = r.amountCol;
      }
      weeks++;
    }
    if (Object.keys(carrierUpdates).length) await saveMeta('meta/carriers', { ...(store.prefs.carriers || {}), list: { ...carriers(), ...carrierUpdates } });
    state = { results: null, carrier: state.carrier, busy: '' };
    toast(`Imported ${weeks} settlement week${weeks === 1 ? '' : 's'}${trips ? `, ${trips} new trip${trips === 1 ? '' : 's'}` : ''}.`);
    ctx.go('fixed');
  } catch (e) {
    console.error(e);
    btn.disabled = false; btn.textContent = 'Import';
    err.textContent = `Import stopped partway (${e.message}). Run it again: statements already in are simply replaced.`;
  }
}

/** For tests and the dashboard: clear any review in progress. */
export const reset = () => { state = { results: null, carrier: null, busy: '' }; };
export { sameDay };
