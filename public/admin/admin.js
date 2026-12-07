// Cabover admin dashboard (hosted service). Shows health, workspaces, sign-ups and problems, with one-click fixes.
import { h, toast } from '/js/ui.mjs';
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
      $main.replaceChildren(h('section', { class: 'card narrow' }, h('h1', {}, 'Add Cabover to your authenticator app'),
        h('p', {}, 'In the app, choose to add an account by entering a key, then type this key (time-based):'),
        h('div', { class: 'key' }, r.key),
        h('p', { class: 'muted' }, 'On a phone with the app installed, you can also tap: ', h('a', { href: r.uri }, 'add to authenticator')),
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
  const unfinished = d.signups.filter(s => s.state === 'ready').length;
  const stat = (k, v, sub, cls) => h('div', { class: cls || '' }, h('span', {}, k), h('b', {}, String(v)), sub ? h('small', {}, sub) : null);
  const business = h('section', { class: 'sec' }, h('h2', {}, 'The business'),
    h('div', { class: 'box strip' },
      stat('Paying', by('active'), `${custs.length} workspace${custs.length === 1 ? '' : 's'} in all`),
      stat('In free trial', by('trialing'), ''),
      stat('Payment trouble', trouble, trouble ? 'past due or canceled' : 'none', trouble ? 'bad' : ''),
      stat('Unfinished sign-ups', unfinished, 'paid, no workspace yet', unfinished ? 'bad' : ''),
      stat('Card scans', d.cards.scansRecent, `last ${d.cards.days} days · ${d.cards.trials} trial${d.cards.trials === 1 ? '' : 's'}, ${d.cards.paying} paying`)));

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
    const tr = h('tr', { 'data-q': `${w.slug} ${w.name} ${w.billing?.email || ''}`.toLowerCase() },
      h('td', { class: 'wrap' }, h('a', { href: `https://${w.slug}.${base}`, target: '_blank', rel: 'noopener' }, w.name), w.slug === 'demo' ? [' ', h('span', { class: 'chip' }, 'demo')] : null,
        h('small', {}, [`${w.slug}.${base}`, w.billing?.email].filter(Boolean).join(' · '))),
      h('td', {}, w.billing ? h('span', { class: 'state' }, h('span', { class: `lamp ${tone(w.billing.status)}` }), cap(w.billing.status || 'unknown')) : h('span', { class: 'muted' }, '—')),
      h('td', {}, statusSel(w)),
      h('td', { class: 'num' }, w.users ?? '—'),
      h('td', { class: 'num' }, bytes(w.size)),
      h('td', {}, ago(w.lastChange)),
      h('td', {}, w.routed === true || (w.routed == null && w.proxy?.ok) ? h('span', { class: 'state' }, h('span', { class: 'lamp ok' }), 'Routed')
        : w.routed === false || (w.proxy && !w.proxy.ok) ? h('span', { class: 'state' }, h('span', { class: 'lamp bad' }), 'Missing') : h('span', { class: 'muted' }, '—')),
      h('td', {}, h('div', { class: 'acts' },
        h('button', { type: 'button', class: 'textbtn', onclick: e => act({ action: 'proxy-sync', slug: w.slug }, e.currentTarget) }, 'Re-route'),
        w.slug === 'demo' ? null : h('button', { type: 'button', class: 'textbtn', onclick: e => { if (confirm(`Email the owner of ${w.slug} a password reset link?`)) act({ action: 'owner-reset', slug: w.slug }, e.currentTarget); } }, 'Reset owner'))));
    return tr;
  });
  const filter = h('input', { type: 'search', class: 'filter', placeholder: 'Find a customer', 'aria-label': 'Find a customer', oninput: e => {
    const q = e.target.value.trim().toLowerCase();
    for (const r of rows) r.hidden = q && !r.dataset.q.includes(q);
  } });
  const customers = h('section', { class: 'sec' },
    h('div', { class: 'tablehead' }, h('h2', {}, 'Customers', h('small', {}, `${d.workspaces.length} workspace${d.workspaces.length === 1 ? '' : 's'}`)), d.workspaces.length > 6 ? filter : null),
    h('div', { class: 'box scroll' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Business'), h('th', {}, 'Billing'), h('th', {}, 'Status'), h('th', { class: 'num' }, 'Users'), h('th', { class: 'num' }, 'Data'), h('th', {}, 'Last change'), h('th', {}, 'Route'), h('th', {}, h('span', { class: 'visually-hidden' }, 'Actions')))),
      h('tbody', {}, rows.length ? rows : h('tr', {}, h('td', { colspan: 8, class: 'muted' }, 'No workspaces yet.'))))));

  const stateOf = s => (s.state === 'pending' ? ['', 'Didn’t pay'] : s.state === 'ready' ? ['warn', s.source === 'free' ? 'Free, not set up' : 'Paid, not set up'] : ['ok', `Set up · ${s.slug}`]);
  const signups = h('section', { class: 'sec' }, h('h2', {}, 'Sign-ups', h('small', {}, 'newest first')),
    h('div', { class: 'box scroll' }, h('table', { class: 'grid' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Business'), h('th', {}, 'Started'), h('th', {}, 'State'), h('th', {}, h('span', { class: 'visually-hidden' }, 'Actions')))),
      h('tbody', {}, d.signups.length ? d.signups.slice(0, 40).map(s => {
        const [t, label] = stateOf(s);
        return h('tr', {},
          h('td', { class: 'wrap' }, h('b', {}, s.business), s.source === 'card' ? [' ', h('span', { class: 'chip' }, 'from card')] : s.source === 'free' ? [' ', h('span', { class: 'chip' }, 'free')] : null, h('small', {}, s.email)),
          h('td', {}, ago(s.created)),
          h('td', {}, h('span', { class: 'state' }, h('span', { class: `lamp ${t}` }), label)),
          h('td', {}, h('div', { class: 'acts' }, s.state === 'ready' ? h('button', { type: 'button', class: 'textbtn', onclick: e => act({ action: 'resend-setup', id: s.id }, e.currentTarget) }, 'Email a new setup link') : null)));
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
      freeName, freeEmail,
      h('button', { type: 'button', onclick: e => {
        if (!freeName.value.trim() || !freeEmail.value.trim()) return toast('Enter the business name and their email.');
        if (confirm(`Give ${freeName.value.trim()} (${freeEmail.value.trim()}) a free Cabover workspace?`)) act({ action: 'free-instance', businessName: freeName.value, email: freeEmail.value }, e.currentTarget);
      } }, 'Send a free workspace')));
  const tools = h('section', { class: 'sec' }, h('h2', {}, 'Tools'),
    h('div', { class: 'box tools' },
      h('div', { class: 'row' }, testTo, h('button', { type: 'button', onclick: e => act({ action: 'test-email', to: testTo.value }, e.currentTarget) }, 'Send test email')),
      H.backup?.destinations.length ? h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'backup-now' }, e.currentTarget) }, 'Back up now') : null,
      h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'proxy-sync-all' }, e.currentTarget) }, 'Re-add every customer address to Caddy'),
      h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'prune-signups' }, e.currentTarget) }, 'Clear unpaid sign-ups older than 30 days'),
      h('button', { type: 'button', class: 'danger', onclick: e => { if (confirm('Restart Cabover now? Everyone is disconnected for a few seconds.')) act({ action: 'restart' }, e.currentTarget); } }, 'Restart Cabover')));

  const events = h('section', { class: 'sec' }, h('h2', {}, 'Recent events'),
    h('div', { class: 'box log' }, d.log.length ? d.log.map(l => h('div', { class: l.level },
      h('span', { class: `lamp ${l.level === 'error' ? 'bad' : l.level === 'warn' ? 'warn' : ''}`, title: l.level }),
      h('time', { datetime: new Date(l.ts).toISOString(), title: new Date(l.ts).toLocaleString() }, shortTime(l.ts)), h('span', {}, l.msg))) : h('div', {}, h('span'), h('span'), h('span', { class: 'muted' }, 'Nothing logged yet.'))));

  $main.replaceChildren(h('div', { class: 'col' }, attention, business, customers, signups), h('aside', { class: 'col rail', 'aria-label': 'Systems and tools' }, systems, freeBox, tools, events));
  timer = setTimeout(() => { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') dashboard(); }, 60e3);
}

start().catch(e => $main.replaceChildren(h('p', { class: 'error' }, e.message)));
