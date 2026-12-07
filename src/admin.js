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

const COOKIE = 'cabover_admin';
const PUBLIC = path.join(__dirname, '..', 'public');
const VERSION = (() => { try { return require('../package.json').version; } catch { return '?'; } })();
const STARTED = Date.now();

/* ---------- authenticator codes (TOTP, RFC 6238: SHA-1, 30 s, 6 digits) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function totpAt(secret, counter) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(b).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** The time step a code belongs to (allowing one step of clock drift), or null. */
function totpMatch(secret, code, now = Date.now()) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const c = Math.floor(now / 30e3);
  for (const k of [c, c - 1, c + 1]) if (crypto.timingSafeEqual(Buffer.from(totpAt(secret, k)), Buffer.from(code))) return k;
  return null;
}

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

  const isHttps = req => req.socket.encrypted || (config.trustProxy > 0 && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
  const setCookie = (req, res, value, maxAge) => res.setHeader('Set-Cookie',
    `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${isHttps(req) ? '; Secure' : ''}`);
  const audit = (op, msg) => log.note(`admin ${op.username}: ${msg}`);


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
    const signups = control.recentSignups(100).map(s => ({ id: s.id, business: s.business_name, email: s.email, state: s.state, created: s.created, slug: s.slug || null, linkExpires: s.claim_until || null }));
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
      } : null,
    };
    return { health, workspaces, signups, problems: problems({ health, workspaces, signups, errors24, now }), log: control.logs(150) };
  }

  function problems({ health, workspaces, signups, errors24, now }) {
    const out = [];
    const add = (level, title, detail, fix) => out.push({ level, title, detail, fix: fix || null });
    if (health.disk && health.disk.free / health.disk.total < 0.1) add('error', 'Disk almost full', `${Math.round(health.disk.free / 1e9)} GB free on the data disk.`);
    if (!health.email.configured) add('warn', 'Email isn’t set up', 'Sign-up and password reset emails are only written to the log. Set SMTP_URL and MAIL_FROM.');
    else if (health.email.lastError) add('error', 'An email failed in the last day', health.email.lastError.msg, { action: 'test-email', label: 'Send a test email' });
    if (health.masterKeyInData) add('warn', 'The master key is inside the data folder', 'A backup of the data folder then contains the key that unlocks it. Move it with MASTER_KEY_FILE.');
    if (health.proxy.caddy && !health.proxy.caddy.ok) add('error', 'Caddy isn’t answering', health.proxy.caddy.error || '', { action: 'proxy-sync-all', label: 'Try again: add all routes' });
    const missing = workspaces.filter(w => w.status !== 'closed' && w.routed === false);
    if (missing.length) add('error', `${missing.length} workspace${missing.length > 1 ? 's have' : ' has'} no Caddy route`, missing.map(w => w.slug).join(', '), { action: 'proxy-sync-all', label: 'Add all routes' });
    for (const w of workspaces.filter(x => x.proxy && !x.proxy.ok && x.status !== 'closed' && x.routed !== true)) add('error', `Proxy step failed for ${w.slug}`, w.proxy.message, { action: 'proxy-sync', slug: w.slug, label: 'Run it again' });
    for (const w of workspaces.filter(x => x.billing && x.status === 'active' && ['canceled', 'unpaid', 'incomplete_expired'].includes(x.billing.status))) add('warn', `${w.slug}: subscription ${w.billing.status} but workspace active`, 'Stripe’s update may have been missed.', { action: 'set-status', slug: w.slug, status: 'readonly', label: 'Make read-only' });
    for (const w of workspaces.filter(x => x.billing && x.status === 'readonly' && ['active', 'trialing'].includes(x.billing.status))) add('warn', `${w.slug}: paid up but read-only`, 'The subscription is active again.', { action: 'set-status', slug: w.slug, status: 'active', label: 'Turn it back on' });
    for (const s of signups.filter(x => x.state === 'ready' && now - x.created > 864e5)) add('warn', `${s.business} paid but hasn’t finished setup`, `${s.email} · paid ${Math.round((now - s.created) / 864e5)} days ago`, { action: 'resend-setup', id: s.id, label: 'Email a new setup link' });
    if (health.stripe.configured && signups.some(x => x.state === 'pending' && now - x.created > 3600e3 && now - x.created < 7 * 864e5) && (!health.stripe.lastEvent || now - health.stripe.lastEvent > 7 * 864e5))
      add('warn', 'No Stripe events in a week', 'People started checkout, but Stripe hasn’t sent any events. Check the webhook endpoint and STRIPE_WEBHOOK_SECRET.');
    const bk = health.backup;
    if (bk) {
      const fix = bk.destinations.length ? { action: 'backup-now', label: 'Back up now' } : null;
      if (!bk.destinations.length) add('warn', 'Backups are off', 'Nothing is backed up until there’s an offsite place for it. Set BACKUP_S3_* (a bucket such as Backblaze B2 or Cloudflare R2) or BACKUP_TO_DIR (a mounted share).');
      else if (!bk.everyHours) add('warn', 'Automatic backups are off', 'BACKUP_EVERY_HOURS is 0.', fix);
      if (bk.last && !bk.last.ok) add('error', 'The last backup had a problem', bk.last.error || (bk.last.shipped || []).filter(x => !x.ok).map(x => `${x.where}: ${x.error}`).join('; '), fix);
      else if (bk.destinations.length && bk.everyHours && health.uptime > 3600e3 && (!bk.lastOk || now - bk.lastOk.at > 2 * bk.everyHours * 3600e3)) add('error', bk.lastOk ? 'Backups are overdue' : 'No backup yet', bk.lastOk ? `Last good backup ${Math.round((now - bk.lastOk.at) / 3600e3)} hours ago.` : 'Nothing has been backed up since Cabover started.', fix);
    }
    const otherErrors = errors24.filter(l => !/email failed|backup/.test(l.msg));
    if (otherErrors.length) add('warn', `${otherErrors.length} error${otherErrors.length > 1 ? 's' : ''} logged in the last day`, otherErrors[0].msg.split('\n')[0]);
    return out;
  }

  async function action(op, b) {
    const ws = () => { const w = control.bySlug(String(b.slug || '')); if (!w) throw userError('No such workspace.', 404); return w; };
    const host = slug => `${slug}.${config.baseDomain}`;
    switch (b.action) {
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
    if ((method === 'GET' || method === 'HEAD') && (route === '/' || route === '/index.html')) { if (serveStatic(res, PUBLIC, '/admin/index.html')) return; }
    if ((method === 'GET' || method === 'HEAD') && /^\/(admin\/[\w.-]+|app\.css|js\/[\w.-]+\.mjs)$/.test(route) && serveStatic(res, PUBLIC, route)) return;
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
    if (method === 'POST' && route === '/api/action') return send(res, 200, await action(op, await readJSON(req)));
    return send(res, 404, { error: 'Not found.' });
  }

  return { handle };
}

module.exports = { createAdmin, issueAdminSetupCode, totpAt, totpMatch, base32 };
