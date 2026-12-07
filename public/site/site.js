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
  $('[data-source]').href = s.sourceUrl;
}

async function signup() {
  const s = await api('/api/site');
  $('[data-terms]').textContent = s.open ? terms(s) : 'Sign-ups aren’t open yet. Check back soon.';
  $('[data-suffix]').textContent = '.' + s.baseDomain;
  const form = $('#signup'), err = form.querySelector('.error'), help = $('#slugHelp');
  const slug = form.elements.slug, biz = form.elements.businessName;
  if (!s.open) form.querySelector('button').disabled = true;
  if (new URLSearchParams(location.search).has('canceled')) err.textContent = 'Payment was canceled, so nothing was charged. You can try again.';

  let touched = false, timer;
  const suggest = v => v.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');
  biz.addEventListener('input', () => { if (!touched) { slug.value = suggest(biz.value); check(); } });
  slug.addEventListener('input', () => { touched = true; slug.value = slug.value.toLowerCase(); check(); });
  function check() {
    clearTimeout(timer);
    if (!slug.value) { help.className = 'hint'; help.textContent = 'Lowercase letters, numbers and dashes.'; return; }
    timer = setTimeout(async () => {
      const r = await api('/api/signup/check?slug=' + encodeURIComponent(slug.value)).catch(() => null);
      if (!r) return;
      help.className = 'hint ' + (r.available ? 'good' : 'bad');
      help.textContent = r.available ? `${slug.value}.${s.baseDomain} is available.` : r.problem;
    }, 250);
  }
  form.addEventListener('submit', async e => {
    e.preventDefault();
    err.textContent = '';
    if (!form.checkValidity()) { err.textContent = 'Fill in every field. The address can use lowercase letters, numbers and dashes.'; return; }
    const btn = form.querySelector('button'); btn.disabled = true;
    try { location.href = (await api('/api/signup', Object.fromEntries(new FormData(form)))).url; }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
}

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
  if (s.state === 'waiting') return show(h('h1', {}, 'Still setting things up'), h('p', { class: 'muted' }, 'Your payment went through, but your workspace isn’t ready yet. We’ll email you a link to finish as soon as it is.'));
  if (s.state === 'claimed') return show(h('h1', {}, 'You’re already set up'), h('p', {}, h('a', { href: s.url }, 'Sign in at ' + s.url.replace(/^https?:\/\//, ''))));
  if (s.state === 'expired') return show(h('h1', {}, 'This link has expired'), h('p', { class: 'muted' }, 'Contact support and we’ll send a new one.'));

  const field = (label, attrs) => h('label', {}, label, h('input', attrs));
  const err = h('p', { class: 'error', role: 'alert' });
  const form = h('form', {},
    field('Your name', { name: 'displayName', autocomplete: 'name', maxlength: 60 }),
    field('Username', { name: 'username', required: true, autocomplete: 'username', pattern: '[a-z0-9][a-z0-9._\\-]{1,39}', title: 'Lowercase letters, numbers, dots, dashes or underscores' }),
    field('Password (10 characters or more)', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password' }),
    err, h('button', { type: 'submit' }, 'Finish and sign in'));
  form.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    const btn = form.querySelector('button'); btn.disabled = true;
    try { location.href = (await api('/api/signup/claim', { ...key, ...Object.fromEntries(new FormData(form)) })).url; }
    catch (x) { err.textContent = x.message; btn.disabled = false; }
  });
  show(h('h1', {}, 'Your workspace is ready'),
    h('p', { class: 'muted' }, `${s.businessName} is set up at `, h('strong', {}, s.url.replace(/^https?:\/\//, '')), '. Choose how you’ll sign in.'),
    form);
}

const pages = { home, signup, welcome };
(pages[document.body.dataset.page] || (async () => {}))().catch(e => console.error(e));
