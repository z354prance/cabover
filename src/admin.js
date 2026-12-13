'use strict';
// The operator dashboard for the hosted service, at admin.<BASE_DOMAIN>.
// It shows the health of the server and the services Cabover depends on, every workspace and sign-up, and a list of
// problems with one-click fixes. It never opens customers' bookkeeping records.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { send, readJSON, parseCookies, serveStatic } = require('./http');
const { hashPassword, verifyPassword, checkPassword, Limiter, clientIp, userError } = require('./auth');
const { seal, open, sha256, randomToken, toBuffer } = require('./crypto');
const { DEFAULT_THEME, themeCss } = require('./theme');
const { STATUSES } = require('./control');
const { loadConfig, s3Endpoint, s3Region } = require('./config');
const { readSettings, writeSettings, merged, fingerprint, KEYS, SECRET } = require('./server-settings');
const { summarize, validateCosts, monthlyCost, moneyView } = require('./money');

const COOKIE = 'cabover_admin';
const PUBLIC = path.join(__dirname, '..', 'public');
const VERSION = (() => { try { return require('../package.json').version; } catch { return '?'; } })();
const STARTED = Date.now();

const { B32, base32, totpAt, totpMatch } = require('./totp');

function dirSize(dir) {
  let n = 0;
  try { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size; } } catch {}
  return n;
}
function lastChange(dir) {
  let t = 0;
  for (const f of ['workspace.db', 'workspace.db-wal']) { try { t = Math.max(t, fs.statSync(path.join(dir, f)).mtimeMs); } catch {} }
  return t || null;
}

/** A one-time code (valid one hour) to create an operator account. Printed by: node src/cli.js admin-setup */
function issueAdminSetupCode(control) {
  const code = Array.from(crypto.randomBytes(10), b => B32[b % 32]).join('').replace(/(.{5})(?=.)/g, '$1-');
  control.setKV('admin_setup', { hash: sha256(code.replace(/-/g, '')), until: Date.now() + 3600e3 });
  return code;
}

function createAdmin({ config, control, pool, accountsFor, mailer, proxy, stripe, site, log, backups }) {
  const db = control.db;
  const q = {
    count: db.prepare('SELECT COUNT(*) AS n FROM operators WHERE disabled=0'),
    byName: db.prepare('SELECT * FROM operators WHERE username=?'),
    byId: db.prepare('SELECT * FROM operators WHERE id=?'),
    add: db.prepare('INSERT INTO operators(id,username,pw_hash,totp,created) VALUES(?,?,?,?,?)'),
    totpLast: db.prepare('UPDATE operators SET totp_last=? WHERE id=?'),
    sesAdd: db.prepare('INSERT INTO op_sessions(token_hash,operator_id,created,expires) VALUES(?,?,?,?)'),
    sesGet: db.prepare('SELECT o.* FROM op_sessions s JOIN operators o ON o.id=s.operator_id WHERE s.token_hash=? AND s.expires>? AND o.disabled=0'),
    sesDel: db.prepare('DELETE FROM op_sessions WHERE token_hash=?'),
    sesPurge: db.prepare('DELETE FROM op_sessions WHERE expires<?'),
  };
  const limiter = new Limiter({ max: 8, windowMs: 15 * 60e3 });
  const pendingSetup = new Map(); // setup token -> {username, pwHash, secret, until}
  const secretOf = op => open(control.masterKey, toBuffer(op.totp), 'op-totp:' + op.id);
  const SESSION_MS = 12 * 3600e3;
  let sizeCache = { at: 0, sizes: {} };

  /* ---- money: Stripe's payments and fees by month, less running costs (read-only from Stripe; cached 15 minutes) ---- */
  let moneyCache = { at: 0, tz: '', summary: null, error: null, fetched: 0 }, priceCache = { at: 0, value: null };
  const priceLabelAmount = () => { const m = String(config.priceLabel || '').match(/\$?\s*(\d+(?:\.\d+)?)/); return m ? +m[1] : null; };
  async function monthlyPrice() {
    if (stripe && config.stripe?.priceId && Date.now() - priceCache.at > 864e5) {
      try { const p = await stripe.price(config.stripe.priceId); const a = p.unit_amount / 100; priceCache = { at: Date.now(), value: p.recurring?.interval === 'year' ? a / 12 : a }; } catch { priceCache = { at: Date.now() - 864e5 + 600e3, value: null }; }
    }
    return priceCache.value ?? priceLabelAmount();
  }
  async function money(tzIn, fresh) {
    let tz = 'UTC';
    try { if (tzIn) { new Intl.DateTimeFormat('en', { timeZone: tzIn }); tz = tzIn; } } catch {}
    const now = Date.now();
    if (stripe && (fresh || now - moneyCache.at > 15 * 60e3 || moneyCache.tz !== tz)) {
      try {
        const txns = await stripe.balanceTransactions({ from: Math.floor(now / 1000) - 400 * 86400, to: Math.floor(now / 1000) + 60 });
        moneyCache = { at: now, tz, summary: summarize(txns, tz), error: null, fetched: now };
      } catch (e) { moneyCache = { ...moneyCache, at: now, tz, error: e.message }; }
    }
    const costs = control.getKV('running_costs') || [];
    const paying = control.list().filter(w => w.slug !== 'demo' && control.billing(w.id)?.sub_status === 'active').length;
    const view = moneyView({ summary: moneyCache.summary, costs, paying, price: await monthlyPrice(), now, tz });
    return { stripe: { connected: !!stripe, fetched: moneyCache.fetched || null, error: moneyCache.error, otherCurrencies: moneyCache.summary?.otherCurrencies || [] }, costs, tz, ...view };
  }

  const isHttps = req => req.socket.encrypted || (config.trustProxy > 0 && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
  const setCookie = (req, res, value, maxAge) => res.setHeader('Set-Cookie',
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`);
  const audit = (op, msg) => log.note(`admin ${op.username}: ${msg}`);

  /* ---- updates: the button asks the server to run its own update (deploy/install-update-helper.sh sets that up) ---- */
  const updDir = () => path.join(control.dataDir, 'update');
  const readJsonFile = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  let ghCache = { at: 0, key: '', value: null, error: null };
  /** Newer commits on the branch the server runs, from GitHub's public API (no token; cached 30 minutes). */
  async function newerOnGitHub(v) {
    const m = String(v?.remote || '').match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/);
    if (!m || !/^[0-9a-f]{40}$/.test(v.commit || '')) return null;
    const key = v.commit + (v.branch || '');
    if (ghCache.key === key && Date.now() - ghCache.at < 30 * 60e3) return ghCache.value;
    try {
      const r = await fetch(`https://api.github.com/repos/${m[1]}/${m[2]}/compare/${v.commit}...${encodeURIComponent(v.branch || 'main')}`,
        { headers: { 'User-Agent': 'Cabover', Accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
      const j = await r.json();
      const value = { behind: j.ahead_by || 0, changes: (j.commits || []).slice(-8).reverse().map(c => ({ sha: c.sha.slice(0, 7), title: String(c.commit?.message || '').split('\n')[0].slice(0, 140), date: c.commit?.author?.date || null })) };
      ghCache = { at: Date.now(), key, value, error: null };
      return value;
    } catch (e) { ghCache = { at: Date.now(), key, value: null, error: e.message }; return null; }
  }
  /** Restores one company, routes its address again, and says what happened. */
  async function restoreOne(op, where, name, c) {
    const r = await backups.restoreCompany(where, name, c.id);
    sizeCache.at = 0;
    if (r.workspace.status !== 'closed') { try { const p = await proxy.add(r.workspace.slug, `${r.workspace.slug}.${config.baseDomain}`, site.workspaceUrl(r.workspace.slug)); control.setProxyState(r.workspace.id, p); } catch {} }
    audit(op, `restored ${c.slug} from backup ${name} (${where})`);
    return `${c.name} is restored from that backup, with ${r.files} receipt${r.files === 1 ? '' : 's'}${r.missing ? ` (${r.missing} couldn’t be found)` : ''}.` +
      (r.cameBack ? ` It had been removed and is back at its address, ${r.workspace.status}.` : ' What it had before is set aside on the server for 30 days, in replaced/.');
  }
  async function updateView(fresh) {
    const d = updDir(), v = readJsonFile(path.join(d, 'version.json')), st = readJsonFile(path.join(d, 'status.json'));
    if (fresh) ghCache.at = 0;
    let log = ''; try { log = fs.readFileSync(path.join(d, 'last.log'), 'utf8').slice(-4000); } catch {}
    return {
      helper: !!v?.helper, version: VERSION, started: STARTED,
      running: v ? { commit: String(v.commit || '').slice(0, 7), date: v.date || null, title: v.title || '', branch: v.branch || '' } : null,
      status: st, pending: fs.existsSync(path.join(d, 'request')), log,
      newer: v?.helper ? await newerOnGitHub(v) : null, checkError: v?.helper ? ghCache.error : null,
    };
  }


  /* ---------- server settings (Stripe, email, backups) ---------- */
  const fileEnv = config.fileEnv || process.env;
  /** Restarts Cabover so new settings take effect (the container's restart policy brings it back). */
  const restartSoon = () => { if (fileEnv.CABOVER_NO_RESTART === '1') return false; setTimeout(() => process.exit(0), 800).unref?.(); return true; };
  const effective = () => merged(fileEnv, readSettings(control));
  function settingsView() {
    const over = readSettings(control), env = effective();
    const fields = {};
    for (const k of KEYS) {
      const v = env[k];
      fields[k] = { set: v !== undefined && v !== '', source: k in over ? 'dashboard' : (fileEnv[k] ? 'file' : null), ...(SECRET.has(k) ? {} : { value: v ?? '' }) };
    }
    // Email: the parts of SMTP_URL, without the password.
    let smtp = null;
    if (env.SMTP_URL) { try { const u = new URL(env.SMTP_URL); smtp = { host: u.hostname, port: u.port || (u.protocol === 'smtps:' ? '465' : '587'), security: u.protocol === 'smtps:' ? 'ssl' : 'starttls', user: decodeURIComponent(u.username), hasPassword: !!u.password }; } catch {} }
    const sk = env.STRIPE_SECRET_KEY || '';
    const stripeView = sk ? { mode: /_live_/.test(sk) ? 'live' : 'test', key: `${sk.slice(0, 8)}…${sk.slice(-4)}`, priceId: env.STRIPE_PRICE_ID || '', webhook: !!env.STRIPE_WEBHOOK_SECRET, portal: env.STRIPE_PORTAL_CONFIG || '' } : null;
    return { fields, smtp, stripe: stripeView, publicUrl: config.publicUrl, pendingRestart: fingerprint(control, over) !== control.getKV('server_settings_applied') };
  }
  /** Checks the combined settings would start, then saves them and restarts. */
  function saveSettings(op, changes, what) {
    const next = { ...readSettings(control) };
    for (const [k, v] of Object.entries(changes)) {
      if (!KEYS.includes(k)) throw userError(`Unknown setting ${k}.`);
      if (v === null) delete next[k]; else next[k] = String(v).trim();
    }
    try { loadConfig(merged(fileEnv, next)); } catch (e) { throw userError(e.message); }
    writeSettings(control, next);
    audit(op, `changed ${what} settings`);
    const restarting = restartSoon();
    return { ok: true, restarting, message: restarting ? `${what[0].toUpperCase() + what.slice(1)} settings saved. Cabover is restarting to use them; this page reloads in a few seconds.` : `${what[0].toUpperCase() + what.slice(1)} settings saved. Restart Cabover to use them.` };
  }

  /* ---------- what the dashboard shows ---------- */
  async function overview() {
    const now = Date.now();
    const list = control.list();
    const proxyStates = control.proxyStates();
    if (now - sizeCache.at > 60e3) sizeCache = { at: now, sizes: Object.fromEntries(list.map(w => [w.id, dirSize(control.workspaceDir(w.id))])) };
    const caddy = proxy.caddyStatus ? await proxy.caddyStatus() : null;
    const workspaces = list.map(w => {
      const b = control.billing(w.id);
      let users = null;
      try { users = pool.peek(w, ws => ws.db.prepare('SELECT COUNT(*) AS n FROM users').get().n); } catch {}
      return {
        slug: w.slug, name: w.name, status: w.status, created: w.created, users,
        size: sizeCache.sizes[w.id] || 0, lastChange: lastChange(control.workspaceDir(w.id)),
        billing: b ? { email: b.email, status: b.sub_status, customer: !!b.stripe_customer } : null,
        proxy: proxyStates[w.id] || null,
        routed: caddy && caddy.ok ? caddy.routes.includes(w.slug) : null,
      };
    });
    // Checkouts that were never paid aren't sign-ups: they're left out (and pruned after 30 days).
    const signups = control.recentSignups(200).filter(x => x.state !== 'pending').map(s => ({ id: s.id, business: s.business_name, email: s.email, state: s.state, created: s.created, slug: s.slug || null, linkExpires: s.claim_until || null, source: s.source || null }));
    const cards = control.sourceStats('card', 30);
    let disk = null;
    try { const st = fs.statfsSync(config.dataDir); disk = { free: st.bavail * st.bsize, total: st.blocks * st.bsize }; } catch {}
    const ev = control.lastStripeEvent();
    const errors24 = control.logs(500, now - 864e5).filter(l => l.level === 'error');
    const keyInData = !config.masterKey && path.resolve(config.masterKeyFile).startsWith(path.resolve(config.dataDir) + path.sep);
    const health = {
      version: VERSION, node: process.version, uptime: now - STARTED, memory: process.memoryUsage().rss, load: os.loadavg()[0], cpus: os.cpus().length,
      disk, dataSize: Object.values(sizeCache.sizes).reduce((a, b) => a + b, 0),
      email: { configured: mailer.enabled, lastError: errors24.find(l => /email failed/.test(l.msg)) || null },
      stripe: { configured: !!stripe, lastEvent: ev.t || null, events: ev.n },
      proxy: { enabled: proxy.enabled, caddy: caddy ? { ok: caddy.ok, error: caddy.error || null, routes: caddy.routes?.length ?? null } : null },
      masterKeyInData: keyInData,
      backup: backups ? {
        last: backups.status(), lastOk: backups.lastOk(), everyHours: config.backup.everyHours,
        destinations: backups.destinations, passphrase: !!config.backup.passphrase,
        local: backups.local, offsite: backups.offsite, localSnapshots: backups.local ? backups.localSnapshots() : [],
      } : null,
      settings: settingsView(),
    };
    const downloads = control.downloads(200);
    return { health, workspaces, signups, cards, downloads, problems: problems({ health, workspaces, signups, errors24, now }), log: control.logs(150) };
  }

  function problems({ health, workspaces, signups, errors24, now }) {
    const out = [];
    const add = (level, title, detail, fix) => out.push({ level, title, detail, fix: fix || null });
    if (health.disk && health.disk.free / health.disk.total < 0.1) add('error', 'Disk almost full', `${Math.round(health.disk.free / 1e9)} GB free on the data disk.`);
    if (!health.email.configured) add('warn', 'Email isn’t set up', 'Sign-up and password reset emails are only written to the log. Set it up under Settings → Email.');
    else if (health.email.lastError) add('error', 'An email failed in the last day', health.email.lastError.msg, { action: 'test-email', label: 'Send a test email' });
    if (health.masterKeyInData) add('warn', 'The master key is inside the data folder', 'A backup of the data folder then contains the key that unlocks it. Move it with MASTER_KEY_FILE.');
    if (health.proxy.caddy && !health.proxy.caddy.ok) add('error', 'Caddy isn’t answering', health.proxy.caddy.error || '', { action: 'proxy-sync-all', label: 'Try again: add all routes' });
    const missing = workspaces.filter(w => w.status !== 'closed' && w.routed === false);
    if (missing.length) add('error', `${missing.length} workspace${missing.length > 1 ? 's have' : ' has'} no Caddy route`, missing.map(w => w.slug).join(', '), { action: 'proxy-sync-all', label: 'Add all routes' });
    for (const w of workspaces.filter(x => x.proxy && !x.proxy.ok && x.status !== 'closed' && x.routed !== true)) add('error', `Proxy step failed for ${w.slug}`, w.proxy.message, { action: 'proxy-sync', slug: w.slug, label: 'Run it again' });
    for (const w of workspaces.filter(x => x.billing && x.status === 'active' && ['canceled', 'unpaid', 'incomplete_expired'].includes(x.billing.status))) add('warn', `${w.slug}: subscription ${w.billing.status} but workspace active`, 'Stripe’s update may have been missed.', { action: 'set-status', slug: w.slug, status: 'readonly', label: 'Make read-only' });
    for (const w of workspaces.filter(x => x.billing && x.status === 'readonly' && ['active', 'trialing'].includes(x.billing.status))) add('warn', `${w.slug}: paid up but read-only`, 'The subscription is active again.', { action: 'set-status', slug: w.slug, status: 'active', label: 'Turn it back on' });
    for (const s of signups.filter(x => x.state === 'ready' && x.source !== 'free' && now - x.created > 864e5)) add('warn', `${s.business} paid but hasn’t finished setup`, `${s.email} · paid ${Math.round((now - s.created) / 864e5)} days ago`, { action: 'resend-setup', id: s.id, label: 'Email a new setup link' });
    if (health.stripe.configured && control.recentSignups(200).some(x => x.state === 'pending' && now - x.created > 3600e3 && now - x.created < 7 * 864e5) && (!health.stripe.lastEvent || now - health.stripe.lastEvent > 7 * 864e5))
      add('warn', 'No Stripe events in a week', 'People started checkout, but Stripe hasn’t sent any events. Check the webhook endpoint and STRIPE_WEBHOOK_SECRET.');
    const bk = health.backup;
    if (bk) {
      const fix = bk.destinations.length ? { action: 'backup-now', label: 'Back up now' } : null;
      for (const p of config.backup?.problems || []) add('error', 'A backup setting needs fixing', `${p} Change it under Settings → Backups.`);
      if (bk.destinations.length && !bk.offsite) add('warn', 'Backups are only on this server', 'If the server is lost, so are they. Download one now and then, or add a bucket under Settings → Backups.');
      if (!bk.destinations.length) add('warn', 'Backups are off', 'Nothing is backed up yet. Turn on backups under Settings → Backups: on this server, to a bucket (Backblaze B2, Cloudflare R2…), or to a mounted folder.');
      else if (!bk.everyHours) add('warn', 'Automatic backups are off', 'BACKUP_EVERY_HOURS is 0.', fix);
      if (bk.last && !bk.last.ok) add('error', 'The last backup had a problem', bk.last.error || (bk.last.shipped || []).filter(x => !x.ok).map(x => `${x.where}: ${x.error}`).join('; '), fix);
      else if (bk.destinations.length && bk.everyHours && health.uptime > 3600e3 && (!bk.lastOk || now - bk.lastOk.at > 2 * bk.everyHours * 3600e3)) add('error', bk.lastOk ? 'Backups are overdue' : 'No backup yet', bk.lastOk ? `Last good backup ${Math.round((now - bk.lastOk.at) / 3600e3)} hours ago.` : 'Nothing has been backed up since Cabover started.', fix);
    }
    const fb = control.feedbackUnreadForAdmin();
    if (fb) add('warn', `${fb} feedback message${fb > 1 ? 's' : ''} to read`, 'Read and reply under Feedback.');
    const otherErrors = errors24.filter(l => !/email failed|backup/.test(l.msg));
    if (otherErrors.length) add('warn', `${otherErrors.length} error${otherErrors.length > 1 ? 's' : ''} logged in the last day`, otherErrors[0].msg.split('\n')[0]);
    return out;
  }

  async function action(op, b) {
    const ws = () => { const w = control.bySlug(String(b.slug || '')); if (!w) throw userError('No such workspace.', 404); return w; };
    const host = slug => `${slug}.${config.baseDomain}`;
    switch (b.action) {
      case 'feedback-reply': {
        const t = control.feedbackGet(b.id), body = String(b.body || '').trim();
        if (!t) throw userError('That feedback is gone.', 404);
        if (!body) throw userError('Write a reply first.');
        if (body.length > 4000) throw userError('Keep it under 4,000 characters.');
        control.feedbackMsg(t.id, true, 'Cabover', body, { done: !!b.done });
        return { ok: true, message: b.done ? 'Reply sent and marked done.' : 'Reply sent. They’ll see it in Cabover.' };
      }
      case 'feedback-status': {
        if (!control.feedbackGet(b.id)) throw userError('That feedback is gone.', 404);
        control.feedbackStatus(b.id, b.status);
        return { ok: true, message: b.status === 'closed' ? 'Marked done.' : 'Moved back to open.' };
      }
      case 'feedback-delete': {
        if (!control.feedbackGet(b.id)) throw userError('That feedback is gone.', 404);
        control.feedbackDelete(b.id);
        return { ok: true, message: 'Feedback deleted.' };
      }
      case 'feedback-restore': {
        if (!control.feedbackRestore(b.id)) throw userError('Too late to undo: it’s gone.', 404);
        return { ok: true, message: 'Feedback is back.' };
      }
      case 'feedback-seen': { if (control.feedbackGet(b.id)) control.feedbackSeen(b.id, true); return { ok: true }; }
      case 'proxy-sync': {
        const w = ws(); const r = await proxy.add(w.slug, host(w.slug), site.workspaceUrl(w.slug));
        control.setProxyState(w.id, r); audit(op, `proxy step for ${w.slug}: ${r.ok ? 'ok' : r.error}`);
        return { ok: r.ok, message: r.ok ? `${host(w.slug)} is routed.` : r.error };
      }
      case 'proxy-sync-all': {
        let ok = 0; const bad = [];
        for (const w of control.list().filter(x => x.status !== 'closed')) {
          const r = await proxy.add(w.slug, host(w.slug), site.workspaceUrl(w.slug)); control.setProxyState(w.id, r);
          if (r.ok) ok++; else bad.push(w.slug);
        }
        audit(op, `proxy step for all: ${ok} ok, ${bad.length} failed`);
        return { ok: !bad.length, message: `${ok} routed${bad.length ? `; failed: ${bad.join(', ')}` : ''}.` };
      }
      case 'set-status': {
        const w = ws();
        if (!STATUSES.includes(b.status)) throw userError('Unknown status.');
        control.setStatus(w.id, b.status);
        if (b.status === 'closed') { const r = await proxy.remove(w.slug, host(w.slug), site.workspaceUrl(w.slug)); control.setProxyState(w.id, r); }
        else if (w.status === 'closed') { const r = await proxy.add(w.slug, host(w.slug), site.workspaceUrl(w.slug)); control.setProxyState(w.id, r); }
        audit(op, `${w.slug} status ${w.status} -> ${b.status}`);
        return { ok: true, message: `${w.slug} is now ${b.status}.` };
      }
      case 'remove-workspace': {
        // For good: only a closed workspace, never the demo, never while Stripe could still charge them, and only
        // with the address typed back. Its database, receipts, logins and route go; the address is free again.
        const w = ws();
        if (w.slug === 'demo') throw userError('The live demo can’t be removed.', 409);
        if (w.status !== 'closed') throw userError(`Close ${w.slug} first (Status → Closed). Only closed workspaces can be removed.`, 409);
        const bill = control.billing(w.id);
        if (bill && ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(bill.sub_status))
          throw userError(`Their Stripe subscription is still ${String(bill.sub_status).replace('_', ' ')}. Cancel it in Stripe first, so they aren’t charged for a workspace that’s gone.`, 409);
        if (String(b.confirm || '').trim().toLowerCase() !== w.slug) throw userError(`Type ${w.slug} to confirm.`);
        pool.close(w.id);
        try { await proxy.remove(w.slug, host(w.slug), site.workspaceUrl(w.slug)); } catch {}
        control.deleteWorkspaceRecord(w.id);
        fs.rmSync(control.workspaceDir(w.id), { recursive: true, force: true });
        sizeCache.at = 0;
        audit(op, `removed workspace ${w.slug} (${w.name}) for good`);
        return { ok: true, message: `${w.name} (${w.slug}) is removed. Its address is free again.` };
      }
      case 'restore-company': {
        if (!backups?.configured) throw userError('Backups are off.', 409);
        const list = await backups.contents(b.where, b.name);
        const c = list.find(x => x.id === b.id);
        if (!c) throw userError('That company isn’t in this backup.', 404);
        if (String(b.confirm || '').trim().toLowerCase() !== c.slug) throw userError(`Type ${c.slug} to confirm.`);
        const r = await restoreOne(op, b.where, b.name, c);
        return { ok: true, message: r };
      }
      case 'restore-all': {
        if (!backups?.configured) throw userError('Backups are off.', 409);
        if (String(b.confirm || '').trim().toLowerCase() !== 'restore all') throw userError('Type RESTORE ALL to confirm.');
        const list = (await backups.contents(b.where, b.name)).filter(x => x.hasRecords && !x.takenBy);
        const done = [], failed = [];
        for (const c of list) { try { await restoreOne(op, b.where, b.name, c); done.push(c.slug); } catch (e) { failed.push(`${c.slug}: ${e.message}`); } }
        return { ok: !failed.length, message: `Restored ${done.length} compan${done.length === 1 ? 'y' : 'ies'}${failed.length ? `. Not restored: ${failed.join('; ')}` : '.'}` };
      }
      case 'update-now': {
        const d = updDir();
        if (!readJsonFile(path.join(d, 'version.json'))?.helper) throw userError('The update button isn’t set up on this server yet. Run sudo cabover update once on the server; after that it works from here.', 409);
        const st = readJsonFile(path.join(d, 'status.json'));
        if (fs.existsSync(path.join(d, 'request')) || (st?.state === 'running' && Date.now() / 1000 - st.started < 900)) throw userError('An update is already under way.', 409);
        fs.writeFileSync(path.join(d, 'request'), JSON.stringify({ at: Date.now(), by: op.username }));
        audit(op, 'asked the server to update Cabover');
        return { ok: true, message: 'Update started. Cabover restarts in a minute or so; this page reconnects by itself.' };
      }
      case 'costs-save': {
        const list = validateCosts(b.items);
        control.setKV('running_costs', list);
        moneyCache.at = 0;
        audit(op, `running costs saved (${list.length}, ${monthlyCost(list).toFixed(2)} a month)`);
        return { ok: true, message: `Running costs saved: $${monthlyCost(list).toFixed(2)} a month.` };
      }
      case 'owner-reset': {
        const w = ws(); const acc = accountsFor(pool.get(w));
        const owner = acc.list().find(u => u.role === 'owner' && !u.disabled);
        if (!owner) throw userError('That workspace has no owner yet.', 409);
        const email = acc.emailOf(owner.id);
        if (!email) throw userError('The owner has no email on file. Use the command line: node src/cli.js reset-link ' + w.slug + ' ' + owner.username, 409);
        const link = `${site.workspaceUrl(w.slug)}/reset?t=${acc.issueReset(owner.id)}`;
        await mailer.send({ to: email, subject: 'Reset your Cabover password', text: `Cabover support sent you a link to choose a new password for ${owner.username} at ${w.name}.\n\nIt works for one hour, once:\n${link}\n\nIf you didn’t ask for this, ignore this email.\n\nCabover` });
        audit(op, `emailed a password reset to the owner of ${w.slug}`);
        return { ok: true, message: `Reset link emailed to ${email}.` };
      }
      case 'resend-setup': {
        const r = site.resendSetup(String(b.id || ''));
        audit(op, `new setup link for ${r.email}`);
        return { ok: true, message: `New setup link emailed to ${r.email}.`, link: r.link };
      }
      case 'free-instance': {
        const r = site.startFree({ businessName: b.businessName, email: b.email });
        audit(op, `free workspace offered to ${r.email}`);
        return { ok: true, message: `Setup link emailed to ${r.email}. It works for 7 days.`, link: r.link };
      }
      case 'settings-email': {
        if (b.off) return saveSettings(op, { SMTP_URL: '', MAIL_FROM: '' }, 'email');
        const host = String(b.host || '').trim(), port = Number(b.port) || (b.security === 'ssl' ? 465 : 587), user = String(b.user || '').trim();
        if (!/^[a-z0-9.-]+$/i.test(host)) throw userError('Enter the mail server’s address, like mail.example.com.');
        if (!user) throw userError('Enter the username for the mail server (usually the email address).');
        let pass = String(b.pass || '');
        if (!pass) { try { pass = decodeURIComponent(new URL(effective().SMTP_URL).password); } catch {} }
        if (!pass) throw userError('Enter the mail account’s password.');
        const from = String(b.from || '').trim();
        if (!/@/.test(from)) throw userError('Enter the From address, like Cabover <notice@cabover.cc>.');
        const url = `${b.security === 'ssl' ? 'smtps' : 'smtp'}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
        return saveSettings(op, { SMTP_URL: url, MAIL_FROM: from }, 'email');
      }
      case 'settings-backup': {
        const c = {};
        const val = k => (b[k] === undefined ? undefined : String(b[k]).trim());
        c.BACKUP_LOCAL = b.local ? 'on' : '';
        if (val('keepLocal')) c.BACKUP_KEEP_LOCAL = val('keepLocal');
        if (val('everyHours') !== undefined) c.BACKUP_EVERY_HOURS = val('everyHours');
        if (val('keepRemote')) c.BACKUP_KEEP_REMOTE = val('keepRemote');
        if (val('toDir') !== undefined) c.BACKUP_TO_DIR = val('toDir');
        if (b.s3Off) Object.assign(c, { BACKUP_S3_BUCKET: '', BACKUP_S3_ENDPOINT: '', BACKUP_S3_ACCESS_KEY: '', BACKUP_S3_SECRET_KEY: '', BACKUP_S3_REGION: '', BACKUP_S3_PREFIX: '' });
        else if (val('s3Bucket')) {
          const endpoint = s3Endpoint(val('s3Endpoint'));
          if (!endpoint) throw userError('The bucket’s address should look like s3.us-west-004.backblazeb2.com or https://<account>.r2.cloudflarestorage.com.');
          Object.assign(c, { BACKUP_S3_BUCKET: val('s3Bucket'), BACKUP_S3_ENDPOINT: endpoint, BACKUP_S3_REGION: val('s3Region') || s3Region(endpoint) || 'us-east-1', BACKUP_S3_ACCESS_KEY: val('s3AccessKey') || '', BACKUP_S3_PREFIX: val('s3Prefix') || 'cabover/' });
          if (val('s3SecretKey')) c.BACKUP_S3_SECRET_KEY = val('s3SecretKey');
        }
        if (val('passphrase')) c.BACKUP_PASSPHRASE = val('passphrase');
        return saveSettings(op, c, 'backup');
      }
      case 'stripe-connect': {
        // Keys copied from web pages can pick up spaces, line breaks or invisible characters; none belong in a key.
        const secretKey = String(b.secretKey || '').replace(/[\s\u200B-\u200D\u2060\uFEFF]/g, '');
        const lines = [];
        const r = await require('./stripe-setup').stripeSetup({ secretKey, publicUrl: config.publicUrl, apiBase: fileEnv.STRIPE_API_BASE || undefined, out: l => lines.push(l) })
          .catch(e => { throw userError(e.message); });
        const saved = saveSettings(op, { STRIPE_SECRET_KEY: secretKey, STRIPE_PRICE_ID: r.priceId, STRIPE_WEBHOOK_SECRET: r.webhookSecret, STRIPE_PORTAL_CONFIG: r.portalId }, 'Stripe');
        audit(op, `connected Stripe (${/_live_/.test(secretKey) ? 'live' : 'test'})`);
        return { ...saved, message: `Stripe is connected (${/_live_/.test(secretKey) ? 'live payments' : 'test mode'}): product, $15/month price, customer portal and webhook are set up. ${saved.message.replace(/^Stripe settings saved\. /, '')}`, details: lines.filter(l => /✓/.test(l)).map(l => l.trim()) };
      }
      case 'stripe-disconnect':
        return saveSettings(op, { STRIPE_SECRET_KEY: '', STRIPE_PRICE_ID: '', STRIPE_WEBHOOK_SECRET: '', STRIPE_PORTAL_CONFIG: '' }, 'Stripe');
      case 'settings-reset': {
        const group = { email: ['SMTP_URL', 'MAIL_FROM'], stripe: ['STRIPE_SECRET_KEY', 'STRIPE_PRICE_ID', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PORTAL_CONFIG'], backup: KEYS.filter(k => k.startsWith('BACKUP_')) }[b.group];
        if (!group) throw userError('Unknown group.');
        return saveSettings(op, Object.fromEntries(group.map(k => [k, null])), b.group === 'stripe' ? 'Stripe' : b.group);
      }
      case 'test-email': {
        const to = String(b.to || '').trim();
        if (!to) throw userError('Enter an address to send the test to.');
        await mailer.send({ to, subject: 'Cabover test email', text: `This is a test from your Cabover server (${config.baseDomain}). If you got it, email works.\n\nCabover` });
        audit(op, `test email to ${to}`);
        return { ok: true, message: mailer.enabled ? `Sent to ${to}.` : 'Email isn’t set up, so the message was written to the log instead.' };
      }
      case 'backup-now': {
        if (!backups) throw userError('Backups aren’t available.', 409);
        audit(op, 'backup requested');
        const st = await backups.run('admin dashboard');
        return { ok: st.ok, message: st.ok ? `Backup sent to ${backups.destinations.join(' + ')}: ${st.newFiles} new receipt file${st.newFiles === 1 ? '' : 's'} (${Math.round(st.newBytes / 1024)} KB), ${st.files} in all.` : `Backup problem: ${st.error || st.shipped.filter(x => !x.ok).map(x => `${x.where}: ${x.error}`).join('; ')}` };
      }
      case 'prune-signups': {
        const n = control.pruneSignups(30 * 864e5);
        audit(op, `removed ${n} abandoned sign-ups`);
        return { ok: true, message: `Removed ${n} sign-up${n === 1 ? '' : 's'} that never paid (older than 30 days).` };
      }
      case 'restart': {
        audit(op, 'restart requested');
        setTimeout(() => process.exit(0), 500).unref?.();
        return { ok: true, message: 'Restarting. If Cabover runs with a restart policy (Docker “unless-stopped”, systemd Restart=always), it’s back in a few seconds.' };
      }
      default: throw userError('Unknown action.');
    }
  }

  /* ---------- requests ---------- */
  async function handle(req, res, url) {
    const route = url.pathname, method = req.method;
    if (method === 'GET' && route === '/theme.css') return send(res, 200, themeCss(DEFAULT_THEME), 'text/css; charset=utf-8');
    if ((method === 'GET' || method === 'HEAD') && (route === '/' || route === '/index.html')) { if (serveStatic(res, PUBLIC, '/admin/index.html', req)) return; }
    if ((method === 'GET' || method === 'HEAD') && /^\/(admin\/[\w.-]+|app\.css|site\/archivo\.woff2|js\/[\w.-]+\.mjs|vendor\/qrcode\/qrcode\.mjs)$/.test(route) && serveStatic(res, PUBLIC, route, req)) return;
    if (!route.startsWith('/api/')) return send(res, 404, 'Not found.', 'text/plain; charset=utf-8');

    if (method !== 'GET') {
      const origin = req.headers.origin;
      if (origin) { let ok = false; try { ok = new URL(origin).host === req.headers.host; } catch {} if (!ok) return send(res, 403, { error: 'Cross-site request blocked.' }); }
    }
    const ip = clientIp(req, config.trustProxy);
    const token = parseCookies(req)[COOKIE];
    const op = /^[a-f0-9]{64}$/.test(token || '') ? q.sesGet.get(sha256(token), Date.now()) : null;

    if (method === 'GET' && route === '/api/session') return send(res, 200, { setupNeeded: q.count.get().n === 0, operator: op ? { username: op.username } : null });

    if (method === 'POST' && route === '/api/setup/start') {
      if (limiter.blocked(ip)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes.' });
      const b = await readJSON(req);
      const s = control.getKV('admin_setup');
      const given = sha256(String(b.code || '').toUpperCase().replace(/[^A-Z2-7]/g, ''));
      if (!s || s.until < Date.now() || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(s.hash))) { limiter.fail(ip); return send(res, 401, { error: 'That setup code isn’t right or has expired. Print a new one with: node src/cli.js admin-setup' }); }
      const username = String(b.username || '').trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._-]{1,39}$/.test(username)) return send(res, 400, { error: 'Usernames are 2–40 lowercase letters, numbers, dots, dashes or underscores.' });
      if (q.byName.get(username)) return send(res, 409, { error: 'That username is taken.' });
      const bad = checkPassword(b.password); if (bad) return send(res, 400, { error: bad });
      const secret = crypto.randomBytes(20), t = randomToken(24);
      pendingSetup.set(t, { username, pwHash: hashPassword(b.password), secret, until: Date.now() + 15 * 60e3 });
      const key = base32(secret);
      return send(res, 200, { token: t, key: key.replace(/(.{4})/g, '$1 ').trim(), uri: `otpauth://totp/Cabover%20admin:${encodeURIComponent(username)}?secret=${key}&issuer=Cabover%20admin` });
    }
    if (method === 'POST' && route === '/api/setup/finish') {
      const b = await readJSON(req);
      const p = pendingSetup.get(String(b.token || ''));
      if (!p || p.until < Date.now()) return send(res, 400, { error: 'This setup has expired. Start again.' });
      const step = totpMatch(p.secret, b.code);
      if (step == null) { limiter.fail(ip); return send(res, 401, { error: 'That code doesn’t match. Check your phone’s clock and try the newest code.' }); }
      const s = control.getKV('admin_setup');
      if (!s || s.until < Date.now()) return send(res, 400, { error: 'The setup code expired. Print a new one and start again.' });
      const id = crypto.randomBytes(9).toString('hex');
      q.add.run(id, p.username, p.pwHash, seal(control.masterKey, p.secret, 'op-totp:' + id), Date.now());
      q.totpLast.run(step, id);
      pendingSetup.delete(String(b.token)); control.setKV('admin_setup', null);
      log.note(`admin operator ${p.username} created`);
      const t = randomToken(32); q.sesAdd.run(sha256(t), id, Date.now(), Date.now() + SESSION_MS); setCookie(req, res, t, SESSION_MS / 1000);
      return send(res, 200, { ok: true });
    }

    if (method === 'POST' && route === '/api/login') {
      const b = await readJSON(req);
      const key = 'op:' + String(b.username || '').toLowerCase();
      if (limiter.blocked(ip) || limiter.blocked(key)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes.' });
      const o = q.byName.get(String(b.username || '').trim().toLowerCase());
      const pwOk = verifyPassword(b.password || '', o ? o.pw_hash : hashPassword('x-dummy-password'));
      const step = o && pwOk && !o.disabled ? totpMatch(secretOf(o), b.code) : null;
      if (step == null || step <= o.totp_last) {
        limiter.fail(ip); limiter.fail(key);
        log.warn(`admin sign-in failed for "${String(b.username || '').slice(0, 40)}" from ${ip}`);
        await new Promise(r => setTimeout(r, 500));
        return send(res, 401, { error: 'That username, password or code isn’t right.' });
      }
      q.totpLast.run(step, o.id); limiter.reset(key);
      q.sesPurge.run(Date.now());
      const t = randomToken(32); q.sesAdd.run(sha256(t), o.id, Date.now(), Date.now() + SESSION_MS); setCookie(req, res, t, SESSION_MS / 1000);
      log.note(`admin ${o.username} signed in from ${ip}`);
      return send(res, 200, { ok: true });
    }
    if (method === 'POST' && route === '/api/logout') { if (token) q.sesDel.run(sha256(token)); setCookie(req, res, '', 0); return send(res, 200, { ok: true }); }

    if (!op) return send(res, 401, { error: 'Please sign in.' });
    if (method === 'GET' && route === '/api/overview') return send(res, 200, await overview());
    if (method === 'GET' && route === '/api/restore/backups') {
      if (!backups?.configured) return send(res, 200, { backups: [], problems: [], off: true });
      return send(res, 200, await backups.catalog());
    }
    if (method === 'GET' && route === '/api/restore/contents') {
      if (!backups?.configured) throw userError('Backups are off.', 409);
      return send(res, 200, { companies: await backups.contents(url.searchParams.get('where'), url.searchParams.get('name')) });
    }
    if (method === 'GET' && route === '/api/feedback') {
      const names = new Map(control.list().map(w => [w.id, { slug: w.slug, name: w.name }]));
      const threads = control.feedbackThreads().map(t => ({ id: t.id, status: t.status, created: t.created, updated: t.updated, unread: !!t.unread_admin, theyRead: !t.unread_user,
        page: t.page, agent: t.agent, shot: t.has_shot, from: (t.user_name || '').replace(/ \([^)]*\)$/, ''), workspace: names.get(t.workspace_id) || { slug: '(removed)', name: '' }, messages: t.messages }));
      return send(res, 200, { threads });
    }
    // A screenshot sent with feedback: operators only, and shown with a sandbox so it can never run anything.
    if (method === 'GET' && route === '/api/feedback/shot') {
      const r = control.feedbackShot(url.searchParams.get('id'));
      if (!r) return send(res, 404, { error: 'No screenshot.' });
      res.writeHead(200, { 'Content-Type': r.shot_mime, 'Content-Length': r.shot.length, 'Cache-Control': 'private, max-age=86400', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Content-Type-Options': 'nosniff' });
      return res.end(r.shot);
    }
    if (method === 'GET' && route === '/api/update') return send(res, 200, await updateView(url.searchParams.get('fresh') === '1'));
    if (method === 'GET' && route === '/api/money') return send(res, 200, await money(url.searchParams.get('tz'), url.searchParams.get('fresh') === '1'));
    if (method === 'POST' && route === '/api/action') return send(res, 200, await action(op, await readJSON(req)));
    // A backup kept on this server, as one .tar file (still encrypted; restore it with backup-restore --from).
    if (method === 'GET' && route === '/api/backup/download') {
      if (!backups?.local) return send(res, 404, { error: 'Backups on this server are off.' });
      const name = String(url.searchParams.get('name') || 'latest');
      if (name !== 'latest' && !/^cabover-[\w-]+\.cbk$/.test(name)) return send(res, 400, { error: 'Bad backup name.' });
      const snap = name === 'latest' ? backups.localSnapshots()[0] : backups.localSnapshots().find(x => x.name === name);
      if (!snap) return send(res, 404, { error: 'That backup isn’t on this server.' });
      audit(op, `downloaded backup ${snap.name}`);
      res.writeHead(200, { 'Content-Type': 'application/x-tar', 'Content-Disposition': `attachment; filename="${snap.name.replace(/\.cbk$/, '')}.tar"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      try { for await (const chunk of backups.localDownload(snap.name)) if (!res.write(chunk)) await new Promise(r => res.once('drain', r)); }
      catch (e) { log.error('backup download failed:', e.message); }
      return res.end();
    }
    return send(res, 404, { error: 'Not found.' });
  }

  return { handle };
}

module.exports = { createAdmin, issueAdminSetupCode, totpAt, totpMatch, base32 };
