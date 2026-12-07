'use strict';
// cabover.cc pages: fills in price and terms, checks the address as you type, and runs the welcome step.
const $ = s => document.querySelector(s);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
async function api(url, data) {
  const r = await fetch(url, data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {});
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || 'Something went wrong. Please try again.'), { status: r.status });
  return body;
}
const terms = s => s.trialDays ? `${s.trialDays} days free, then ${s.price}. Cancel any time before the trial ends and you won’t be charged.` : `${s.price}. Cancel any time.`;

async function home() {
  const s = await api('/api/site');
  $('[data-price]').textContent = terms(s);
}

async function signup() {
  const s = await api('/api/site');
  $('[data-terms]').textContent = s.open ? terms(s) : 'Sign-ups aren’t open yet. Check back soon.';
  const form = $('#signup'), err = form.querySelector('.error');
  if (!s.open) form.querySelector('button').disabled = true;
  if (new URLSearchParams(location.search).has('canceled')) err.textContent = 'Payment was canceled, so nothing was charged. You can try again.';
  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.textContent = '';
    if (!form.checkValidity()) { err.textContent = 'Fill in your business name and email.'; return; }
    const btn = form.querySelector('button'); btn.disabled = true;
    try { location.href = (await api('/api/signup', Object.fromEntries(new FormData(form)))).url; }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
}

/** Live "is this address free?" check under an address field. */
function addressField(baseDomain, initial) {
  const input = h('input', { name: 'slug', required: true, maxlength: 32, autocomplete: 'off', spellcheck: 'false', value: initial, pattern: '[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?', 'aria-describedby': 'slugHelp' });
  const help = h('span', { id: 'slugHelp', class: 'hint', 'aria-live': 'polite' }, 'Lowercase letters, numbers and dashes.');
  let timer;
  const check = () => {
    clearTimeout(timer);
    if (!input.value) { help.className = 'hint'; help.textContent = 'Lowercase letters, numbers and dashes.'; return; }
    timer = setTimeout(async () => {
      const r = await api('/api/signup/check?slug=' + encodeURIComponent(input.value)).catch(() => null);
      if (!r) return;
      help.className = 'hint ' + (r.available ? 'good' : 'bad');
      help.textContent = r.available ? `${input.value}.${baseDomain} is available.` : r.problem;
    }, 250);
  };
  input.addEventListener('input', () => { input.value = input.value.toLowerCase().replace(/[^a-z0-9-]/g, ''); check(); });
  if (initial) check();
  return h('label', {}, 'Your workspace address', h('span', { class: 'address' }, input, h('span', { class: 'suffix' }, '.' + baseDomain)), help);
}
const suggestSlug = v => v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

async function welcome() {
  const q = new URLSearchParams(location.search);
  const key = q.get('session_id') ? { session_id: q.get('session_id') } : { claim: q.get('claim') || '' };
  const box = $('#welcome');
  const show = (...kids) => box.replaceChildren(...kids);
  const stop = Date.now() + 120e3;
  let s;
  for (;;) {
    try { s = await api('/api/signup/status?' + new URLSearchParams(key)); }
    catch (x) { return show(h('h1', {}, 'We couldn’t find that sign-up'), h('p', { class: 'error' }, x.message)); }
    if (s.state !== 'waiting' || Date.now() > stop) break;
    await new Promise(r => setTimeout(r, 2000));
  }
  if (s.state === 'waiting') return show(h('h1', {}, 'Still confirming your payment'), h('p', { class: 'muted' }, 'This is taking longer than usual. We’ll email you a link to finish setting up as soon as Stripe confirms it.'));
  if (s.state === 'claimed') return show(h('h1', {}, 'You’re already set up'), h('p', {}, h('a', { href: s.url }, 'Sign in at ' + s.url.replace(/^https?:\/\//, ''))));
  if (s.state === 'expired') return show(h('h1', {}, 'This link has expired'), h('p', { class: 'muted' }, 'Contact support and we’ll send a new one.'));

  const field = (label, attrs) => h('label', {}, label, h('input', attrs));
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', {},
    addressField(s.baseDomain, suggestSlug(s.businessName || '')),
    field('Your name', { name: 'displayName', autocomplete: 'name', maxlength: 60 }),
    field('Username', { name: 'username', required: true, autocomplete: 'username', pattern: '[a-z0-9][a-z0-9._\\-]{1,39}', title: 'Lowercase letters, numbers, dots, dashes or underscores' }),
    field('Password (10 characters or more)', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password' }),
    err, h('button', { type: 'submit' }, 'Create my workspace'));
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    const btn = form.querySelector('button'); btn.disabled = true;
    let r;
    try { r = await api('/api/signup/claim', { ...key, ...Object.fromEntries(new FormData(form)) }); }
    catch (x) { err.textContent = x.message; btn.disabled = false; return; }
    // A new address needs its security certificate before the browser will open it: usually under a minute.
    if (r.waitForCert) {
      const note = h('p', { class: 'muted', role: 'status' }, 'Your workspace is made. Getting its secure address ready, usually under a minute…');
      const go = h('a', { href: r.url, class: 'button' }, 'Open my workspace now');
      form.replaceWith(h('div', { class: 'readying' }, h('div', { class: 'spinner', 'aria-hidden': 'true' }), note));
      const started = Date.now();
      for (;;) {
        await new Promise(res => setTimeout(res, 2500));
        try { if ((await api(`/api/signup/ready?slug=${encodeURIComponent(r.slug)}`)).ready) break; } catch {}
        if (Date.now() - started > 120e3) { note.textContent = 'This is taking longer than usual. Try opening it now; if your browser warns about security, wait a minute and reload.'; note.after(go); return; }
      }
      note.textContent = 'Ready. Taking you there…';
    }
    location.href = r.url;
  });
  show(h('h1', {}, 'Payment received. Let’s set you up.'),
    h('p', { class: 'muted' }, `Pick the web address for ${s.businessName} and how you’ll sign in. You can change the business name later; the address stays.`),
    form);
}

const pages = { home, signup, welcome };
(pages[document.body.dataset.page] || (async () => {}))().catch(e => console.error(e));
