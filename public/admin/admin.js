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
  $who.replaceChildren(h('span', { class: 'muted' }, s.operator.username),
    h('button', { type: 'button', class: 'quiet small-btn', onclick: async () => { await post('/api/logout'); start(); } }, 'Sign out'));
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
  $who.replaceChildren();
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
    if (r.link) prompt('New setup link (also emailed):', r.link);
  } catch (x) { toast(x.message); }
  finally { if (btn) btn.disabled = false; }
  dashboard();
}

let timer;
async function dashboard() {
  clearTimeout(timer);
  let d;
  try { d = await api('/api/overview'); } catch (x) { if (x.status === 401) return login(); $main.replaceChildren(h('p', { class: 'error' }, x.message)); return; }
  const H = d.health;
  const tile = (k, v, sub, tone) => h('div', { class: `tile ${tone || ''}` }, h('span', {}, k), h('b', {}, v), sub ? h('small', {}, sub) : null);
  const diskPct = H.disk ? Math.round(H.disk.free / H.disk.total * 100) : null;
  const caddy = H.proxy.caddy;
  const fixBtn = p => (p.fix ? h('button', { type: 'button', class: 'small-btn', onclick: e => act(p.fix, e.currentTarget) }, p.fix.label) : null);
  const statusSel = w => h('select', { class: 'small', 'aria-label': `Status of ${w.slug}`, onchange: e => {
    if (e.target.value === 'closed' && !confirm(`Close ${w.slug}? Its address stops working and its proxy route is removed. Data is kept.`)) { e.target.value = w.status; return; }
    act({ action: 'set-status', slug: w.slug, status: e.target.value });
  } }, ['active', 'readonly', 'closed'].map(s => h('option', { value: s, selected: s === w.status }, s)));
  const chip = (text, tone) => h('span', { class: `chip ${tone || ''}` }, text);
  const testTo = h('input', { type: 'email', placeholder: 'you@example.com', 'aria-label': 'Send a test email to', style: 'min-height:36px;padding:6px 10px' });

  $main.replaceChildren(
    h('div', { class: 'pagehead' }, h('h1', {}, 'Cabover admin'), h('span', { class: 'muted', style: 'font-size:13px' }, `Updated ${new Date().toLocaleTimeString()} · refreshes every minute`)),
    h('section', { style: 'display:flex;flex-direction:column;gap:8px' }, h('h2', { style: 'margin:0' }, d.problems.length ? `Needs attention (${d.problems.length})` : 'Needs attention'),
      d.problems.length ? d.problems.map(p => h('div', { class: `prob ${p.level}` }, h('div', {}, h('b', {}, p.title), p.detail ? h('small', {}, p.detail) : null), fixBtn(p)))
        : h('div', { class: 'prob' }, h('div', {}, h('b', {}, 'All clear'), h('small', {}, 'No problems found.')))),
    h('section', { class: 'tiles' },
      tile('Workspaces', String(d.workspaces.filter(w => w.status !== 'closed').length), `${d.workspaces.filter(w => w.status === 'readonly').length} read-only`),
      tile('Disk free', H.disk ? `${diskPct}%` : '—', H.disk ? `${bytes(H.disk.free)} of ${bytes(H.disk.total)} · data ${bytes(H.dataSize)}` : '', diskPct != null && diskPct < 10 ? 'bad' : ''),
      tile('Email', H.email.configured ? (H.email.lastError ? 'Failing' : 'Working') : 'Not set up', H.email.lastError ? ago(H.email.lastError.ts) : '', H.email.configured && !H.email.lastError ? 'good' : 'bad'),
      tile('Stripe', H.stripe.configured ? 'Connected' : 'Not set up', H.stripe.lastEvent ? `last event ${ago(H.stripe.lastEvent)}` : 'no events yet', H.stripe.configured ? 'good' : ''),
      tile('Caddy', caddy ? (caddy.ok ? 'Answering' : 'Not answering') : (H.proxy.enabled ? 'Hook set up' : 'Not set up'), caddy?.ok ? `${caddy.routes} customer routes` : caddy?.error || '', caddy ? (caddy.ok ? 'good' : 'bad') : ''),
      H.backup ? (H.backup.destinations.length
        ? tile('Backups', H.backup.lastOk ? ago(H.backup.lastOk.at) : 'None yet',
          [`to ${H.backup.destinations.join(' + ')}`, H.backup.lastOk ? `${H.backup.lastOk.files} receipts` : ''].filter(Boolean).join(' · '),
          H.backup.last && !H.backup.last.ok ? 'bad' : H.backup.lastOk ? 'good' : '')
        : tile('Backups', 'Off', 'no offsite place set', 'bad')) : null,
      tile('Server', `up ${dur(H.uptime)}`, `v${H.version} · Node ${H.node} · ${bytes(H.memory)} RAM · load ${H.load.toFixed(2)}/${H.cpus}`)),
    h('section', { class: 'panel' }, h('h2', {}, 'Business cards'),
      h('p', { class: 'muted', style: 'margin:0;font-size:13px' }, 'People who scanned the QR code on the card (it opens /card). Counts only; nothing about who scanned is kept.'),
      h('div', { class: 'tiles' },
        tile('Scans', String(d.cards.scans), `${d.cards.scansRecent} in the last ${d.cards.days} days${d.cards.lastScan ? ` · last ${d.cards.lastScan}` : ''}`),
        tile('People', String(d.cards.people), `${d.cards.peopleRecent} in the last ${d.cards.days} days · repeat scans not counted`),
        tile('Trials started', String(d.cards.trials), `${d.cards.started - d.cards.trials} more began sign-up but didn’t finish checkout`, d.cards.trials ? 'good' : ''),
        tile('Paying', String(d.cards.paying), d.cards.trials ? `${Math.round(d.cards.paying / d.cards.trials * 100)}% of card trials` : 'after the free trial', d.cards.paying ? 'good' : ''))),
    h('section', { class: 'panel' }, h('h2', {}, 'Workspaces'),
      h('div', { class: 'scroll' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, ['Address', 'Business', 'Status', 'Billing', 'Users', 'Data', 'Last change', 'Route', ''].map(x => h('th', {}, x)))),
        h('tbody', {}, d.workspaces.length ? d.workspaces.map(w => h('tr', {},
          h('td', {}, h('a', { href: `https://${w.slug}.${location.hostname.replace(/^admin\./, '')}`, target: '_blank', rel: 'noopener' }, w.slug)),
          h('td', { class: 'wrap' }, w.name, w.billing?.email ? h('br') : null, w.billing?.email ? h('small', { class: 'muted' }, w.billing.email) : null),
          h('td', {}, statusSel(w)),
          h('td', {}, w.billing ? chip(w.billing.status || 'unknown', ['active', 'trialing'].includes(w.billing.status) ? 'ok' : ['past_due'].includes(w.billing.status) ? 'warn' : 'bad') : chip('none')),
          h('td', {}, w.users ?? '—'), h('td', {}, bytes(w.size)), h('td', {}, ago(w.lastChange)),
          h('td', {}, w.routed === true ? chip('routed', 'ok') : w.routed === false ? chip('missing', 'bad') : w.proxy ? chip(w.proxy.ok ? 'ok' : 'failed', w.proxy.ok ? 'ok' : 'bad') : chip('—')),
          h('td', {}, h('div', { class: 'row', style: 'gap:6px;flex-wrap:nowrap' },
            h('button', { type: 'button', class: 'quiet small-btn', onclick: e => act({ action: 'proxy-sync', slug: w.slug }, e.currentTarget) }, 'Re-route'),
            h('button', { type: 'button', class: 'quiet small-btn', onclick: e => { if (confirm(`Email the owner of ${w.slug} a password reset link?`)) act({ action: 'owner-reset', slug: w.slug }, e.currentTarget); } }, 'Owner reset')))))
          : h('tr', {}, h('td', { colspan: 9, class: 'muted' }, 'No workspaces yet.')))))),
    h('section', { class: 'panel' }, h('h2', {}, 'Sign-ups'),
      h('div', { class: 'scroll' }, h('table', { class: 'grid' },
        h('thead', {}, h('tr', {}, ['Started', 'Business', 'Email', 'State', ''].map(x => h('th', {}, x)))),
        h('tbody', {}, d.signups.length ? d.signups.slice(0, 40).map(s => h('tr', {},
          h('td', {}, ago(s.created)), h('td', { class: 'wrap' }, s.business, s.source === 'card' ? [' ', chip('card')] : null), h('td', {}, s.email),
          h('td', {}, s.state === 'pending' ? chip('didn’t pay') : s.state === 'ready' ? chip('paid, not set up', 'warn') : chip(`done · ${s.slug}`, 'ok')),
          h('td', {}, s.state === 'ready' ? h('button', { type: 'button', class: 'quiet small-btn', onclick: e => act({ action: 'resend-setup', id: s.id }, e.currentTarget) }, 'New setup link') : null)))
          : h('tr', {}, h('td', { colspan: 5, class: 'muted' }, 'No sign-ups yet.')))))),
    h('section', { class: 'panel' }, h('h2', {}, 'Tools'),
      h('div', { class: 'row' }, testTo, h('button', { type: 'button', class: 'small-btn', onclick: e => act({ action: 'test-email', to: testTo.value }, e.currentTarget) }, 'Send test email')),
      h('div', { class: 'row' },
        H.backup?.destinations.length ? h('button', { type: 'button', class: 'small-btn', onclick: e => act({ action: 'backup-now' }, e.currentTarget) }, 'Back up now') : null,
        h('button', { type: 'button', class: 'quiet small-btn', onclick: e => act({ action: 'proxy-sync-all' }, e.currentTarget) }, 'Re-add every route to Caddy'),
        h('button', { type: 'button', class: 'quiet small-btn', onclick: e => act({ action: 'prune-signups' }, e.currentTarget) }, 'Clear old unpaid sign-ups'),
        h('button', { type: 'button', class: 'danger small-btn', onclick: e => { if (confirm('Restart Cabover now? Everyone is disconnected for a few seconds.')) act({ action: 'restart' }, e.currentTarget); } }, 'Restart Cabover'))),
    h('section', { class: 'panel' }, h('h2', {}, 'Recent events'),
      h('div', { class: 'log' }, d.log.length ? d.log.map(l => h('div', { class: l.level }, `${new Date(l.ts).toLocaleString()}  ${l.level.toUpperCase()}  ${l.msg}`)) : h('div', {}, 'Nothing logged yet.'))));
  timer = setTimeout(() => { if (!document.querySelector('dialog[open]') && document.visibilityState === 'visible') dashboard(); }, 60e3);
}

start().catch(e => $main.replaceChildren(h('p', { class: 'error' }, e.message)));
