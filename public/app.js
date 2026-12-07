'use strict';
// Cabover's first screens: first-time setup, sign-in, and the workspace home with branding.
// The ledger itself moves in next (see ROADMAP.md). Built with DOM calls only: no innerHTML.

const $main = document.getElementById('main');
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
  document.title = s.workspace.name;
  if (location.pathname === '/reset') return showReset(s);
  if (s.setupNeeded) return showSetup(s);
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
  $main.replaceChildren(h('section', { class: 'card narrow' },
    h('h1', {}, 'Set up Cabover'), h('p', { class: 'muted' }, where), form));
}

function showLogin(s) {
  $who.hidden = true;
  const form = h('form', {},
    field('Username', { name: 'username', required: true, autocomplete: 'username', autofocus: true }),
    field('Password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
    h('p', { class: 'error', role: 'alert' }),
    h('button', { type: 'submit' }, 'Sign in'));
  onSubmit(form, async d => { await post('/api/login', d); start(); });
  const forgot = h('button', { type: 'button', class: 'link', onclick: () => showForgot(s) }, 'Forgot your password?');
  $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, s.workspace.name), h('p', { class: 'muted' }, 'Sign in to continue.'), form, forgot));
}

function showForgot(s) {
  const back = h('button', { type: 'button', class: 'link', onclick: () => showLogin(s) }, 'Back to sign in');
  if (!s.resetByEmail) {
    return $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Forgot your password?'),
      h('p', {}, 'Ask the owner of this workspace to help, or if you run Cabover yourself, print a reset link with:'),
      h('p', {}, h('code', {}, 'node src/cli.js reset-link default YOUR-USERNAME')), back));
  }
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const form = h('form', {},
    field('Username or email', { name: 'who', required: true, autocomplete: 'username', autofocus: true }),
    h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit' }, 'Email me a reset link'), done);
  onSubmit(form, async d => { done.textContent = (await post('/api/password/forgot', d)).message; });
  $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Forgot your password?'),
    h('p', { class: 'muted' }, 'We’ll email a link to choose a new one.'), form, back));
}

function showReset(s) {
  const token = new URLSearchParams(location.search).get('t') || '';
  history.replaceState(null, '', '/reset'); // keep the token out of the address bar and history
  const form = h('form', {},
    field('New password (10 characters or more)', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password', autofocus: true }),
    h('p', { class: 'error', role: 'alert' }), h('button', { type: 'submit' }, 'Set new password'));
  onSubmit(form, async d => {
    await post('/api/password/reset', { token, password: d.password });
    history.replaceState(null, '', '/');
    $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Password changed'),
      h('p', { class: 'muted' }, 'Every device was signed out. Sign in with your new password.'),
      h('button', { type: 'button', onclick: () => start() }, 'Sign in')));
  });
  $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Choose a new password'), h('p', { class: 'muted' }, s.workspace.name), form));
}

async function showHome(s) {
  $who.hidden = false;
  $who.replaceChildren(h('span', {}, `${s.user.displayName} · ${s.user.role}`),
    h('button', { class: 'quiet', type: 'button', onclick: async () => { await post('/api/logout', {}); start(); } }, 'Sign out'));
  const cards = [h('section', { class: 'card' },
    h('h1', {}, s.workspace.name),
    s.workspace.status !== 'active' ? h('p', { class: 'error' }, 'This workspace is read-only right now. You can still view and export everything.') : null,
    h('p', { class: 'muted' }, 'Your workspace is set up. Fuel, trips, expenses, receipts and reports move in next.'),
    h('div', { class: 'stripes', 'aria-hidden': 'true' }))];
  if (s.billing && s.user.role === 'owner') {
    const err = h('p', { class: 'error', role: 'alert' });
    cards.push(h('section', { class: 'card' }, h('h2', {}, 'Billing'),
      h('p', { class: 'muted' }, 'Change your card, see invoices or cancel on Stripe’s secure page.'),
      h('button', { type: 'button', onclick: async e => {
        e.target.disabled = true;
        try { location.href = (await post('/api/billing/portal', {})).url; } catch (x) { err.textContent = x.message; e.target.disabled = false; }
      } }, 'Manage billing'), err));
  }
  if (['admin', 'owner'].includes(s.user.role)) cards.push(await brandingCard());
  cards.push(emailCard(s.user), passwordCard());
  $main.replaceChildren(...cards);
}

async function brandingCard() {
  const b = await api('/api/branding');
  const theme = structuredClone(b.theme);
  const root = document.documentElement;
  const kebab = k => k.replace(/[A-Z]/g, m => '-' + m.toLowerCase());
  const preview = () => {
    for (const [k, [l, d]] of Object.entries(theme.colors)) root.style.setProperty('--c-' + kebab(k), `light-dark(${l},${d})`);
    root.style.setProperty('--radius', theme.radius + 'px');
  };
  const warnings = h('div', { 'aria-live': 'polite' });
  const showWarnings = list => warnings.replaceChildren(...list.map(w =>
    h('p', { class: 'warn' }, `Hard to read in ${w.mode} mode: ${b.tokens[w.text]} on ${b.tokens[w.background]} (contrast ${w.ratio}, needs ${w.needed}).`)));
  showWarnings(b.warnings);

  const swatches = h('div', { class: 'swatches' }, Object.entries(b.tokens).map(([k, label]) =>
    h('div', { class: 'swatch' }, h('span', {}, label),
      ['light', 'dark'].map((mode, i) => h('input', {
        type: 'color', value: theme.colors[k][i], 'aria-label': `${label}, ${mode} mode`, title: `${mode} mode`,
        oninput: e => { theme.colors[k][i] = e.target.value; preview(); },
      })))));
  const fontSel = h('select', { name: 'font', onchange: e => { theme.font = e.target.value; } },
    b.fonts.map(f => h('option', { value: f, selected: f === theme.font }, f[0].toUpperCase() + f.slice(1))));
  const radius = h('input', { type: 'range', min: 0, max: 24, value: theme.radius, oninput: e => { theme.radius = +e.target.value; preview(); } });
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const form = h('form', {},
    field('Business name', { name: 'name', value: b.name, maxlength: 60, required: true }),
    h('div', { class: 'row' }, h('label', {}, 'Font', fontSel), h('label', {}, 'Corner roundness', radius)),
    h('p', { class: 'muted' }, 'Colours: the left box is light mode, the right box dark mode.'),
    swatches, warnings,
    h('p', { class: 'error', role: 'alert' }),
    h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save branding'),
      h('button', { type: 'button', class: 'quiet', onclick: () => location.reload() }, 'Discard changes'), done));
  onSubmit(form, async d => {
    const r = await post('/api/branding', { name: d.name, theme }, 'PUT');
    showWarnings(r.warnings); done.textContent = 'Saved.'; document.title = r.name;
    root.removeAttribute('style');
    document.querySelector('link[href^="/theme.css"]').href = '/theme.css?' + Date.now();
  });
  return h('section', { class: 'card' }, h('h2', {}, 'Branding'), form);
}

function emailCard(user) {
  const done = h('p', { class: 'ok', 'aria-live': 'polite' });
  const form = h('form', {},
    field('Email for password resets', { name: 'email', type: 'email', value: user.email || '', autocomplete: 'email', maxlength: 200 }),
    h('p', { class: 'error', role: 'alert' }), h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save email'), done));
  onSubmit(form, async d => { await post('/api/me', { email: d.email }, 'PUT'); done.textContent = d.email ? 'Saved.' : 'Removed.'; });
  return h('section', { class: 'card' }, h('h2', {}, 'Your email'), h('p', { class: 'muted' }, 'Used only to send you a link if you forget your password.'), form);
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
  return h('section', { class: 'card' }, h('h2', {}, 'Your password'), form);
}

start().catch(e => $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Couldn’t load Cabover'), h('p', { class: 'error' }, e.message))));
