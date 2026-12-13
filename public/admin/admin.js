// Cabover admin dashboard (hosted service). Shows health, workspaces, sign-ups and problems, with one-click fixes.
import { h, toast, qrSvg } from '/js/ui.mjs';
import { api, post } from '/js/api.mjs';

const $main = document.getElementById('main'), $who = document.getElementById('who');
const ago = t => { if (!t) return '—'; const s = (Date.now() - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
const bytes = n => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const dur = ms => { const h2 = Math.floor(ms / 3600e3); return h2 >= 48 ? `${Math.floor(h2 / 24)} days` : h2 ? `${h2} h` : `${Math.round(ms / 60e3)} min`; };
const field = (label, attrs) => h('label', {}, label, h('input', attrs));

function form(fields, submit, onsubmit) {
  const err = h('p', { class: 'error', role: 'alert' });
  const f = h('form', {}, fields, err, h('button', { type: 'submit' }, submit));
  f.addEventListener('submit', async e => {
    e.preventDefault(); err.textContent = '';
    const b = f.querySelector('button[type=submit]'); b.disabled = true;
    try { await onsubmit(Object.fromEntries(new FormData(f))); } catch (x) { err.textContent = x.message; } finally { b.disabled = false; }
  });
  return f;
}

async function start() {
  const s = await api('/api/session');
  if (s.setupNeeded) return setup();
  if (!s.operator) return login();
  $who.replaceChildren(h('span', {}, s.operator.username),
    h('button', { type: 'button', onclick: async () => { await post('/api/logout'); start(); } }, 'Sign out'));
  return dashboard();
}

function setup() {
  $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Create the admin account'),
    h('p', { class: 'muted' }, 'On the server, run node src/cli.js admin-setup to print a setup code. You’ll also need an authenticator app on your phone.'),
    form([field('Setup code', { name: 'code', required: true, autocomplete: 'off' }), field('Username', { name: 'username', required: true, autocomplete: 'username' }),
      field('Password (10 characters or more)', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password' })], 'Next', async d => {
      const r = await post('/api/setup/start', d);
      const qr = await qrSvg(r.uri, 'QR code for your authenticator app');
      $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Add Cabover to your authenticator app'),
        h('div', { class: 'totp-setup' }, qr,
          h('div', { class: 'stack' },
            h('p', { style: 'margin:0' }, 'Scan this with your authenticator app (Google Authenticator, Authy, 1Password, Bitwarden…). On a phone with the app, you can tap ', h('a', { href: r.uri }, 'add to authenticator'), ' instead.'),
            h('p', { class: 'muted', style: 'margin:0' }, 'Can’t scan? Choose to enter a key in the app, and type this one (time-based):'),
            h('div', { class: 'key' }, r.key))),
        form([field('Enter the 6-digit code it shows', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '\\d{6}' })], 'Finish', async d2 => {
          await post('/api/setup/finish', { token: r.token, code: d2.code }); start();
        })));
    })));
}

function login() {
  $who.replaceChildren(); document.getElementById('stamp').replaceChildren();
  $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Cabover admin'),
    form([field('Username', { name: 'username', required: true, autocomplete: 'username', autofocus: true }),
      field('Password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }),
      field('Code from your authenticator app', { name: 'code', required: true, inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '\\d{6}' })], 'Sign in', async d => { await post('/api/login', d); start(); })));
}

async function act(body, btn) {
  if (btn) btn.disabled = true;
  try {
    const r = await post('/api/action', body);
    toast(r.message || 'Done.');
    if (r.link) prompt('Setup link (also emailed). Copy it if you want to send it yourself:', r.link);
  } catch (x) { toast(x.message); }
  finally { if (btn) btn.disabled = false; }
  dashboard();
}

let timer;
const cap = s => s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : s;
const TROUBLE = ['past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired'];
const tone = st => (['active', 'trialing', 'free'].includes(st) ? 'ok' : st === 'past_due' ? 'warn' : st ? 'bad' : '');
const shortTime = t => { const d = new Date(t); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };

async function dashboard() {
  clearTimeout(timer);
  let d;
  try { d = await api('/api/overview'); } catch (x) { if (x.status === 401) return login(); $main.replaceChildren(h('p', { class: 'error' }, x.message)); return; }
  const H = d.health;
  document.getElementById('stamp').replaceChildren(`Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`,
    h('button', { type: 'button', onclick: () => dashboard() }, 'Refresh'));

  /* the business: customers only, not the demo */
  const custs = d.workspaces.filter(w => w.slug !== 'demo');
  const by = st => custs.filter(w => w.billing?.status === st).length;
  const trouble = custs.filter(w => TROUBLE.includes(w.billing?.status)).length;
  // Free workspaces aren't sign-ups: they're left out of every sign-up figure and list (they show in the Free workspace box).
  const paidSignups = d.signups.filter(s => s.source !== 'free'), freeWaiting = d.signups.filter(s => s.source === 'free' && s.state === 'ready');
  const unfinished = paidSignups.filter(s => s.state === 'ready').length;
  const stat = (k, v, sub, cls) => h('div', { class: cls || '' }, h('span', {}, k), h('b', {}, String(v)), sub ? h('small', {}, sub) : null);
  const business = h('section', { class: 'sec' }, h('h2', {}, 'The business'),
    h('div', { class: 'box strip' },
      stat('Paying', by('active'), `${custs.length} workspace${custs.length === 1 ? '' : 's'} in all`),
      stat('In free trial', by('trialing'), ''),
      stat('Payment trouble', trouble, trouble ? 'past due or canceled' : 'none', trouble ? 'bad' : ''),
      stat('Sign-ups', paidSignups.filter(x => x.state === 'claimed').length, `finished · ${paidSignups.filter(x => x.state === 'claimed' && Date.now() - x.created < 30 * 864e5).length} in the last 30 days`),
      unfinished ? stat('Paid, not set up', unfinished, 'waiting on the customer', 'bad') : null,
      stat('Card scans', d.cards.scansRecent, `last ${d.cards.days} days · ${d.cards.trials} signed up, ${d.cards.paying} paying`)));

  /* needs attention */
  const fixBtn = p => (p.fix ? h('button', { type: 'button', class: 'small-btn', onclick: e => act(p.fix, e.currentTarget) }, p.fix.label) : null);
  const attention = h('section', { class: 'sec' },
    h('h2', {}, 'Needs attention', d.problems.length ? h('small', {}, `${d.problems.length} item${d.problems.length === 1 ? '' : 's'}`) : null),
    d.problems.length ? h('div', { class: 'probs' }, d.problems.map(p => h('div', { class: `box prob ${p.level}` }, h('div', {}, h('b', {}, p.title), p.detail ? h('small', {}, p.detail) : null), fixBtn(p))))
      : h('div', { class: 'box allclear' }, h('span', { class: 'lamp ok' }), 'All clear. Nothing needs you right now.'));

  /* customers */
  const statusSel = w => h('select', { class: 'small', 'aria-label': `Status of ${w.slug}`, onchange: e => {
    if (e.target.value === 'closed' && !confirm(`Close ${w.slug}? Its address stops working and its route is removed. Data is kept.`)) { e.target.value = w.status; return; }
    act({ action: 'set-status', slug: w.slug, status: e.target.value });
  } }, [['active', 'Active'], ['readonly', 'Read-only'], ['closed', 'Closed']].map(([v, l]) => h('option', { value: v, selected: v === w.status }, l)));
  const base = location.hostname.replace(/^admin\./, '');
  const rows = d.workspaces.map(w => {
    const closed = w.status === 'closed';
    // Removing for good: only for closed workspaces; asks for the address to be typed back, right in the row.
    const acts = h('div', { class: 'acts' });
    const showActs = () => acts.replaceChildren(...[
      closed ? null : h('button', { type: 'button', class: 'textbtn', onclick: e => act({ action: 'proxy-sync', slug: w.slug }, e.currentTarget) }, 'Re-route'),
      closed || w.slug === 'demo' ? null : h('button', { type: 'button', class: 'textbtn', onclick: e => { if (confirm(`Email the owner of ${w.slug} a password reset link?`)) act({ action: 'owner-reset', slug: w.slug }, e.currentTarget); } }, 'Reset owner'),
      closed && w.slug !== 'demo' ? h('button', { type: 'button', class: 'textbtn danger-text', onclick: askRemove }, 'Remove…') : null].filter(Boolean));
    const askRemove = () => {
      const typed = h('input', { class: 'small', placeholder: w.slug, 'aria-label': `Type ${w.slug} to confirm`, autocomplete: 'off', spellcheck: 'false' });
      const go = h('button', { type: 'button', class: 'dangerbtn', disabled: true, onclick: e => act({ action: 'remove-workspace', slug: w.slug, confirm: typed.value }, e.currentTarget) }, 'Remove for good');
      typed.addEventListener('input', () => { go.disabled = typed.value.trim().toLowerCase() !== w.slug; });
      acts.replaceChildren(h('div', { class: 'rm-ask' },
        h('p', {}, h('b', {}, `Remove ${w.name}?`), ` Its records, receipts, sign-ins and address are deleted from this server. Backups keep a copy until they age out. This can’t be undone. Type `, h('code', {}, w.slug), ' to confirm.'),
        h('div', { class: 'row' }, typed, go, h('button', { type: 'button', class: 'textbtn', onclick: showActs }, 'Cancel'))));
      typed.focus();
    };
    showActs();
    const tr = h('tr', { 'data-q': `${w.slug} ${w.name} ${w.billing?.email || ''}`.toLowerCase(), class: closed ? 'is-closed' : '' },
      h('td', { class: 'wrap c-name' }, h('a', { href: `https://${w.slug}.${base}`, target: '_blank', rel: 'noopener' }, w.name), w.slug === 'demo' ? [' ', h('span', { class: 'chip' }, 'demo')] : null,
        h('small', {}, [`${w.slug}.${base}`, w.billing?.email].filter(Boolean).join(' · '))),
      h('td', { class: 'c-bill', 'data-label': 'Billing' }, w.billing ? h('span', { class: 'state' }, h('span', { class: `lamp ${tone(w.billing.status)}` }), cap(w.billing.status || 'unknown')) : h('span', { class: 'muted' }, '—')),
      h('td', { class: 'c-status' }, statusSel(w)),
      h('td', { class: 'c-break', 'aria-hidden': 'true' }),
      h('td', { class: 'num c-meta', 'data-label': 'Users' }, w.users ?? '—'),
      h('td', { class: 'num c-meta', 'data-label': 'Data' }, bytes(w.size)),
      h('td', { class: 'c-meta', 'data-label': 'Changed' }, ago(w.lastChange)),
      h('td', { class: 'c-meta', 'data-label': 'Route' }, closed ? h('span', { class: 'muted' }, 'Off (closed)') : w.routed === true || (w.routed == null && w.proxy?.ok) ? h('span', { class: 'state' }, h('span', { class: 'lamp ok' }), 'Routed')
        : w.routed === false || (w.proxy && !w.proxy.ok) ? h('span', { class: 'state' }, h('span', { class: 'lamp bad' }), 'Missing') : h('span', { class: 'muted' }, closed ? 'Off (closed)' : '—')),
      h('td', { class: 'c-acts' }, acts));
    return tr;
  });
  const filter = h('input', { type: 'search', class: 'filter', placeholder: 'Find a customer', 'aria-label': 'Find a customer', oninput: e => {
    const q = e.target.value.trim().toLowerCase();
    for (const r of rows) r.hidden = q && !r.dataset.q.includes(q);
  } });
  const customers = h('section', { class: 'sec' },
    h('div', { class: 'tablehead' }, h('h2', {}, 'Customers', h('small', {}, `${d.workspaces.length} workspace${d.workspaces.length === 1 ? '' : 's'}`)), d.workspaces.length > 6 ? filter : null),
    h('div', { class: 'box custbox' }, h('table', { class: 'grid cust' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Business'), h('th', {}, 'Billing'), h('th', {}, 'Status'), h('th', { class: 'num' }, 'Users'), h('th', { class: 'num' }, 'Data'), h('th', {}, 'Last change'), h('th', {}, 'Route'), h('th', {}, h('span', { class: 'visually-hidden' }, 'Actions')))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 8, class: 'muted' }, 'No workspaces yet.'))))));

  const stateOf = s => (s.state === 'ready' ? ['warn', 'Paid, not set up yet'] : ['ok', `Set up · ${s.slug}`]);
  const done = paidSignups.filter(x => x.state === 'claimed').length;
  const signups = h('section', { class: 'sec' }, h('h2', {}, 'Sign-ups', h('small', {}, `${done} finished · paid but unfinished ones at the top · unpaid checkouts aren’t counted`)),
    h('div', { class: 'box custbox' }, h('table', { class: 'grid su' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Business'), h('th', {}, 'Started'), h('th', {}, 'State'), h('th', {}, h('span', { class: 'visually-hidden' }, 'Actions')))),
      h('tbody', {}, paidSignups.length ? [...paidSignups].sort((a, b) => (a.state === 'ready') === (b.state === 'ready') ? b.created - a.created : a.state === 'ready' ? -1 : 1).slice(0, 40).map(s => {
        const [t, label] = stateOf(s);
        return h('tr', {},
          h('td', { class: 'wrap' }, h('b', {}, s.business), s.source === 'card' ? [' ', h('span', { class: 'chip' }, 'from card')] : null, h('small', {}, s.email)),
          h('td', { class: 'su-meta', 'data-label': 'Started' }, ago(s.created)),
          h('td', { class: 'su-meta' }, h('span', { class: 'state' }, h('span', { class: `lamp ${t}` }), label)),
          h('td', { class: 'su-acts' }, h('div', { class: 'acts' }, s.state === 'ready' ? h('button', { type: 'button', class: 'textbtn', onclick: e => act({ action: 'resend-setup', id: s.id }, e.currentTarget) }, 'Email a new setup link') : null)));
      }) : h('tr', {}, h('td', { colspan: 4, class: 'muted' }, 'No sign-ups yet.'))))));

  /* the rail: systems */
  const diskPct = H.disk ? Math.round(H.disk.free / H.disk.total * 100) : null;
  const caddy = H.proxy.caddy;
  const sys = (name, t, state, detail, extra) => h('div', { class: 'sys' }, h('span', { class: `lamp ${t}` }), h('b', {}, name, h('em', {}, state)), detail ? h('small', {}, detail) : null, extra || null);
  const bk = H.backup;
  const systems = h('section', { class: 'sec' }, h('h2', {}, 'Systems'),
    h('div', { class: 'box systems' },
      sys('Email', H.email.configured ? (H.email.lastError ? 'bad' : 'ok') : 'warn', H.email.configured ? (H.email.lastError ? 'Failing' : 'Working') : 'Not set up', H.email.lastError ? `Last failure ${ago(H.email.lastError.ts)}` : H.email.configured ? '' : 'Emails go to the log'),
      sys('Stripe', H.stripe.configured ? 'ok' : 'warn', H.stripe.configured ? 'Connected' : 'Not set up', H.stripe.lastEvent ? `Last event ${ago(H.stripe.lastEvent)}` : 'No events yet'),
      sys('HTTPS (Caddy)', caddy ? (caddy.ok ? 'ok' : 'bad') : 'warn', caddy ? (caddy.ok ? 'Answering' : 'Not answering') : (H.proxy.enabled ? 'Hook set up' : 'Not set up'), caddy?.ok ? `${caddy.routes} customer address${caddy.routes === 1 ? '' : 'es'} routed` : caddy?.error || ''),
      bk ? (bk.destinations.length ? sys('Backups', bk.last && !bk.last.ok ? 'bad' : bk.lastOk ? 'ok' : 'warn', bk.lastOk ? ago(bk.lastOk.at) : 'None yet', `To ${bk.destinations.join(' + ')}${bk.lastOk ? ` · ${bk.lastOk.files} receipts` : ''}`)
        : sys('Backups', 'bad', 'Off', 'No offsite place set')) : null,
      sys('Disk', diskPct == null ? '' : diskPct < 10 ? 'bad' : diskPct < 25 ? 'warn' : 'ok', diskPct == null ? '—' : `${diskPct}% free`, H.disk ? `${bytes(H.disk.free)} of ${bytes(H.disk.total)} free · customer data ${bytes(H.dataSize)}` : '',
        H.disk ? h('span', { class: 'meter', role: 'img', 'aria-label': `${100 - diskPct}% of the disk used` }, h('span', { class: 'fill ' + (diskPct < 10 ? 'm-bad' : diskPct < 25 ? 'm-warn' : ''), style: `width:${100 - diskPct}%` })) : null),
      sys('Server', 'ok', `Up ${dur(H.uptime)}`, `Cabover ${H.version} · Node ${H.node.replace(/^v/, '')} · ${bytes(H.memory)} memory · load ${H.load.toFixed(2)} on ${H.cpus} CPU${H.cpus === 1 ? '' : 's'}`)));

  const testTo = h('input', { type: 'email', placeholder: 'you@example.com', 'aria-label': 'Send a test email to' });
  const freeName = h('input', { placeholder: 'Business name', 'aria-label': 'Business name', maxlength: 60 });
  const freeEmail = h('input', { type: 'email', placeholder: 'Their email', 'aria-label': 'Their email' });
  const freeBox = h('section', { class: 'sec' }, h('h2', {}, 'Free workspace'),
    h('div', { class: 'box tools' },
      h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'For a friend, a tester or a partner. No card and never billed. They get an email link to choose their address, username and password.'),
      h('div', { class: 'freebox' }, h('div', { class: 'free-row' }, freeName, freeEmail,
      h('button', { type: 'button', onclick: e => {
        if (!freeName.value.trim() || !freeEmail.value.trim()) return toast('Enter the business name and their email.');
        if (confirm(`Give ${freeName.value.trim()} (${freeEmail.value.trim()}) a free Cabover workspace?`)) act({ action: 'free-instance', businessName: freeName.value, email: freeEmail.value }, e.currentTarget);
      } }, 'Send a free workspace'))),
      freeWaiting.length ? h('div', { class: 'free-wait' }, h('b', { style: 'font-size:13px' }, 'Sent, not set up yet'), freeWaiting.map(s => h('div', { class: 'free-w' },
        h('span', {}, h('b', {}, s.business), h('small', {}, `${s.email} · sent ${ago(s.created)}`)),
        h('button', { type: 'button', class: 'textbtn', onclick: e => act({ action: 'resend-setup', id: s.id }, e.currentTarget) }, 'Email a new link')))) : null));
  const tools = h('section', { class: 'sec' }, h('h2', {}, 'Tools'),
    h('div', { class: 'box tools' },
      h('div', { class: 'row' }, testTo, h('button', { type: 'button', onclick: e => act({ action: 'test-email', to: testTo.value }, e.currentTarget) }, 'Send test email')),
      H.backup?.destinations.length ? h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'backup-now' }, e.currentTarget) }, 'Back up now') : null,
      h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'proxy-sync-all' }, e.currentTarget) }, 'Re-add every customer address to Caddy'),
      h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'prune-signups' }, e.currentTarget) }, 'Clear unpaid checkouts older than 30 days'),
      h('button', { type: 'button', class: 'danger', onclick: e => { if (confirm('Restart Cabover now? Everyone is disconnected for a few seconds.')) act({ action: 'restart' }, e.currentTarget); } }, 'Restart Cabover')));

  const events = h('section', { class: 'sec' }, h('h2', {}, 'Recent events'),
    h('div', { class: 'box log' }, d.log.length ? d.log.map(l => h('div', { class: l.level },
      h('span', { class: `lamp ${l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : ''}`, title: l.level }),
      h('time', { datetime: new Date(l.ts).toISOString(), title: new Date(l.ts).toLocaleString() }, shortTime(l.ts)), h('span', {}, l.msg))) : h('div', {}, h('span'), h('span'), h('span', { class: 'muted' }, 'Nothing logged yet.'))));

  const settings = settingsSection(H);
  $main.replaceChildren(h('div', { class: 'col' }, attention, feedbackSection(), business, downloadsSection(d.downloads), moneySection(), customers, signups, settings, restoreSection()), h('aside', { class: 'col rail', 'aria-label': 'Systems and tools' }, systems, updatesSection(), freeBox, tools, events));
  timer = setTimeout(() => { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') dashboard(); }, 60e3);
}

start().catch(e => $main.replaceChildren(h('p', { class: 'error' }, e.message)));


/* ---------- server settings: Stripe, email, backups ---------- */
/** Saves through the action API. When Cabover restarts to apply it, waits for it to come back and reloads. */
async function saveSetting(body, btn, out) {
  if (btn) btn.disabled = true;
  if (out) out.textContent = body.action === 'stripe-connect' ? 'Setting up Stripe…' : 'Saving…';
  try {
    const r = await post('/api/action', body);
    if (out) out.replaceChildren(r.message, ...(r.details?.length ? [h('ul', {}, r.details.map(x => h('li', {}, x.replace(/^✓\s*/, ''))))] : []));
    toast(r.message);
    if (r.restarting) {
      await new Promise(res => setTimeout(res, 4000));
      for (let i = 0; i < 20; i++) { try { await api('/api/session'); location.reload(); return; } catch { await new Promise(res => setTimeout(res, 1500)); } }
    } else dashboard();
  } catch (x) { if (out) out.textContent = x.message; toast(x.message); }
  finally { if (btn) btn.disabled = false; }
}
const srcNote = f => (f?.source === 'dashboard' ? 'set here' : f?.source === 'file' ? 'from the settings file' : '');
const inp = (name, value, attrs = {}) => h('input', { name, value: value ?? '', ...attrs });
const lbl = (text, el, note) => h('label', { class: 'fld' }, h('span', {}, text), el, note ? h('small', {}, note) : null);

function settingsSection(H) {
  const S = H.settings; if (!S) return null;
  const F = S.fields;
  const panel = (title, lamp, state, ...body) => h('div', { class: 'box setp' },
    h('div', { class: 'setp-head' }, h('h3', {}, title), h('span', { class: 'state' }, h('span', { class: `lamp ${lamp}` }), state)), ...body);

  /* Stripe */
  const sOut = h('div', { class: 'setp-out', 'aria-live': 'polite' });
  // A text box masked with CSS, not a password box: browsers fill password boxes with the saved admin password.
  const key = inp('secretKey', '', { type: 'text', class: 'masked', placeholder: S.stripe ? 'Paste a new key to reconnect' : 'sk_live_… or sk_test_…', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true' });
  const stripeP = panel('Stripe', S.stripe ? (S.stripe.mode === 'live' ? 'ok' : 'warn') : 'warn', S.stripe ? (S.stripe.mode === 'live' ? 'Live payments' : 'Test mode') : 'Not connected',
    S.stripe ? h('dl', { class: 'setp-dl' },
      h('dt', {}, 'Key'), h('dd', {}, S.stripe.key, h('small', {}, srcNote(F.STRIPE_SECRET_KEY))),
      h('dt', {}, 'Price'), h('dd', {}, S.stripe.priceId || '—'),
      h('dt', {}, 'Webhook'), h('dd', {}, S.stripe.webhook ? `${S.publicUrl}/api/stripe/webhook` : 'not set'),
      h('dt', {}, 'Last event'), h('dd', {}, H.stripe.lastEvent ? ago(H.stripe.lastEvent) : 'none yet')) : h('p', { class: 'muted small' }, 'Paste your Stripe secret key. Cabover makes the product, the $15/month price, the customer portal and the webhook, and saves what it needs. Safe to run again.'),
    h('form', { class: 'setp-form', onsubmit: e => { e.preventDefault(); if (!key.value.trim()) return toast('Paste the secret key first.');
      if (/_live_/.test(key.value) && !confirm('Connect the LIVE Stripe account? New sign-ups will pay real money.')) return;
      saveSetting({ action: 'stripe-connect', secretKey: key.value.trim() }, e.submitter, sOut); } },
      lbl('Secret key', key, 'from Stripe → Developers → API keys'),
      h('div', { class: 'row' }, h('button', { type: 'submit' }, S.stripe ? 'Reconnect' : 'Connect Stripe'),
        S.stripe ? h('button', { type: 'button', class: 'quietbtn', onclick: e => { if (confirm('Disconnect Stripe? Sign-ups close until it’s connected again.')) saveSetting({ action: 'stripe-disconnect' }, e.currentTarget, sOut); } }, 'Disconnect') : null)),
    h('p', { class: 'muted small' }, 'In Stripe’s own dashboard, also turn on Settings → Billing → Subscriptions and emails: trial reminders, failed-payment emails and receipts.'),
    sOut);

  /* Email */
  const m = S.smtp || {};
  const eOut = h('div', { class: 'setp-out', 'aria-live': 'polite' });
  const emailForm = h('form', { class: 'setp-form', onsubmit: e => { e.preventDefault(); saveSetting({ action: 'settings-email', ...Object.fromEntries(new FormData(e.target)) }, e.submitter, eOut); } },
    h('div', { class: 'two' }, lbl('Mail server', inp('host', m.host, { placeholder: 'mail.spacemail.com', required: true })),
      lbl('Port', inp('port', m.port || '465', { inputmode: 'numeric', style: 'max-width:90px' }))),
    lbl('Security', h('select', { name: 'security' }, h('option', { value: 'ssl', selected: m.security !== 'starttls' }, 'SSL (port 465)'), h('option', { value: 'starttls', selected: m.security === 'starttls' }, 'STARTTLS (port 587)'))),
    lbl('Username', inp('user', m.user, { placeholder: 'notice@cabover.cc', autocomplete: 'off', required: true })),
    lbl('Password', inp('pass', '', { type: 'text', class: 'masked', placeholder: m.hasPassword ? 'Saved (leave blank to keep)' : '', autocomplete: 'off', spellcheck: 'false', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true' })),
    lbl('Send as', inp('from', F.MAIL_FROM?.value, { placeholder: 'Cabover <notice@cabover.cc>', required: true })),
    h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save email'),
      F.SMTP_URL?.source === 'dashboard' ? h('button', { type: 'button', class: 'quietbtn', onclick: e => saveSetting({ action: 'settings-reset', group: 'email' }, e.currentTarget, eOut) }, 'Use the settings file') : null));
  const emailP = panel('Email', H.email.configured ? (H.email.lastError ? 'bad' : 'ok') : 'warn', H.email.configured ? (H.email.lastError ? 'Failing' : 'Working') : 'Not set up',
    H.email.configured ? h('p', { class: 'muted small' }, `${m.user || ''} via ${m.host || '?'} · ${srcNote(F.SMTP_URL)}`) : null, emailForm, eOut);

  /* Backups */
  const bk = H.backup || {};
  const bOut = h('div', { class: 'setp-out', 'aria-live': 'polite' });
  const localOn = h('input', { type: 'checkbox', name: 'local', checked: F.BACKUP_LOCAL?.set ? /^(1|on|yes|true)$/i.test(F.BACKUP_LOCAL.value) : !!bk.local });
  const s3Open = !!F.BACKUP_S3_BUCKET?.set;
  const backupForm = h('form', { class: 'setp-form', onsubmit: e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    saveSetting({ action: 'settings-backup', ...d, local: localOn.checked }, e.submitter, bOut);
  } },
    h('label', { class: 'switch-row' }, h('span', {}, h('b', {}, 'Keep backups on this server'), h('small', {}, 'To download from here. They go with the server if it’s lost, so download one now and then or add a bucket too.')), localOn),
    h('div', { class: 'two' }, lbl('Back up every', inp('everyHours', F.BACKUP_EVERY_HOURS?.value || '24', { inputmode: 'numeric' }), 'hours (0: only when you press Back up now)'),
      lbl('Keep on this server', inp('keepLocal', F.BACKUP_KEEP_LOCAL?.value || '7', { inputmode: 'numeric' }), 'newest backups')),
    h('details', { class: 'setp-more', open: s3Open }, h('summary', {}, s3Open ? 'Bucket (on)' : 'Add a bucket offsite'),
      h('p', { class: 'muted small' }, 'Any S3-compatible storage: Backblaze B2, Cloudflare R2, Wasabi, AWS. Everything is encrypted before it leaves.'),
      lbl('Endpoint', inp('s3Endpoint', F.BACKUP_S3_ENDPOINT?.value, { placeholder: 'https://s3.us-west-004.backblazeb2.com' })),
      h('div', { class: 'two' }, lbl('Bucket', inp('s3Bucket', F.BACKUP_S3_BUCKET?.value)), lbl('Region', inp('s3Region', F.BACKUP_S3_REGION?.value || 'us-east-1'))),
      lbl('Access key ID', inp('s3AccessKey', F.BACKUP_S3_ACCESS_KEY?.value, { autocomplete: 'off' })),
      lbl('Secret access key', inp('s3SecretKey', '', { type: 'text', class: 'masked', placeholder: F.BACKUP_S3_SECRET_KEY?.set ? 'Saved (leave blank to keep)' : '', autocomplete: 'off', spellcheck: 'false', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true' })),
      lbl('Keep in the bucket', inp('keepRemote', F.BACKUP_KEEP_REMOTE?.value || '30', { inputmode: 'numeric' }), 'newest backups'),
      s3Open ? h('button', { type: 'button', class: 'quietbtn', onclick: e => saveSetting({ action: 'settings-backup', s3Off: true, local: localOn.checked }, e.currentTarget, bOut) }, 'Stop using the bucket') : null),
    h('details', { class: 'setp-more', open: !!F.BACKUP_TO_DIR?.set }, h('summary', {}, 'A mounted folder'),
      lbl('Folder', inp('toDir', F.BACKUP_TO_DIR?.value, { placeholder: '/mnt/nas/cabover' }), 'a share from another machine, not on this disk')),
    h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save backups')));
  const snaps = bk.localSnapshots || [];
  const backupP = panel('Backups', !bk.destinations?.length ? 'bad' : bk.offsite ? (bk.last && !bk.last.ok ? 'bad' : 'ok') : 'warn',
    !bk.destinations?.length ? 'Off' : bk.destinations.join(' + '),
    bk.passphrase ? null : h('p', { class: 'muted small' }, 'Backups are encrypted with a key from the master key. Keep the master key in your password manager: restoring needs it.'),
    snaps.length ? h('div', { class: 'snaps' }, h('b', {}, 'On this server'), snaps.map((x, i) => h('div', { class: 'snap' },
      h('span', {}, new Date(x.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), h('small', {}, bytes(x.size) + ' + receipts')),
      h('a', { class: 'button small-btn' + (i ? ' quietlink' : ''), href: `/api/backup/download?name=${encodeURIComponent(x.name)}`, download: '' }, 'Download')))) : null,
    bk.destinations?.length ? h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'backup-now' }, e.currentTarget) }, 'Back up now') : null,
    backupForm, bOut);

  return h('section', { class: 'sec' }, h('h2', {}, 'Settings', h('small', {}, S.pendingRestart ? 'saved changes wait for a restart' : 'saved encrypted; they win over the settings file')),
    h('div', { class: 'setwrap' }, h('div', { class: 'setgrid' }, stripeP, emailP, backupP)));
}

/* ---------- money: what customers paid, Stripe's fees, running costs and profit ---------- */
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = k => `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
let costDraft = null; // running costs being edited survive a dashboard refresh until saved
function moneySection(fresh = false) {
  const sec = h('section', { class: 'sec money' }, h('h2', {}, 'Money'), h('div', { class: 'box', style: 'padding:14px 16px' }, h('span', { class: 'muted' }, 'Adding up payments and fees…')));
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  api(`/api/money?tz=${encodeURIComponent(tz)}${fresh ? '&fresh=1' : ''}`).then(m => sec.replaceWith(moneyView(m))).catch(x => sec.replaceChildren(h('h2', {}, 'Money'), h('div', { class: 'box', style: 'padding:14px 16px' }, h('p', { class: 'error' }, x.message))));
  return sec;
}
function moneyView(m) {
  const S = m.stripe;
  const sign = v => h('b', { class: v < 0 ? 'bad' : '' }, usd0.format(v));
  const cell = (k, v, sub) => h('div', {}, h('span', {}, k), sign(v), sub ? h('small', {}, sub) : null);
  const feePct = m.year.paid ? ` (${(m.year.fees / m.year.paid * 100).toFixed(1)}%)` : '';
  const refreshBtn = S.connected ? h('button', { type: 'button', class: 'textbtn', onclick: e => { e.currentTarget.disabled = true; e.currentTarget.closest('.money').replaceWith(moneySection(true)); } }, 'Refresh from Stripe') : null;
  const head = h('h2', {}, 'Money', h('small', {}, S.connected ? (S.error ? 'Stripe didn’t answer' : S.fetched ? `from Stripe, ${ago(S.fetched)}` : 'from Stripe') : 'running costs only'), refreshBtn);
  const notes = [
    !S.connected ? h('p', { class: 'muted small' }, 'Connect Stripe under Settings to see what customers paid and Stripe’s fees. Running costs below still count.') : null,
    S.error ? h('p', { class: 'error small' }, `Couldn’t read Stripe: ${S.error}. Showing what was read last.`) : null,
    S.otherCurrencies.length ? h('p', { class: 'muted small' }, `Payments in ${S.otherCurrencies.join(', ').toUpperCase()} aren’t included; these figures are US dollars.`) : null,
  ].filter(Boolean);
  const t = m.typical;
  const strip = h('div', { class: 'box strip money-strip' },
    cell('This month so far', m.thisMonth.profit, `paid ${usd0.format(m.thisMonth.paid)} · fees ${usd0.format(m.thisMonth.fees)} · running ${usd0.format(m.thisMonth.costs)}`),
    cell(`Last month (${MONTHS[+m.lastMonth.month.slice(5) - 1]})`, m.lastMonth.profit, `paid ${usd0.format(m.lastMonth.paid)} · fees ${usd0.format(m.lastMonth.fees)}`),
    cell('Last 12 months', m.year.profit, `paid ${usd0.format(m.year.paid)} · fees ${usd0.format(m.year.fees)}${feePct} · running ${usd0.format(m.year.costs)}`),
    t ? cell('A typical month now', t.profit, `${t.paying} paying × ${usd0.format(t.price)}, less ${t.feeRateFromStripe ? 'fees at your Stripe rate' : 'usual Stripe fees'} and running costs`) : null);
  const row = r => h('tr', {}, h('td', {}, monthName(r.month)), ...[r.paid, r.refunds, -r.fees, r.net, -r.costs].map(v => h('td', { class: 'num' }, v ? usd.format(v) : '—')),
    h('td', { class: 'num' }, h('b', { class: r.profit < 0 ? 'bad' : '' }, usd.format(r.profit))));
  const table = h('details', { class: 'box money-months' }, h('summary', {}, 'Month by month'),
    h('div', { class: 'scroll' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, ['Month', 'Paid', 'Refunds', 'Stripe fees', 'Landed', 'Running costs', 'Profit'].map((x, i) => h('th', { class: i ? 'num' : '' }, x)))),
      h('tbody', {}, m.months.map(row)))),
    h('p', { class: 'muted small', style: 'margin:8px 16px 12px' }, 'Paid is what customers paid; Landed is what reached you after refunds and every Stripe fee (card processing and Billing). Profit is Landed less running costs.'));
  return h('section', { class: 'sec money' }, head, ...notes, strip, table, costsEditor(m));
}
function costsEditor(m) {
  const list = costDraft || m.costs.map(c => ({ ...c }));
  const box = h('div', { class: 'box costs' });
  const total = () => list.reduce((a, c) => a + (+c.amount || 0) / (c.every === 'year' ? 12 : 1), 0);
  const paint = () => {
    const rows = list.map((c, i) => h('div', { class: 'cost-row' },
      h('input', { value: c.name, placeholder: i ? 'What it is' : 'Server (OVHcloud VPS)', maxlength: 60, 'aria-label': 'What it is', oninput: e => { c.name = e.target.value; costDraft = list; } }),
      h('label', { class: 'cost-amt' }, '$', h('input', { type: 'number', step: '0.01', min: '0', inputmode: 'decimal', value: c.amount ?? '', placeholder: '0.00', 'aria-label': `Amount for ${c.name || 'this cost'}`, oninput: e => { c.amount = e.target.value; costDraft = list; sum.textContent = sumText(); } })),
      h('select', { 'aria-label': 'How often', onchange: e => { c.every = e.target.value; costDraft = list; sum.textContent = sumText(); } }, [['month', 'a month'], ['year', 'a year']].map(([v, l]) => h('option', { value: v, selected: c.every === v }, l))),
      h('button', { type: 'button', class: 'textbtn', 'aria-label': `Remove ${c.name || 'this cost'}`, onclick: () => { list.splice(i, 1); costDraft = list; paint(); } }, '✕')));
    const sumText = () => `Comes to ${usd.format(total())} a month, ${usd0.format(total() * 12)} a year.`;
    const sum = h('p', { class: 'cost-sum' }, sumText());
    box.replaceChildren(
      h('div', { class: 'costs-head' }, h('h3', {}, 'Running costs'), h('small', {}, 'Server, domain, email, anything you pay to run Cabover. Yearly ones are spread over twelve months.')),
      ...rows,
      h('div', { class: 'row' },
        h('button', { type: 'button', class: 'quietbtn', onclick: () => { list.push({ name: '', amount: '', every: 'month' }); costDraft = list; paint(); box.querySelector('.cost-row:last-of-type input')?.focus(); } }, '+ Add a cost'),
        h('button', { type: 'button', onclick: e => {
          const items = list.filter(c => String(c.name).trim() || c.amount !== '').map(c => ({ name: c.name, amount: +c.amount || 0, every: c.every }));
          const btn = e.currentTarget; btn.disabled = true;
          post('/api/action', { action: 'costs-save', items }).then(r => { costDraft = null; toast(r.message); dashboard(); })
            .catch(x => { toast(x.message); btn.disabled = false; }); // a mistake keeps what was typed
        } }, 'Save running costs')),
      sum);
  };
  if (!list.length) list.push({ name: '', amount: '', every: 'month' });
  paint();
  return box;
}

/* ---------- updates: what's running, what's newer on GitHub, and a button that asks the server to update ---------- */
let updating = null; // while an update runs: { since, startedBefore }
function updatesSection(fresh = false) {
  const sec = h('section', { class: 'sec updates' }, h('h2', {}, 'Updates'), h('div', { class: 'box upd' }, h('span', { class: 'muted small' }, 'Checking…')));
  api('/api/update' + (fresh ? '?fresh=1' : '')).then(u => { sec.replaceWith(updatesView(u)); if (updating) watchUpdate(); }).catch(() => sec.querySelector('.upd').replaceChildren(h('span', { class: 'muted small' }, 'Couldn’t check for updates.')));
  return sec;
}
function updatesView(u) {
  const box = h('div', { class: 'box upd' });
  const when = iso => (iso ? new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');
  const st = u.status, last = st && st.state !== 'running' ? st : null;
  const busy = updating || u.pending || (st?.state === 'running' && Date.now() / 1000 - st.started < 900);
  const parts = [];
  parts.push(h('div', { class: 'upd-now' }, h('span', { class: 'muted' }, 'Running'),
    h('b', {}, u.running ? `${u.running.commit}` : `Cabover ${u.version}`), u.running ? h('small', {}, `${when(u.running.date)} · ${u.running.title}`) : null));
  if (!u.helper) parts.push(h('p', { class: 'small' }, 'To update from here, run ', h('code', {}, 'sudo cabover update'), ' once on the server. After that, this button does it for you.'));
  else if (busy) parts.push(h('p', { class: 'upd-busy' }, h('span', { class: 'spin', 'aria-hidden': 'true' }), 'Updating. Cabover restarts on its own; this page reconnects by itself.'));
  else {
    const n = u.newer;
    if (n && n.behind) parts.push(h('p', { class: 'small', style: 'margin:0' }, h('b', {}, `${n.behind} newer change${n.behind === 1 ? '' : 's'} on GitHub`)),
      h('ul', { class: 'upd-list' }, n.changes.slice(0, 5).map(c => h('li', {}, c.title))), n.behind > 5 ? h('small', { class: 'muted' }, `and ${n.behind - 5} more`) : null);
    else if (n) parts.push(h('p', { class: 'small', style: 'margin:0' }, h('span', { class: 'lamp ok' }), ' Up to date with GitHub.'));
    else if (u.checkError) parts.push(h('p', { class: 'small muted', style: 'margin:0' }, `Couldn’t ask GitHub what’s new (${u.checkError}).`));
    parts.push(h('div', { class: 'row' },
      h('button', { type: 'button', class: n && !n.behind ? 'quietbtn' : '', onclick: e => {
        if (!confirm('Update Cabover now? It pulls the newest code, rebuilds and restarts: about a minute, with roughly 10 seconds when customers can’t reach it.')) return;
        const btn = e.currentTarget; btn.disabled = true;
        post('/api/action', { action: 'update-now' }).then(r => { toast(r.message); updating = { since: Date.now(), startedBefore: u.started }; btn.closest('.updates').replaceWith(updatesSection()); })
          .catch(x => { toast(x.message); btn.disabled = false; });
      } }, n && !n.behind ? 'Update anyway' : 'Update Cabover'),
      h('button', { type: 'button', class: 'textbtn', onclick: e => e.currentTarget.closest('.updates').replaceWith(updatesSection(true)) }, 'Check again')));
  }
  if (last && !busy) parts.push(h('details', { class: 'upd-last' }, h('summary', {}, h('span', { class: `lamp ${last.state === 'done' ? 'ok' : 'bad'}` }), ` Last update ${last.state === 'done' ? 'worked' : 'failed'}, ${ago(last.finished * 1000)}`),
    u.log ? h('pre', {}, u.log) : h('p', { class: 'small muted' }, 'No log.')));
  box.replaceChildren(...parts);
  return h('section', { class: 'sec updates' }, h('h2', {}, 'Updates'), box);
}
/** After the button: wait out the restart, then show how it went. */
function watchUpdate() {
  if (watchUpdate.t) return;
  const tick = async () => {
    let u = null;
    try { u = await api('/api/update'); } catch {}
    const back = u && u.started !== updating.startedBefore, over = u && u.status && u.status.state !== 'running' && u.status.finished * 1000 >= updating.since - 5000;
    if (u && (over || (back && !u.pending && u.status?.state !== 'running'))) {
      clearInterval(watchUpdate.t); watchUpdate.t = null; updating = null;
      toast(u.status?.state === 'failed' ? 'The update failed. Its log is under Updates.' : `Updated. Now running ${u.running?.commit || 'the newest code'}.`);
      dashboard();
    } else if (Date.now() - updating.since > 15 * 60e3) { clearInterval(watchUpdate.t); watchUpdate.t = null; updating = null; toast('The update is taking a long time. Check the server: sudo cabover logs'); dashboard(); }
  };
  watchUpdate.t = setInterval(tick, 3000);
}

/* ---------- restore: one company or all of them, from any backup in any place ---------- */
/* ---- Self-host downloads: the free one from the home page (anonymous) and packages owners took from inside Cabover ---- */
const when = ts => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
let dlShow = 'all', dlAll = false;
function downloadsSection(D) {
  const sec = h('section', { class: 'sec dl' });
  if (!D) return sec;
  const WHAT = r => r.kind === 'desktop' ? `Desktop app${r.detail ? ` (${{ windows: 'Windows', mac: 'Mac', linux: 'Linux' }[r.detail] || r.detail})` : ''}` : r.kind === 'backup' ? 'Data backup' : r.source === 'home' ? 'Free self-host download' : 'Self-host package with their data';
  const draw = () => {
    const rows = D.rows.filter(r => dlShow === 'all' || r.source === dlShow), TAKE = 8;
    sec.replaceChildren(
      h('h2', {}, 'Self-host downloads'),
      h('div', { class: 'box' },
        h('div', { class: 'dl-stats' },
          h('div', {}, h('b', {}, String(D.home.recent)), h('span', {}, 'from the home page'), h('small', {}, `last 30 days · ${D.home.all} in all`)),
          h('div', {}, h('b', {}, String(D.app.recent)), h('span', {}, 'from inside a company'), h('small', {}, `last 30 days · ${D.app.all} in all, ${D.app.businesses} business${D.app.businesses === 1 ? '' : 'es'}`))),
        h('div', { class: 'seg small dl-seg', role: 'group', 'aria-label': 'Show' }, [['all', 'All'], ['home', 'Home page'], ['app', 'Companies']].map(([v, l]) =>
          h('button', { type: 'button', 'aria-pressed': String(dlShow === v), onclick: () => { dlShow = v; dlAll = false; draw(); } }, l))),
        rows.length ? h('ul', { class: 'dl-list' }, rows.slice(0, dlAll ? 200 : TAKE).map(r => h('li', {},
          h('span', { class: 'dl-who' }, r.workspace
            ? [h('b', {}, r.workspace.name || r.workspace.slug), h('small', {}, `${r.user || 'someone'} · ${r.workspace.slug}`)]
            : [h('b', {}, 'Home page visitor'), h('small', {}, r.detail || 'Unknown computer')]),
          h('span', { class: 'dl-what' + (r.kind === 'backup' ? ' muted' : '') }, WHAT(r)),
          h('small', { class: 'muted dl-when' }, when(r.ts))))) : h('p', { class: 'muted small', style: 'margin:0' }, dlShow === 'home' ? 'No one has downloaded it from the home page yet.' : dlShow === 'app' ? 'No company has downloaded a package yet.' : 'No downloads yet.'),
        rows.length > TAKE && !dlAll ? h('button', { type: 'button', class: 'quietbtn', onclick: () => { dlAll = true; draw(); } }, `Show ${Math.min(rows.length, 200) - TAKE} more`) : null,
        h('p', { class: 'muted small', style: 'margin:0' }, 'Home page downloads are anonymous: only the time and the kind of computer and browser are kept.')));
  };
  draw();
  return sec;
}

/* ---- Feedback: what customers send with the Feedback button in Cabover ----
   A list (open or done) with who sent it, a snippet, the screen, a screenshot mark and the reply count; opening one
   shows everything with the conversation and a reply box. Mark done and delete both offer Undo. */
let fbShowDone = false, fbAll = false;
function feedbackSection() {
  const sec = h('section', { class: 'sec fb' }, h('h2', {}, 'Feedback'), h('div', { class: 'box' }, h('span', { class: 'muted small' }, 'Loading…')));
  const box = sec.querySelector('.box');
  const load = () => api('/api/feedback').then(draw).catch(x => box.replaceChildren(h('p', { class: 'error small' }, x.message)));
  function draw({ threads }) {
    const open = threads.filter(t => t.status !== 'closed'), done = threads.filter(t => t.status === 'closed'), list = fbShowDone ? done : open, TAKE = 6;
    const fresh = threads.filter(t => t.unread).length;
    sec.querySelector('h2').replaceChildren(...['Feedback', fresh ? h('small', {}, `${fresh} new`) : null,
      done.length || fbShowDone ? h('button', { type: 'button', class: 'textbtn fb-toggle', onclick: () => { fbShowDone = !fbShowDone; fbAll = false; draw({ threads }); } }, fbShowDone ? `Open (${open.length})` : `Done (${done.length})`) : null].filter(Boolean));
    const row = t => {
      const [first, ...replies] = t.messages, last = t.messages[t.messages.length - 1];
      return h('button', { type: 'button', class: 'fb-row' + (t.unread ? ' new' : ''), onclick: () => view(t, load) },
        h('span', { class: 'fb-main' },
          h('span', { class: 'fb-who' }, h('b', {}, t.from || 'Someone'), h('small', {}, ` ${t.workspace.name || t.workspace.slug} · ${t.workspace.slug}`)),
          h('span', { class: 'fb-snip' }, first.body.length > 160 ? first.body.slice(0, 160) + '…' : first.body),
          t.page ? h('small', { class: 'muted' }, t.page.split(' · ')[0]) : null),
        h('span', { class: 'fb-side' },
          t.unread ? h('span', { class: 'fb-pill new' }, replies.length ? 'New reply' : 'New') : replies.length ? h('span', { title: 'Replies' }, `${replies.length} repl${replies.length === 1 ? 'y' : 'ies'}`) : null,
          t.shot ? h('span', { class: 'fb-pill' }, 'Screenshot') : null,
          h('small', { class: 'muted' }, when(last.ts))));
    };
    box.replaceChildren(...(list.length
      ? [h('p', { class: 'muted small', style: 'margin:0' }, fbShowDone ? `${done.length} marked done.` : `${open.length} open.`),
        h('div', { class: 'fb-list' }, list.slice(0, fbAll ? 500 : TAKE).map(row)),
        list.length > TAKE && !fbAll ? h('button', { type: 'button', class: 'quietbtn', onclick: () => { fbAll = true; draw({ threads }); } }, `Show ${list.length - TAKE} more`) : null].filter(Boolean)
      : [h('p', { class: 'muted small', style: 'margin:0' }, fbShowDone ? 'Nothing marked done yet.' : threads.length ? 'Nothing open. All caught up.' : 'No feedback yet. Customers send it with the Feedback button under Settings in Cabover.')]));
  }
  load();
  return sec;
}
/** "Mozilla/5.0 (…) Chrome/158… · 1360x900 · light" → "Chrome 158 on Linux · 1360×900 · light". */
function shortAgent(a) {
  const [ua, ...rest] = String(a || '').split(' · ');
  const m = (re, name) => { const x = ua.match(re); return x ? `${name} ${x[1]}` : ''; };
  const browser = m(/Edg\/(\d+)/, 'Edge') || m(/SamsungBrowser\/(\d+)/, 'Samsung Internet') || m(/Firefox\/(\d+)/, 'Firefox') || m(/CriOS\/(\d+)/, 'Chrome') || m(/Chrome\/(\d+)/, 'Chrome') || m(/Version\/(\d+)[\d.]* .*Safari/, 'Safari') || 'A browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser + (os ? ` on ${os}` : ''), ...rest.map(x => x.replace(/(\d+)x(\d+)/, '$1×$2'))].join(' · ');
}
/** One feedback conversation, in a panel from the right: header and reply box stay put, the thread scrolls. */
function view(t, reload) {
  const dlg = h('dialog', { class: 'fbp', 'aria-label': `Feedback from ${t.from}` });
  const close = () => dlg.close();
  dlg.addEventListener('close', () => dlg.remove());
  dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  const done = t.status === 'closed';
  const mark = async (d, undoable = true) => {
    const r = await post('/api/action', { action: 'feedback-status', id: t.id, status: d ? 'closed' : 'open' });
    reload(); toast(r.message, undoable ? { label: 'Undo', run: () => mark(!d, false) } : undefined);
  };
  const shotUrl = `/api/feedback/shot?id=${encodeURIComponent(t.id)}`;
  const bubble = (m, i) => h('div', { class: 'fbp-m' + (m.fromAdmin ? ' me' : '') },
    h('div', { class: 'fbp-mh' }, h('b', {}, m.fromAdmin ? 'You' : t.from || 'Them'), h('span', {}, when(m.ts))),
    h('p', {}, m.body),
    i === 0 && t.shot ? h('a', { class: 'fbp-shot', href: shotUrl, target: '_blank', rel: 'noopener', title: 'Open the screenshot full size' },
      h('img', { src: shotUrl, alt: 'Screenshot sent with this feedback' }), h('span', {}, 'Screenshot · open full size')) : null);
  const last = t.messages[t.messages.length - 1];
  const text = h('textarea', { rows: 3, maxlength: 4000, placeholder: `Reply to ${t.from || 'them'}…`, 'aria-label': 'Reply' });
  const doneCb = h('input', { type: 'checkbox' });
  const err = h('p', { class: 'fbp-err', role: 'alert' });
  const thread = h('div', { class: 'fbp-body' },
    h('dl', { class: 'fbp-meta' },
      h('dt', {}, 'Business'), h('dd', {}, `${t.workspace.name || '—'} · ${t.workspace.slug}`),
      t.page ? [h('dt', {}, 'Screen'), h('dd', {}, t.page)] : null,
      t.agent ? [h('dt', {}, 'Browser'), h('dd', { title: t.agent }, shortAgent(t.agent))] : null),
    h('div', { class: 'fbp-thread' }, t.messages.map(bubble)),
    last.fromAdmin ? h('p', { class: 'fbp-seen' }, t.theyRead ? 'They’ve seen your reply.' : 'They haven’t opened your reply yet.') : null);
  dlg.append(h('div', { class: 'fbp-in' },
    h('header', { class: 'fbp-head' },
      h('div', { class: 'fbp-title' }, h('h2', {}, t.from || 'Someone'), h('span', { class: 'fb-pill' + (done ? ' ok' : '') }, done ? 'Done' : 'Open'), h('small', {}, `Sent ${when(t.created)}`)),
      h('div', { class: 'fbp-tools' },
        h('button', { type: 'button', class: 'fbp-btn', onclick: () => { close(); mark(!done); } }, done ? 'Reopen' : 'Mark done'),
        h('button', { type: 'button', class: 'fbp-btn danger', onclick: async () => {
          close(); const r = await post('/api/action', { action: 'feedback-delete', id: t.id }); reload();
          toast(r.message, { label: 'Undo', run: async () => { try { await post('/api/action', { action: 'feedback-restore', id: t.id }); reload(); } catch (x) { toast(x.message); } } });
        } }, 'Delete'),
        h('button', { type: 'button', class: 'fbp-x', 'aria-label': 'Close', onclick: close }, '×'))),
    thread,
    h('form', { class: 'fbp-reply', onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      if (!text.value.trim()) { err.textContent = 'Write a reply first.'; text.focus(); return; }
      const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
      try { const r = await post('/api/action', { action: 'feedback-reply', id: t.id, body: text.value, done: doneCb.checked }); toast(r.message); close(); reload(); }
      catch (x) { err.textContent = x.message; btn.disabled = false; }
    } }, text, err,
      h('div', { class: 'fbp-send' }, h('label', {}, doneCb, 'Mark done after sending'), h('button', { type: 'submit', class: 'fbp-primary' }, 'Send reply')))));
  document.body.append(dlg);
  dlg.showModal();
  thread.scrollTop = thread.scrollHeight;
  if (t.unread) { t.unread = false; post('/api/action', { action: 'feedback-seen', id: t.id }).then(reload).catch(() => {}); }
}

const PLACE = { local: 'this server', bucket: 'bucket', folder: 'mounted folder' };
let restorePick = null; // the backup open in Restore, kept across dashboard refreshes
function restoreSection() {
  const sec = h('section', { class: 'sec restore' }, h('h2', {}, 'Restore'), h('div', { class: 'box rst' }, h('span', { class: 'muted small' }, 'Looking for backups…')));
  const box = sec.querySelector('.rst');
  api('/api/restore/backups').then(cat => {
    if (cat.off) return box.replaceChildren(h('p', { class: 'muted small' }, 'Backups are off, so there’s nothing to restore yet. Turn them on under Settings → Backups.'));
    if (!cat.backups.length) return box.replaceChildren(h('p', { class: 'muted small' }, 'No backups yet. Use Back up now, or wait for the first scheduled one.'), ...cat.problems.map(p => h('p', { class: 'error small' }, p)));
    const label = x => `${x.at ? new Date(x.at).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : x.name} · ${PLACE[x.where] || x.label}`;
    const sel = h('select', { 'aria-label': 'Backup' }, cat.backups.map(x => h('option', { value: `${x.where}|${x.name}`, selected: restorePick === `${x.where}|${x.name}` }, label(x))));
    const list = h('div', { class: 'rst-list' });
    const open = () => {
      restorePick = sel.value;
      const [where, name] = sel.value.split('|');
      list.replaceChildren(h('p', { class: 'muted small' }, 'Opening the backup…'));
      api(`/api/restore/contents?where=${encodeURIComponent(where)}&name=${encodeURIComponent(name)}`)
        .then(r => list.replaceChildren(restoreList(where, name, r.companies)))
        .catch(x => list.replaceChildren(h('p', { class: 'error small' }, x.message)));
    };
    box.replaceChildren(
      h('p', { class: 'small', style: 'margin:0' }, 'Pick a backup to see the companies in it. Restoring a company replaces its records and receipts with the backup’s; what it has now is set aside on the server for 30 days. A removed company comes back at its old address.'),
      h('div', { class: 'row' }, sel, h('button', { type: 'button', onclick: open }, 'Open')),
      ...cat.problems.map(p => h('p', { class: 'error small' }, `Couldn’t list ${p}`)),
      list,
      h('p', { class: 'muted small', style: 'margin:0' }, 'Rebuilding a whole server (a new machine, everything lost)? Use ', h('code', {}, 'sudo cabover backup-restore latest <new folder>'), ' on the new server; it needs the master key.'));
    if (restorePick && cat.backups.some(x => `${x.where}|${x.name}` === restorePick)) open();
  }).catch(x => box.replaceChildren(h('p', { class: 'error small' }, x.message)));
  return sec;
}
function restoreList(where, name, companies) {
  if (!companies.length) return h('p', { class: 'muted small' }, 'No companies in this backup.');
  const size = n => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const nowText = c => (c.now === 'removed' ? 'Removed' : `Now ${c.now === 'readonly' ? 'read-only' : c.now}`);
  const rows = companies.map(c => {
    const acts = h('div', { class: 'acts' });
    const ask = () => {
      const typed = h('input', { placeholder: c.slug, 'aria-label': `Type ${c.slug} to confirm`, autocomplete: 'off', spellcheck: 'false' });
      const go = h('button', { type: 'button', class: 'dangerbtn', disabled: true, onclick: e => act({ action: 'restore-company', where, name, id: c.id, confirm: typed.value }, e.currentTarget) }, c.now === 'removed' ? 'Bring it back' : 'Restore');
      typed.addEventListener('input', () => { go.disabled = typed.value.trim().toLowerCase() !== c.slug; });
      acts.replaceChildren(h('div', { class: 'rm-ask' },
        h('p', {}, c.now === 'removed' ? [h('b', {}, `Bring back ${c.name}?`), ' It returns at its old address with the records and receipts in this backup.']
          : [h('b', {}, `Restore ${c.name}?`), ' Its records and receipts go back to this backup’s. Anything added since is set aside on the server, not kept in the workspace.'], ' Type ', h('code', {}, c.slug), ' to confirm.'),
        h('div', { class: 'row' }, typed, go, h('button', { type: 'button', class: 'textbtn', onclick: show }, 'Cancel'))));
      typed.focus();
    };
    const show = () => acts.replaceChildren(c.takenBy ? h('small', { class: 'muted' }, `Its address is now used by ${c.takenBy}`)
      : !c.hasRecords ? h('small', { class: 'muted' }, 'No records in this backup')
        : h('button', { type: 'button', class: 'textbtn', onclick: ask }, c.now === 'removed' ? 'Bring back…' : 'Restore…'));
    show();
    return h('div', { class: 'rst-row' + (c.now === 'removed' ? ' gone' : '') },
      h('div', { class: 'rst-name' }, h('b', {}, c.name), h('small', {}, `${c.slug} · ${c.receipts} receipt${c.receipts === 1 ? '' : 's'} · ${size(c.size)} of records`)),
      h('span', { class: 'rst-now' }, h('span', { class: `lamp ${c.now === 'active' ? 'ok' : c.now === 'removed' ? 'bad' : 'warn'}` }), nowText(c)),
      acts);
  });
  const allActs = h('div', { class: 'acts' });
  const showAll = () => allActs.replaceChildren(h('button', { type: 'button', class: 'textbtn danger-text', onclick: askAll }, 'Restore every company…'));
  const askAll = () => {
    const typed = h('input', { placeholder: 'RESTORE ALL', 'aria-label': 'Type RESTORE ALL to confirm', autocomplete: 'off' });
    const go = h('button', { type: 'button', class: 'dangerbtn', disabled: true, onclick: e => act({ action: 'restore-all', where, name, confirm: typed.value }, e.currentTarget) }, 'Restore all');
    typed.addEventListener('input', () => { go.disabled = typed.value.trim().toLowerCase() !== 'restore all'; });
    allActs.replaceChildren(h('div', { class: 'rm-ask' }, h('p', {}, h('b', {}, `Restore all ${companies.length} companies?`), ' Each goes back to this backup; removed ones come back. Type ', h('code', {}, 'RESTORE ALL'), ' to confirm.'),
      h('div', { class: 'row' }, typed, go, h('button', { type: 'button', class: 'textbtn', onclick: showAll }, 'Cancel'))));
    typed.focus();
  };
  showAll();
  return h('div', {}, h('div', { class: 'rst-rows' }, rows), h('div', { class: 'rst-all' }, allActs));
}
