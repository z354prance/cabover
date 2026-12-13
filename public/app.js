'use strict';
// Light or dark, as picked on this device (the top bar's sun/moon button).
try { const m = localStorage.getItem('cabover-mode'); if (m === 'light' || m === 'dark') document.documentElement.dataset.mode = m; } catch {}
// Cabover's sign-in screens (first-time setup, sign-in, password reset) and the account cards used in Settings.
// Once signed in, the ledger app in /js/main.mjs takes over. Built with DOM calls only: no innerHTML.

const $main = document.getElementById('main');
/** Shows these on the page; leaves out anything empty (null), which would otherwise print as the word “null”. */
const show = (...kids) => $main.replaceChildren(...kids.flat().filter(k => k != null && k !== false));
const $who = document.getElementById('who');

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

async function api(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || 'Something went wrong.'), { status: r.status });
  return body;
}
const post = (url, data, method = 'POST') => api(url, { method, body: JSON.stringify(data) });

function field(label, attrs) { return h('label', {}, label, h('input', attrs)); }

/** Wires a form: disables it while saving, shows errors in its .error line. */
function onSubmit(form, fn) {
  const err = form.querySelector('.error');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const btn = form.querySelector('button[type=submit]');
    err.textContent = ''; btn.disabled = true;
    try { await fn(Object.fromEntries(new FormData(form))); }
    catch (x) { err.textContent = x.message; }
    finally { btn.disabled = false; }
  });
}

async function start() {
  const s = await api('/api/session');
  // The business's own logo on the sign-in screens, when it has one.
  const $logo = document.getElementById('logo');
  if ($logo && s.logo) { $logo.src = `/brand-logo?v=${s.logo}`; $logo.alt = s.workspace.name; $logo.classList.add('biz'); $logo.removeAttribute('width'); $logo.removeAttribute('height'); }
  document.title = s.workspace.name;
  if (location.pathname === '/reset') return showReset(s);
  if (s.setupNeeded) return showSetup(s);
  if (!s.user && s.demo) {
    if (!new URLSearchParams(location.search).has('busy')) { location.replace('/api/demo'); return; }
    show(h('section', { class: 'card narrow' }, h('h1', {}, 'The demo is busy'), h('p', {}, 'Too many visits from your connection in the last hour. Try again in a little while.')));
    return;
  }
  if (!s.user) return showLogin(s);
  return showHome(s);
}

function showSetup(s) {
  $who.hidden = true;
  const form = h('form', {},
    field('Setup code', { name: 'code', required: true, autocomplete: 'off', placeholder: 'XXXXX-XXXXX' }),
    field('Business name', { name: 'workspaceName', value: s.workspace.name, maxlength: 60 }),
    field('Your name', { name: 'displayName', autocomplete: 'name', maxlength: 60 }),
    field('Username', { name: 'username', required: true, autocomplete: 'username', pattern: '[a-z0-9][a-z0-9._\\-]{1,39}', title: 'Lowercase letters, numbers, dots, dashes or underscores' }),
    field('Password (10 characters or more)', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password' }),
    h('p', { class: 'error', role: 'alert' }),
    h('button', { type: 'submit' }, 'Create owner account'));
  onSubmit(form, async d => { await post('/api/setup', d); start(); });
  const where = s.workspace.mode === 'selfhost'
    ? 'You’ll find the setup code in Cabover’s log, printed when it started (for Docker: docker logs cabover).'
    : 'Use the setup code you received when this workspace was created.';
  show(h('section', { class: 'card narrow signin' },
    h('h1', {}, 'Set up Cabover'), h('p', { class: 'muted' }, where), form));
}

function showLogin(s) {
  $who.hidden = true;
  const form = h('form', {},
    field('Username', { name: 'username', required: true, autocomplete: 'username', autofocus: true }),
    field('Password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
    h('p', { class: 'error', role: 'alert' }),
    h('button', { type: 'submit' }, 'Sign in'));
  onSubmit(form, async d => {
    const r = await post('/api/login', d);
    if (r.needCode) return showCode(s, r.ticket);
    start();
  });
  const forgot = h('button', { type: 'button', class: 'link', onclick: () => showForgot(s) }, 'Forgot your password?');
  const pkErr = h('p', { class: 'error', role: 'alert' });
  const pk = window.PublicKeyCredential ? h('button', { type: 'button', class: 'quiet', onclick: async () => {
    pkErr.textContent = '';
    try { await passkeyLogin(); start(); } catch (x) { if (x.name !== 'NotAllowedError') pkErr.textContent = x.message; }
  } }, 'Sign in with a passkey') : null;
  show(h('section', { class: 'card narrow signin' }, h('h1', {}, s.workspace.name), h('p', { class: 'muted' }, 'Sign in to continue.'), form,
    pk ? h('div', { class: 'or' }, h('span', {}, 'or')) : null, pk, pkErr, forgot),
    s.legal ? h('p', { class: 'muted', style: 'text-align:center;font-size:13px' }, h('a', { href: `${s.legal}/terms` }, 'Terms'), ' · ', h('a', { href: `${s.legal}/privacy` }, 'Privacy')) : null);
}

function showForgot(s) {
  const back = h('button', { type: 'button', class: 'link', onclick: () => showLogin(s) }, 'Back to sign in');
  if (!s.resetByEmail) {
    return show(h('section', { class: 'card narrow signin' }, h('h1', {}, 'Forgot your password?'),
      h('p', {}, 'Ask the owner of this workspace to help, or if you run Cabover yourself, print a reset link with:'),
      h('p', {}, h('code', {}, 'node src/cli.js reset-link default YOUR-USERNAME')), back));
  }
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const form = h('form', {},
    field('Username or email', { name: 'who', required: true, autocomplete: 'username', autofocus: true }),
    h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit' }, 'Email me a reset link'), done);
  onSubmit(form, async d => { done.textContent = (await post('/api/password/forgot', d)).message; });
  show(h('section', { class: 'card narrow signin' }, h('h1', {}, 'Forgot your password?'),
    h('p', { class: 'muted' }, 'We’ll email a link to choose a new one.'), form, back));
}

function showReset(s) {
  const q = new URLSearchParams(location.search), token = q.get('t') || '', welcome = q.has('w');
  history.replaceState(null, '', '/reset'); // keep the token out of the address bar and history
  const form = h('form', {},
    field('New password (10 characters or more)', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password', autofocus: true }),
    h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit' }, 'Set new password'));
  onSubmit(form, async d => {
    await post('/api/password/reset', { token, password: d.password });
    history.replaceState(null, '', '/');
    show(h('section', { class: 'card narrow signin' }, h('h1', {}, welcome ? 'You’re all set' : 'Password changed'),
      h('p', { class: 'muted' }, welcome ? 'Sign in with your username and the password you just chose.' : 'Every device was signed out. Sign in with your new password.'),
      h('button', { type: 'button', onclick: () => start() }, 'Sign in')));
  });
  show(h('section', { class: 'card narrow signin' }, h('h1', {}, welcome ? `Welcome to ${s.workspace.name}` : 'Choose a new password'),
    h('p', { class: 'muted' }, welcome ? 'Choose a password to finish setting up your account. Then sign in with your username and this password.' : s.workspace.name), form));
}

async function showHome(s) {
  $who.hidden = true;
  const ledger = await import('/js/main.mjs');
  ledger.mount(s, {
    brandingCard, applyDemoLook, emailCard: () => emailCard(s.user), passwordCard, securityCard, billingCard: () => billingCard(s),
    signOut: async () => {
      const { count } = await import('/js/outbox.mjs');
      const n = await count();
      if (n && !confirm(`${n} entr${n === 1 ? 'y hasn’t' : 'ies haven’t'} been sent yet (no signal). Signing out now loses ${n === 1 ? 'it' : 'them'}. Sign out anyway?`)) return;
      await post('/api/logout', {});
      if (n) indexedDB.deleteDatabase('cabover-outbox');
      navigator.serviceWorker?.controller?.postMessage('clear');
      location.href = '/';
    },
  });
}

function billingCard(s) {
  if (!s.billing || s.user.role !== 'owner') return null;
  const err = h('p', { class: 'error', role: 'alert' });
  return h('section', { class: 'card' }, h('h2', {}, 'Billing'),
    h('p', { class: 'muted' }, 'Change your card, see invoices or cancel on Stripe’s secure page.'),
    h('button', { type: 'button', onclick: async e => {
      e.target.disabled = true;
      try { location.href = (await post('/api/billing/portal', {})).url; } catch (x) { err.textContent = x.message; e.target.disabled = false; }
    } }, 'Manage billing'), err);
}

/** Makes a logo (max 512 px) and square home-screen icons from a picture, in the browser. */
async function logoImages(file, background) {
  const bmp = await createImageBitmap(file);
  const draw = (w, h, fit, pad, bg) => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d');
    if (bg) { g.fillStyle = bg; g.fillRect(0, 0, w, h); }
    const s = Math.min((w * (1 - 2 * pad)) / bmp.width, (h * (1 - 2 * pad)) / bmp.height, fit ? Infinity : 1);
    g.drawImage(bmp, (w - bmp.width * s) / 2, (h - bmp.height * s) / 2, bmp.width * s, bmp.height * s);
    return c;
  };
  const b64 = async (canvas, type, q) => {
    const blob = await new Promise(r => canvas.toBlob(r, type, q));
    const bytes = new Uint8Array(await blob.arrayBuffer());
    let bin = ''; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  };
  const scale = Math.min(1, 512 / Math.max(bmp.width, bmp.height));
  const logoCanvas = draw(Math.round(bmp.width * scale), Math.round(bmp.height * scale), true, 0, null);
  let logo = await b64(logoCanvas, 'image/png');
  if (logo.length > 1.2e6) logo = await b64(logoCanvas, 'image/webp', 0.9); // photos make big PNGs
  return { logo, icon192: await b64(draw(192, 192, true, 0.16, background), 'image/png'), icon512: await b64(draw(512, 512, true, 0.18, background), 'image/png') };
}

/** In the live demo, a look tried in Settings lasts for the visit only (kept in this tab, never sent). */
const DEMO_LOOK = 'cabover-demo-look';
/** Unsaved Appearance Studio draft kept across in-app route switches until saved or discarded. */
let studioDraft = null;
/** Puts a whole theme stylesheet (from the server's preview) on top of the saved one; null takes it off. */
function liveTheme(css) {
  let el = document.getElementById('theme-live');
  if (css == null) { el?.remove(); return; }
  if (!el) { el = document.createElement('style'); el.id = 'theme-live'; document.head.append(el); }
  el.textContent = css;
}
function applyDemoLook() {
  let t; try { t = JSON.parse(sessionStorage.getItem(DEMO_LOOK) || 'null'); } catch {}
  if (t?.css) liveTheme(t.css);
}

async function brandingCard({ demo = false } = {}) {
  const b = await api('/api/branding');
  let savedDemo = null;
  if (demo) { try { savedDemo = JSON.parse(sessionStorage.getItem(DEMO_LOOK) || 'null'); } catch {} }
  const seed = studioDraft || (savedDemo?.theme ? savedDemo : null);
  let theme = structuredClone(seed?.theme || b.theme);
  const look = seed?.look
    ? structuredClone(seed.look)
    : { preset: 'cabover', accent: null, corners: 'soft', chart: 'own', radius: theme.radius ?? 12, ...(theme.look || {}), font: theme.font };
  const layout = { ...b.theme.layout, ...(seed?.layout || theme.layout || {}) };
  const root = document.documentElement;
  const kebab = k => k.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
  const CORNERS_PX = { square: 2, soft: 12, round: 22 };
  let css = seed?.css || null, customDirty = seed ? !!seed.customDirty : !b.theme.look, syncSwatches = () => {};
  const saveDraft = () => {
    studioDraft = { theme: structuredClone(theme), look: structuredClone(look), layout: { ...layout }, css, customDirty };
  };

  const hexLum = hex => {
    const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const crRatio = (fg, bg) => {
    const [x, y] = [hexLum(fg), hexLum(bg)].sort((p, q) => q - p);
    return ((x + 0.05) / (y + 0.05)).toFixed(1);
  };

  // Shows the look on the page as you choose: the server's stylesheet for it, plus any hand-edited variables.
  const preview = () => {
    if (css) liveTheme(css);
    for (const [k, [l, d]] of Object.entries(theme.colors)) root.style.setProperty('--c-' + kebab(k), `light-dark(${l},${d})`);
    if (theme.radius != null) root.style.setProperty('--radius', `${theme.radius}px`);
    syncPreviewAttrs();
    syncSwatches();
  };
  const keepForVisit = async () => {
    try {
      if (timer) {
        clearTimeout(timer);
        timer = null;
        await runPreview(customDirty ? { theme: { ...theme, font: look.font }, layout } : { look, layout });
      }
      const colours = Object.entries(theme.colors).map(([k, [l, d]]) => `--c-${kebab(k)}:light-dark(${l},${d});`).join('');
      const fullCss = (css || '') + `:root{--radius:${theme.radius}px;${colours}}`;
      saveDraft();
      try { sessionStorage.setItem(DEMO_LOOK, JSON.stringify({ css: fullCss, theme, look, layout, customDirty })); } catch {}
      preview(); done.textContent = 'Applied for this visit. In your own Cabover, Save keeps it for everyone in your business.';
    } catch (x) { errEl.textContent = x.message || 'Could not apply look.'; }
  };

  const warnings = h('div', { class: 'studio-warns', 'aria-live': 'polite' });
  const contrastPill = h('span', { class: 'lp-badge' });
  const showWarnings = list => {
    const n = (list || []).length;
    contrastPill.className = 'lp-badge' + (n ? ' alert' : '');
    contrastPill.textContent = n ? `${n} contrast alert${n === 1 ? '' : 's'}` : '✓ Readable AA+';
    warnings.replaceChildren(...(list || []).map(w =>
      h('p', { class: 'warn' }, `Hard to read in ${w.mode} mode: ${b.tokens[w.text]} on ${b.tokens[w.background]} (contrast ${w.ratio}, needs ${w.needed}).`)));
  };
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const errEl = h('p', { class: 'error', role: 'alert' });
  const afterSave = r => {
    studioDraft = null;
    showWarnings(r.warnings); done.textContent = 'Saved.'; errEl.textContent = '';
    root.removeAttribute('style'); liveTheme(null);
    document.querySelector('link[href^="/theme.css"]').href = '/theme.css?' + Date.now();
  };

  /* --- live mini studio preview --- */
  const livePrev = h('div', { class: 'look-preview lp-sticky' },
    h('div', { class: 'lp-hd' },
      h('div', {}, h('b', {}, 'Live Studio Preview'), h('span', {}, 'Updates the whole app as you customize')),
      contrastPill),
    h('div', { class: 'lp-stage' },
      h('div', { class: 'lp-rail' }, h('i', { class: 'lp-livery' }), h('span', { class: 'on' }, 'Home'), h('span', {}, 'Trips'), h('span', {}, 'Fuel')),
      h('div', { class: 'lp-sheet' },
        h('div', { class: 'lp-top lp-hero' }, h('div', {}, h('small', {}, 'Net kept'), h('b', {}, '$78,702')), h('span', { class: 'lp-cta' }, '+ Log')),
        h('div', { class: 'lp-bars', 'aria-hidden': 'true' },
          h('i', { class: 'in', style: 'height:82%' }), h('i', { class: 'out', style: 'height:54%' }),
          h('i', { class: 'in', style: 'height:92%' }), h('i', { class: 'out', style: 'height:60%' }),
          h('i', { class: 'in', style: 'height:76%' }), h('i', { class: 'out', style: 'height:48%' })),
        h('div', { class: 'lp-foot' }, h('span', { class: 'pos' }, '+$1,274 kept'), h('span', { class: 'neg' }, '−$488 fuel')))));
  const syncPreviewAttrs = () => {
    livePrev.dataset.sidebar = layout.sidebar || 'dark';
    livePrev.dataset.cards = layout.cards || 'dark';
    livePrev.dataset.stripe = layout.stripe || 'off';
    livePrev.dataset.navpos = layout.navPos || 'left';
    livePrev.dataset.navstyle = layout.navStyle || 'pill';
    livePrev.dataset.chartstyle = layout.chartStyle || 'rounded';
    livePrev.dataset.surface = layout.surface || 'crisp';
    livePrev.dataset.pattern = layout.bgPattern || 'none';
  };
  syncPreviewAttrs();
  showWarnings(b.warnings);

  /* --- server preview debouncer --- */
  let timer;
  const runPreview = async payload => {
    const r = await post('/api/branding/preview', payload);
    theme = r.theme; css = r.css;
    root.removeAttribute('style');
    saveDraft();
    preview();
    showWarnings(r.warnings);
  };
  const refreshLook = (isCustom = false) => {
    customDirty = isCustom;
    done.textContent = ''; errEl.textContent = '';
    saveDraft();
    clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      try {
        await runPreview(customDirty ? { theme: { ...theme, font: look.font }, layout } : { look, layout });
      } catch (x) { errEl.textContent = x.message || 'Preview failed.'; }
    }, 120);
    paint();
  };

  /* --- style recipes (curated 1-click combinations; keeps navigation placement/width intact) --- */
  const RECIPES = [
    { id: 'cabover', name: 'Cabover Classic', desc: 'Floating frame, warm cream sheet & burnt-orange dials',
      look: { preset: 'cabover', accent: null, corners: 'soft', radius: 12, font: 'system', chart: 'own' },
      layout: { density: 'regular', shell: 'sheet', surface: 'crisp', sidebar: 'dark', cards: 'dark', stripe: 'off', bgPattern: 'none', chartStyle: 'rounded', numStyle: 'default', headFont: null } },
    { id: 'swiss', name: 'Swiss Hairline', desc: 'Crisp 2px ledger lines, light rail & monospace figures',
      look: { preset: 'ink', accent: '#1f5fa8', corners: 'square', radius: 2, font: 'inter', chart: 'editorial' },
      layout: { density: 'compact', shell: 'flush', surface: 'outlined', sidebar: 'light', cards: 'light', stripe: 'top', bgPattern: 'none', chartStyle: 'sharp', numStyle: 'mono', headFont: 'inter' } },
    { id: 'nightcab', name: 'Night Cab', desc: 'Midnight instrument deck, indigo-amber contrast & glow',
      look: { preset: 'nightshift', accent: '#ffb02e', corners: 'soft', radius: 14, font: 'archivo', chart: 'cobalt' },
      layout: { density: 'regular', shell: 'elevated', surface: 'soft', sidebar: 'midnight', cards: 'cab', stripe: 'side', bgPattern: 'glow', mode: 'dark', chartStyle: 'pill', numStyle: 'bold', headFont: 'archivo' } },
    { id: 'fintech', name: 'Tonal Fintech', desc: 'Elevated paper sheet, tinted sidebar & rounded ocean bars',
      look: { preset: 'coastal', accent: '#0e6e7a', corners: 'round', radius: 20, font: 'inter', chart: 'ocean' },
      layout: { density: 'regular', shell: 'elevated', surface: 'soft', sidebar: 'tinted', cards: 'light', stripe: 'off', bgPattern: 'dots', mode: 'auto', chartStyle: 'rounded', numStyle: 'default', headFont: 'nunito' } },
    { id: 'diesel', name: 'Diesel Shop', desc: 'Heavy shop-floor borders, high-vis yellow & corner stripe',
      look: { preset: 'diesel', accent: null, corners: 'square', radius: 4, font: 'barlow', chart: 'copper' },
      layout: { density: 'compact', shell: 'sheet', surface: 'outlined', sidebar: 'dark', cards: 'cab', stripe: 'both', bgPattern: 'none', chartStyle: 'sharp', numStyle: 'mono', headFont: 'barlow' } },
    { id: 'evergreen', name: 'Evergreen Dispatch', desc: 'Full-forest accent frame, classic accounting & clean cards',
      look: { preset: 'evergreen', accent: null, corners: 'soft', radius: 12, font: 'plex', chart: 'accounting' },
      layout: { density: 'regular', shell: 'sheet', surface: 'crisp', sidebar: 'accent', cards: 'dark', stripe: 'off', bgPattern: 'none', chartStyle: 'rounded', numStyle: 'default', headFont: 'plex' } },
  ];
  const recipeMatches = r => Object.entries(r.look).every(([k, v]) => (look[k] ?? null) === v) && Object.entries(r.layout).every(([k, v]) => (layout[k] ?? null) === v);
  const applyRecipe = r => {
    Object.assign(look, r.look);
    Object.assign(layout, r.layout);
    theme.radius = r.look.radius;
    fontSel.value = look.font;
    headSel.value = layout.headFont || '';
    refreshLook();
  };

  /* --- Tab 1: Recipes & Colors --- */
  const recipeGrid = h('div', { class: 'recipe-grid' });
  const presetGrid = h('div', { class: 'preset-grid' });
  const accentRow = h('div', { class: 'accent-row' });
  const chartGrid = h('div', { class: 'chart-grid' });
  const ACCENTS = [
    ['#b84a14', 'Cabover Orange'], ['#1f5fa8', 'Interstate Blue'], ['#0e6e7a', 'Coastal Teal'], ['#2e6b45', 'Evergreen'],
    ['#1d7854', 'Emerald'], ['#7a3a8c', 'Plum'], ['#9b1c2e', 'Cherry'], ['#b3261e', 'Signal Red'],
    ['#8a6a00', 'Diesel Gold'], ['#a35f00', 'Amber'], ['#475569', 'Steel Slate'], ['#312e81', 'Midnight Indigo'],
    ['#6b4423', 'Saddle Brown'], ['#2b2b2b', 'Graphite'],
  ];
  const customAccent = h('input', { type: 'color', 'aria-label': 'Custom accent colour', title: 'Custom accent colour', value: look.accent || '#b84a14',
    oninput: e => { look.accent = e.target.value; accentHex.value = look.accent; refreshLook(); } });
  const accentHex = h('input', { type: 'text', class: 'hex-in', 'aria-label': 'Accent hex code', placeholder: '#b84a14', maxlength: 7, value: look.accent || '',
    oninput: e => { const v = e.target.value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) { look.accent = v.toLowerCase(); customAccent.value = look.accent; refreshLook(); } } });

  /* --- Tab 2 & Tab 3 & Tab 4 controls --- */
  const cornerRow = h('div', { class: 'seg' });
  const radVal = h('span', { class: 'rad-val' }, `${look.radius}px`);
  const radRange = h('input', { type: 'range', min: 0, max: 24, step: 1, value: look.radius, 'aria-label': 'Corner radius in pixels',
    oninput: e => { look.radius = Number(e.target.value); theme.radius = look.radius; radVal.textContent = `${look.radius}px`; refreshLook(customDirty); } });
  const fontSel = h('select', { name: 'font', onchange: e => { look.font = e.target.value; refreshLook(customDirty); } },
    b.fonts.map(f => h('option', { value: f.id, selected: f.id === look.font }, f.label)));
  const headSel = h('select', { name: 'headFont', onchange: e => { layout.headFont = e.target.value || null; refreshLook(customDirty); } },
    h('option', { value: '' }, 'Same as text'), b.fonts.map(f => h('option', { value: f.id, selected: f.id === layout.headFont }, f.label)));

  const STUDIO_LAYOUT_GROUPS = {
    surfaces: [
      ['shell', 'Frame & sheet style', { sheet: 'Floating sheet', flush: 'Flush edge-to-edge', elevated: 'Deep float' }, 'How the main page sits inside the workspace frame on computers.'],
      ['surface', 'Card & panel finish', { crisp: 'Crisp line', soft: 'Soft shadow', outlined: 'Bold border', flat: 'Flat' }, 'Borders and depth around KPI cards, forms and ledger lists.'],
      ['cards', 'Hero card tone', { dark: 'Cab dark', cab: 'Gradient cab', accent: 'Accent colour', light: 'Paper light' }, 'Top summary block on Home, Fuel, Expenses and entry views.'],
      ['stripe', 'Accent livery stripe', { off: 'Off', top: 'Top band', side: 'Left edge', both: 'Top + left' }, 'Classic owner-operator cab stripe running along the workspace sheet.'],
      ['bgPattern', 'Sheet background texture', { none: 'Clean', dots: 'Drafting dots', glow: 'Subtle glow' }, null],
      ['mode', 'Starts in mode', { auto: 'Match device', light: 'Light', dark: 'Dark' }, 'Default light or dark mode; each person can still switch from the sidebar.'],
      ['motion', 'Transitions & motion', { normal: 'Smooth', reduced: 'Minimal' }, 'Reduces slide and hover animations across the app.'],
    ],
    layout: [
      ['sidebar', 'Sidebar tone (computers)', { dark: 'Frame dark', light: 'Tinted paper', accent: 'Accent fill', tinted: 'Soft accent', midnight: 'Midnight slate' }, null],
      ['navWidth', 'Sidebar width', { compact: 'Compact', regular: 'Regular', wide: 'Wide', rail: 'Hover rail' }, 'Hover rail collapses navigation into a slim icon bar until you point at it.'],
      ['navPos', 'Sidebar placement', { left: 'Left', right: 'Right' }, null],
      ['navStyle', 'Active link indicator', { pill: 'Soft pill', bar: 'Accent bar', solid: 'Solid badge' }, null],
      ['density', 'Row & card spacing', { compact: 'Compact', regular: 'Regular', roomy: 'Roomy' }, 'Compact fits more ledger lines on screen; roomy makes buttons larger.'],
      ['contentWidth', 'Page content width', { focused: 'Focused', normal: 'Balanced', full: 'Full width' }, null],
      ['sidecar', 'Home "This week" & alerts', { top: 'Full-width bar', right: 'Right sidecar', left: 'Left sidecar' }, 'Full-width bar gives charts and activity the whole page; sidecar pins them to a side column.'],
      ['ledgerSplit', 'Trips & ledger split', { split: '50 / 50 split', wide: 'Wide detail', list: 'Wide list' }, 'Split balance between the ledger list and the inspector drawer.'],
    ],
    type: [
      ['scale', 'Overall text scale', { 90: '90% Smaller', 100: '100% Regular', 110: '110% Larger', 120: '120% Largest' }, 'Scales text and controls across every screen for your whole business.'],
      ['numStyle', 'KPI & ledger numerals', { default: 'Match heading', mono: 'Monospace', bold: 'Heavy poster' }, 'Styles dollar totals, mileage counters and rates.'],
      ['chartStyle', 'Chart bar & gauge caps', { rounded: 'Rounded', sharp: 'Sharp ledger', pill: 'Full pill' }, null],
    ],
  };

  const layoutBoxes = {
    surfaces: h('div', { class: 'layout-opts' }),
    layout: h('div', { class: 'layout-opts' }),
    type: h('div', { class: 'layout-opts' }),
  };

  function paint() {
    const curPreset = b.presets.find(p => p.id === look.preset) || b.presets[0];
    recipeGrid.replaceChildren(...RECIPES.map(r => {
      const p = b.presets.find(x => x.id === r.look.preset) || b.presets[0];
      const ac = r.look.accent || p.colors.accent[0];
      return h('button', { type: 'button', class: 'recipe-card', 'aria-pressed': String(!customDirty && recipeMatches(r)), onclick: () => applyRecipe(r) },
        h('span', { class: 'rc-sw', 'aria-hidden': 'true' },
          h('i', { style: `background:${p.colors.bg[0]}` }),
          h('i', { style: `background:${r.layout.sidebar === 'midnight' ? '#0b1017' : r.layout.sidebar === 'accent' ? ac : p.colors.ink[0]}` }),
          h('i', { style: `background:${ac}` })),
        h('span', { class: 'rc-meta' }, h('b', {}, r.name), h('small', {}, r.desc)));
    }));
    presetGrid.replaceChildren(...b.presets.map(p => h('button', { type: 'button', class: 'preset', 'aria-pressed': String(p.id === look.preset),
      onclick: () => { look.preset = p.id; refreshLook(); } },
      h('span', { class: 'name' }, p.name),
      h('span', { class: 'dots' }, ['bg', 'ink', 'accent', 'chart1'].map(k => h('span', { style: `background:${p.colors[k][0]}` })), h('span', { class: 'sep' }), ['bg', 'accent'].map(k => h('span', { style: `background:${p.colors[k][1]}` }))))));
    accentRow.replaceChildren(
      h('button', { type: 'button', class: 'swatch-btn own', 'aria-pressed': String(!look.accent),
        onclick: () => { look.accent = null; accentHex.value = ''; refreshLook(); } }, 'Look’s own'),
      ...ACCENTS.map(([c, label]) => h('button', { type: 'button', class: 'swatch-btn', 'aria-label': label, title: label, 'aria-pressed': String(look.accent === c), style: `background:${c}`,
        onclick: () => { look.accent = c; customAccent.value = c; accentHex.value = c; refreshLook(); } })),
      h('label', { class: 'swatch-btn custom', title: 'Custom colour picker' }, customAccent),
      accentHex);
    if (b.chartPalettes) {
      chartGrid.replaceChildren(...b.chartPalettes.map(cp => {
        const cols = cp.colors || curPreset.colors;
        return h('button', { type: 'button', class: 'chart-opt', 'aria-pressed': String(cp.id === (look.chart || 'own')),
          onclick: () => { look.chart = cp.id; refreshLook(); } },
          h('span', { class: 'co-meta' }, h('b', {}, cp.name), h('small', {}, cp.desc)),
          h('span', { class: 'co-bars', 'aria-hidden': 'true' },
            ['positive', 'chart1', 'chart2'].map((k, idx) => h('i', { style: `height:${[22, 14, 18][idx]}px;background:${cols[k][0]}` }))));
      }));
    }
    cornerRow.replaceChildren(...b.corners.map(c => h('button', { type: 'button', 'aria-pressed': String(c === look.corners),
      onclick: () => { look.corners = c; look.radius = CORNERS_PX[c]; theme.radius = look.radius; radRange.value = String(look.radius); radVal.textContent = `${look.radius}px`; refreshLook(customDirty); } }, c[0].toUpperCase() + c.slice(1))));
    radRange.value = String(look.radius);
    radVal.textContent = `${look.radius}px`;
    for (const [tabKey, rows] of Object.entries(STUDIO_LAYOUT_GROUPS)) {
      layoutBoxes[tabKey].replaceChildren(...rows.filter(([k]) => b.layout[k]).map(([k, label, names, hint]) =>
        h('div', { class: 'lo-row' }, h('span', { class: 'lo-label' }, label),
          h('div', { class: 'seg', role: 'group', 'aria-label': label }, b.layout[k].map(v =>
            h('button', { type: 'button', 'aria-pressed': String(String(layout[k] ?? '') === v),
              onclick: () => { layout[k] = v; refreshLook(customDirty); } }, names[v] || v))),
          hint ? h('span', { class: 'hint', style: 'margin:0' }, hint) : null)));
    }
  }

  /* --- Tab 5: Brand, Custom Tokens & JSON --- */
  const logoBox = h('div', { class: 'logo-preview' });
  const showLogo = v => logoBox.replaceChildren(v ? h('img', { src: `/brand-logo?v=${v}`, alt: 'Your logo' }) : h('span', { class: 'muted' }, 'No logo yet'));
  showLogo(b.logo);
  const logoErr = h('p', { class: 'error', role: 'alert' });
  const fileIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: async () => {
    const f = fileIn.files[0]; fileIn.value = '';
    if (!f) return;
    logoErr.textContent = ''; logoBox.replaceChildren(h('span', { class: 'muted' }, 'Saving…'));
    try {
      const imgs = await logoImages(f, theme.colors.bg[0]);
      const r = await post('/api/branding/logo', imgs, 'PUT');
      showLogo(r.logo); removeBtn.hidden = false;
      document.querySelectorAll('img[data-brand-logo]').forEach(i => { i.src = `/brand-logo?v=${r.logo}`; });
    } catch (x) { logoErr.textContent = x.message || 'That picture couldn’t be read.'; showLogo(b.logo); }
  } });
  const removeBtn = h('button', { type: 'button', class: 'quiet', hidden: !b.logo, onclick: async () => {
    await post('/api/branding/logo', {}, 'DELETE'); showLogo(null); removeBtn.hidden = true;
  } }, 'Remove');
  const logoSection = demo
    ? h('p', { class: 'muted', style: 'margin:0' }, 'Your own logo shows in the app, on the sign-in page, on the home-screen icon and at the top of every PDF report. Uploading is off in the demo; try any theme or layout below.')
    : h('div', { class: 'logo-row' }, logoBox,
      h('div', { class: 'stack' },
        h('div', { class: 'row' }, h('button', { type: 'button', class: 'quiet', onclick: () => fileIn.click() }, 'Upload logo'), removeBtn, fileIn),
        h('p', { class: 'muted', style: 'margin:0' }, 'Shows in the app, on the sign-in page, on your phone’s home-screen icon and at the top of every PDF report. Square works best.'),
        logoErr));

  const SWATCH_GROUPS = [
    ['Surfaces', ['bg', 'panel', 'line']],
    ['Brand & text', ['ink', 'muted', 'accent', 'accentInk']],
    ['Money & graphs', ['positive', 'negative', 'chart1', 'chart2', 'chart3', 'chart4']],
  ];
  const swatchPickers = new Map(), swatchHexes = new Map(), swatchCr = new Map();
  const updateSwatchesUi = () => {
    for (const [k, [l, d]] of Object.entries(theme.colors)) {
      if (swatchPickers.has(`${k}:0`)) swatchPickers.get(`${k}:0`).value = l;
      if (swatchPickers.has(`${k}:1`)) swatchPickers.get(`${k}:1`).value = d;
      if (swatchHexes.has(`${k}:0`)) swatchHexes.get(`${k}:0`).value = l;
      if (swatchHexes.has(`${k}:1`)) swatchHexes.get(`${k}:1`).value = d;
      const crEl = swatchCr.get(k);
      if (crEl) {
        const bgK = k === 'accentInk' ? 'accent' : (k === 'positive' || k === 'negative' ? 'panel' : 'bg');
        crEl.textContent = `${crRatio(l, theme.colors[bgK][0])}:1 / ${crRatio(d, theme.colors[bgK][1])}:1`;
      }
    }
  };
  syncSwatches = updateSwatchesUi;
  const swGroups = SWATCH_GROUPS.map(([title, keys]) => h('div', { class: 'sw-group' },
    h('h4', {}, title),
    h('div', { class: 'swatches' }, keys.filter(k => k in b.tokens).map(k => {
      const cells = ['Light', 'Dark'].map((mode, i) => {
        const picker = h('input', {
          type: 'color', value: theme.colors[k][i], 'aria-label': `${b.tokens[k]}, ${mode} mode`, title: `${mode} mode`,
          oninput: e => { theme.colors[k][i] = e.target.value; refreshLook(true); },
        });
        const hx = h('input', {
          type: 'text', class: 'sw-hex', value: theme.colors[k][i], maxlength: 7, 'aria-label': `${b.tokens[k]} ${mode} hex`,
          oninput: e => { const v = e.target.value.trim(); if (/^#[0-9a-f]{6}$/i.test(v)) { theme.colors[k][i] = v.toLowerCase(); picker.value = theme.colors[k][i]; refreshLook(true); } },
        });
        swatchPickers.set(`${k}:${i}`, picker);
        swatchHexes.set(`${k}:${i}`, hx);
        return h('span', { class: 'sw-pair' }, picker, hx);
      });
      const showCr = ['ink', 'muted', 'accent', 'accentInk', 'positive', 'negative'].includes(k);
      const crEl = showCr ? h('small', { class: 'sw-cr', title: 'Light / Dark WCAG contrast ratio' }) : null;
      if (crEl) swatchCr.set(k, crEl);
      return h('div', { class: 'swatch' }, h('div', { class: 'sw-head' }, h('span', {}, b.tokens[k]), crEl), h('div', { class: 'sw-inputs' }, ...cells));
    }))));
  updateSwatchesUi();

  const jsonBox = h('textarea', { rows: 4, class: 'json-box', placeholder: 'Paste exported theme JSON here to import…', 'aria-label': 'Theme JSON' });
  const jsonMsg = h('span', { class: 'muted', style: 'font-size:12.5px' });
  const exportBtn = h('button', { type: 'button', class: 'quiet', onclick: async () => {
    const payload = JSON.stringify({ theme: { ...theme, font: look.font, radius: look.radius }, layout }, null, 2);
    jsonBox.value = payload;
    try { await navigator.clipboard?.writeText(payload); jsonMsg.textContent = 'Copied theme JSON to clipboard.'; } catch { jsonMsg.textContent = 'Shown below — copy to save.'; }
  } }, 'Export Theme JSON');
  const importBtn = h('button', { type: 'button', class: 'quiet', onclick: async () => {
    jsonMsg.textContent = '';
    try {
      const parsed = JSON.parse(jsonBox.value.trim());
      const nextTheme = parsed.theme ? parsed.theme : parsed;
      const nextLayout = parsed.layout || nextTheme.layout || layout;
      await runPreview({ theme: nextTheme, layout: nextLayout });
      Object.assign(layout, theme.layout || {});
      look.font = theme.font;
      look.radius = theme.radius;
      fontSel.value = look.font;
      headSel.value = layout.headFont || '';
      customDirty = true;
      paint();
      jsonMsg.textContent = 'Imported into live preview. Save changes to keep it.';
    } catch (x) { jsonMsg.textContent = x.message || 'Could not read that JSON.'; }
  } }, 'Apply JSON');
  const resetDefaultsBtn = h('button', { type: 'button', class: 'quiet', onclick: () => {
    applyRecipe(RECIPES[0]);
    layout.mode = 'auto';
    layout.navWidth = 'regular';
    layout.navPos = 'left';
    layout.navStyle = 'pill';
    layout.contentWidth = 'normal';
    layout.sidecar = 'top';
    layout.ledgerSplit = 'split';
    layout.motion = 'normal';
    refreshLook(false);
    done.textContent = 'Reset to Cabover defaults in preview.';
  } }, 'Reset to Cabover defaults');

  /* --- 5 Sub-Tabs --- */
  const STUDIO_TABS = [
    ['colors', 'Recipes & Colors'],
    ['surfaces', 'Shape & Surfaces'],
    ['layout', 'Navigation & Layout'],
    ['type', 'Typography & Scale'],
    ['brand', 'Brand & Advanced'],
  ];
  let activeTab = 'colors';
  const shortNameField = field('Short name (home-screen icon)', { name: 'shortName', value: b.shortName, maxlength: 12, placeholder: b.name.slice(0, 12) });
  const panes = {
    colors: h('div', { class: 'studio-pane' },
      h('h3', {}, 'Style recipes'), h('p', { class: 'muted', style: 'margin:0' }, 'One click switches the whole personality — palette, surfaces, fonts and graph styling.'), recipeGrid,
      h('h3', {}, 'Colour preset'), presetGrid,
      h('h3', {}, 'Accent colour'), h('p', { class: 'muted', style: 'margin:0' }, 'Buttons, links and highlights. Cabover automatically keeps text readable and graphs distinct.'), accentRow,
      b.chartPalettes ? [h('h3', {}, 'Graph & money palette'), h('p', { class: 'muted', style: 'margin:0' }, 'Keep Revenue and Cost bars unmistakably distinct across every look.'), chartGrid] : []),
    surfaces: h('div', { class: 'studio-pane', hidden: true },
      h('h3', {}, 'Corners & roundness'),
      h('div', { class: 'rad-row' }, cornerRow, h('div', { class: 'rad-slider' }, h('span', { class: 'muted' }, 'Exact radius'), radRange, radVal)),
      layoutBoxes.surfaces),
    layout: h('div', { class: 'studio-pane', hidden: true }, layoutBoxes.layout),
    type: h('div', { class: 'studio-pane', hidden: true },
      h('div', { class: 'two' }, h('label', {}, 'Body font', fontSel), h('label', {}, 'Headings & hero numbers', headSel)),
      layoutBoxes.type),
    brand: h('div', { class: 'studio-pane', hidden: true },
      h('h3', {}, 'Workspace logo & home-screen name'), logoSection, shortNameField,
      h('h3', {}, 'Every colour token (light & dark)'),
      h('p', { class: 'muted', style: 'margin:0' }, 'Edit any surface, text, or chart colour directly with live WCAG contrast ratios.'),
      ...swGroups,
      h('h3', {}, 'Share or back up theme'),
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, exportBtn, importBtn, resetDefaultsBtn),
      jsonBox, jsonMsg),
  };
  const tabBtns = STUDIO_TABS.map(([id, label]) => h('button', {
    type: 'button', class: 'st-tab', role: 'tab', 'aria-selected': String(id === activeTab), 'data-st': id,
    onclick: () => {
      activeTab = id;
      for (const [k, pane] of Object.entries(panes)) pane.hidden = k !== activeTab;
      for (const btn of tabBtns) btn.setAttribute('aria-selected', String(btn.dataset.st === activeTab));
    },
  }, label));
  const tabBar = h('div', { class: 'studio-tabs', role: 'tablist', 'aria-label': 'Appearance categories' }, ...tabBtns);

  paint();

  const form = h('form', { class: 'studio-form' },
    livePrev,
    warnings,
    tabBar,
    ...Object.values(panes),
    errEl,
    h('div', { class: 'row set-foot' },
      h('button', { type: 'submit' }, demo ? 'Use this look' : 'Save appearance'),
      demo
        ? h('button', { type: 'button', class: 'quiet', onclick: () => {
            studioDraft = null;
            try { sessionStorage.removeItem(DEMO_LOOK); } catch {}
            try { localStorage.removeItem('cabover-mode'); } catch {}
            location.reload();
          } }, 'Back to the demo’s look')
        : h('button', { type: 'button', class: 'quiet', onclick: () => location.reload() }, 'Discard changes'),
      done));

  if (demo) {
    form.addEventListener('submit', e => { e.preventDefault(); keepForVisit(); });
  } else {
    onSubmit(form, async d => {
      const shortName = d.shortName !== undefined ? d.shortName : b.shortName;
      const body = customDirty
        ? { shortName, theme: { ...theme, font: look.font, radius: look.radius }, layout }
        : { shortName, look, layout };
      afterSave(await post('/api/branding', body, 'PUT'));
    });
  }

  return h('section', { class: 'card studio-card' },
    h('h2', {}, 'Appearance Studio'),
    h('p', { class: 'muted' }, 'Customize every surface, colour, typeface, chart palette and layout for everyone in your business.'),
    form);
}

function emailCard(user) {
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const form = h('form', {},
    field('Email for password resets', { name: 'email', type: 'email', value: user.email || '', autocomplete: 'email', maxlength: 200 }),
    h('p', { class: 'error', role: 'alert' }), h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save email'), done));
  onSubmit(form, async d => { await post('/api/me', { email: d.email }, 'PUT'); done.textContent = d.email ? 'Saved.' : 'Removed.'; });
  return h('section', { class: 'card' }, h('h2', {}, 'Your email'), h('p', { class: 'muted' }, 'Used only to send you a link if you forget your password.'), form);
}

/* ---- passkeys (WebAuthn) in the browser ---- */
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function passkeyLogin() {
  const o = await post('/api/passkeys/login-options', {});
  const cred = await navigator.credentials.get({ publicKey: { challenge: unb64u(o.challenge), rpId: o.rpId, userVerification: o.userVerification, timeout: o.timeout, allowCredentials: [] } });
  const r = cred.response;
  return post('/api/passkeys/login', { id: cred.id, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.authenticatorData), signature: b64u(r.signature), userHandle: r.userHandle ? b64u(r.userHandle) : null });
}
async function passkeyAdd(name) {
  const o = await post('/api/passkeys/register-options', {});
  const cred = await navigator.credentials.create({ publicKey: {
    ...o, challenge: unb64u(o.challenge), user: { ...o.user, id: unb64u(o.user.id) },
    excludeCredentials: o.excludeCredentials.map(c => ({ type: 'public-key', id: unb64u(c.id) })),
  } });
  const r = cred.response;
  if (!r.getPublicKey) throw new Error('This browser can’t add passkeys to Cabover. Update it, or try another browser.');
  return post('/api/passkeys/register', { id: cred.id, name, clientDataJSON: b64u(r.clientDataJSON), authenticatorData: b64u(r.getAuthenticatorData()), publicKey: b64u(r.getPublicKey()), alg: r.getPublicKeyAlgorithm() });
}

/** The second step for people with an authenticator app: a 6-digit code, or a recovery code. */
function showCode(s, ticket) {
  const form = h('form', {},
    field('Code from your authenticator app', { name: 'code', required: true, autocomplete: 'one-time-code', inputmode: 'numeric', autofocus: true, maxlength: 12 }),
    h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'Lost your phone? Enter one of your recovery codes instead.'),
    h('p', { class: 'error', role: 'alert' }),
    h('button', { type: 'submit' }, 'Sign in'));
  onSubmit(form, async d => {
    try {
      const r = await post('/api/login/code', { ticket, code: d.code });
      if (r.recoveryLeft !== undefined) alert(`You used a recovery code. ${r.recoveryLeft} left. Make new ones in Settings → Sign-in security.`);
      start();
    } catch (x) { if (/timed out|Too many/.test(x.message)) setTimeout(() => showLogin(s), 2500); throw x; }
  });
  show(h('section', { class: 'card narrow signin' }, h('h1', {}, 'One more step'), h('p', { class: 'muted' }, s.workspace.name), form,
    h('button', { type: 'button', class: 'link', onclick: () => showLogin(s) }, 'Back')));
}

/** Each person's own sign-in security: authenticator codes, recovery codes and passkeys. */
async function securityCard() {
  const card = h('section', { class: 'card' }, h('h2', {}, 'Sign-in security'), h('p', { class: 'muted' }, 'A second step after your password, so a stolen password isn’t enough on its own.'));
  const out = h('div', { 'aria-live': 'polite' });
  const showCodes = codes => out.replaceChildren(h('div', { class: 'linkbox' },
    h('p', { style: 'margin:0' }, h('b', {}, 'Your recovery codes. '), 'Each works once, if you lose your phone. Save them somewhere safe (a password manager, or printed). They won’t be shown again.'),
    h('pre', { class: 'codes' }, codes.join('\n')),
    h('button', { type: 'button', class: 'quiet', onclick: e => { navigator.clipboard?.writeText(codes.join('\n')).then(() => { e.target.textContent = 'Copied'; }); } }, 'Copy codes')));
  async function paint() {
    const s = await api('/api/security');
    const err = h('p', { class: 'error', role: 'alert' });
    const pw = (label, url, then) => {
      const f = h('form', { class: 'row' }, field('Password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }), h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit', class: 'quiet' }, label));
      onSubmit(f, async d => { const r = await post(url, d); then(r); });
      return f;
    };
    const totp = s.twoFactor
      ? [h('p', { style: 'margin:0' }, `✓ On. Signing in asks for a code from your authenticator app. Recovery codes left: ${s.recoveryLeft}.`),
        h('details', {}, h('summary', {}, 'New recovery codes'), pw('Make new codes', '/api/security/recovery', r => showCodes(r.codes))),
        h('details', {}, h('summary', {}, 'Turn off'), pw('Turn off codes', '/api/security/totp/off', () => paint()))]
      : [h('p', { style: 'margin:0' }, 'Add a code from an authenticator app (Google Authenticator, Authy, 1Password, Bitwarden…) to signing in, so a stolen password isn’t enough.'),
        h('button', { type: 'button', onclick: async e => {
          e.target.disabled = true;
          const t = await post('/api/security/totp/start', {});
          const { qrSvg } = await import('/js/ui.mjs');
          const svg = await qrSvg(t.uri, 'QR code for your authenticator app');
          const f = h('form', {}, field('Code shown in the app', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6 }), h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit' }, 'Turn on'));
          onSubmit(f, async dd => { const r = await post('/api/security/totp/confirm', dd); await paint(); showCodes(r.codes); });
          e.target.replaceWith(h('div', { class: 'totp-setup' }, svg,
            h('div', { class: 'stack' }, h('p', { style: 'margin:0' }, 'Scan this with your authenticator app, or on this phone tap ', h('a', { href: t.uri }, 'open in app'), '. Or type this key:'), h('code', { class: 'key' }, t.key.replace(/(.{4})/g, '$1 ').trim()), f)));
        } }, 'Set up an authenticator app')];
    const pks = s.passkeys.map(p => h('div', { class: 'person' }, h('div', { class: 'pwho' }, h('b', {}, p.name), h('span', { class: 'muted' }, `added ${new Date(p.created).toLocaleDateString()}${p.last_used ? ' · last used ' + new Date(p.last_used).toLocaleDateString() : ''}`)),
      h('button', { type: 'button', class: 'quiet small-btn', onclick: async () => { if (confirm(`Remove the passkey “${p.name}”?`)) { await api(`/api/passkeys/${p.id}`, { method: 'DELETE' }); paint(); } } }, 'Remove')));
    const nameIn = h('input', { placeholder: 'Name, e.g. Jerry’s iPhone', maxlength: 40, 'aria-label': 'Passkey name' });
    const passkeySection = !window.PublicKeyCredential ? h('p', { class: 'muted' }, 'This browser doesn’t support passkeys.')
      : !s.secure ? h('p', { class: 'muted' }, 'Passkeys need Cabover to be on a secure (https) address.')
        : h('div', { class: 'row' }, nameIn, h('button', { type: 'button', class: 'quiet', onclick: async () => {
          err.textContent = '';
          try { await passkeyAdd(nameIn.value.trim() || 'Passkey'); paint(); } catch (x) { if (x.name !== 'NotAllowedError') err.textContent = x.message; }
        } }, 'Add a passkey'));
    card.replaceChildren(h('h2', {}, 'Sign-in security'),
      h('h3', { style: 'margin:0' }, 'Authenticator app'), ...totp, out,
      h('h3', { style: 'margin:10px 0 0' }, 'Passkeys'),
      h('p', { class: 'muted', style: 'margin:0' }, 'Sign in with your fingerprint, face or phone PIN instead of a password. No code needed.'),
      ...pks, passkeySection, err);
  }
  await paint();
  return card;
}

function passwordCard() {
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const form = h('form', {},
    field('Current password', { name: 'current', type: 'password', required: true, autocomplete: 'current-password' }),
    field('New password (10 characters or more)', { name: 'next', type: 'password', required: true, minlength: 10, autocomplete: 'new-password' }),
    h('p', { class: 'error', role: 'alert' }),
    h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Change password'),
      h('button', { type: 'button', class: 'quiet', onclick: async () => { await post('/api/logout-others', {}); done.textContent = 'Signed out everywhere else.'; } }, 'Sign out other devices'), done));
  onSubmit(form, async d => { await post('/api/password', d); form.reset(); done.textContent = 'Password changed. Other devices were signed out.'; });
  return h('section', { class: 'card' }, h('h2', {}, 'Your password'), h('p', { class: 'muted' }, 'Ten characters or more. A short sentence is easy to remember and hard to guess.'), form);
}

// Keeps the app on the phone so it opens without signal (see /sw.js).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || /(^|\.)localhost$/.test(location.hostname))) navigator.serviceWorker.register('/sw.js').catch(() => {});

start().catch(e => show(h('section', { class: 'card narrow' },
  h('h1', {}, navigator.onLine === false || e instanceof TypeError ? 'No signal' : 'Couldn’t load Cabover'),
  h('p', { class: 'error' }, navigator.onLine === false || e instanceof TypeError ? 'Cabover needs signal the first time it opens on this device. After that it works offline too.' : e.message),
  h('button', { type: 'button', onclick: () => location.reload() }, 'Try again'))));
