'use strict';
// The hosted service's front door (cabover.cc): landing page, sign-up, Stripe Checkout, the Stripe webhook
// that creates the workspace, and the welcome page where the new owner picks a username and password.
const path = require('node:path');
const { send, readJSON, readBody, serveStatic, parseCookies } = require('./http');
const { Limiter, clientIp, checkPassword, userError } = require('./auth');
const fs = require('node:fs');
const { sha256, randomToken } = require('./crypto');
const tls = require('node:tls');
const { DEFAULT_THEME, themeCss } = require('./theme');
const { verifyWebhook, workspaceStatusFor } = require('./stripe');

/**
 * "Windows · Chrome", "Linux · command line (wget)": the kind of computer and browser from its user-agent, for the
 * download count. Nothing that identifies a person is kept. Search-engine crawlers and link previews come back null
 * (not counted).
 */
function deviceOf(ua) {
  ua = String(ua || '');
  if (/bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|monitor/i.test(ua)) return null;
  const cli = ua.match(/^(curl|Wget|aria2|PowerShell|python-requests|Go-http-client|node)/i);
  if (cli) return `Command line (${cli[1].toLowerCase()})`;
  const os = /iPhone|iPad/.test(ua) ? 'iPhone or iPad' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'Chromebook' : /Linux/.test(ua) ? 'Linux' : 'Unknown computer';
  const br = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}

const PUBLIC = path.join(__dirname, '..', 'public');
const PAGES = { '/': '/site/index.html', '/signup': '/site/signup.html', '/welcome': '/site/welcome.html', '/selfhost': '/site/selfhost.html', '/terms': '/site/terms.html', '/privacy': '/site/privacy.html' };
/** Bump when the terms or privacy policy change materially; each sign-up records the version agreed to. */
const TERMS_VERSION = '2026-12-07';
const CLAIM_DAYS = 7;
/** Short links printed on things (the business card's QR code) and where they lead. The visit is counted, and a
 *  30-day cookie remembers the source so a sign-up that follows is credited to it. */
const TRACKED = { '/card': { source: 'card', to: '/' } };
const SOURCE_COOKIE = 'cabover_from';
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;

function createSite({ config, control, pool, accountsFor, stripe, mailer, proxy, log }) {
  const pub = new URL(config.publicUrl || `https://${config.baseDomain}`);
  const workspaceUrl = slug => `${pub.protocol}//${slug}.${config.baseDomain}${pub.port ? ':' + pub.port : ''}`;
  const signupLimit = new Limiter({ max: 10, windowMs: 60 * 60e3 });
  const claimLimit = new Limiter({ max: 20, windowMs: 15 * 60e3 });
  const mail = (to, subject, text) => mailer.send({ to, subject, text }).catch(e => (log.error || log)('email failed:', e.message));

  /** Finds the sign-up from the welcome page's link: Stripe's session id, or the emailed claim token. */
  function findSignup(q) {
    if (q.session_id) return control.signupBySession(q.session_id);
    if (q.claim) return control.signupByClaim(sha256(String(q.claim)));
    return null;
  }

  /** Payment went through. The customer picks their address and sign-in next; this emails them the link. */
  function paid(su, session) {
    const claim = randomToken(24);
    if (!control.markPaid(su.id, { customer: session.customer, subscription: session.subscription }, sha256(claim), Date.now() + CLAIM_DAYS * 864e5)) return;
    (log.note || log)(`Paid sign-up for ${su.email}`);
    const trialEnd = new Date(Date.now() + config.trialDays * 864e5).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    mail(su.email, 'Finish setting up Cabover', [
      `Thanks for signing up for Cabover, ${su.business_name}.`, '',
      `If you haven't already, choose your workspace address, username and password here (this link works for ${CLAIM_DAYS} days):`,
      `${config.publicUrl}/welcome?claim=${claim}`, '',
      config.trialDays ? `Your ${config.trialDays}-day free trial has started. Your card won't be charged until ${trialEnd}.` : 'Your subscription is active.',
      'You can change your card or cancel any time from Billing in your workspace.', '', 'Cabover',
    ].join('\n'));
  }

  /**
   * The customer finished the welcome page: create the workspace at the address they chose, its owner account
   * and billing record, then tell the reverse proxy about the new address.
   */
  async function finish(su, b) {
    const slug = String(b.slug || '').trim().toLowerCase();
    const problem = control.slugProblem(slug);
    if (problem) throw userError(problem, 409);
    const username = String(b.username || '').trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,39}$/.test(username)) throw userError('Usernames are 2–40 lowercase letters, numbers, dots, dashes or underscores.');
    const bad = checkPassword(b.password); if (bad) throw userError(bad);

    const record = control.create({ slug, name: su.business_name });
    let owner;
    try {
      const acc = accountsFor(pool.get(record));
      owner = acc.create({ username, password: b.password, displayName: b.displayName, role: 'owner' });
      acc.setEmail(owner.id, su.email); // for password resets
      if (!control.markClaimed(su.id, record.id, record.slug)) throw userError('This sign-up was just finished somewhere else. Sign in at your workspace instead.', 409);
    } catch (e) {
      // Undo the half-made workspace so the address is free again.
      pool.close(record.id);
      control.deleteWorkspaceRecord(record.id);
      fs.rmSync(control.workspaceDir(record.id), { recursive: true, force: true });
      throw e;
    }
    const free = su.source === 'free';
    control.setBilling(record.id, { email: su.email, customer: su.stripe_customer, subscription: su.stripe_subscription, status: free ? 'free' : config.trialDays ? 'trialing' : 'active' });
    (log.note || log)(`New workspace ${record.slug} for ${su.email}`);

    const host = `${record.slug}.${config.baseDomain}`;
    const routed = await proxy.add(record.slug, host, workspaceUrl(record.slug));
    control.setProxyState(record.id, routed);
    if (!routed.ok) (log.error || log)(`ATTENTION: ${host} was created but the reverse proxy step failed. Fix it, then run: node src/cli.js proxy-sync ${record.slug}`);

    mail(su.email, 'You’re all set on Cabover', [
      `Your Cabover workspace for ${su.business_name} is set up.`, '',
      `Address:  ${workspaceUrl(record.slug)}`, `Username: ${owner.username}`, '',
      'Keep your password somewhere safe; we never send it by email.', '', 'Cabover',
    ].join('\n'));
    return { record, owner, routed };
  }

  function subscriptionChanged(sub) {
    const b = control.billingBySubscription(sub.id);
    if (!b) return;
    control.setBillingStatus(b.workspace_id, sub.status);
    const ws = control.byId(b.workspace_id);
    if (ws && ws.status !== 'closed') control.setStatus(ws.id, workspaceStatusFor(sub.status));
  }

  async function webhook(req, res) {
    if (!stripe) return send(res, 404, { error: 'Billing is not set up.' });
    const raw = (await readBody(req, 1024 * 1024)).toString('utf8');
    const event = verifyWebhook(raw, req.headers['stripe-signature'], config.stripe.webhookSecret);
    if (control.eventHandled(event.id)) return send(res, 200, { received: true, duplicate: true });
    const obj = event.data && event.data.object || {};
    if (event.type === 'checkout.session.completed' && obj.mode === 'subscription' && obj.status === 'complete') {
      const su = control.signup(obj.client_reference_id) || control.signupBySession(obj.id);
      if (su) paid(su, obj);
    } else if (event.type.startsWith('customer.subscription.')) {
      subscriptionChanged(obj);
    } else if ((event.type === 'invoice.paid' || event.type === 'invoice.payment_succeeded') && Number(obj.amount_paid) > 0) {
      const sub = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription?.id || obj.parent?.subscription_details?.subscription;
      const b = control.billingBySubscription(sub);
      if (b) control.recordPayment(b.workspace_id, (Number(obj.status_transitions?.paid_at) || Math.floor(Date.now() / 1000)) * 1000);
    }
    control.recordEvent(event.id, event.type);
    return send(res, 200, { received: true });
  }

  let blankPackage = null;
  async function handle(req, res, url) {
    const route = url.pathname, method = req.method;
    if (method === 'POST' && route === '/api/stripe/webhook') { await webhook(req, res); return true; }

    if (method !== 'GET' && method !== 'HEAD') {
      const origin = req.headers.origin;
      let ok = true;
      if (origin) { try { ok = new URL(origin).host === req.headers.host; } catch { ok = false; } }
      if (!ok) { send(res, 403, { error: 'Cross-site request blocked.' }); return true; }
    }

    if ((method === 'GET' || method === 'HEAD') && TRACKED[route]) {
      const { source, to } = TRACKED[route];
      const had = parseCookies(req)[SOURCE_COOKIE] === source;
      if (method === 'GET' && !/bot|crawl|spider|preview|facebookexternalhit|slurp/i.test(req.headers['user-agent'] || '')) control.recordVisit(source, !had);
      const secure = pub.protocol === 'https:' ? '; Secure' : '';
      res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Set-Cookie': `${SOURCE_COOKIE}=${source}; Path=/; Max-Age=${30 * 86400}; HttpOnly; SameSite=Lax${secure}` });
      res.end(); return true;
    }
    // The live demo lives at its own address; this short link on the home page goes there and signs the visitor in.
    if ((method === 'GET' || method === 'HEAD') && route === '/demo' && config.demo) {
      res.writeHead(302, { Location: `${pub.protocol}//demo.${config.baseDomain}${pub.port ? ':' + pub.port : ''}/api/demo`, 'Cache-Control': 'no-store' });
      res.end(); return true;
    }
    if (method === 'GET' && route === '/theme.css') { send(res, 200, themeCss(DEFAULT_THEME), 'text/css; charset=utf-8', { 'Cache-Control': 'no-cache' }); return true; }
    // What self-hosted copies compare themselves with.
    if (method === 'GET' && route === '/api/version') {
      const { VERSION } = require('./version');
      send(res, 200, { version: VERSION, download: `${config.publicUrl}/selfhost` }, 'application/json', { 'Cache-Control': 'public, max-age=3600' }); return true;
    }
    if (method === 'GET' && route === '/api/site') {
      send(res, 200, { open: !!stripe, price: config.priceLabel, trialDays: config.trialDays, baseDomain: config.baseDomain });
      return true;
    }

    if (method === 'GET' && route === '/api/signup/check') {
      const problem = control.slugProblem(url.searchParams.get('slug'));
      send(res, 200, { available: !problem, problem }); return true;
    }

    if (method === 'POST' && route === '/api/signup') {
      if (!stripe) { send(res, 503, { error: 'Sign-ups aren’t open yet.' }); return true; }
      const ip = clientIp(req, config.trustProxy);
      if (signupLimit.blocked(ip)) { send(res, 429, { error: 'Too many sign-up attempts. Try again in an hour.' }); return true; }
      signupLimit.fail(ip);
      const b = await readJSON(req);
      const email = String(b.email || '').trim();
      if (!EMAIL.test(email) || email.length > 200) { send(res, 400, { error: 'Enter a valid email address.' }); return true; }
      if (!String(b.businessName || '').trim()) { send(res, 400, { error: 'Enter your business name.' }); return true; }
      if (b.agree !== 'yes' && b.agree !== true) { send(res, 400, { error: 'Please read and agree to the Terms of Service and Privacy Policy.' }); return true; }
      const from = parseCookies(req)[SOURCE_COOKIE];
      const source = Object.values(TRACKED).some(t => t.source === from) ? from : null;
      const su = control.startSignup({ businessName: b.businessName, email, agreed: `${TERMS_VERSION}@${new Date().toISOString()}`, source });
      const session = await stripe.checkoutSession({
        priceId: config.stripe.priceId, trialDays: config.trialDays, email, signupId: su.id, slug: '',
        successUrl: `${config.publicUrl}/welcome?session_id={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${config.publicUrl}/signup?canceled=1`,
        expiresAt: Math.floor((Date.now() + 60 * 60e3) / 1000),
      });
      control.attachSession(su.id, session.id);
      send(res, 200, { url: session.url }); return true;
    }

    if (method === 'GET' && route === '/api/signup/status') {
      const su = findSignup(Object.fromEntries(url.searchParams));
      if (!su) { send(res, 404, { error: 'We couldn’t find that sign-up. Use the link in your email, or contact support.' }); return true; }
      const base = { businessName: su.business_name, baseDomain: config.baseDomain, url: su.workspace_id ? workspaceUrl(su.slug) : null };
      if (su.state === 'pending') send(res, 200, { state: 'waiting', ...base });
      else if (su.state === 'claimed') send(res, 200, { state: 'claimed', ...base });
      else if (su.claim_until < Date.now()) send(res, 200, { state: 'expired', ...base });
      else send(res, 200, { state: 'ready', ...base, email: su.email });
      return true;
    }

    if (method === 'POST' && route === '/api/signup/claim') {
      const ip = clientIp(req, config.trustProxy);
      if (claimLimit.blocked(ip)) { send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' }); return true; }
      const b = await readJSON(req);
      const su = findSignup(b);
      if (!su || su.state !== 'ready' || su.claim_until < Date.now()) {
        claimLimit.fail(ip);
        send(res, 404, { error: 'This setup link has already been used or has expired. Sign in at your workspace instead.' }); return true;
      }
      const { record, owner, routed } = await finish(su, b);
      // A one-time pass that signs them straight in at their own address (cookies can't cross subdomains).
      const pass = randomToken(24);
      pool.get(record).setSetting('handoff', { hash: sha256(pass), until: Date.now() + 10 * 60e3, user: owner.id });
      const needsCert = routed.ok && !!config.caddy?.adminUrl && pub.protocol === 'https:';
      send(res, 200, { url: `${workspaceUrl(record.slug)}/api/handoff?t=${pass}`, routed: routed.ok, slug: record.slug, waitForCert: needsCert }); return true;
    }

    // The welcome page asks this every few seconds after setup, and goes to the new address once it's ready.
    if (method === 'GET' && route === '/api/signup/ready') {
      const slug = String(new URL(req.url, 'http://x').searchParams.get('slug') || '');
      if (!/^[a-z0-9-]{1,40}$/.test(slug) || !control.bySlug(slug)) { send(res, 404, { error: 'No such workspace.' }); return true; }
      send(res, 200, { ready: await certReady(`${slug}.${config.baseDomain}`) }); return true;
    }

    if ((method === 'GET' || method === 'HEAD') && route === '/selfhost/cabover-selfhost.zip') {
      // The free single-business download: the app and instructions, no data. Built once per start.
      if (!blankPackage) { const parts = []; require('./export').selfHostPackage(null, { name: 'Cabover' }, b => parts.push(Buffer.from(b))); blankPackage = Buffer.concat(parts); }
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': blankPackage.length, 'Content-Disposition': 'attachment; filename="cabover-selfhost.zip"', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
      { const dev = method === 'GET' && deviceOf(req.headers['user-agent']); if (dev) try { control.downloadAdd({ kind: 'selfhost', source: 'home', detail: dev }); } catch {} }
      res.end(method === 'HEAD' ? undefined : blankPackage);
      return true;
    }
    if ((method === 'GET' || method === 'HEAD') && PAGES[route] && serveStatic(res, PUBLIC, PAGES[route], req)) return true;
    if ((method === 'GET' || method === 'HEAD') && /^\/(site\/[\w.-]+|app\.css)$/.test(route) && serveStatic(res, PUBLIC, route, req)) return true;
    return false;
  }

  /** For the admin dashboard: a fresh "finish setting up" link for a paid sign-up, emailed to the customer. */
  function resendSetup(signupId) {
    const su = control.signup(signupId);
    if (!su || su.state !== 'ready') throw userError('Only paid, unfinished sign-ups can get a new setup link.', 409);
    const claim = randomToken(24);
    control.setClaim(su.id, sha256(claim), Date.now() + CLAIM_DAYS * 864e5);
    const link = `${config.publicUrl}/welcome?claim=${claim}`;
    mail(su.email, 'Finish setting up Cabover', [
      `Here's a new link to finish setting up Cabover for ${su.business_name}.`, '',
      `Choose your workspace address, username and password here (this link works for ${CLAIM_DAYS} days):`, link, '', 'Cabover',
    ].join('\n'));
    return { email: su.email, link };
  }

  /**
   * For the admin dashboard: a workspace at no cost (a friend, a tester, a partner). No card and no Stripe
   * customer: it never bills and never turns read-only. The person gets the same "finish setting up" link a
   * paid sign-up gets, and picks the address, username and password themselves.
   */
  function startFree({ businessName, email }) {
    businessName = String(businessName || '').trim(); email = String(email || '').trim().toLowerCase();
    if (!businessName || businessName.length > 60) throw userError('Enter the business name (60 characters at most).');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw userError('Enter a real email address.');
    const su = control.startSignup({ businessName, email, source: 'free' });
    const claim = randomToken(24);
    control.markPaid(su.id, {}, sha256(claim), Date.now() + CLAIM_DAYS * 864e5);
    const link = `${config.publicUrl}/welcome?claim=${claim}`;
    mail(email, 'Your Cabover workspace is ready to set up', [
      `You've been given a Cabover workspace for ${businessName}, at no cost.`, '',
      `Choose your workspace address, username and password here (this link works for ${CLAIM_DAYS} days):`, link, '',
      'No card is needed and you won’t be billed.', '', 'Cabover',
    ].join('\n'));
    (log.note || log)(`Free workspace offered to ${email}`);
    return { email, link };
  }

  /**
   * Does the new address answer HTTPS with a real certificate yet? Caddy asks Let's Encrypt for it when the
   * address is added, which takes a few seconds; sending someone there sooner shows a security warning.
   */
  function certReady(host) {
    if (config.certCheck === false) return Promise.resolve(true);
    return new Promise(resolve => {
      const sock = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: true, timeout: 4000, ALPNProtocols: ['http/1.1'] });
      const done = ok => { sock.destroy(); resolve(ok); };
      sock.once('secureConnect', () => done(sock.authorized));
      sock.once('error', () => done(false));
      sock.once('timeout', () => done(false));
    });
  }

  return { handle, workspaceUrl, resendSetup, startFree, certReady };
}

module.exports = { createSite };
