'use strict';
// The request handler: finds the workspace, checks the session and role, and answers the API.
const path = require('node:path');
const { send, readBody, readJSON, parseCookies, cookie, serveStatic } = require('./http');
const { Accounts, Limiter, clientIp, can, ROLES, userError } = require('./auth');
const { DEFAULT_THEME, TOKENS, FONT_LIST, LAYOUT, PRESETS, CHART_PALETTES, CORNERS, validateTheme, validateLayout, themeCss, contrastWarnings, buildTheme } = require('./theme');
const { splitPath } = require('./paths');
const crypto = require('node:crypto');
const { sha256 } = require('./crypto');
const { createMailer } = require('./mailer');
const fs = require('node:fs');
const os = require('node:os');
const exporter = require('./export');
const { createPasskeys } = require('./passkeys');

const COOKIE = 'cabover_session';
const FILE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']);
const IMPORT_PATH = /^(?:years\/(\d{4})\/(fuel|trips|expenses|fixed|students|studentpay|receipts|meta)\/[A-Za-z0-9_\-.~:@+]{1,200}|meta\/(?:years|fixedTemplate|company|primeCodes|features|categories|home|menu|reports|breakeven|carriers|maintenance))$/;
const PUBLIC = path.join(__dirname, '..', 'public');
const BRAND = path.join(__dirname, '..', 'brand');

function createApp({ config, control, pool, log = console.log, stripe, mailer, proxy, backups }) {
  // Notable events and problems are also kept in the control database for the admin dashboard.
  const print = log;
  const text = a => a.map(x => (x instanceof Error ? x.stack || x.message : String(x))).join(' ');
  log = (...a) => print(...a);
  log.note = (...a) => { print(...a); control.addLog('info', text(a)); };
  log.warn = (...a) => { print(...a); control.addLog('warn', text(a)); };
  log.error = (...a) => { print(...a); control.addLog('error', text(a)); };
  const byIp = new Limiter({ max: 20, windowMs: 15 * 60e3 });
  const byAccount = new Limiter({ max: 8, windowMs: 15 * 60e3 });
  const forgotLimit = new Limiter({ max: 5, windowMs: 60 * 60e3 });
  const feedbackLimit = new Limiter({ max: 12, windowMs: 60 * 60e3 });
  const accounts = new WeakMap();
  const accountsFor = ws => { let a = accounts.get(ws); if (!a) { a = new Accounts(ws, config); accounts.set(ws, a); } return a; };
  // Sign-up, payments, routing and the admin dashboard exist only in hosted mode (and aren't in a single-business package).
  const hosted = config.mode === 'hosted';
  if (stripe === undefined) stripe = hosted && config.stripe ? require('./stripe').createStripe(config.stripe) : null;
  if (mailer === undefined) mailer = createMailer({ url: config.smtpUrl, from: config.mailFrom, log });
  if (proxy === undefined) proxy = !hosted ? { enabled: false, add: async () => ({ ok: true }), remove: async () => ({ ok: true }) } : require('./proxy').createProxyHook({ cmd: config.proxyHookCmd, url: config.proxyHookUrl, secret: config.proxyHookSecret, caddy: config.caddy, log });
  const site = hosted ? require('./signup').createSite({ config, control, pool, accountsFor, stripe, mailer, proxy, log }) : null;
  // Links in emails are built only from configured addresses, never from the request's Host header.
  const demo = hosted && config.demo ? require('./demo').createDemo({ config, control, pool, accountsFor, proxy, log }) : null;
  if (demo) demo.ensure().catch(e => (log.error || log)('Live demo setup failed:', e.message));
  const demoLimit = new Limiter({ max: 60, windowMs: 60 * 60e3 });
  const trustedBase = record => config.mode === 'hosted' ? site.workspaceUrl(record.slug) : config.publicUrl;
  const mail = (to, subject, body) => mailer.send({ to, subject, text: body }).catch(e => log.error('email failed:', e.message));
  const admin = hosted ? require('./admin').createAdmin({ config, control, pool, accountsFor, mailer, proxy, stripe, site, log, backups }) : null;
  const isAdminHost = req => String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '') === 'admin.' + config.baseDomain;
  const isRoot = req => { const h = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, ''); return h === config.baseDomain || h === 'www.' + config.baseDomain; };
  const streams = new Set();
  const ping = setInterval(() => { for (const s of streams) s.write(': ping\n\n'); }, 25e3); ping.unref();
  const purge = setInterval(() => { for (const ws of pool.open.values()) accountsFor(ws).purge(); byIp.prune(); byAccount.prune(); }, 6 * 3600e3); purge.unref();

  function workspaceFor(req) {
    if (config.mode === 'selfhost') return control.bySlug('default');
    const host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, '');
    const suffix = '.' + config.baseDomain;
    if (!host.endsWith(suffix)) return null;
    const slug = host.slice(0, -suffix.length);
    return slug.includes('.') ? null : control.bySlug(slug);
  }

  const isHttps = req => req.socket.encrypted || (config.trustProxy > 0 && String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
  const setSession = (req, res, token) => res.setHeader('Set-Cookie', cookie(COOKIE, token, { maxAge: config.sessionDays * 86400, secure: isHttps(req) }));
  const clearSession = (req, res) => res.setHeader('Set-Cookie', cookie(COOKIE, '', { maxAge: 0, secure: isHttps(req) }));
  const slow = () => new Promise(r => setTimeout(r, 400));
  const passkeys = createPasskeys();
  const updates = config.mode === 'selfhost' ? require('./update').createUpdateCheck({ url: config.updateUrl, enabled: config.updateCheck, log,
    skip: () => { const r = control.bySlug('default'); return !!r && pool.peek(r, w => !!w.getSetting('update_check_off')); } }) : null;
  const stopUpdates = updates && !config.quiet ? updates.start() : () => {};
  // After a right password, people with an authenticator app get a short-lived ticket to enter their code with.
  const tickets = new Map();
  const ticketFor = (wsId, userId) => {
    const now = Date.now();
    for (const [k, v] of tickets) if (v.until < now) tickets.delete(k);
    const t = crypto.randomBytes(24).toString('hex');
    tickets.set(t, { wsId, userId, until: now + 5 * 60e3, tries: 0 });
    return t;
  };
  /** The site passkeys belong to, and the exact origin the browser reports. */
  const rpOf = (req, record) => {
    const base = trustedBase(record) || `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
    const u = new URL(base);
    return { rp: { id: u.hostname, name: record.name }, origin: u.origin };
  };

  async function handle(req, res) {
    const url = new URL(req.url, 'http://x');
    const route = url.pathname, method = req.method;

    if (route === '/api/health') return send(res, 200, { ok: true, mode: config.mode });
    // Caddy's on-demand TLS asks this before getting a certificate for a name. Only real addresses get a yes.
    if (route === '/api/tls-check') {
      const d = String(url.searchParams.get('domain') || '').toLowerCase();
      if (config.mode !== 'hosted') return send(res, 404, { ok: false });
      const ok = [config.baseDomain, 'www.' + config.baseDomain, 'admin.' + config.baseDomain].includes(d)
        || (d.endsWith('.' + config.baseDomain) && (() => { const w = control.bySlug(d.slice(0, -config.baseDomain.length - 1)); return !!w && w.status !== 'closed'; })());
      return send(res, ok ? 200 : 404, { ok });
    }
    if (method === 'GET' && route === '/favicon.ico' && serveStatic(res, BRAND, '/favicon.ico', req)) return;
    if (method === 'GET' && route.startsWith('/brand/') && serveStatic(res, BRAND, route.slice(6), req)) return;

    if (admin && isAdminHost(req)) return admin.handle(req, res, url);
    if (site && isRoot(req)) {
      if (await site.handle(req, res, url)) return;
      return send(res, 404, 'Not found.', 'text/plain; charset=utf-8');
    }

    const record = workspaceFor(req);
    if (!record || record.status === 'closed') return send(res, 404, { error: 'There’s no Cabover workspace at this address.' });
    const ws = pool.get(record);
    const acc = accountsFor(ws);

    // Requests that change data must come from this site's own pages.
    if (method !== 'GET' && method !== 'HEAD') {
      const origin = req.headers.origin, site = req.headers['sec-fetch-site'];
      let sameOrigin = true;
      if (origin) { try { sameOrigin = new URL(origin).host === req.headers.host; } catch { sameOrigin = false; } }
      else if (site) sameOrigin = site === 'same-origin' || site === 'none';
      if (!sameOrigin) return send(res, 403, { error: 'Cross-site request blocked.' });
    }

    // The live demo: anyone can look, nobody can change anything.
    const isDemo = !!demo && demo.isDemo(record);
    if (isDemo && method !== 'GET' && method !== 'HEAD' && route !== '/api/logout' && route !== '/api/branding/preview') return send(res, 403, { error: 'This is the live demo, so changes are switched off. Start a free trial to use your own.' });
    if (isDemo && route.startsWith('/api/export/')) return send(res, 403, { error: 'Downloads are switched off in the demo.' });
    if (isDemo && method === 'GET' && route === '/api/demo') {
      const ip = clientIp(req, config.trustProxy);
      const u = demo.demoUser(acc), ok = !!u && !demoLimit.blocked(ip);
      if (ok) { demoLimit.fail(ip); setSession(req, res, acc.startSession(u.id, req.headers['user-agent'])); }
      res.writeHead(302, { Location: ok ? '/' : '/?busy=1', 'Cache-Control': 'no-store' }); return res.end();
    }

    /* ---- public ---- */
    if (method === 'GET' && route === '/theme.css') {
      return send(res, 200, themeCss(ws.getSetting('theme', DEFAULT_THEME)), 'text/css; charset=utf-8', { 'Cache-Control': 'no-cache' });
    }
    if (method === 'GET' && route === '/manifest.webmanifest') {
      const t = validateTheme(ws.getSetting('theme', DEFAULT_THEME));
      const logo = ws.getSetting('logo'), v = logo ? `?v=${logo.updated}` : '';
      return send(res, 200, {
        name: record.name, short_name: ws.getSetting('short_name') || record.name.slice(0, 12), start_url: '/', display: 'standalone',
        background_color: t.colors.bg[0], theme_color: t.colors.accent[0],
        icons: [{ src: `/icon-192.png${v}`, sizes: '192x192', type: 'image/png' }, { src: `/icon-512.png${v}`, sizes: '512x512', type: 'image/png' },
          { src: `/icon-512.png${v}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' }],
      }, 'application/manifest+json', { 'Cache-Control': 'no-cache' });
    }
    // The business's own logo and home-screen icons (Cabover's when none is set). Public: the sign-in page shows them.
    if (method === 'GET' && (route === '/brand-logo' || route === '/icon-192.png' || route === '/icon-512.png' || route === '/apple-touch-icon.png')) {
      const logo = ws.getSetting('logo');
      if (!logo) {
        if (route === '/brand-logo') return send(res, 404, { error: 'No logo.' });
        const file = route === '/icon-192.png' ? 'icon-192.png' : route === '/icon-512.png' ? 'icon-maskable-512.png' : 'apple-touch-icon.png';
        return serveStatic(res, BRAND, '/' + file, req);
      }
      const pick = route === '/brand-logo' ? [logo.type, logo.data] : ['image/png', route === '/icon-192.png' || route === '/apple-touch-icon.png' ? logo.icon192 : logo.icon512];
      const body = Buffer.from(pick[1], 'base64');
      res.writeHead(200, { 'Content-Type': pick[0], 'Content-Length': body.length, 'Cache-Control': 'public, max-age=300',
        'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
      return res.end(body);
    }

    // One-time pass from the sign-up page: signs the new owner in at their own address.
    if (method === 'GET' && route === '/api/handoff') {
      const h = ws.getSetting('handoff');
      const t = url.searchParams.get('t') || '';
      if (h && h.until > Date.now() && /^[a-f0-9]{48}$/.test(t) && sha256(t) === h.hash) {
        ws.deleteSetting('handoff');
        setSession(req, res, acc.startSession(h.user, req.headers['user-agent']));
      }
      res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' }); return res.end();
    }

    const token = parseCookies(req)[COOKIE];
    const user = acc.sessionUser(token);

    if (method === 'GET' && route === '/api/session') {
      return send(res, 200, {
        workspace: { name: record.name, slug: record.slug, status: record.status, mode: config.mode },
        setupNeeded: acc.count() === 0, user: user && { ...user, email: acc.emailOf(user.id) },
        resetByEmail: mailer.enabled && !!trustedBase(record),
        logo: ws.getSetting('logo')?.updated || null, shortName: ws.getSetting('short_name') || '',
        legal: config.mode === 'hosted' && config.publicUrl ? config.publicUrl : null,
        billing: config.mode === 'hosted' && !!stripe && !!control.billing(record.id)?.stripe_customer,
        feedback: hosted && !isDemo && user ? { unread: control.feedbackUnreadForUser(record.id, user.id) } : null,
        demo: isDemo ? { signup: `${config.publicUrl || `https://${config.baseDomain}`}/signup` } : null,
        // Subscriber perk: shown only to owners, after the trial, once they've paid, and when builds exist.
        desktop: config.mode === 'hosted' && user && user.role === 'owner' && control.desktopEligible(record.id) ? exporter.desktopBuilds(config.desktopDir) : [],
      });
    }

    if (method === 'POST' && route === '/api/setup') {
      const ip = clientIp(req, config.trustProxy);
      if (byIp.blocked(ip)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      if (acc.count() > 0) return send(res, 409, { error: 'This workspace is already set up. Sign in instead.' });
      const b = await readJSON(req);
      if (!acc.checkSetupCode(b.code)) { byIp.fail(ip); await slow(); return send(res, 401, { error: 'That setup code isn’t right, or it has expired.' }); }
      const owner = acc.create({ username: b.username, password: b.password, displayName: b.displayName, role: 'owner' });
      acc.clearSetupCode();
      if (b.workspaceName) control.rename(record.id, b.workspaceName);
      setSession(req, res, acc.startSession(owner.id, req.headers['user-agent']));
      return send(res, 200, { user: owner });
    }

    if (method === 'POST' && route === '/api/login') {
      const ip = clientIp(req, config.trustProxy);
      const b = await readJSON(req);
      const key = record.id + ':' + String(b.username || '').trim().toLowerCase();
      if (byIp.blocked(ip) || byAccount.blocked(key)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const u = acc.verify(b.username, b.password);
      if (!u) { byIp.fail(ip); byAccount.fail(key); await slow(); return send(res, 401, { error: 'That username or password isn’t right.' }); }
      byAccount.reset(key);
      if (u.twoFactor) return send(res, 200, { needCode: true, ticket: ticketFor(record.id, u.id) });
      setSession(req, res, acc.startSession(u.id, req.headers['user-agent']));
      return send(res, 200, { user: u });
    }
    if (method === 'POST' && route === '/api/login/code') {
      const ip = clientIp(req, config.trustProxy);
      const b = await readJSON(req);
      const t = tickets.get(String(b.ticket || ''));
      if (!t || t.wsId !== record.id || t.until < Date.now()) return send(res, 401, { error: 'That sign-in timed out. Enter your password again.', restart: true });
      const key = record.id + ':code:' + t.userId;
      if (byIp.blocked(ip) || byAccount.blocked(key) || t.tries >= 5) { tickets.delete(String(b.ticket)); return send(res, 429, { error: 'Too many wrong codes. Wait 15 minutes and sign in again.', restart: true }); }
      const how = acc.checkSecondFactor(t.userId, b.code);
      if (!how) { t.tries++; byIp.fail(ip); byAccount.fail(key); await slow(); return send(res, 401, { error: 'That code isn’t right. Use the newest code from your app, or a recovery code.' }); }
      tickets.delete(String(b.ticket)); byAccount.reset(key);
      const u = acc.list().find(x => x.id === t.userId);
      if (!u || u.disabled) return send(res, 401, { error: 'This account is switched off.', restart: true });
      setSession(req, res, acc.startSession(u.id, req.headers['user-agent']));
      return send(res, 200, { user: u, recoveryLeft: how === 'recovery' ? acc.recoveryLeft(u.id) : undefined });
    }
    // Signing in with a passkey (no password, no code: the device already checked it's you).
    if (method === 'POST' && route === '/api/passkeys/login-options') {
      return send(res, 200, passkeys.loginOptions(ws, rpOf(req, record).rp));
    }
    if (method === 'POST' && route === '/api/passkeys/login') {
      const ip = clientIp(req, config.trustProxy);
      if (byIp.blocked(ip)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const { rp, origin } = rpOf(req, record);
      let userId;
      try { userId = passkeys.login(ws, rp, origin, await readJSON(req)); } catch (e) { byIp.fail(ip); throw e; }
      const u = acc.list().find(x => x.id === userId);
      if (!u || u.disabled) return send(res, 401, { error: 'This account is switched off.' });
      setSession(req, res, acc.startSession(u.id, req.headers['user-agent']));
      return send(res, 200, { user: u });
    }

    if (method === 'POST' && route === '/api/password/forgot') {
      const ip = clientIp(req, config.trustProxy);
      const b = await readJSON(req);
      const who = String(b.who || '').trim().toLowerCase().slice(0, 200);
      const base = trustedBase(record);
      // Same answer whether or not the account exists, so this can't be used to find accounts.
      const reply = { ok: true, message: 'If that account has an email address on file, a reset link is on its way. It works for one hour.' };
      if (forgotLimit.blocked(ip) || forgotLimit.blocked(record.id + ':' + who)) return send(res, 200, reply);
      forgotLimit.fail(ip); forgotLimit.fail(record.id + ':' + who);
      if (mailer.enabled && base) {
        for (const t of acc.resetTargets(who)) {
          mail(t.email, 'Reset your Cabover password', [
            `Someone asked to reset the password for ${t.user.username} at ${record.name}.`, '',
            'Choose a new password here (the link works for one hour, once):', `${base}/reset?t=${acc.issueReset(t.user.id)}`, '',
            'If you didn’t ask for this, ignore this email. Your password stays the same.', '', 'Cabover',
          ].join('\n'));
        }
      }
      await slow();
      return send(res, 200, reply);
    }
    if (method === 'POST' && route === '/api/password/reset') {
      const ip = clientIp(req, config.trustProxy);
      if (byIp.blocked(ip)) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJSON(req);
      let u;
      try { u = acc.useReset(b.token, b.password); } catch (e) { if (e.status === 400 && /expired/.test(e.message)) byIp.fail(ip); throw e; }
      const to = acc.emailOf(u.id);
      if (to) mail(to, 'Your Cabover password was changed', `The password for ${u.username} at ${record.name} was just changed, and every device was signed out.\n\nIf this wasn’t you, contact your workspace owner right away.\n\nCabover`);
      return send(res, 200, { ok: true });
    }

    if (method === 'POST' && route === '/api/logout') { acc.endSession(token); clearSession(req, res); return send(res, 200, { ok: true }); }

    /* ---- everything below needs a signed-in user ---- */
    if (route.startsWith('/api/') && !user) return send(res, 401, { error: 'Please sign in.' });
    const need = role => { if (!can(user.role, role)) throw userError('Your role can’t do that.', 403); };
    const writable = () => { if (record.status !== 'active') throw userError('This workspace is read-only right now. You can still view and export everything.', 423); };

    if (method === 'PUT' && route === '/api/me') {
      const b = await readJSON(req);
      if (b.email !== undefined) acc.setEmail(user.id, b.email);
      return send(res, 200, { ok: true, email: acc.emailOf(user.id) });
    }
    // Feedback to the people who run Cabover (hosted, not the demo): anyone signed in, even when read-only.
    // Text, the screen they were on, their browser, and one optional screenshot (checked by its bytes).
    if (route.startsWith('/api/feedback')) {
      if (!hosted || isDemo) return send(res, 404, { error: 'Feedback isn’t available here.' });
      if (method === 'GET' && route === '/api/feedback') {
        const threads = control.feedbackForUser(record.id, user.id).map(t => ({ id: t.id, status: t.status, created: t.created, updated: t.updated, unread: !!t.unread_user, page: t.page, shot: t.has_shot, messages: t.messages }));
        return send(res, 200, { threads });
      }
      if (method === 'POST') {
        const b = await readJSON(req, 5 * 1024 * 1024), body = String(b.body || '').trim();
        const mine = () => { const t = control.feedbackGet(b.id); if (!t || t.workspace_id !== record.id || t.user_id !== user.id) throw userError('That feedback is gone.', 404); return t; };
        if (route === '/api/feedback/read') { control.feedbackSeen(mine().id, false); return send(res, 200, { ok: true, unread: control.feedbackUnreadForUser(record.id, user.id) }); }
        const key = `${record.id}:${user.id}`;
        if (feedbackLimit.blocked(key)) return send(res, 429, { error: 'That’s a lot of messages in an hour. Try again a bit later.' });
        if (!body) return send(res, 400, { error: route === '/api/feedback' ? 'Describe what happened first.' : 'Write a reply first.' });
        if (body.length > 4000) return send(res, 400, { error: 'That’s a lot to read. Keep it under 4,000 characters.' });
        const who = `${user.name || user.username} (${record.slug})`;
        if (route === '/api/feedback') {
          let shot = null, mime = null;
          if (b.shot) {
            const m = /^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.shot));
            if (!m) return send(res, 400, { error: 'Attach a PNG, JPG or WebP screenshot.' });
            shot = Buffer.from(m[2], 'base64');
            if (shot.length > 3 * 1024 * 1024) return send(res, 400, { error: 'That screenshot is too big. Try a smaller one.' });
            mime = shot.length > 12 && shot.toString('ascii', 0, 4) === 'RIFF' && shot.toString('ascii', 8, 12) === 'WEBP' ? 'image/webp'
              : shot[0] === 0x89 && shot.toString('ascii', 1, 4) === 'PNG' ? 'image/png' : shot[0] === 0xFF && shot[1] === 0xD8 && shot[2] === 0xFF ? 'image/jpeg' : null;
            if (!mime) return send(res, 400, { error: 'That file isn’t a picture Cabover can show.' });
          }
          feedbackLimit.fail(key);
          const clean = (v, n) => String(v || '').replace(/[\x00-\x1F\x7F]/g, ' ').slice(0, n);
          const id = control.feedbackAdd(record.id, { id: user.id, name: who }, body, { page: clean(b.page, 120), agent: clean(b.agent, 300), shot, mime });
          log.note(`Feedback from ${who}.`);
          return send(res, 200, { ok: true, id });
        }
        if (route === '/api/feedback/reply') {
          const t = mine();
          if (t.status === 'closed') return send(res, 403, { error: 'This was marked done. Send new feedback if there’s more.' });
          feedbackLimit.fail(key);
          control.feedbackMsg(t.id, false, who, body);
          return send(res, 200, { ok: true });
        }
      }
      return send(res, 404, { error: 'Not found.' });
    }
    if (method === 'POST' && route === '/api/logout-others') { acc.endOtherSessions(user.id, token); return send(res, 200, { ok: true }); }

    /* ---- sign-in security: authenticator codes, recovery codes, passkeys (each person's own) ---- */
    const passwordOk = async b => { if (!acc.verify(user.username, b.password)) { await slow(); throw userError('Your password isn’t right.', 401); } };
    if (route === '/api/update' && updates) {
      need('admin');
      const off = !!ws.getSetting('update_check_off');
      if (method === 'PUT') { const b = await readJSON(req); if (b.check === false) ws.setSetting('update_check_off', true); else ws.deleteSetting('update_check_off'); return send(res, 200, { ok: true }); }
      if (method === 'POST') { if (!off) await updates.check(); }
      return send(res, 200, { ...updates.status(), off });
    }
    if (method === 'GET' && route === '/api/security') {
      return send(res, 200, { twoFactor: acc.hasTotp(user.id), recoveryLeft: acc.recoveryLeft(user.id), passkeys: passkeys.list(ws, user.id), secure: rpOf(req, record).origin.startsWith('https:') || ['localhost', '127.0.0.1'].includes(rpOf(req, record).rp.id) });
    }
    if (method === 'POST' && route === '/api/security/totp/start') { return send(res, 200, acc.startTotp(user.id)); }
    if (method === 'POST' && route === '/api/security/totp/confirm') {
      const b = await readJSON(req);
      return send(res, 200, { codes: acc.confirmTotp(user.id, b.code) });
    }
    if (method === 'POST' && route === '/api/security/totp/off') { await passwordOk(await readJSON(req)); acc.disableTotp(user.id); return send(res, 200, { ok: true }); }
    if (method === 'POST' && route === '/api/security/recovery') {
      await passwordOk(await readJSON(req));
      if (!acc.hasTotp(user.id)) return send(res, 409, { error: 'Set up an authenticator app first.' });
      return send(res, 200, { codes: acc.newRecoveryCodes(user.id) });
    }
    if (method === 'POST' && route === '/api/passkeys/register-options') { return send(res, 200, passkeys.registerOptions(ws, user, rpOf(req, record).rp)); }
    if (method === 'POST' && route === '/api/passkeys/register') {
      const { rp, origin } = rpOf(req, record);
      return send(res, 200, passkeys.register(ws, user, rp, origin, await readJSON(req)));
    }
    const pkMatch = route.match(/^\/api\/passkeys\/([A-Za-z0-9_-]{16,1400})$/);
    if (method === 'DELETE' && pkMatch) {
      if (!passkeys.remove(ws, user.id, pkMatch[1])) return send(res, 404, { error: 'That passkey isn’t here.' });
      return send(res, 200, { ok: true });
    }
    if (method === 'POST' && route === '/api/password') {
      const b = await readJSON(req);
      acc.changePassword(user.id, b.current, b.next, token);
      return send(res, 200, { ok: true });
    }

    /* ---- people: invite, roles, switch off, password links (admins; only owners touch owners) ---- */
    const linkBase = () => trustedBase(record) || `${isHttps(req) ? 'https' : 'http'}://${req.headers.host}`;
    const sendLink = (u, token, invite) => {
      const to = acc.emailOf(u.id), base = trustedBase(record); // emails only ever use the configured address
      if (!to || !mailer.enabled || !base) return false;
      const link = `${base}/reset?t=${token}${invite ? '&w=1' : ''}`;
      mail(to, invite ? `You’re invited to ${record.name} on Cabover` : `Choose a new Cabover password`,
        invite ? `${user.displayName} added you to ${record.name} on Cabover.\n\nYour username: ${u.username}\n\nChoose your password here (the link works once, for 7 days):\n${link}\n\nCabover`
          : `${user.displayName} sent you a link to choose a new password for ${u.username} at ${record.name}.\n\nThe link works once, for 24 hours:\n${link}\n\nIf you didn’t expect this, you can ignore it.\n\nCabover`);
      return true;
    };
    if (route === '/api/users') {
      need('admin');
      if (method === 'GET') return send(res, 200, { users: acc.list().map(u => ({ ...u, email: acc.emailOf(u.id) })), roles: ROLES, me: user.id, emailOn: mailer.enabled && !!trustedBase(record) });
      if (method === 'POST') {
        writable();
        const b = await readJSON(req);
        if (b.role === 'owner') need('owner');
        if (b.password) return send(res, 200, { user: acc.create(b) });
        const { user: u, token: t } = acc.invite(b);
        if (b.email) { try { acc.setEmail(u.id, b.email); } catch (e) { acc.update(user, u.id, { disabled: true }); throw e; } }
        const emailed = sendLink(u, t, true);
        control.addLog('info', `${record.slug}: ${user.username} invited ${u.username} (${u.role})`);
        return send(res, 200, { user: acc.list().find(x => x.id === u.id), link: `${linkBase()}/reset?t=${t}&w=1`, emailed });
      }
    }
    const userMatch = route.match(/^\/api\/users\/([a-f0-9]{18})(\/link)?$/);
    if (userMatch) {
      need('admin'); writable();
      const target = acc.list().find(x => x.id === userMatch[1]);
      if (!target) return send(res, 404, { error: 'That person isn’t here.' });
      if (method === 'PATCH' && !userMatch[2]) {
        const b = await readJSON(req);
        if (b.twoFactorOff) {
          // For someone who lost their phone and recovery codes. Admins can't do it for owners.
          if (target.role === 'owner' && user.role !== 'owner') return send(res, 403, { error: 'Only an owner can change an owner.' });
          if (target.id === user.id) return send(res, 409, { error: 'Turn off your own codes under Sign-in security, with your password.' });
          acc.disableTotp(target.id);
          control.addLog('info', `${record.slug}: ${user.username} turned off authenticator codes for ${target.username}`);
          return send(res, 200, { user: acc.list().find(x => x.id === target.id) });
        }
        return send(res, 200, { user: acc.update(user, target.id, { role: b.role, disabled: b.disabled, displayName: b.displayName }) });
      }
      if (method === 'POST' && userMatch[2]) {
        if (target.role === 'owner' && user.role !== 'owner') return send(res, 403, { error: 'Only an owner can change an owner.' });
        if (target.disabled) return send(res, 409, { error: 'Switch them back on first.' });
        const invite = target.invited, t = acc.issueReset(target.id, invite ? 7 * 864e5 : 864e5);
        const emailed = sendLink(target, t, invite);
        return send(res, 200, { link: `${linkBase()}/reset?t=${t}${invite ? '&w=1' : ''}`, emailed, hours: invite ? 168 : 24 });
      }
      return send(res, 405, { error: 'Not allowed.' });
    }

    if (method === 'POST' && route === '/api/billing/portal') {
      need('owner');
      const b = control.billing(record.id);
      if (!stripe || !b || !b.stripe_customer) return send(res, 404, { error: 'This workspace has no billing account.' });
      const proto = isHttps(req) ? 'https' : 'http';
      const portal = await stripe.portalSession({ customer: b.stripe_customer, returnUrl: `${proto}://${req.headers.host}/`, configuration: config.stripe?.portalConfig });
      return send(res, 200, { url: portal.url });
    }

    if (route === '/api/branding/logo' && (method === 'PUT' || method === 'DELETE')) {
      need('admin'); writable();
      if (method === 'DELETE') { ws.deleteSetting('logo'); return send(res, 200, { logo: null }); }
      const b = await readJSON(req, 3 * 1024 * 1024);
      const img = (v, types, max) => {
        const buf = Buffer.from(String(v || ''), 'base64');
        const type = buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ? 'image/png'
          : buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : null;
        if (!type || !types.includes(type) || buf.length > max) throw userError('That picture can’t be used as a logo. Try a PNG or JPG under 1 MB.');
        return { type, data: buf.toString('base64') };
      };
      const logo = img(b.logo, ['image/png', 'image/jpeg', 'image/webp'], 1024 * 1024);
      const logo2 = { ...logo, icon192: img(b.icon192, ['image/png'], 256 * 1024).data, icon512: img(b.icon512, ['image/png'], 1024 * 1024).data, updated: Date.now() };
      ws.setSetting('logo', logo2);
      return send(res, 200, { logo: logo2.updated });
    }
    if (method === 'POST' && route === '/api/branding/preview') {
      if (!isDemo) need('admin'); // demo visitors try looks out; nothing is saved
      const b = await readJSON(req);
      const base = b.theme ? b.theme : buildTheme(b.look || {});
      const theme = validateTheme({ ...base, layout: validateLayout(b.layout ?? base.layout) });
      // The whole stylesheet, so a font or layout tried here shows exactly as it would once saved.
      return send(res, 200, { theme, css: themeCss(theme), warnings: contrastWarnings(theme) });
    }
    if (route === '/api/branding') {
      if (method === 'GET') {
        const theme = validateTheme(ws.getSetting('theme', DEFAULT_THEME));
        return send(res, 200, { name: record.name, theme, warnings: contrastWarnings(theme), tokens: TOKENS, fonts: Object.entries(FONT_LIST).map(([id, [label]]) => ({ id, label })), layout: LAYOUT,
          presets: Object.entries(PRESETS).map(([id, p]) => ({ id, name: p.name, colors: p.colors })),
          chartPalettes: Object.entries(CHART_PALETTES).map(([id, p]) => ({ id, name: p.name, desc: p.desc, colors: p.colors || null })),
          corners: Object.keys(CORNERS), logo: ws.getSetting('logo')?.updated || null, shortName: ws.getSetting('short_name') || '' });
      }
      if (method === 'PUT') {
        need('admin'); writable();
        const b = await readJSON(req);
        // Either the simple choices (a look, accent, corners, font) or every colour by hand (Advanced).
        // A name-only change (from Business details) leaves the look alone; a look keeps the saved layout unless one is sent.
        const cur = validateTheme(ws.getSetting('theme', DEFAULT_THEME));
        const layout = b.layout !== undefined ? validateLayout(b.layout) : cur.layout;
        const theme = b.look ? validateTheme({ ...buildTheme({ ...b.look, font: b.look.font || 'system' }), layout })
          : b.theme ? validateTheme({ ...b.theme, layout }) : b.layout !== undefined ? validateTheme({ ...cur, layout }) : cur;
        if (b.look || b.theme || b.layout !== undefined) ws.setSetting('theme', theme);
        if (b.name) control.rename(record.id, b.name);
        if (b.shortName !== undefined) {
          const sn = String(b.shortName || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 12);
          if (sn) ws.setSetting('short_name', sn); else ws.deleteSetting('short_name');
        }
        return send(res, 200, { name: control.byId(record.id).name, theme, warnings: contrastWarnings(theme) });
      }
    }

    /* ---- receipt files ---- */
    const fileMatch = route.match(/^\/api\/files(?:\/([a-f0-9]{24}))?$/);
    if (fileMatch) {
      const id = fileMatch[1];
      if (!id && method === 'POST') {
        need('member'); writable();
        const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (!FILE_TYPES.has(type)) return send(res, 415, { error: 'Receipts can be photos (JPEG, PNG, WebP, HEIC) or PDFs.' });
        const bytes = await readBody(req, 15 * 1024 * 1024);
        if (!bytes.length) return send(res, 400, { error: 'The file is empty.' });
        let name = 'receipt';
        try { name = decodeURIComponent(String(req.headers['x-file-name'] || 'receipt')); } catch {}
        name = name.replace(/[\u0000-\u001f"\\/<>]/g, '').slice(0, 120) || 'receipt';
        const fid = crypto.randomBytes(12).toString('hex');
        ws.putFile(fid, bytes, { type, name, size: bytes.length, created: Date.now(), by: user.id });
        return send(res, 200, { id: fid, type, name, size: bytes.length });
      }
      if (id && method === 'GET') {
        const f = ws.getFile(id);
        if (!f) return send(res, 404, { error: 'That file isn’t here. Imported records don’t include their photos.' });
        res.writeHead(200, {
          'Content-Type': f.meta.type, 'Content-Length': f.bytes.length, 'Cache-Control': 'private, max-age=3600',
          'Content-Disposition': `inline; filename="${f.meta.name.replace(/[^\w. -]/g, '_')}"`,
          'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
        });
        return res.end(f.bytes);
      }
      if (id && method === 'DELETE') { need('member'); writable(); ws.deleteFile(id); return send(res, 200, { ok: true }); }
      return send(res, 405, { error: 'Not allowed.' });
    }

    /* ---- import records from a JSON backup (years/<year>/<kind>/<id> layout) ---- */
    /* ---- taking your data with you (owner only; works while read-only too) ---- */
    if (method === 'GET' && (route === '/api/export/data' || route === '/api/export/selfhost' || route === '/api/export/desktop')) {
      need('owner');
      const selfhost = route === '/api/export/selfhost', desktop = route === '/api/export/desktop';
      if ((selfhost || desktop) && config.mode !== 'hosted') return send(res, 404, { error: 'You’re already running your own copy.' });
      const system = url.searchParams.get('os');
      if (desktop) {
        if (!control.desktopEligible(record.id)) return send(res, 403, { error: 'The desktop app is for subscribers after the free trial.' });
        if (!exporter.desktopBuilds(config.desktopDir).includes(system)) return send(res, 404, { error: 'That download isn’t available.' });
      }
      const tmpFile = path.join(os.tmpdir(), `cabover-export-${crypto.randomBytes(8).toString('hex')}.zip`);
      const fd = fs.openSync(tmpFile, 'w', 0o600);
      let made;
      try {
        const w = b => fs.writeSync(fd, b);
        made = desktop ? exporter.desktopPackage(ws, record, config.desktopDir, system, w) : selfhost ? exporter.selfHostPackage(ws, record, w) : exporter.dataBackup(ws, record, w);
      }
      catch (e) { fs.closeSync(fd); fs.rmSync(tmpFile, { force: true }); throw e; }
      fs.closeSync(fd);
      const kind = desktop ? `cabover-${system}` : selfhost ? 'cabover-selfhost' : 'cabover-backup';
      const name = `${kind}-${exporter.safeName(record.name)}-${exporter.stamp()}.zip`;
      try { control.downloadAdd({ kind: desktop ? 'desktop' : selfhost ? 'selfhost' : 'backup', source: 'app', workspaceId: record.id, userName: user.name || user.username, detail: desktop ? system : null }); } catch {}
      control.addLog('info', `${record.slug}: ${user.username} downloaded ${desktop ? `the ${system} desktop app` : selfhost ? 'a self-host package' : 'a data backup'} (${made.files ?? made.receipts} receipt files)`);
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': fs.statSync(tmpFile).size, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      const stream = fs.createReadStream(tmpFile);
      const done = () => fs.rm(tmpFile, { force: true }, () => {});
      stream.on('close', done); res.on('close', () => { stream.destroy(); done(); });
      stream.pipe(res);
      return;
    }
    if (method === 'POST' && route === '/api/import/backup') {
      need('owner'); writable();
      const body = await readBody(req, 1024 * 1024 * 1024);
      const r = exporter.restoreBackup(ws, body);
      return send(res, 200, r);
    }
    if (method === 'POST' && route === '/api/import/records') {
      need('owner'); writable();
      const backup = await readJSON(req, 60 * 1024 * 1024);
      if (!backup || typeof backup !== 'object' || Array.isArray(backup)) return send(res, 400, { error: 'That isn’t a records backup file.' });
      const entries = [], counts = {}, years = new Set();
      for (const [p, d] of Object.entries(backup)) {
        const m = IMPORT_PATH.exec(p);
        if (!m || !d || typeof d !== 'object' || Array.isArray(d)) continue;
        entries.push([p, d]);
        if (m[1]) { years.add(m[1]); counts[m[2]] = (counts[m[2]] || 0) + 1; }
      }
      if (!entries.length) return send(res, 400, { error: 'No records were found in that file.' });
      ws.putMany(entries);
      return send(res, 200, { imported: entries.length, counts, years: [...years].sort() });
    }

    /* ---- records ---- */
    const p = url.searchParams.get('p');
    if ((route === '/api/doc' || route === '/api/collection') && /^files(\/|$)/.test(p || '')) return send(res, 403, { error: 'Use the files API.' });
    if (route === '/api/collection' && method === 'GET') {
      if (!splitPath(p, false)) return send(res, 400, { error: 'bad path' });
      return send(res, 200, ws.listDocs(p));
    }
    if (route === '/api/doc') {
      if (!splitPath(p, true)) return send(res, 400, { error: 'bad path' });
      if (method === 'GET') { const d = ws.getDoc(p); return send(res, 200, d === undefined ? { exists: false } : { exists: true, data: d }); }
      // How the business runs Cabover (features, categories, Home) is for owners and admins.
      const adminOnly = /^meta\/(features|categories|home|menu|reports|breakeven)$/.test(p);
      if (method === 'PUT') { need(adminOnly ? 'admin' : 'member'); writable(); ws.putDoc(p, await readJSON(req)); return send(res, 200, { ok: true }); }
      if (method === 'DELETE') { need(adminOnly ? 'admin' : 'member'); writable(); ws.deleteDoc(p); return send(res, 200, { ok: true }); }
    }
    if (route === '/api/events' && method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write(': hi\n\n');
      const off = ws.onChange(changed => res.write(`data: ${JSON.stringify({ path: changed })}\n\n`));
      streams.add(res);
      req.on('close', () => { off(); streams.delete(res); });
      return;
    }
    if (route.startsWith('/api/')) return send(res, 404, { error: 'Not found.' });

    /* ---- the app's pages ---- */
    if ((method === 'GET' || method === 'HEAD') && serveStatic(res, PUBLIC, route === '/' || route === '/reset' ? '/index.html' : route, req)) return;
    return send(res, 404, 'Not found.', 'text/plain; charset=utf-8');
  }

  const handler = (req, res) => handle(req, res).catch(e => {
    if (!e.expose) log.error('error:', e && e.stack || e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.expose ? e.message : 'Something went wrong on the server.' });
    else res.end();
  });
  handler.site = site; // the admin dashboard and tests reach sign-up tools through this
  handler.close = () => { stopUpdates(); clearInterval(ping); clearInterval(purge); for (const s of streams) s.end(); streams.clear(); };
  return handler;
}

module.exports = { createApp, COOKIE };
