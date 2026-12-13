// Cabover admin dashboard (hosted service). Split Triage Console themed inside the Floating Workspace Sheet.
import { h, icon, toast, qrSvg } from '/js/ui.mjs';
import { api, post } from '/js/api.mjs';

const $root = document.getElementById('admin-app');
const TABS = [
  ['triage', 'Customers & Triage', 'OPERATIONS', 'people'],
  ['feedback', 'Feedback inbox', 'OPERATIONS', 'chat'],
  ['overview', 'Overview & Health', 'SYSTEM', 'home'],
  ['money', 'Money & Downloads', 'SYSTEM', 'money'],
  ['server', 'Server & Backups', 'SYSTEM', 'wrench'],
];
const normTab = h0 => (h0 === '#customers' ? 'triage' : TABS.find(t => '#' + t[0] === h0)?.[0]);
let activeTab = normTab(location.hash) || 'triage';
let lastData = null, operatorName = '', timer;

// Light/dark device preference for admin (matches app modes).
function applyAdminMode() {
  let m = 'light';
  try { m = localStorage.getItem('cabover-admin-mode') || 'light'; } catch {}
  if (m === 'auto') delete document.documentElement.dataset.mode;
  else document.documentElement.dataset.mode = m;
  return m;
}
applyAdminMode();

addEventListener('hashchange', () => {
  const hit = normTab(location.hash);
  if (hit && hit !== activeTab) { activeTab = hit; if (hit === 'feedback') { selKind = 'feedback'; phoneDetail = false; } if (lastData) renderDashboard(lastData); }
});

const ago = t => { if (!t) return '—'; const s = (Date.now() - t) / 1000; return s < 90 ? 'just now' : s < 5400 ? `${Math.round(s / 60)} min ago` : s < 172800 ? `${Math.round(s / 3600)} h ago` : `${Math.round(s / 86400)} days ago`; };
const bytes = n => (n >= 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n >= 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB');
const dur = ms => { const h2 = Math.floor(ms / 3600e3); return h2 >= 48 ? `${Math.floor(h2 / 24)} days` : h2 ? `${h2} h` : `${Math.round(ms / 60e3)} min`; };
const field = (label, attrs) => h('label', {}, label, h('input', attrs));
const cap = s => (s ? s[0].toUpperCase() + s.slice(1).replace(/_/g, ' ') : s);
const TROUBLE = ['past_due', 'unpaid', 'canceled', 'incomplete', 'incomplete_expired'];
const tone = st => (['active', 'trialing', 'free'].includes(st) ? 'ok' : st === 'past_due' ? 'warn' : st ? 'bad' : '');
const shortTime = t => { const d = new Date(t); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleDateString([], { month: 'short', day: 'numeric' }); };
const when = ts => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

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

function showAuthCard(card) {
  document.body.classList.add('adm-auth');
  $root.className = 'adm-boot';
  $root.replaceChildren(h('main', { class: 'adm-auth-main' }, card));
}

async function start() {
  const s = await api('/api/session');
  if (s.setupNeeded) return setup();
  if (!s.operator) return login();
  document.body.classList.remove('adm-auth');
  operatorName = s.operator.username;
  return dashboard();
}

function setup() {
  showAuthCard(h('section', { class: 'card narrow signin' }, h('h1', {}, 'Create the admin account'),
    h('p', { class: 'muted' }, 'On the server, run node src/cli.js admin-setup to print a setup code. You’ll also need an authenticator app on your phone.'),
    form([field('Setup code', { name: 'code', required: true, autocomplete: 'off' }), field('Username', { name: 'username', required: true, autocomplete: 'username' }),
      field('Password (10 characters or more)', { name: 'password', type: 'password', required: true, minlength: 10, autocomplete: 'new-password' })], 'Next', async d => {
      const r = await post('/api/setup/start', d);
      const qr = await qrSvg(r.uri, 'QR code for your authenticator app');
      showAuthCard(h('section', { class: 'card narrow signin' }, h('h1', {}, 'Add Cabover to your authenticator app'),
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
  showAuthCard(h('section', { class: 'card narrow signin' }, h('h1', {}, 'Cabover admin'),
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

let fbThreads = [], fbLoaded = false, fbShowDone = false;
let custFilter = 'all', custQuery = '', selKind = 'customer', selCustSlug = null, selFbId = null, phoneDetail = false;

function setTab(id) {
  activeTab = id;
  if (id === 'feedback') { selKind = 'feedback'; phoneDetail = false; }
  if (id === 'triage') phoneDetail = false;
  if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  if (lastData) renderDashboard(lastData);
  window.scrollTo({ top: 0, behavior: 'auto' });
}

async function loadFeedback(redraw = true) {
  try {
    const r = await api('/api/feedback');
    fbThreads = r.threads || [];
    fbLoaded = true;
    if (redraw && lastData) renderDashboard(lastData);
  } catch {}
}

async function dashboard() {
  clearTimeout(timer);
  let d;
  try { d = await api('/api/overview'); }
  catch (x) {
    if (x.status === 401) return login();
    $root.replaceChildren(h('p', { class: 'error', style: 'padding:24px' }, x.message));
    return;
  }
  lastData = d;
  loadFeedback(true);
  renderDashboard(d);
  timer = setTimeout(() => { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') dashboard(); }, 60e3);
}

function renderDashboard(d) {
  const H = d.health;
  const probErrors = d.problems.filter(p => p.level === 'error').length;
  const pulseTone = !d.problems.length ? 't-ok' : probErrors ? 't-bad' : 't-warn';
  const pulseText = !d.problems.length ? 'All systems clear' : `${d.problems.length} issue${d.problems.length === 1 ? '' : 's'}`;
  const paidSignups = d.signups.filter(s => s.source !== 'free'), freeWaiting = d.signups.filter(s => s.source === 'free' && s.state === 'ready');
  const unfinished = paidSignups.filter(s => s.state === 'ready').length;
  const fbUnread = fbThreads.filter(t => t.unread).length;
  const pendingRestart = !!H.settings?.pendingRestart;

  const badgeFor = id => {
    if (id === 'triage') {
      const cnt = unfinished || d.workspaces.length;
      return cnt ? h('span', { class: 'adm-badge' + (unfinished ? ' warn' : '') }, String(cnt)) : null;
    }
    if (id === 'feedback' && fbUnread) return h('span', { class: 'adm-badge' }, String(fbUnread));
    if (id === 'server' && pendingRestart) return h('span', { class: 'adm-badge warn' }, '!');
    return null;
  };

  let curMode = applyAdminMode();
  const modeToggle = () => h('button', { type: 'button', class: 'adm-foot-btn', title: 'Switch light or dark', onclick: () => {
    curMode = curMode === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('cabover-admin-mode', curMode); } catch {}
    renderDashboard(d);
  } }, curMode === 'dark' ? 'Light' : 'Dark');

  /* ---- Sidebar (dark workspace frame) ---- */
  const groups = ['OPERATIONS', 'SYSTEM'].map(grp => [
    h('div', { class: 'adm-sect' }, grp),
    ...TABS.filter(t => t[2] === grp).map(([id, label, , ico]) =>
      h('button', { type: 'button', class: 'adm-slink', 'aria-current': activeTab === id ? 'page' : null, onclick: () => setTab(id) },
        h('span', { class: 'adm-slink-l' }, icon(ico, 16), h('span', {}, label)),
        badgeFor(id))),
  ]).flat();

  const side = h('aside', { class: 'adm-side', 'aria-label': 'Admin navigation' },
    h('div', { class: 'adm-brand' },
      h('span', { class: 'livery-v', 'aria-hidden': 'true' }),
      h('div', { class: 'adm-brand-txt' },
        h('b', {}, 'Cabover Admin'),
        h('span', { class: `adm-pulse ${pulseTone}` }, h('span', { class: `lamp ${pulseTone}` }), pulseText))),
    ...groups,
    h('div', { class: 'adm-foot' },
      h('span', { class: 'adm-who' }, operatorName || 'admin'),
      h('div', { class: 'adm-foot-acts' },
        modeToggle(),
        h('button', { type: 'button', class: 'adm-foot-btn', onclick: async () => { await post('/api/logout'); start(); } }, 'Sign out'))));

  const mobNav = h('div', { class: 'adm-mobnav' },
    h('div', { class: 'adm-mob-top' },
      h('div', { class: 'adm-mob-brand' }, h('span', { class: `lamp ${pulseTone}` }), h('span', {}, 'Cabover Admin')),
      h('div', { class: 'row', style: 'gap:6px' }, modeToggle(),
        h('button', { type: 'button', class: 'adm-foot-btn', onclick: async () => { await post('/api/logout'); start(); } }, 'Sign out'))),
    h('div', { class: 'adm-mob-tabs' }, TABS.map(([id, label]) =>
      h('button', { type: 'button', 'aria-current': activeTab === id ? 'page' : null, onclick: () => setTab(id) }, label, badgeFor(id)))));

  /* ---- Data panels ---- */
  const custs = d.workspaces.filter(w => w.slug !== 'demo');
  const by = st => custs.filter(w => w.billing?.status === st).length;
  const trouble = custs.filter(w => TROUBLE.includes(w.billing?.status)).length;
  const stat = (k, v, sub, cls) => h('div', { class: 'adm-stat ' + (cls || '') }, h('span', {}, k), h('b', {}, String(v)), sub ? h('small', {}, sub) : null);
  const pulseStrip = h('div', { class: 'adm-strip' },
    stat('Paying', by('active'), `${custs.length} workspace${custs.length === 1 ? '' : 's'}`, 'good'),
    stat('In free trial', by('trialing'), ''),
    stat('Payment trouble', trouble, trouble ? 'past due or canceled' : 'none', trouble ? 'bad' : ''),
    stat('Sign-ups', paidSignups.filter(x => x.state === 'claimed').length, `${paidSignups.filter(x => x.state === 'claimed' && Date.now() - x.created < 30 * 864e5).length} in 30d`),
    unfinished ? stat('Paid, not set up', unfinished, 'waiting on owner', 'bad') : null);

  const fixBtn = p => (p.fix ? h('button', { type: 'button', class: 'small-btn', onclick: e => act(p.fix, e.currentTarget) }, p.fix.label) : null);
  const attention = h('section', { class: 'sec' },
    h('h2', {}, 'Needs attention', d.problems.length ? h('small', {}, `${d.problems.length} item${d.problems.length === 1 ? '' : 's'}`) : null),
    d.problems.length ? h('div', { class: 'probs' }, d.problems.map(p => h('div', { class: `prob ${p.level}` }, h('div', {}, h('b', {}, p.title), p.detail ? h('small', {}, p.detail) : null), fixBtn(p))))
      : h('div', { class: 'allclear' }, h('span', { class: 'lamp t-ok' }), 'All clear. Nothing needs you right now.'));

  const base = location.hostname.replace(/^admin\./, '');
  const splitTriage = buildSplitTriage(d, base);

  const stateOf = s => (s.state === 'ready' ? ['t-warn', 'Paid, not set up yet'] : ['t-ok', `Set up · ${s.slug}`]);
  const signups = h('section', { class: 'sec' },
    h('h2', {}, 'Recent sign-ups', h('small', {}, `${paidSignups.filter(x => x.state === 'claimed').length} finished`)),
    h('div', { class: 'box su-list' }, paidSignups.length ? [...paidSignups].sort((a, b) => (a.state === 'ready') === (b.state === 'ready') ? b.created - a.created : a.state === 'ready' ? -1 : 1).slice(0, 20).map(s => {
      const [t, label] = stateOf(s);
      return h('div', { class: 'su-row' },
        h('div', {}, h('b', {}, s.business, s.source === 'card' ? ' · card' : ''), h('small', {}, `${s.email} · ${ago(s.created)}`)),
        h('div', { class: 'row' },
          h('span', { class: 'state' }, h('span', { class: `lamp ${t}` }), label),
          s.state === 'ready' ? h('button', { type: 'button', class: 'textbtn', onclick: e => act({ action: 'resend-setup', id: s.id }, e.currentTarget) }, 'Email setup link') : null));
    }) : h('p', { class: 'muted', style: 'margin:0;padding:14px' }, 'No sign-ups yet.')));

  const freeName = h('input', { placeholder: 'Business name', 'aria-label': 'Business name', maxlength: 60 });
  const freeEmail = h('input', { type: 'email', placeholder: 'Their email', 'aria-label': 'Their email' });
  const freeBox = h('section', { class: 'sec' }, h('h2', {}, 'Send a free workspace'),
    h('div', { class: 'box tools' },
      h('p', { class: 'muted small', style: 'margin:0' }, 'For a friend, a tester or a partner. Never billed; they get a link to pick their address, username and password.'),
      h('div', { class: 'free-row' }, freeName, freeEmail,
        h('button', { type: 'button', onclick: e => {
          if (!freeName.value.trim() || !freeEmail.value.trim()) return toast('Enter the business name and their email.');
          if (confirm(`Give ${freeName.value.trim()} (${freeEmail.value.trim()}) a free Cabover workspace?`)) act({ action: 'free-instance', businessName: freeName.value, email: freeEmail.value }, e.currentTarget);
        } }, 'Send invite')),
      freeWaiting.length ? h('div', { class: 'free-wait' }, h('b', { style: 'font-size:13px' }, 'Sent, not set up yet'), freeWaiting.map(s => h('div', { class: 'free-w' },
        h('span', {}, h('b', {}, s.business), h('small', {}, `${s.email} · sent ${ago(s.created)}`)),
        h('button', { type: 'button', class: 'textbtn', onclick: e => act({ action: 'resend-setup', id: s.id }, e.currentTarget) }, 'Resend link')))) : null));

  const diskPct = H.disk ? Math.round(H.disk.free / H.disk.total * 100) : null;
  const caddy = H.proxy.caddy;
  const sys = (name, t, state, detail, extra) => h('div', { class: 'sys' }, h('span', { class: `lamp ${t}` }), h('b', {}, name, h('em', {}, state)), detail ? h('small', {}, detail) : null, extra || null);
  const bk = H.backup;
  const systems = h('section', { class: 'sec' }, h('h2', {}, 'Systems'),
    h('div', { class: 'box systems' },
      sys('Email', H.email.configured ? (H.email.lastError ? 't-bad' : 't-ok') : 't-warn', H.email.configured ? (H.email.lastError ? 'Failing' : 'Working') : 'Not set up', H.email.lastError ? `Last failure ${ago(H.email.lastError.ts)}` : H.email.configured ? '' : 'Emails go to the log'),
      sys('Stripe', H.stripe.configured ? 't-ok' : 't-warn', H.stripe.configured ? 'Connected' : 'Not set up', H.stripe.lastEvent ? `Last event ${ago(H.stripe.lastEvent)}` : 'No events yet'),
      sys('HTTPS (Caddy)', caddy ? (caddy.ok ? 't-ok' : 't-bad') : 't-warn', caddy ? (caddy.ok ? 'Answering' : 'Not answering') : (H.proxy.enabled ? 'Hook set up' : 'Not set up'), caddy?.ok ? `${caddy.routes} customer address${caddy.routes === 1 ? '' : 'es'} routed` : caddy?.error || ''),
      bk ? (bk.destinations.length ? sys('Backups', bk.last && !bk.last.ok ? 't-bad' : bk.lastOk ? 't-ok' : 't-warn', bk.lastOk ? ago(bk.lastOk.at) : 'None yet', `To ${bk.destinations.join(' + ')}${bk.lastOk ? ` · ${bk.lastOk.files} receipts` : ''}`)
        : sys('Backups', 't-bad', 'Off', 'No offsite place set')) : null,
      sys('Disk', diskPct == null ? '' : diskPct < 10 ? 't-bad' : diskPct < 25 ? 't-warn' : 't-ok', diskPct == null ? '—' : `${diskPct}% free`, H.disk ? `${bytes(H.disk.free)} of ${bytes(H.disk.total)} free · data ${bytes(H.dataSize)}` : '',
        H.disk ? h('span', { class: 'meter', role: 'img', 'aria-label': `${100 - diskPct}% of the disk used` }, h('span', { class: 'fill ' + (diskPct < 10 ? 'm-bad' : diskPct < 25 ? 'm-warn' : ''), style: `width:${100 - diskPct}%` })) : null),
      sys('Server', 't-ok', `Up ${dur(H.uptime)}`, `Cabover ${H.version} · Node ${H.node.replace(/^v/, '')} · ${bytes(H.memory)} memory · load ${H.load.toFixed(2)} on ${H.cpus} CPU${H.cpus === 1 ? '' : 's'}`)));

  const testTo = h('input', { type: 'email', placeholder: 'you@example.com', 'aria-label': 'Send a test email to' });
  const tools = h('section', { class: 'sec' }, h('h2', {}, 'Tools'),
    h('div', { class: 'box tools' },
      h('div', { class: 'row' }, testTo, h('button', { type: 'button', onclick: e => act({ action: 'test-email', to: testTo.value }, e.currentTarget) }, 'Send test email')),
      H.backup?.destinations.length ? h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'backup-now' }, e.currentTarget) }, 'Back up now') : null,
      h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'proxy-sync-all' }, e.currentTarget) }, 'Re-add every customer address to Caddy'),
      h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'prune-signups' }, e.currentTarget) }, 'Clear unpaid checkouts older than 30 days'),
      h('button', { type: 'button', class: 'quietbtn danger', onclick: e => { if (confirm('Restart Cabover now? Everyone is disconnected for a few seconds.')) act({ action: 'restart' }, e.currentTarget); } }, 'Restart Cabover')));

  const events = h('section', { class: 'sec' }, h('h2', {}, 'Recent events'),
    h('div', { class: 'box log' }, d.log.length ? d.log.map(l => h('div', { class: l.level },
      h('span', { class: `lamp ${l.level === 'error' ? 't-bad' : l.level === 'warn' ? 't-warn' : ''}`, title: l.level }),
      h('time', { datetime: new Date(l.ts).toISOString(), title: new Date(l.ts).toLocaleString() }, shortTime(l.ts)), h('span', {}, l.msg))) : h('div', {}, h('span'), h('span'), h('span', { class: 'muted' }, 'Nothing logged yet.'))));

  const title = TABS.find(t => t[0] === activeTab)?.[1] || 'Customers & Triage';
  const sheetHead = h('header', { class: 'adm-shd' },
    h('div', {}, h('h1', {}, title), h('p', {}, 'Cabover hosted console · Split Triage workspace')),
    h('div', { class: 'adm-shd-acts' },
      h('span', {}, `Updated ${new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`),
      h('button', { type: 'button', class: 'quietbtn', onclick: () => dashboard() }, 'Refresh')));

  let content = [];
  if (activeTab === 'money') {
    content = [moneySection(), downloadsSection(d.downloads)];
  } else if (activeTab === 'server') {
    content = [settingsSection(H), h('div', { class: 'adm-cols' }, restoreSection(), tools)];
  } else if (activeTab === 'overview') {
    content = [pulseStrip, attention, h('div', { class: 'adm-cols' }, h('div', { style: 'display:flex;flex-direction:column;gap:18px' }, systems, events), updatesSection())];
  } else {
    content = [pulseStrip, d.problems.length ? attention : null, splitTriage, h('div', { class: 'adm-cols' }, signups, freeBox)].filter(Boolean);
  }

  const sheet = h('div', { class: 'adm-sheet' }, mobNav, h('main', { id: 'main', class: 'adm-main', 'aria-live': 'polite' }, sheetHead, ...content));
  $root.className = 'adm-shell';
  $root.replaceChildren(side, h('div', { class: 'adm-body-wrap' }, sheet));
}

/* ---------- Master-Detail Split Triage (Customers + Inline Feedback Thread) ---------- */
function buildSplitTriage(d, base) {
  const split = h('section', { class: 'adm-split' + (phoneDetail ? ' has-detail' : '') });
  const listCol = h('div', { class: 'adm-list-col' });
  const detailCol = h('div', { class: 'adm-detail-col' });
  split.append(listCol, detailCol);

  const filterIn = h('input', { type: 'search', value: custQuery, placeholder: 'Find a customer or slug…', 'aria-label': 'Find a customer', oninput: e => { custQuery = e.target.value; drawList(); } });
  const fpills = h('div', { class: 'fpills' }, [['all', 'All'], ['active', 'Paying'], ['trial', 'Trial'], ['trouble', 'Trouble'], ['closed', 'Closed']].map(([id, lbl]) =>
    h('button', { type: 'button', 'aria-pressed': String(custFilter === id), onclick: () => { custFilter = id; drawList(); } }, lbl)));
  const custBox = h('div', {}), fbBox = h('div', {});
  const tools = h('div', { class: 'adm-tools' }, filterIn, fpills);
  listCol.append(tools, custBox, fbBox);

  const visibleCustomers = () => {
    const q = custQuery.trim().toLowerCase();
    return d.workspaces.filter(w => {
      const bill = w.billing?.status || '';
      const hitQ = !q || `${w.slug} ${w.name} ${w.billing?.email || ''}`.toLowerCase().includes(q);
      const hitF = custFilter === 'all' ? true
        : custFilter === 'active' ? (w.status === 'active' && bill === 'active')
        : custFilter === 'trial' ? (w.status === 'active' && bill === 'trialing')
        : custFilter === 'trouble' ? TROUBLE.includes(bill)
        : w.status === 'closed';
      return hitQ && hitF;
    });
  };

  function drawInspector() {
    const back = h('button', { type: 'button', class: 'quietbtn adm-back', onclick: () => { phoneDetail = false; split.classList.remove('has-detail'); } }, '← Back to list');
    if (selKind === 'feedback') {
      const list = fbShowDone ? fbThreads.filter(t => t.status === 'closed') : fbThreads.filter(t => t.status !== 'closed');
      const t = fbThreads.find(x => x.id === selFbId) || list[0] || fbThreads[0];
      if (!t) {
        detailCol.replaceChildren(back, h('p', { class: 'muted', style: 'padding:20px 0' }, fbLoaded ? 'No feedback threads here.' : 'Loading feedback inbox…'));
        return;
      }
      selFbId = t.id;
      detailCol.replaceChildren(back, renderFeedbackInspector(t));
      if (t.unread) {
        t.unread = false;
        post('/api/action', { action: 'feedback-seen', id: t.id }).then(() => loadFeedback(false)).catch(() => {});
      }
      return;
    }

    const custs = visibleCustomers();
    const w = custs.find(x => x.slug === selCustSlug) || d.workspaces.find(x => x.slug === selCustSlug) || custs[0] || d.workspaces[0];
    if (!w) {
      detailCol.replaceChildren(back, h('p', { class: 'muted', style: 'padding:20px 0' }, 'No workspaces match that filter.'));
      return;
    }
    selCustSlug = w.slug;
    detailCol.replaceChildren(back, renderCustomerInspector(w, base));
  }

  function drawList() {
    for (const b of fpills.children) b.setAttribute('aria-pressed', String(b.textContent === { all: 'All', active: 'Paying', trial: 'Trial', trouble: 'Trouble', closed: 'Closed' }[custFilter]));
    const custs = visibleCustomers();
    const custRows = custs.length ? custs.map(w => {
      const on = selKind === 'customer' && w.slug === selCustSlug;
      const bt = w.billing ? tone(w.billing.status) : '';
      return h('button', { type: 'button', class: 'adm-trow', 'aria-current': on ? 'true' : null, onclick: () => {
        selKind = 'customer'; selCustSlug = w.slug; phoneDetail = true; split.classList.add('has-detail'); drawList(); drawInspector();
      } },
        h('span', { class: 'adm-trow-main' },
          h('b', {}, w.name, w.slug === 'demo' ? ' (demo)' : ''),
          h('small', {}, `${w.slug}.${base}${w.billing ? ' · ' + cap(w.billing.status || 'unknown') : ''}`)),
        h('span', { class: 'adm-trow-r' }, h('span', { class: `lamp ${w.status === 'closed' ? '' : (bt ? 't-' + bt : 't-ok')}` })));
    }) : [h('p', { class: 'muted small', style: 'padding:14px;margin:0' }, 'No matching customers.')];

    const openFb = fbThreads.filter(t => t.status !== 'closed');
    const doneFb = fbThreads.filter(t => t.status === 'closed');
    const fbList = fbShowDone ? doneFb : openFb;
    const fbRows = !fbLoaded ? [h('p', { class: 'muted small', style: 'padding:12px 14px;margin:0' }, 'Loading feedback…')]
      : fbList.length ? fbList.map(t => {
        const on = selKind === 'feedback' && t.id === selFbId;
        const first = t.messages[0], last = t.messages[t.messages.length - 1];
        return h('button', { type: 'button', class: 'adm-trow', 'aria-current': on ? 'true' : null, onclick: () => {
          selKind = 'feedback'; selFbId = t.id; phoneDetail = true; split.classList.add('has-detail'); drawList(); drawInspector();
        } },
          h('span', { class: 'adm-trow-main' },
            h('b', {}, t.from || 'Someone', t.unread ? ' · New' : ''),
            h('small', {}, `${t.workspace.slug} · ${first.body.slice(0, 70)}`)),
          h('span', { class: 'adm-trow-r' },
            t.unread ? h('span', { class: 'lamp t-bad' }) : null,
            h('small', { class: 'muted' }, when(last.ts))));
      }) : [h('p', { class: 'muted small', style: 'padding:12px 14px;margin:0' }, fbShowDone ? 'No completed feedback.' : 'Inbox clear.')];

    if (activeTab === 'feedback') {
      custBox.replaceChildren();
      fbBox.replaceChildren(
        h('div', { class: 'adm-subhd' }, h('span', {}, `Feedback (${fbList.length})`),
          h('button', { type: 'button', onclick: () => { fbShowDone = !fbShowDone; drawList(); } }, fbShowDone ? `Open (${openFb.length})` : `Done (${doneFb.length})`)),
        ...fbRows);
    } else {
      custBox.replaceChildren(h('div', { class: 'adm-subhd' }, h('span', {}, `Customers (${custs.length})`), h('span', {}, 'Select to inspect')), ...custRows);
      fbBox.replaceChildren(
        h('div', { class: 'adm-subhd' }, h('span', {}, `Feedback inbox (${openFb.length} open)`),
          doneFb.length || fbShowDone ? h('button', { type: 'button', onclick: () => { fbShowDone = !fbShowDone; drawList(); } }, fbShowDone ? `Open (${openFb.length})` : `Done (${doneFb.length})`) : null),
        ...fbRows);
    }
  }

  drawList();
  drawInspector();
  return split;
}

function renderCustomerInspector(w, base) {
  const closed = w.status === 'closed';
  const statusSel = h('select', { 'aria-label': `Status of ${w.slug}`, onchange: e => {
    if (e.target.value === 'closed' && !confirm(`Close ${w.slug}? Its address stops working and its route is removed. Data is kept.`)) { e.target.value = w.status; return; }
    act({ action: 'set-status', slug: w.slug, status: e.target.value });
  } }, [['active', 'Active'], ['readonly', 'Read-only'], ['closed', 'Closed']].map(([v, l]) => h('option', { value: v, selected: v === w.status }, l)));

  const routeEl = closed ? h('b', { class: 'muted' }, 'Off (closed)')
    : w.routed === true || (w.routed == null && w.proxy?.ok) ? h('b', { style: 'color:var(--c-positive)' }, '● Routed')
    : w.routed === false || (w.proxy && !w.proxy.ok) ? h('b', { style: 'color:var(--c-negative)' }, '● Missing')
    : h('b', {}, '—');

  const acts = h('div', { class: 'adm-acts' });
  const showActs = () => acts.replaceChildren(...[
    closed || w.slug === 'demo' ? null : h('button', { type: 'button', onclick: e => { if (confirm(`Email the owner of ${w.slug} a password reset link?`)) act({ action: 'owner-reset', slug: w.slug }, e.currentTarget); } }, 'Reset owner password'),
    closed ? null : h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'proxy-sync', slug: w.slug }, e.currentTarget) }, 'Re-route Caddy'),
    closed && w.slug !== 'demo' ? h('button', { type: 'button', class: 'quietbtn danger', onclick: askRemove }, 'Remove workspace…') : null,
  ].filter(Boolean));
  const askRemove = () => {
    const typed = h('input', { placeholder: w.slug, 'aria-label': `Type ${w.slug} to confirm`, autocomplete: 'off', spellcheck: 'false' });
    const go = h('button', { type: 'button', class: 'dangerbtn', disabled: true, onclick: e => act({ action: 'remove-workspace', slug: w.slug, confirm: typed.value }, e.currentTarget) }, 'Remove for good');
    typed.addEventListener('input', () => { go.disabled = typed.value.trim().toLowerCase() !== w.slug; });
    acts.replaceChildren(h('div', { class: 'rm-ask' },
      h('p', {}, h('b', {}, `Remove ${w.name}?`), ` Its records, receipts, sign-ins and address are deleted from this server. Backups keep a copy until they age out. Type `, h('code', {}, w.slug), ' to confirm.'),
      h('div', { class: 'row' }, typed, go, h('button', { type: 'button', class: 'textbtn', onclick: showActs }, 'Cancel'))));
    typed.focus();
  };
  showActs();

  return h('div', { class: 'adm-insp' },
    h('div', { class: 'adm-ihd' },
      h('div', {},
        h('small', {}, [`${w.slug}.${base}`, w.billing?.email].filter(Boolean).join(' · ')),
        h('h2', {}, h('a', { href: `https://${w.slug}.${base}`, target: '_blank', rel: 'noopener', style: 'color:inherit;text-decoration:none' }, w.name))),
      w.billing ? h('span', { class: 'chip ' + (tone(w.billing.status) === 'ok' ? 'ok' : tone(w.billing.status) === 'bad' ? 'bad' : 'warn') }, cap(w.billing.status || 'unknown')) : null),
    h('div', { class: 'adm-cards3' },
      h('div', { class: 'adm-c3' }, h('span', {}, 'Status'), statusSel),
      h('div', { class: 'adm-c3' }, h('span', {}, 'Users / Data'), h('b', {}, `${w.users ?? '—'} · ${bytes(w.size)}`)),
      h('div', { class: 'adm-c3' }, h('span', {}, 'HTTPS Route'), routeEl)),
    h('div', { class: 'adm-note' }, h('b', {}, 'Last changed: '), ago(w.lastChange), ' · ', h('a', { href: `https://${w.slug}.${base}`, target: '_blank', rel: 'noopener' }, `Open ${w.slug}.${base} →`)),
    acts);
}

function renderFeedbackInspector(t) {
  const done = t.status === 'closed';
  const mark = async (d, undoable = true) => {
    const r = await post('/api/action', { action: 'feedback-status', id: t.id, status: d ? 'closed' : 'open' });
    loadFeedback(true); toast(r.message, undoable ? { label: 'Undo', run: () => mark(!d, false) } : undefined);
  };
  const shotUrl = `/api/feedback/shot?id=${encodeURIComponent(t.id)}`;
  const bubble = (m, i) => h('div', { class: 'fbp-m' + (m.fromAdmin ? ' me' : '') },
    h('div', { class: 'fbp-mh' }, h('b', {}, m.fromAdmin ? 'You' : t.from || 'Them'), h('span', {}, when(m.ts))),
    h('p', {}, m.body),
    i === 0 && t.shot ? h('a', { class: 'fbp-shot', href: shotUrl, target: '_blank', rel: 'noopener', title: 'Open screenshot full size' },
      h('img', { src: shotUrl, alt: 'Screenshot sent with feedback' }), h('span', {}, 'Screenshot · open full size')) : null);
  const last = t.messages[t.messages.length - 1];
  const text = h('textarea', { rows: 3, maxlength: 4000, placeholder: `Reply to ${t.from || 'them'}…`, 'aria-label': 'Reply' });
  const doneCb = h('input', { type: 'checkbox' });
  const err = h('p', { class: 'error', role: 'alert', style: 'margin:0' });
  const replyForm = h('form', { class: 'fbp-reply', onsubmit: async e => {
    e.preventDefault(); err.textContent = '';
    if (!text.value.trim()) { err.textContent = 'Write a reply first.'; text.focus(); return; }
    const btn = e.target.querySelector('button[type=submit]'); btn.disabled = true;
    try { const r = await post('/api/action', { action: 'feedback-reply', id: t.id, body: text.value, done: doneCb.checked }); toast(r.message); text.value = ''; loadFeedback(true); }
    catch (x) { err.textContent = x.message; }
    finally { btn.disabled = false; }
  } }, text, err, h('div', { class: 'fbp-send' }, h('label', {}, doneCb, 'Mark done after sending'), h('button', { type: 'submit' }, 'Send reply')));

  return h('div', { class: 'adm-insp' },
    h('div', { class: 'adm-ihd' },
      h('div', {},
        h('small', {}, `${t.workspace.name || '—'} · ${t.workspace.slug}`),
        h('h2', {}, t.from || 'Someone')),
      h('div', { class: 'row', style: 'gap:6px' },
        h('span', { class: 'chip ' + (done ? 'ok' : 'warn') }, done ? 'Done' : 'Open'),
        h('button', { type: 'button', class: 'quietbtn', style: 'min-height:32px;padding:0 12px;border-radius:999px;font-size:12.5px', onclick: () => mark(!done) }, done ? 'Reopen' : 'Mark done'),
        h('button', { type: 'button', class: 'quietbtn danger', style: 'min-height:32px;padding:0 12px;border-radius:999px;font-size:12.5px', onclick: async () => {
          const r = await post('/api/action', { action: 'feedback-delete', id: t.id }); loadFeedback(true);
          toast(r.message, { label: 'Undo', run: async () => { try { await post('/api/action', { action: 'feedback-restore', id: t.id }); loadFeedback(true); } catch (x) { toast(x.message); } } });
        } }, 'Delete'))),
    h('dl', { class: 'fbp-meta' },
      h('dt', {}, 'Sent'), h('dd', {}, when(t.created)),
      t.page ? [h('dt', {}, 'Screen'), h('dd', {}, t.page)] : null,
      t.agent ? [h('dt', {}, 'Browser'), h('dd', { title: t.agent }, shortAgent(t.agent))] : null),
    h('div', { class: 'fbp-thread' }, t.messages.map(bubble)),
    last.fromAdmin ? h('p', { class: 'fbp-seen' }, t.theyRead ? 'They’ve seen your reply.' : 'They haven’t opened your reply yet.') : null,
    replyForm);
}

function shortAgent(a) {
  const [ua, ...rest] = String(a || '').split(' · ');
  const m = (re, name) => { const x = ua.match(re); return x ? `${name} ${x[1]}` : ''; };
  const browser = m(/Edg\/(\d+)/, 'Edge') || m(/SamsungBrowser\/(\d+)/, 'Samsung Internet') || m(/Firefox\/(\d+)/, 'Firefox') || m(/CriOS\/(\d+)/, 'Chrome') || m(/Chrome\/(\d+)/, 'Chrome') || m(/Version\/(\d+)[\d.]* .*Safari/, 'Safari') || 'A browser';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : '';
  return [browser + (os ? ` on ${os}` : ''), ...rest.map(x => x.replace(/(\d+)x(\d+)/, '$1×$2'))].join(' · ');
}

start().catch(e => showAuthCard(h('section', { class: 'card narrow' }, h('p', { class: 'error' }, e.message))));

/* ---------- server settings, money, updates, downloads, restore (unchanged API logic) ---------- */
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

  const sOut = h('div', { class: 'setp-out', 'aria-live': 'polite' });
  const key = inp('secretKey', '', { type: 'text', class: 'masked', placeholder: S.stripe ? 'Paste a new key to reconnect' : 'sk_live_… or sk_test_…', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'off', 'data-lpignore': 'true', 'data-1p-ignore': 'true', 'data-bwignore': 'true' });
  const stripeP = panel('Stripe', S.stripe ? (S.stripe.mode === 'live' ? 'ok' : 'warn') : 'warn', S.stripe ? (S.stripe.mode === 'live' ? 'Live payments' : 'Test mode') : 'Not connected',
    S.stripe ? h('dl', { class: 'setp-dl' },
      h('dt', {}, 'Key'), h('dd', {}, S.stripe.key, h('small', {}, srcNote(F.STRIPE_SECRET_KEY))),
      h('dt', {}, 'Price'), h('dd', {}, S.stripe.priceId || '—'),
      h('dt', {}, 'Webhook'), h('dd', {}, S.stripe.webhook ? `${S.publicUrl}/api/stripe/webhook` : 'not set'),
      h('dt', {}, 'Last event'), h('dd', {}, H.stripe.lastEvent ? ago(H.stripe.lastEvent) : 'none yet')) : h('p', { class: 'muted small' }, 'Paste your Stripe secret key. Cabover sets up the product, price, portal and webhook.'),
    h('form', { class: 'setp-form', onsubmit: e => { e.preventDefault(); if (!key.value.trim()) return toast('Paste the secret key first.');
      if (/_live_/.test(key.value) && !confirm('Connect the LIVE Stripe account? New sign-ups will pay real money.')) return;
      saveSetting({ action: 'stripe-connect', secretKey: key.value.trim() }, e.submitter, sOut); } },
      lbl('Secret key', key, 'from Stripe → Developers → API keys'),
      h('div', { class: 'row' }, h('button', { type: 'submit' }, S.stripe ? 'Reconnect' : 'Connect Stripe'),
        S.stripe ? h('button', { type: 'button', class: 'quietbtn', onclick: e => { if (confirm('Disconnect Stripe? Sign-ups close until it’s connected again.')) saveSetting({ action: 'stripe-disconnect' }, e.currentTarget, sOut); } }, 'Disconnect') : null)),
    sOut);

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
      F.SMTP_URL?.source === 'dashboard' ? h('button', { type: 'button', class: 'quietbtn', onclick: e => saveSetting({ action: 'settings-reset', group: 'email' }, e.currentTarget, eOut) }, 'Use settings file') : null));
  const emailP = panel('Email', H.email.configured ? (H.email.lastError ? 'bad' : 'ok') : 'warn', H.email.configured ? (H.email.lastError ? 'Failing' : 'Working') : 'Not set up',
    H.email.configured ? h('p', { class: 'muted small' }, `${m.user || ''} via ${m.host || '?'} · ${srcNote(F.SMTP_URL)}`) : null, emailForm, eOut);

  const bk = H.backup || {};
  const bOut = h('div', { class: 'setp-out', 'aria-live': 'polite' });
  const localOn = h('input', { type: 'checkbox', name: 'local', checked: F.BACKUP_LOCAL?.set ? /^(1|on|yes|true)$/i.test(F.BACKUP_LOCAL.value) : !!bk.local });
  const s3Open = !!F.BACKUP_S3_BUCKET?.set;
  const backupForm = h('form', { class: 'setp-form', onsubmit: e => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(e.target));
    saveSetting({ action: 'settings-backup', ...d, local: localOn.checked }, e.submitter, bOut);
  } },
    h('label', { class: 'switch-row' }, h('span', {}, h('b', {}, 'Keep backups on this server'), h('small', {}, 'Downloadable from here.')), localOn),
    h('div', { class: 'two' }, lbl('Back up every', inp('everyHours', F.BACKUP_EVERY_HOURS?.value || '24', { inputmode: 'numeric' }), 'hours'),
      lbl('Keep on this server', inp('keepLocal', F.BACKUP_KEEP_LOCAL?.value || '7', { inputmode: 'numeric' }), 'newest')),
    h('details', { class: 'setp-more', open: s3Open }, h('summary', {}, s3Open ? 'Bucket (on)' : 'Add a bucket offsite'),
      lbl('Endpoint', inp('s3Endpoint', F.BACKUP_S3_ENDPOINT?.value, { placeholder: 'https://s3.us-west-004.backblazeb2.com' })),
      h('div', { class: 'two' }, lbl('Bucket', inp('s3Bucket', F.BACKUP_S3_BUCKET?.value)), lbl('Region', inp('s3Region', F.BACKUP_S3_REGION?.value || 'us-east-1'))),
      lbl('Access key ID', inp('s3AccessKey', F.BACKUP_S3_ACCESS_KEY?.value, { autocomplete: 'off' })),
      lbl('Secret access key', inp('s3SecretKey', '', { type: 'text', class: 'masked', placeholder: F.BACKUP_S3_SECRET_KEY?.set ? 'Saved' : '', autocomplete: 'off' })),
      lbl('Keep in bucket', inp('keepRemote', F.BACKUP_KEEP_REMOTE?.value || '30', { inputmode: 'numeric' })),
      s3Open ? h('button', { type: 'button', class: 'quietbtn', onclick: e => saveSetting({ action: 'settings-backup', s3Off: true, local: localOn.checked }, e.currentTarget, bOut) }, 'Stop using bucket') : null),
    h('details', { class: 'setp-more', open: !!F.BACKUP_TO_DIR?.set }, h('summary', {}, 'Mounted folder'),
      lbl('Folder', inp('toDir', F.BACKUP_TO_DIR?.value, { placeholder: '/mnt/nas/cabover' }))),
    h('div', { class: 'row' }, h('button', { type: 'submit' }, 'Save backups')));
  const snaps = bk.localSnapshots || [];
  const backupP = panel('Backups', !bk.destinations?.length ? 'bad' : bk.offsite ? (bk.last && !bk.last.ok ? 'bad' : 'ok') : 'warn',
    !bk.destinations?.length ? 'Off' : bk.destinations.join(' + '),
    snaps.length ? h('div', { class: 'snaps' }, h('b', {}, 'On this server'), snaps.map((x, i) => h('div', { class: 'snap' },
      h('span', {}, new Date(x.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }), h('small', {}, bytes(x.size) + ' + receipts')),
      h('a', { class: 'button small-btn' + (i ? ' quietlink' : ''), href: `/api/backup/download?name=${encodeURIComponent(x.name)}`, download: '' }, 'Download')))) : null,
    bk.destinations?.length ? h('button', { type: 'button', class: 'quietbtn', onclick: e => act({ action: 'backup-now' }, e.currentTarget) }, 'Back up now') : null,
    backupForm, bOut);

  return h('section', { class: 'sec' }, h('h2', {}, 'Server settings', h('small', {}, S.pendingRestart ? 'saved changes wait for a restart' : 'saved encrypted')),
    h('div', { class: 'setgrid' }, stripeP, emailP, backupP));
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = k => `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
let costDraft = null;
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
  const t = m.typical;
  const strip = h('div', { class: 'money-strip' },
    cell('This month so far', m.thisMonth.profit, `paid ${usd0.format(m.thisMonth.paid)} · running ${usd0.format(m.thisMonth.costs)}`),
    cell(`Last month (${MONTHS[+m.lastMonth.month.slice(5) - 1]})`, m.lastMonth.profit, `paid ${usd0.format(m.lastMonth.paid)} · fees ${usd0.format(m.lastMonth.fees)}`),
    cell('Last 12 months', m.year.profit, `paid ${usd0.format(m.year.paid)} · fees ${usd0.format(m.year.fees)}${feePct}`),
    t ? cell('A typical month now', t.profit, `${t.paying} paying × ${usd0.format(t.price)}`) : null);
  const table = h('details', { class: 'box money-months' }, h('summary', {}, 'Month by month'),
    h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Month', 'Paid', 'Refunds', 'Stripe fees', 'Landed', 'Running', 'Profit'].map((x, i) => h('th', { class: i ? 'num' : '' }, x)))),
      h('tbody', {}, m.months.map(r => h('tr', {}, h('td', {}, monthName(r.month)), ...[r.paid, r.refunds, -r.fees, r.net, -r.costs].map(v => h('td', { class: 'num' }, v ? usd.format(v) : '—')),
        h('td', { class: 'num' }, h('b', { class: r.profit < 0 ? 'bad' : '' }, usd.format(r.profit)))))))));
  return h('section', { class: 'sec money' },
    h('h2', {}, 'Money', h('small', {}, S.connected ? (S.error ? 'Stripe error' : S.fetched ? `from Stripe, ${ago(S.fetched)}` : 'from Stripe') : 'running costs only'), refreshBtn),
    !S.connected ? h('p', { class: 'muted small', style: 'margin:0' }, 'Connect Stripe under Server & Backups to include customer payments and fees.') : null,
    strip, table, costsEditor(m));
}
function costsEditor(m) {
  const list = costDraft || m.costs.map(c => ({ ...c }));
  const box = h('div', { class: 'box costs' });
  const total = () => list.reduce((a, c) => a + (+c.amount || 0) / (c.every === 'year' ? 12 : 1), 0);
  const paint = () => {
    const rows = list.map((c, i) => h('div', { class: 'cost-row' },
      h('input', { value: c.name, placeholder: i ? 'What it is' : 'Server (OVHcloud VPS)', maxlength: 60, 'aria-label': 'What it is', oninput: e => { c.name = e.target.value; costDraft = list; } }),
      h('label', { class: 'cost-amt' }, '$', h('input', { type: 'number', step: '0.01', min: '0', inputmode: 'decimal', value: c.amount ?? '', placeholder: '0.00', oninput: e => { c.amount = e.target.value; costDraft = list; sum.textContent = sumText(); } })),
      h('select', { onchange: e => { c.every = e.target.value; costDraft = list; sum.textContent = sumText(); } }, [['month', 'a month'], ['year', 'a year']].map(([v, l]) => h('option', { value: v, selected: c.every === v }, l))),
      h('button', { type: 'button', class: 'textbtn', onclick: () => { list.splice(i, 1); costDraft = list; paint(); } }, '✕')));
    const sumText = () => `Comes to ${usd.format(total())} a month, ${usd0.format(total() * 12)} a year.`;
    const sum = h('p', { class: 'small', style: 'margin:0;font-weight:700' }, sumText());
    box.replaceChildren(h('div', { class: 'costs-head' }, h('h3', {}, 'Running costs'), h('small', {}, 'Server, domain, email, anything paid to run Cabover.')),
      ...rows, h('div', { class: 'row' },
        h('button', { type: 'button', class: 'quietbtn', onclick: () => { list.push({ name: '', amount: '', every: 'month' }); costDraft = list; paint(); } }, '+ Add a cost'),
        h('button', { type: 'button', onclick: e => {
          const items = list.filter(c => String(c.name).trim() || c.amount !== '').map(c => ({ name: c.name, amount: +c.amount || 0, every: c.every }));
          const btn = e.currentTarget; btn.disabled = true;
          post('/api/action', { action: 'costs-save', items }).then(r => { costDraft = null; toast(r.message); dashboard(); }).catch(x => { toast(x.message); btn.disabled = false; });
        } }, 'Save running costs')), sum);
  };
  if (!list.length) list.push({ name: '', amount: '', every: 'month' });
  paint();
  return box;
}

let updating = null;
function updatesSection(fresh = false) {
  const sec = h('section', { class: 'sec updates' }, h('h2', {}, 'Updates'), h('div', { class: 'box upd' }, h('span', { class: 'muted small' }, 'Checking…')));
  api('/api/update' + (fresh ? '?fresh=1' : '')).then(u => { sec.replaceWith(updatesView(u)); if (updating) watchUpdate(); }).catch(() => sec.querySelector('.upd').replaceChildren(h('span', { class: 'muted small' }, 'Couldn’t check for updates.')));
  return sec;
}
function updatesView(u) {
  const box = h('div', { class: 'box upd' });
  const st = u.status, busy = updating || u.pending || (st?.state === 'running' && Date.now() / 1000 - st.started < 900);
  const parts = [h('div', { style: 'display:flex;gap:8px;align-items:baseline' }, h('span', { class: 'muted' }, 'Running'), h('b', {}, u.running ? u.running.commit : `Cabover ${u.version}`))];
  if (!u.helper) parts.push(h('p', { class: 'small', style: 'margin:0' }, 'To update from here, run ', h('code', {}, 'sudo cabover update'), ' once on the server.'));
  else if (busy) parts.push(h('p', { class: 'small', style: 'margin:0;display:flex;align-items:center;gap:8px' }, h('span', { class: 'spin' }), 'Updating Cabover…'));
  else {
    const n = u.newer;
    parts.push(h('p', { class: 'small', style: 'margin:0' }, n?.behind ? `${n.behind} newer change(s) on GitHub.` : n ? 'Up to date with GitHub.' : (u.checkError ? `Couldn’t reach GitHub (${u.checkError}).` : '')));
    parts.push(h('div', { class: 'row' },
      h('button', { type: 'button', class: n && !n.behind ? 'quietbtn' : '', onclick: e => {
        if (!confirm('Update Cabover now?')) return;
        const btn = e.currentTarget, sec = btn.closest('.updates');
        btn.disabled = true;
        post('/api/action', { action: 'update-now' }).then(r => {
          toast(r.message);
          updating = { since: Date.now(), startedBefore: u.started };
          sec?.replaceWith(updatesSection());
        }).catch(x => { btn.disabled = false; toast(x.message); });
      } }, n && !n.behind ? 'Update anyway' : 'Update Cabover'),
      h('button', { type: 'button', class: 'textbtn', onclick: e => e.currentTarget.closest('.updates').replaceWith(updatesSection(true)) }, 'Check again')));
  }
  box.replaceChildren(...parts);
  return h('section', { class: 'sec updates' }, h('h2', {}, 'Updates'), box);
}
function watchUpdate() {
  if (watchUpdate.t) return;
  watchUpdate.t = setInterval(async () => {
    let u = null; try { u = await api('/api/update'); } catch {}
    if (u && ((u.status && u.status.state !== 'running' && u.status.finished * 1000 >= updating.since - 5000) || (u.started !== updating.startedBefore && !u.pending))) {
      clearInterval(watchUpdate.t); watchUpdate.t = null; updating = null; dashboard();
    } else if (Date.now() - updating.since > 15 * 60e3) { clearInterval(watchUpdate.t); watchUpdate.t = null; updating = null; dashboard(); }
  }, 3000);
}

let dlShow = 'all', dlAll = false;
function downloadsSection(D) {
  const sec = h('section', { class: 'sec dl' });
  if (!D) return sec;
  const WHAT = r => r.kind === 'desktop' ? `Desktop app${r.detail ? ` (${{ windows: 'Windows', mac: 'Mac', linux: 'Linux' }[r.detail] || r.detail})` : ''}` : r.kind === 'backup' ? 'Data backup' : r.source === 'home' ? 'Free self-host download' : 'Self-host package';
  const draw = () => {
    const rows = D.rows.filter(r => dlShow === 'all' || r.source === dlShow), TAKE = 8;
    sec.replaceChildren(h('h2', {}, 'Self-host & app downloads'),
      h('div', { class: 'box' },
        h('div', { class: 'dl-stats' },
          h('div', {}, h('b', {}, String(D.home.recent)), h('span', {}, 'from the home page'), h('small', {}, `last 30d · ${D.home.all} total`)),
          h('div', {}, h('b', {}, String(D.app.recent)), h('span', {}, 'from inside a company'), h('small', {}, `last 30d · ${D.app.businesses} business(es)`))),
        h('div', { class: 'fpills' }, [['all', 'All'], ['home', 'Home page'], ['app', 'Companies']].map(([v, l]) =>
          h('button', { type: 'button', 'aria-pressed': String(dlShow === v), onclick: () => { dlShow = v; dlAll = false; draw(); } }, l))),
        rows.length ? h('ul', { class: 'dl-list' }, rows.slice(0, dlAll ? 200 : TAKE).map(r => h('li', {},
          h('span', { class: 'dl-who' }, r.workspace ? [h('b', {}, r.workspace.name || r.workspace.slug), h('small', {}, `${r.user || 'someone'} · ${r.workspace.slug}`)] : [h('b', {}, 'Home page visitor'), h('small', {}, r.detail || 'Unknown')]),
          h('span', {}, WHAT(r)), h('small', { class: 'dl-when' }, when(r.ts))))) : h('p', { class: 'muted small', style: 'margin:0' }, 'No downloads yet.'),
        rows.length > TAKE && !dlAll ? h('button', { type: 'button', class: 'quietbtn', onclick: () => { dlAll = true; draw(); } }, `Show ${Math.min(rows.length, 200) - TAKE} more`) : null));
  };
  draw();
  return sec;
}

const PLACE = { local: 'this server', bucket: 'bucket', folder: 'mounted folder' };
let restorePick = null;
function restoreSection() {
  const sec = h('section', { class: 'sec restore' }, h('h2', {}, 'Restore from backup'), h('div', { class: 'box rst' }, h('span', { class: 'muted small' }, 'Looking for backups…')));
  const box = sec.querySelector('.rst');
  api('/api/restore/backups').then(cat => {
    if (cat.off) return box.replaceChildren(h('p', { class: 'muted small', style: 'margin:0' }, 'Backups are off.'));
    if (!cat.backups.length) return box.replaceChildren(h('p', { class: 'muted small', style: 'margin:0' }, 'No backups yet.'), ...cat.problems.map(p => h('p', { class: 'error small' }, p)));
    const label = x => `${x.at ? new Date(x.at).toLocaleString(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : x.name} · ${PLACE[x.where] || x.label}`;
    const sel = h('select', { 'aria-label': 'Backup' }, cat.backups.map(x => h('option', { value: `${x.where}|${x.name}`, selected: restorePick === `${x.where}|${x.name}` }, label(x))));
    const list = h('div', { class: 'rst-list' });
    const open = () => {
      restorePick = sel.value;
      const [where, name] = sel.value.split('|');
      list.replaceChildren(h('p', { class: 'muted small' }, 'Opening backup…'));
      api(`/api/restore/contents?where=${encodeURIComponent(where)}&name=${encodeURIComponent(name)}`)
        .then(r => list.replaceChildren(restoreList(where, name, r.companies)))
        .catch(x => list.replaceChildren(h('p', { class: 'error small' }, x.message)));
    };
    box.replaceChildren(h('div', { class: 'row' }, sel, h('button', { type: 'button', onclick: open }, 'Open')), list);
    if (restorePick && cat.backups.some(x => `${x.where}|${x.name}` === restorePick)) open();
  }).catch(x => box.replaceChildren(h('p', { class: 'error small' }, x.message)));
  return sec;
}
function restoreList(where, name, companies) {
  if (!companies.length) return h('p', { class: 'muted small' }, 'No companies in this backup.');
  const size = n => (n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const rows = companies.map(c => {
    const acts = h('div', { class: 'row' });
    const show = () => acts.replaceChildren(c.takenBy ? h('small', { class: 'muted' }, `Address used by ${c.takenBy}`)
      : !c.hasRecords ? h('small', { class: 'muted' }, 'No records')
        : h('button', { type: 'button', class: 'textbtn', onclick: () => {
          const typed = h('input', { placeholder: c.slug, autocomplete: 'off', spellcheck: 'false' });
          const go = h('button', { type: 'button', class: 'dangerbtn', disabled: true, onclick: e => act({ action: 'restore-company', where, name, id: c.id, confirm: typed.value }, e.currentTarget) }, c.now === 'removed' ? 'Bring back' : 'Restore');
          typed.addEventListener('input', () => { go.disabled = typed.value.trim().toLowerCase() !== c.slug; });
          acts.replaceChildren(h('div', { class: 'rm-ask' }, h('p', {}, 'Type ', h('code', {}, c.slug), ' to confirm.'), h('div', { class: 'row' }, typed, go, h('button', { type: 'button', class: 'textbtn', onclick: show }, 'Cancel'))));
          typed.focus();
        } }, c.now === 'removed' ? 'Bring back…' : 'Restore…'));
    show();
    return h('div', { class: 'rst-row' },
      h('div', { class: 'rst-name' }, h('b', {}, c.name), h('small', {}, `${c.slug} · ${c.receipts} receipt(s) · ${size(c.size)}`)),
      acts);
  });
  return h('div', {}, h('div', { class: 'rst-rows' }, rows));
}
