// The "Read load paperwork" screen: one PDF opens a filled-in trip to check; several show a list to import together.
import { h, icon, money, num, fmtLong, toast } from './ui.mjs';
import { store, save } from './store.mjs';
import * as P from './prefs.mjs';
import * as S from './statements.mjs';
import * as L from './loads.mjs';
import { sampleLines } from './demoshape.mjs';
import { today } from './ui.mjs';

const state = { results: null, busy: '', queued: null };
export function queue(files) { state.results = null; state.queued = [...files]; }

export function view(ctx, rerender) {
  if (!ctx.canWrite) return h('section', { class: 'panel' }, h('h1', {}, 'Load paperwork'), h('p', {}, 'Your role can’t add entries.'));
  return state.results ? review(ctx, rerender) : choose(ctx, rerender);
}

function choose(ctx, rerender) {
  const status = h('p', { class: 'muted', 'aria-live': 'polite', style: 'margin:0' }, state.busy);
  const input = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, hidden: true });
  // One reading opens the trip form filled in; several go to the tick list.
  const finish = out => {
    if (out.length === 1) {
      const { file, R } = out[0], dup = L.findDup(R, store.data.trips);
      L.pending.trip = { fill: L.toTrip(R, null, P.payPct() < 100), warn: [...R.warnings, dup ? `This load looks like it’s already in your trips (${dup.trip}, ${fmtLong(dup.date)}); saving makes a second copy.` : ''].filter(Boolean), from: `${file} (${R.kind})` };
      ctx.go('new/trips?read=1');
      return;
    }
    state.results = out;
    rerender();
  };
  const readFiles = async files => {
    if (!files.length) return;
    const out = [];
    for (const [i, f] of files.entries()) {
      status.textContent = `Reading ${i + 1} of ${files.length}…`;
      try { const lines = await S.readPdf(f); out.push({ file: f.name, R: L.readPaper(lines, lines.cells) }); }
      catch (e) { console.error(e); out.push({ file: f.name, R: { warnings: ['This PDF couldn’t be opened.'], accLines: [], kind: 'unreadable' } }); }
    }
    status.textContent = '';
    finish(out);
  };
  input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; readFiles(files); });
  if (state.queued?.length) { const q = state.queued; state.queued = null; queueMicrotask(() => readFiles(q)); }
  const drop = h('button', { type: 'button', class: 'dropzone', onclick: () => input.click() },
    h('span', { class: 'dz-ic' }, icon('doc', 30)), h('b', {}, 'Choose load PDFs'), h('small', {}, 'or drop them here · one load, or a stack at once'));
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => {
    e.preventDefault(); drop.classList.remove('over');
    const files = [...e.dataTransfer.files].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
    if (!files.length) { status.textContent = 'Those aren’t PDFs.'; return; }
    const dt = new DataTransfer(); files.forEach(f => dt.items.add(f)); input.files = dt.files; input.dispatchEvent(new Event('change'));
  });
  const car = P.carrier(), pct = P.payPct();
  const formats = L.READERS.filter(r => r.id !== 'general').sort((a, b) => (b.carrier === car) - (a.carrier === car));
  const step = (n, t, d) => h('li', {}, h('span', { class: 'st-n' }, String(n)), h('span', {}, h('b', {}, t), h('small', {}, d)));
  return h('div', { class: 'entry' },
    h('div', { class: 'pagehead' }, h('div', {}, h('h1', {}, 'Read load paperwork'), h('p', { class: 'sub' }, 'Rate confirmations and load sheets, turned into trips you check before saving.'))),
    h('div', { class: 'entry-grid' },
      h('div', { class: 'form entry-form' }, drop, input, status,
        // The demo has no paperwork of its own, so it offers a made-up rate confirmation to read.
        store.demo ? h('button', { type: 'button', class: 'quiet', onclick: () => {
          const lines = sampleLines(P.carrier(), today());
          finish([{ file: car === 'landstar' ? 'sample Landstar rate confirmation' : 'sample rate confirmation', R: L.readPaper(lines, []) }]);
        } }, car === 'landstar' ? 'Try it with a sample Landstar rate confirmation' : 'Try it with a sample rate confirmation') : null,
        h('p', { class: 'hint', style: 'margin:0' }, 'Only what’s printed on the paper is filled in. You add your miles driven' + (pct < 100 ? ' and your % of the line haul.' : '.'))),      h('aside', { class: 'entry-side after' }, h('section', { class: 'sumcard full' },
        h('span', { class: 'sum-k' }, 'How it works'),
        h('ol', { class: 'steps' },
          step(1, 'Read on this device', `The PDF never leaves your browser. Reads ${formats.map(r => r.name).join(' and ')}, and other carriers’ and brokers’ rate confirmations by their usual labels.`),
          step(2, 'Check what it found', 'Anything it wasn’t sure of is flagged. Loads already in your trips are left unticked.'),
          step(3, 'Save', 'Fuel and expenses with the same trip number count against each load.'))))));
}

function review(ctx, rerender) {
  // Paid a share of line haul: the % is typed here once for the stack, never assumed from Settings.
  const share = P.payPct() < 100;
  const pctIn = share ? h('input', { type: 'number', inputmode: 'decimal', step: '0.1', min: '1', max: '100', placeholder: '%', 'aria-label': 'Your % of line haul', style: 'max-width:110px', value: state.pct ?? '' }) : null;
  const rows = state.results.map(({ file, R }) => ({ file, R, dup: L.findDup(R, store.data.trips) }));
  const work = () => {
    const pct = share ? +pctIn.value || null : null;
    for (const r of rows) {
      r.t = L.toTrip(r.R, pct, share);
      r.ok = !!(r.t.trip && r.t.date && r.t.revenue != null);
      if (!r.touched || !r.ok) r.pick = r.ok && !r.dup; // ticks follow until you change one yourself
    }
  };
  work();
  const err = h('p', { class: 'error', role: 'alert' });
  const count = h('span', { class: 'muted' });
  const paintCount = () => { const n = rows.filter(r => r.pick).length; count.textContent = `${n} of ${rows.length} ticked · ${money(rows.filter(r => r.pick).reduce((a, r) => a + r.t.revenue, 0))}`; };
  const list = h('div', { class: 'load-list' });
  const paint = () => list.replaceChildren(...rows.map(r => h('label', { class: 'load-row' + (r.ok ? '' : ' bad') },
    h('input', { type: 'checkbox', checked: r.pick, disabled: !r.ok, onchange: e => { r.pick = e.target.checked; r.touched = true; paintCount(); } }),
    h('span', { class: 'lr-main' },
      h('b', {}, `${r.t.trip || 'No trip #'} · ${r.t.pickup || '?'} → ${r.t.delivery || '?'}`),
      h('small', {}, [r.t.date ? fmtLong(r.t.date) : 'no date', r.t.customer, r.t.dispatch ? `${num(r.t.dispatch)} mi dispatched` : '', r.R.gross != null && share ? `line haul booked ${money(r.R.gross, true)}` : '', r.t.fsc ? `fuel surcharge ${money(r.t.fsc, true)}` : '', r.file].filter(Boolean).join(' · ')),
      r.dup ? h('small', { class: 'neg' }, `Already in your trips as ${r.dup.trip}.`) : null,
      r.R.warnings.length ? h('small', { class: 'neg' }, r.R.warnings.join(' ')) : null),
    h('span', { class: 'lr-amt' }, r.t.revenue == null ? '—' : money(r.t.revenue, true)))));
  if (pctIn) pctIn.addEventListener('input', () => { state.pct = pctIn.value; work(); paint(); paintCount(); });
  paint();
  paintCount();
  return h('div', { class: 'entry' },
    h('div', { class: 'pagehead' }, h('div', {}, h('h1', {}, `Check ${rows.length} loads`), h('p', { class: 'sub' }, 'Tick the ones to save. Add your miles driven on each trip afterwards; only what’s on the paper is filled in.'))),
    h('section', { class: 'card' },
      share ? h('div', { class: 'row', style: 'gap:10px;align-items:center;margin-bottom:12px;flex-wrap:wrap' }, h('label', { class: 'row', style: 'gap:6px;font-weight:600' }, 'Your % of the line haul on these loads', pctIn, '%'),
        h('small', { class: 'muted' }, 'Pay is worked out once you enter it.')) : null,
      list, err,
      h('div', { class: 'formbar' }, count,
        h('button', { type: 'button', class: 'quiet', onclick: () => { state.results = null; state.pct = null; rerender(); } }, 'Start over'),
        h('button', { type: 'button', class: 'grow', onclick: async e => {
          const go = rows.filter(r => r.pick);
          if (!go.length) { err.textContent = 'Tick at least one load.'; return; }
          e.target.disabled = true;
          let n = 0;
          try { for (const r of go) { await save('trips', { ...r.t, ts: Date.now() }); n++; } state.results = null; state.pct = null; toast(`Saved ${n} trip${n === 1 ? '' : 's'}.`); ctx.go('trips'); }
          catch (x) { e.target.disabled = false; err.textContent = `Stopped after ${n}: ${x.message}`; }
        } }, 'Save ticked loads'))));
}
