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
  show(h('section', { class: 'card narrow' },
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
    return show(h('section', { class: 'card narrow' }, h('h1', {}, 'Forgot your password?'),
      h('p', {}, 'Ask the owner of this workspace to help, or if you run Cabover yourself, print a reset link with:'),
      h('p', {}, h('code', {}, 'node src/cli.js reset-link default YOUR-USERNAME')), back));
  }
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const form = h('form', {},
    field('Username or email', { name: 'who', required: true, autocomplete: 'username', autofocus: true }),
    h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit' }, 'Email me a reset link'), done);
  onSubmit(form, async d => { done.textContent = (await post('/api/password/forgot', d)).message; });
  show(h('section', { class: 'card narrow' }, h('h1', {}, 'Forgot your password?'),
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
    show(h('section', { class: 'card narrow' }, h('h1', {}, welcome ? 'You’re all set' : 'Password changed'),
      h('p', { class: 'muted' }, welcome ? 'Sign in with your username and the password you just chose.' : 'Every device was signed out. Sign in with your new password.'),
      h('button', { type: 'button', onclick: () => start() }, 'Sign in')));
  });
  show(h('section', { class: 'card narrow' }, h('h1', {}, welcome ? `Welcome to ${s.workspace.name}` : 'Choose a new password'),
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
  let theme = structuredClone(b.theme);
  const look = { preset: 'cabover', accent: null, corners: 'soft', ...(b.theme.look || {}), font: b.theme.font };
  const layout = { ...b.theme.layout };
  const root = document.documentElement;
  const kebab = k => k.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
  let css = null;
  // Shows the look on the page as you choose: the server's stylesheet for it, plus any colours edited by hand.
  const preview = () => {
    if (css) liveTheme(css);
    for (const [k, [l, d]] of Object.entries(theme.colors)) root.style.setProperty('--c-' + kebab(k), `light-dark(${l},${d})`);
  };
  const keepForVisit = () => {
    const colours = Object.entries(theme.colors).map(([k, [l, d]]) => `--c-${kebab(k)}:light-dark(${l},${d});`).join('');
    try { sessionStorage.setItem(DEMO_LOOK, JSON.stringify({ css: (css || '') + `:root{${colours}}` })); } catch {}
    preview(); done.textContent = 'Applied for this visit. In your own Cabover, Save keeps it for everyone in your business.';
  };
  const warnings = h('div', { 'aria-live': 'polite' });
  const showWarnings = list => warnings.replaceChildren(...list.map(w =>
    h('p', { class: 'warn' }, `Hard to read in ${w.mode} mode: ${b.tokens[w.text]} on ${b.tokens[w.background]} (contrast ${w.ratio}, needs ${w.needed}).`)));
  showWarnings(b.warnings);
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const afterSave = r => {
    showWarnings(r.warnings); done.textContent = 'Saved.';
    root.removeAttribute('style'); liveTheme(null);
    document.querySelector('link[href^="/theme.css"]').href = '/theme.css?' + Date.now();
  };

  /* --- logo --- */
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
  const logoSection = demo ? h('p', { class: 'muted', style: 'margin:0' }, 'Your own logo shows in the app, on the sign-in page, on the home-screen icon and at the top of every PDF report. Uploading is off in the demo; try a look and colours below.') : h('div', { class: 'logo-row' }, logoBox,
    h('div', { class: 'stack' },
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'quiet', onclick: () => fileIn.click() }, 'Upload logo'), removeBtn, fileIn),
      h('p', { class: 'muted', style: 'margin:0' }, 'Shows in the app, on the sign-in page, on your phone’s home-screen icon and at the top of every PDF report. Square works best.'),
      logoErr));

  /* --- the look: ready-made, accent, corners, font --- */
  let timer;
  const refreshLook = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try { const r = await post('/api/branding/preview', { look, layout }); theme = r.theme; css = r.css; root.removeAttribute('style'); preview(); showWarnings(r.warnings); } catch {}
    }, 120);
    paint();
  };
  const presetGrid = h('div', { class: 'preset-grid' });
  const accentRow = h('div', { class: 'accent-row' });
  const cornerRow = h('div', { class: 'seg' });
  const ACCENTS = [['#b84a14', 'Orange'], ['#1f5fa8', 'Blue'], ['#b3261e', 'Red'], ['#2e6b45', 'Green'], ['#7a3a8c', 'Purple'], ['#8a6a00', 'Gold'], ['#2b2b2b', 'Black']];
  const customAccent = h('input', { type: 'color', 'aria-label': 'Any colour', title: 'Any colour', value: look.accent || '#b84a14', oninput: e => { look.accent = e.target.value; refreshLook(); } });
  function paint() {
    presetGrid.replaceChildren(...b.presets.map(p => h('button', { type: 'button', class: 'preset', 'aria-pressed': String(p.id === look.preset), onclick: () => { look.preset = p.id; refreshLook(); } },
      h('span', { class: 'name' }, p.name),
      h('span', { class: 'dots' }, ['bg', 'ink', 'accent', 'chart2'].map(k => h('span', { style: `background:${p.colors[k][0]}` })), h('span', { class: 'sep' }), ['bg', 'accent'].map(k => h('span', { style: `background:${p.colors[k][1]}` }))))));
    accentRow.replaceChildren(
      h('button', { type: 'button', class: 'swatch-btn own', 'aria-pressed': String(!look.accent), onclick: () => { look.accent = null; refreshLook(); } }, 'Look’s own'),
      ...ACCENTS.map(([c, label]) => h('button', { type: 'button', class: 'swatch-btn', 'aria-label': label, title: label, 'aria-pressed': String(look.accent === c), style: `background:${c}`, onclick: () => { look.accent = c; customAccent.value = c; refreshLook(); } })),
      h('label', { class: 'swatch-btn custom', title: 'Any colour' }, customAccent));
    cornerRow.replaceChildren(...b.corners.map(c => h('button', { type: 'button', 'aria-pressed': String(c === look.corners), onclick: () => { look.corners = c; refreshLook(); } }, c[0].toUpperCase() + c.slice(1))));
  }
  paint();
  const fontSel = h('select', { name: 'font', onchange: e => { look.font = e.target.value; refreshLook(); } },
    b.fonts.map(f => h('option', { value: f.id, selected: f.id === look.font }, f.label)));
  const headSel = h('select', { name: 'headFont', onchange: e => { layout.headFont = e.target.value || null; refreshLook(); } },
    h('option', { value: '' }, 'Same as text'), b.fonts.map(f => h('option', { value: f.id, selected: f.id === layout.headFont }, f.label)));

  /* --- layout: spacing, text size, sidebar, headline cards, starting mode --- */
  const LAYOUT_LABELS = {
    density: ['Spacing', { compact: 'Compact', regular: 'Regular', roomy: 'Roomy' }, 'Compact fits more on the screen; roomy is easier to tap.'],
    scale: ['Text size', { 90: 'Smaller', 100: 'Regular', 110: 'Larger', 120: 'Largest' }, 'Makes everything bigger or smaller, for everyone in your business.'],
    sidebar: ['Sidebar (computers)', { dark: 'Dark', light: 'Light', accent: 'Accent colour' }, null],
    cards: ['Headline cards', { dark: 'Dark', accent: 'Accent colour', light: 'Light' }, 'The big figures at the top of Home, Fuel, Expenses and entry screens.'],
    mode: ['Starts in', { auto: 'Match the device', light: 'Light', dark: 'Dark' }, 'Each person can still switch light or dark on their own device.'],
  };
  const layoutBox = h('div', { class: 'layout-opts' });
  const paintLayout = () => layoutBox.replaceChildren(...Object.entries(LAYOUT_LABELS).map(([k, [label, names, hint]]) =>
    h('div', { class: 'lo-row' }, h('span', { class: 'lo-label' }, label),
      h('div', { class: 'seg', role: 'group', 'aria-label': label }, b.layout[k].map(v => h('button', { type: 'button', 'aria-pressed': String(String(layout[k]) === v),
        onclick: () => { layout[k] = v; paintLayout(); refreshLook(); } }, names[v] || v))),
      hint ? h('span', { class: 'hint', style: 'margin:0' }, hint) : null)));
  paintLayout();

  const form = h('form', {},
    h('div', { class: 'row' },
      field('Short name (home-screen icon)', { name: 'shortName', value: b.shortName, maxlength: 12, placeholder: b.name.slice(0, 12) })),
    h('h3', {}, 'Look'), presetGrid,
    h('h3', {}, 'Accent colour'), h('p', { class: 'muted', style: 'margin:0' }, 'Buttons, links and highlights. Cabover adjusts it so text stays readable in light and dark mode.'), accentRow,
    h('div', { class: 'row' }, h('label', {}, 'Corners', cornerRow)),
    h('div', { class: 'two' }, h('label', {}, 'Text font', fontSel), h('label', {}, 'Headings and big figures', headSel)),
    h('h3', {}, 'Layout'), layoutBox,
    warnings,
    h('p', { class: 'error', role: 'alert' }),
    h('div', { class: 'row set-foot' }, h('button', { type: 'submit' }, demo ? 'Use this look' : 'Save branding'),
      demo ? h('button', { type: 'button', class: 'quiet', onclick: () => { try { sessionStorage.removeItem(DEMO_LOOK); } catch {} location.reload(); } }, 'Back to the demo’s look')
        : h('button', { type: 'button', class: 'quiet', onclick: () => location.reload() }, 'Discard changes'), done));
  if (demo) form.addEventListener('submit', e => { e.preventDefault(); keepForVisit(); });
  else onSubmit(form, async d => afterSave(await post('/api/branding', { shortName: d.shortName, look, layout }, 'PUT')));

  /* --- Advanced: every colour by hand --- */
  const adv = h('details', { class: 'advanced' }, h('summary', {}, 'Advanced: every colour'));
  adv.addEventListener('toggle', () => {
    if (!adv.open || adv.querySelector('form')) return;
    const swatches = h('div', { class: 'swatches' }, Object.entries(b.tokens).map(([k, label]) =>
      h('div', { class: 'swatch' }, h('span', {}, label),
        ['light', 'dark'].map((mode, i) => h('input', {
          type: 'color', value: theme.colors[k][i], 'aria-label': `${label}, ${mode} mode`, title: `${mode} mode`,
          oninput: e => { theme.colors[k][i] = e.target.value; preview(); },
        })))));
    const f2 = h('form', {}, h('p', { class: 'muted' }, 'Left box: light mode. Right box: dark mode. Starts from the look above.'), swatches,
      h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit' }, 'Save these colours'));
    if (demo) f2.addEventListener('submit', e => { e.preventDefault(); keepForVisit(); });
    else onSubmit(f2, async () => {
      const { look: _drop, ...custom } = theme;
      afterSave(await post('/api/branding', { theme: { ...custom, font: look.font }, layout }, 'PUT'));
    });
    adv.append(f2);
  });

  return h('section', { class: 'card' }, h('h2', {}, 'Look and layout'), h('p', { class: 'muted' }, 'How Cabover looks for everyone in your business, and on your reports.'), logoSection, form, adv);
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
  show(h('section', { class: 'card narrow' }, h('h1', {}, 'One more step'), h('p', { class: 'muted' }, s.workspace.name), form,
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
          const { default: qrcode } = await import('/vendor/qrcode/qrcode.mjs');
          const q = qrcode(0, 'M'); q.addData(t.uri); q.make();
          const n = q.getModuleCount(), NS = 'http://www.w3.org/2000/svg';
          const svg = document.createElementNS(NS, 'svg'); svg.setAttribute('viewBox', `-4 -4 ${n + 8} ${n + 8}`); svg.setAttribute('class', 'qr'); svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', 'QR code for your authenticator app');
          const bg = document.createElementNS(NS, 'rect'); bg.setAttribute('x', -4); bg.setAttribute('y', -4); bg.setAttribute('width', n + 8); bg.setAttribute('height', n + 8); bg.setAttribute('fill', '#fff'); svg.append(bg);
          let d = '';
          for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (q.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`;
          const path = document.createElementNS(NS, 'path'); path.setAttribute('d', d); path.setAttribute('fill', '#000'); svg.append(path);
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
