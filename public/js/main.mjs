// The signed-in app: shell (sidebar on desktop, tab bar on phones), routing and the quick-add sheet.
import { h, icon, sheet, toast, shrinkImage, today } from './ui.mjs';
import { store, load, live, onChange, save, saveMeta } from './store.mjs';
import { uploadFile } from './api.mjs';
import * as outbox from './outbox.mjs';
import * as screens from './screens.mjs';
import * as P from './prefs.mjs';
import * as forms from './forms.mjs';
import * as Fb from './feedback.mjs';
import { serviceAlerts } from './tools.mjs';

// The sidebar and phone tabs come from prefs (P.MENU): the business picks their order, what's hidden and the phone tabs.

let ctx, mainEl;

export async function mount(session, cards) {
  store.demo = !!session.demo;
  if (session.feedback) { Fb.setUnread(session.feedback.unread); Fb.watch(); }
  if (session.demo) {
    cards.applyDemoLook();
    // The demo starts in light mode (its own address keeps its own choice, so this doesn't touch anyone's books).
    try { if (!localStorage.getItem('cabover-mode')) localStorage.setItem('cabover-mode', 'light'); } catch {}
    try { const m = localStorage.getItem('cabover-mode'); if (m === 'light' || m === 'dark') document.documentElement.dataset.mode = m; else document.documentElement.dataset.mode = 'light'; } catch { document.documentElement.dataset.mode = 'light'; }
  }
  ctx = {
    session, cards, store, demo: !!session.demo,
    // Demo visitors get every form and button to try; the server refuses the save and says it's the demo.
    canWrite: (['member', 'admin', 'owner'].includes(session.user.role) && session.workspace.status === 'active') || !!session.demo,
    isAdmin: ['admin', 'owner'].includes(session.user.role),
    isOwner: session.user.role === 'owner',
    go: (route, opts = {}) => { const hash = '#/' + route; if (opts.replace) history.replaceState(null, '', hash); else location.hash = hash; if (opts.replace || location.hash === hash) render(); },
    addBtn: (route, label = 'Log entry') => (ctx.canWrite
      ? h('button', { type: 'button', class: 'add-cta', onclick: () => (route ? (route === 'snapReceipt' ? snapReceipt() : ctx.go(route)) : openAdd()) }, icon('plus', 16), h('span', {}, label))
      : null),
    openAdd, snapReceipt, saveReceiptFile, exitDemo,
  };
  const { REPORTS } = await import('./reports.mjs');
  Object.defineProperty(ctx, 'reportList', { get: () => (P.on('students') ? REPORTS : REPORTS.filter(r => r.id !== 'students')) });
  document.body.classList.add('app-on');
  const shell = h('div', { class: 'app' });
  mainEl = h('main', { class: 'app-main', id: 'view', tabindex: '-1' });
  const sheetEl = h('div', { class: 'app-sheet' }, mobBar(), mainEl);
  const body = h('div', { class: 'app-body' }, sheetEl);
  shell.append(sideNav(), body, tabBar());
  document.getElementById('main').replaceWith(shell);
  if (session.demo) sheetEl.prepend(h('div', { class: 'demo-bar', role: 'note' },
    h('span', {}, h('b', {}, 'Live demo.'), h('span', { class: 'demo-long' }, ' Three years of a made-up driver’s books. Open any form and try it;'), ' ',
      h('a', { href: '#/settings?s=appearance' }, 'change the look in Settings'), h('span', { class: 'demo-long' }, '. Nothing is saved.')),
    h('span', { class: 'demo-acts' },
      demoCarrier(),
      h('button', { type: 'button', class: 'quiet small-btn', onclick: exitDemo }, 'Exit demo'),
      h('a', { class: 'button small-btn', href: session.demo.signup }, 'Start your free trial'))));
  addEventListener('hashchange', () => render());
  // "/" opens search and "n" opens quick add from anywhere, unless you're typing in a field.
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable) return;
    if (e.key === '/') { e.preventDefault(); ctx.go('search'); }
    else if ((e.key === 'n' || e.key === 'N') && ctx.canWrite && !document.querySelector('dialog[open]')) { e.preventDefault(); openAdd(); }
  });
  // Re-draw on changes, except over a form someone may be typing in: an entry form, or any page
  // (Settings, Load check, Maintenance) where text has been typed and not yet saved.
  mainEl.addEventListener('input', e => { if (e.target.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=color]):not([type=range]),textarea')) typing = true; });
  mainEl.addEventListener('submit', () => { typing = false; }, true);
  onChange(() => { if (typing || (/^#\/(new|edit)\//.test(location.hash) && mainEl.querySelector('form'))) return; render(); });
  mainEl.replaceChildren(h('p', { class: 'muted' }, 'Loading your books…'));
  signalBar(shell);
  await load();
  live();
  sendWaiting();
}

/**
 * The demo's carrier switch: the same sample year, read as a Prime driver's, a Landstar BCO's (freight bills,
 * agents, line haul booked and a 72% share), or another carrier's. It stays in this tab, like every demo setting.
 */
function demoCarrier() {
  const sel = h('select', { class: 'pill demo-car', 'aria-label': 'Show the demo as' },
    Object.entries(P.CARRIERS).map(([id, c]) => h('option', { value: id }, id === 'other' ? 'Another carrier' : `Leased to ${c.name.replace(' (BCO)', '')}`)));
  const sync = () => { sel.value = P.carrier(); };
  sel.addEventListener('change', async () => {
    const feats = store.prefs.features || {}, car = sel.value;
    // Landstar shows the share-of-line-haul pay; the others keep the whole line haul unless the visitor sets a %.
    const payPct = car === 'landstar' ? (feats.payPct && feats.payPct < 100 ? feats.payPct : 72) : 100;
    await saveMeta('meta/features', { ...feats, carrier: car, payPct });
    toast(car === 'landstar' ? 'Showing the demo as a Landstar BCO: freight bills, agents, and a 72% share of line haul.' : car === 'other' ? 'Showing the demo as another carrier’s driver.' : 'Showing the demo as a Prime leased operator.');
  });
  onChange(sync); sync();
  return sel;
}

/** Leaves the demo: signs the visitor out, forgets what they tried, and goes back to the home page. */
async function exitDemo() {
  try { await fetch('/api/logout', { method: 'POST' }); } catch {}
  try { sessionStorage.clear(); } catch {}
  try { localStorage.removeItem('cabover-mode'); } catch {}
  delete document.documentElement.dataset.mode;
  document.documentElement.removeAttribute('style');
  document.getElementById('theme-live')?.remove();
  location.href = new URL(ctx.session.demo.signup).origin + '/';
}

/* ---------- no signal: entries wait on the phone, and go out when it's back ---------- */
let bar, sending = false;
function signalBar(shell) {
  bar = h('div', { class: 'signal-bar', role: 'status', hidden: true });
  shell.querySelector('.app-sheet').prepend(bar);
  const paint = async () => {
    const n = await outbox.count(), off = navigator.onLine === false;
    bar.hidden = !off && !n;
    const waiting = n ? `${n} entr${n === 1 ? 'y' : 'ies'} waiting to send.` : '';
    bar.replaceChildren(off
      ? h('span', {}, h('b', {}, 'No signal.'), ' Keep logging: entries are saved on this phone and sent when you’re back online. ', waiting)
      : h('span', {}, h('b', {}, 'Sending…'), ' ', waiting));
  };
  addEventListener('outbox', paint); addEventListener('online', () => { paint(); sendWaiting(); }); addEventListener('offline', paint);
  setInterval(() => { if (navigator.onLine !== false) sendWaiting(); }, 20e3);
  paint();
}
async function sendWaiting() {
  if (sending || !(await outbox.count())) return;
  sending = true;
  try {
    const r = await outbox.flush();
    for (const m of r.dropped) toast(m);
    if (r.stuck === 'signin') toast('Sign in again to send the entries saved without signal.');
    if (r.sent) { toast(`Back online: sent ${r.sent} entr${r.sent === 1 ? 'y' : 'ies'}.`); load().catch(() => {}); }
  } catch { /* try again on the next round */ } finally { sending = false; }
}

/* ---------- shared year picker + mobile header inside Floating Workspace Sheet ---------- */
let tbCtxEl;
function yearSelect(cls = 'pill tb-year') {
  const year = h('select', { class: cls, 'aria-label': 'Year', onchange: e => load(e.target.value).then(() => { typing = false; render(); }).catch(x => toast(x.message)) });
  const paintYears = () => year.replaceChildren(...store.years.map(y => h('option', { value: y, selected: y === store.year }, y)));
  onChange(paintYears);
  paintYears();
  return year;
}
function mobBar() {
  tbCtxEl = h('span', { class: 'tb-ctx' });
  return h('header', { class: 'mobbar' },
    h('a', { href: '#/', class: 'tb-brand', 'aria-label': `${ctx.session.workspace.name} home` }, ctx.session.logo
      ? h('img', { src: `/brand-logo?v=${ctx.session.logo}`, alt: '', 'data-brand-logo': '' })
      : h('img', { src: '/brand/cabover-icon.svg', alt: '' })),
    tbCtxEl,
    h('button', { type: 'button', class: 'tb-search', onclick: () => ctx.go('search') },
      icon('search', 17), h('span', {}, 'Search…')),
    modeBtn(),
    h('button', { type: 'button', class: 'tb-icon', 'aria-label': 'Help: how Cabover works', title: 'Help', onclick: () => import('./help.mjs').then(m => m.openHelp(ctx)) }, icon('help', 19)),
    yearSelect('pill tb-year'));
}

/** Light, dark, or match the device. Kept on this device only. */
const MODES = { auto: ['auto', 'Match this device'], light: ['sun', 'Light'], dark: ['moon', 'Dark'] };
function modeBtn() {
  let mode = 'auto'; try { mode = localStorage.getItem('cabover-mode') || 'auto'; } catch {}
  const b = h('button', { type: 'button', class: 'tb-icon tb-mode' });
  const paint = () => { b.replaceChildren(icon(MODES[mode][0], 20)); b.title = `Look: ${MODES[mode][1]}`; b.setAttribute('aria-label', `Light or dark: ${MODES[mode][1]}. Tap to change.`); };
  b.onclick = () => {
    mode = { auto: 'light', light: 'dark', dark: 'auto' }[mode];
    try { localStorage.setItem('cabover-mode', mode); } catch {}
    if (mode === 'auto') delete document.documentElement.dataset.mode; else document.documentElement.dataset.mode = mode;
    paint(); toast(`Look: ${MODES[mode][1]}`);
  };
  paint();
  return b;
}

const NAV_GROUPS = [
  ['Overview', ['']],
  ['Ledger', ['trips', 'fuel', 'expenses', 'fixed', 'receipts', 'students']],
  ['Operations', ['money', 'loadcheck', 'maintenance', 'reports']],
];
function sideNav() {
  const nav = h('nav', { class: 'side', 'aria-label': 'Main' });
  let had = null;
  // Redraw when Students is turned on, business details change, or receipt/maintenance alert counts change.
  const fill = () => {
    const items = P.menuItems();
    const co = store.company || {};
    const name = co.name || ctx.session.workspace.name;
    const ids = [co.usdot ? `USDOT ${co.usdot}` : '', co.mc ? `MC ${co.mc}` : ''].filter(Boolean);
    const looseCount = store.loaded ? store.data.receipts.filter(r => !r.expense).length : 0;
    const svc = store.loaded ? serviceAlerts() : [];
    const svcOver = svc.some(x => x.s.state === 'over');
    const customOrder = !!(store.prefs.menu?.order?.length);
    const key = JSON.stringify([items.map(m => m.id), name, ids, ctx.session.logo, looseCount, svc.length, svcOver, customOrder]);
    if (key === had) return; had = key;
    const plate = h('div', { class: 'biz' },
      h('b', { class: 'biz-name' }, name),
      ids.length ? h('span', { class: 'biz-ids' }, ...ids.map(t => h('span', {}, t))) : null);
    const badgeFor = id => {
      if (id === 'receipts' && looseCount) return h('span', { class: 'nav-badge', title: `${looseCount} waiting to sort` }, String(looseCount));
      if (id === 'maintenance' && svc.length) return h('span', { class: 'nav-badge' + (svcOver ? ' warn' : ''), title: `${svc.length} coming due` }, String(svc.length));
      return null;
    };
    const link = m => h('a', { href: '#/' + m.id, 'data-route': m.id }, icon(m.icon, 19), h('span', {}, m.name), badgeFor(m.id));
    const navBody = customOrder
      ? items.map(link)
      : NAV_GROUPS.flatMap(([label, groupIds]) => {
          const matched = items.filter(m => groupIds.includes(m.id));
          return matched.length ? [label === 'Overview' ? null : h('span', { class: 'sect' }, label), ...matched.map(link)] : [];
        });
    const sideMode = modeBtn(), sideHelp = h('button', { type: 'button', class: 'side-ic', 'aria-label': 'Help: how Cabover works', title: 'Help', onclick: () => import('./help.mjs').then(m => m.openHelp(ctx)) }, icon('help', 17));
    sideMode.className = 'side-ic tb-mode';
    nav.replaceChildren(...[
      ctx.session.logo
        ? h('a', { href: '#/', class: 'brand has-logo', 'aria-label': `${name} home` },
          h('img', { class: 'biz-logo', src: `/brand-logo?v=${ctx.session.logo}`, alt: '', 'data-brand-logo': '' }), plate)
        : h('a', { href: '#/', class: 'brand', 'aria-label': `${name} home` },
          h('span', { class: 'livery-v', 'aria-hidden': 'true' }), plate),
      h('button', { type: 'button', class: 'side-search', onclick: () => ctx.go('search') },
        icon('search', 15), h('span', {}, 'Search…'), h('kbd', { 'aria-hidden': 'true' }, '/')),
      h('div', { class: 'side-scroll' }, ...navBody),
      h('div', { class: 'side-foot' },
        h('a', { href: '#/settings', 'data-route': 'settings' }, icon('gear', 18), h('span', {}, 'Settings')),
        // Feedback to the people who run Cabover (hosted only); lights up when there's a reply.
        ctx.session.feedback ? h('button', { type: 'button', class: 'side-fb', onclick: () => Fb.open() }, icon('chat', 17), h('span', {}, 'Feedback'), Fb.badge()) : null,
        h('div', { class: 'side-utils' }, h('div', { class: 'side-ut-btns' }, sideMode, sideHelp), yearSelect('side-year')))].filter(Boolean));
    markNav(location.hash.replace(/^#\/?/, '').split('?')[0]);
  };
  fill(); onChange(fill);
  return nav;
}

function tabBar() {
  const nav = h('nav', { class: 'tabs', 'aria-label': 'Main' });
  let had = null;
  const fill = () => {
    const picks = P.tabPicks();
    if (picks.join() === had) return; had = picks.join();
    const tab = id => { const m = P.MENU.find(x => x.id === id); return h('a', { href: '#/' + id, 'data-route': id }, icon(m.icon), m.short || m.name); };
    nav.replaceChildren(tab(picks[0]), tab(picks[1]),
      ctx.canWrite ? h('button', { type: 'button', class: 'fab', 'aria-label': 'Add', onclick: openAdd }, icon('plus', 26)) : h('span'),
      tab(picks[2]), h('a', { href: '#/more', 'data-route': 'more', class: 'tab-more' }, icon('more'), 'More', ctx.session.feedback ? Fb.badge() : null));
    markNav(location.hash.replace(/^#\/?/, '').split('?')[0]);
  };
  fill(); onChange(fill);
  return nav;
}

function markNav(route) {
  const top = route.split('/')[0];
  // On a phone, anything that isn't one of the three tabs lights up More.
  const picks = P.tabPicks();
  const inMore = r => r !== 'new' && r !== 'edit' && !picks.includes(r);
  for (const a of document.querySelectorAll('[data-route]')) {
    const r = a.dataset.route;
    const on = a.closest('.tabs') ? (r === top || (r === 'more' && inMore(top))) : r === top;
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

let typing = false, holdTimer = 0;
export function render() {
  if (!ctx || !store.loaded) return;
  const route = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = route.split('?');
  const q = Object.fromEntries(new URLSearchParams(query));
  const parts = path.split('/');
  markNav(path);
  let view;
  try {
    if (parts[0] === 'new' && ctx.canWrite) view = forms.open(ctx, parts[1], null, q);
    else if (parts[0] === 'edit') view = forms.open(ctx, parts[1], parts[2], q);
    else view = (screens[parts[0] || 'home'] || screens.home)(ctx, q);
  } catch (e) {
    console.error(e);
    view = h('section', { class: 'panel' }, h('h1', {}, 'Something went wrong'), h('p', { class: 'error' }, e.message));
  }
  typing = false;
  const y = scrollY, same = mainEl.dataset.route === path, tall = mainEl.offsetHeight;
  mainEl.dataset.route = path;
  // Redrawing the same page keeps its height for a moment, while parts that load afterwards (like Settings' look
  // and layout card) come in; otherwise the page is briefly short and the browser jumps back to the top.
  clearTimeout(holdTimer);
  if (same) mainEl.style.minHeight = tall + 'px'; else mainEl.style.minHeight = '';
  mainEl.replaceChildren(view);
  if (same) { scrollTo(0, y); holdTimer = setTimeout(() => { mainEl.style.minHeight = ''; }, 2500); }
  else { scrollTo(0, 0); mainEl.focus({ preventScroll: true }); }
  if (tbCtxEl) tbCtxEl.textContent = titleOf(parts[0]);
  document.title = `${titleOf(parts[0])} · ${store.company?.name || ctx.session.workspace.name}`;
}
const titleOf = r => (P.MENU.find(n => n.id === (r || ''))?.name) || ({ settings: 'Settings', more: 'More', new: 'New', edit: 'Edit', statements: 'Statements', loads: 'Load paperwork', feedback: 'Feedback', students: 'Students', search: 'Search' })[r] || 'Cabover';

/* ---------- quick add ---------- */
/**
 * The add menu: the three everyday entries as big buttons, then the paperwork (a statement, a receipt photo),
 * then entries made by hand only when there's no statement.
 */
function openAdd() {
  if (!ctx.canWrite) return;
  sheet('Log entry', close => {
    const go = r => { close(); ctx.go(r); };
    const big = (route, ic, title) => h('button', { type: 'button', onclick: () => go(route) }, h('span', { class: 'am-ic' }, icon(ic, 26)), h('b', {}, title));
    const row = (onclick, ic, title, sub) => h('button', { type: 'button', class: 'am-row', onclick }, h('span', { class: 'am-ic' }, icon(ic, 20)), h('span', {}, h('b', {}, title), h('small', {}, sub)));
    const small = (route, ic, title, sub) => h('button', { type: 'button', onclick: () => go(route) }, h('span', { class: 'am-ic' }, icon(ic, 18)), h('span', {}, h('b', {}, title), h('small', {}, sub)));
    const st = P.on('students');

    // Direct PDF upload inside Log entry: Settlement PDF or Load PDF, click or drop.
    let pdfKind = 'statements';
    const pdfIn = h('input', { type: 'file', accept: 'application/pdf,.pdf', multiple: true, hidden: true });
    const sendPdfs = async list => {
      const files = [...list].filter(f => /pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
      if (!files.length) return toast('Choose or drop PDF files only.');
      const mod = await import(pdfKind === 'statements' ? './stmtview.mjs' : './loadview.mjs');
      mod.queue(files);
      close();
      ctx.go(pdfKind);
    };
    pdfIn.addEventListener('change', () => { const f = pdfIn.files; if (f?.length) sendPdfs(f); pdfIn.value = ''; });
    const kindSeg = h('div', { class: 'am-drop-seg', role: 'group', 'aria-label': 'PDF type' });
    const paintKind = () => kindSeg.replaceChildren(...[['statements', 'Settlement PDF'], ['loads', 'Load PDF']].map(([k, lbl]) =>
      h('button', { type: 'button', 'aria-pressed': String(pdfKind === k), onclick: () => { pdfKind = k; paintKind(); } }, lbl)));
    paintKind();
    const pdfBtn = h('button', { type: 'button', class: 'am-drop-btn', onclick: () => pdfIn.click() },
      h('span', { class: 'am-ic' }, icon('upload', 20)),
      h('span', {}, h('b', {}, 'Upload or drop PDF'), h('small', {}, 'Reads locally in your browser — one PDF or a whole stack')));
    const pdfDrop = h('div', { class: 'am-drop' }, kindSeg, pdfBtn, pdfIn);
    pdfDrop.addEventListener('dragover', e => { e.preventDefault(); pdfDrop.classList.add('over'); });
    pdfDrop.addEventListener('dragleave', () => pdfDrop.classList.remove('over'));
    pdfDrop.addEventListener('drop', e => { e.preventDefault(); pdfDrop.classList.remove('over'); if (e.dataTransfer?.files?.length) sendPdfs(e.dataTransfer.files); });

    return h('div', { class: 'addmenu' },
      h('span', { class: 'am-head' }, 'Quick log'),
      h('div', { class: 'am-big' }, big('new/fuel', 'fuel', 'Fuel'), big('new/trips', 'truck', 'Trip'), big('new/expenses', 'receipt', 'Expense')),
      h('span', { class: 'am-head' }, 'Paperwork & PDF upload'),
      pdfDrop,
      h('div', { class: 'am-list' },
        row(() => go('statements'), 'doc', P.on('prime') ? 'Read a Prime statement' : 'Read a settlement statement', st ? 'Open reader · fills in the week, fuel discounts and student pay' : 'Open reader · fills in the week and fuel discounts'),
        row(() => go('loads'), 'truck', 'Read load paperwork', P.carrier() === 'landstar' ? 'Open reader · rate confirmations & BCO sheets become trips' : 'Open reader · rate confirmations or sample load'),
        row(() => { close(); snapReceipt(); }, 'camera', 'Snap a receipt', 'The photo goes to Receipts; turn it into an entry any time')),
      h('span', { class: 'am-head' }, 'Without a statement'),
      h('div', { class: 'am-two' },
        small('new/fixed', 'week', 'Settlement week', 'Typed in'),
        st ? small('new/studentpay', 'user', 'Student pay', 'Typed in') : null),
      st ? h('div', { class: 'am-list' }, row(() => go('new/students'), 'user', 'New student', 'Someone you’re training')) : null);
  });
}

/** Adds a receipt: from the camera (the default) or, with link.from === 'file', a photo or PDF already on the device. */
export function snapReceipt(link) {
  const input = h('input', { type: 'file', accept: 'image/*,application/pdf', style: 'display:none' });
  if (link?.from !== 'file') input.setAttribute('capture', 'environment');
  document.body.append(input);
  input.addEventListener('change', () => {
    const file = input.files[0]; input.remove();
    if (file) saveReceiptFile(file, link);
  });
  input.click();
}
/** Shrinks and uploads a receipt photo or PDF, and saves it to Receipts (attached to link.id when given). */
export async function saveReceiptFile(file, link) {
  try {
    toast('Saving receipt…');
    const f = await uploadFile(await shrinkImage(file));
    const id = await save('receipts', { date: link?.date || today(), asset: f.id, type: f.type, name: f.name, size: f.size, expense: link?.id || '', kind: link?.kind || '', note: '', ts: Date.now() });
    if (f.queued) { toast('No signal: the receipt is saved on this phone and uploads when you’re back online.'); link?.onSaved?.(id); return id; }
    toast('Receipt saved.');
    link?.onSaved?.(id);
    // From the + sheet: show it, with buttons to turn it into a fuel stop or expense (read from the photo).
    if (!link) ctx.go(`edit/receipts/${id}`);
    return id;
  } catch (e) { toast(e.message); }
}
