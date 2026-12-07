'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const { start } = require('./helpers');
const { signWebhook, verifyWebhook, formEncode } = require('../src/stripe');
const { createMailer } = require('../src/mailer');

/** A stand-in for api.stripe.com that records what Cabover asks for. */
async function fakeStripe() {
  const calls = [];
  const server = http.createServer((req, res) => {
    let body = ''; req.on('data', d => body += d); req.on('end', () => {
      calls.push({ path: req.url, auth: req.headers.authorization, params: new URLSearchParams(body) });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/v1/checkout/sessions') res.end(JSON.stringify({ id: 'cs_test_' + calls.length, url: 'https://checkout.stripe.test/pay/' + calls.length }));
      else if (req.url === '/v1/billing_portal/sessions') res.end(JSON.stringify({ url: 'https://billing.stripe.test/p/1' }));
      else { res.statusCode = 404; res.end('{"error":{"message":"nope"}}'); }
    });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  return { calls, base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(r => server.close(r)) };
}

/** A tiny SMTP server that keeps every message. `starttls` advertises STARTTLS without supporting it. */
async function fakeSmtp({ starttls = false } = {}) {
  const messages = [], auths = [];
  const server = net.createServer(sock => {
    let inData = false, buf = '', data = '';
    sock.write('220 fake ESMTP\r\n');
    sock.on('data', d => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; messages.push(data); data = ''; sock.write('250 queued\r\n'); }
          else data += line + '\n';
          continue;
        }
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO') sock.write(`250-fake\r\n${starttls ? '250-STARTTLS\r\n' : ''}250 AUTH PLAIN\r\n`);
        else if (cmd === 'AUTH') { auths.push(Buffer.from(line.split(' ')[2], 'base64').toString()); sock.write('235 ok\r\n'); }
        else if (cmd === 'DATA') { inData = true; sock.write('354 go\r\n'); }
        else if (cmd === 'QUIT') { sock.end('221 bye\r\n'); }
        else sock.write('250 ok\r\n');
      }
    });
    sock.on('error', () => {});
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const body = m => Buffer.from(m.split('\n\n').slice(1).join('').replace(/\s/g, ''), 'base64').toString();
  return { messages, auths, body, port: server.address().port, close: () => new Promise(r => server.close(r)) };
}

const until = async (fn, ms = 3000) => { const end = Date.now() + ms; while (!fn() && Date.now() < end) await new Promise(r => setTimeout(r, 20)); return fn(); };

test('pay first, then choose address and login; the proxy step runs; billing follows Stripe', async t => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const stripe = await fakeStripe(), smtp = await fakeSmtp();
  const secret = 'whsec_test_secret';
  // A proxy step that records what it was asked to do.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-proxy-'));
  const hookLog = path.join(dir, 'calls.txt'), hook = path.join(dir, 'hook.sh');
  fs.writeFileSync(hook, `#!/bin/sh\necho "$1 $2 $3 $4 $CABOVER_SLUG" >> ${hookLog}\n`, { mode: 0o755 });
  // And a webhook receiver for the same step.
  const hooks = [];
  const hookSrv = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => { hooks.push({ body: b, sig: req.headers['x-cabover-signature'] }); res.end('ok'); }); });
  await new Promise(r => hookSrv.listen(0, '127.0.0.1', r));
  const s = await start({
    CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', PUBLIC_URL: 'https://cabover.test',
    STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: secret, STRIPE_PRICE_ID: 'price_15',
    STRIPE_API_BASE: stripe.base, SMTP_URL: `smtp://cabover:mailpass@127.0.0.1:${smtp.port}?insecure=1`, MAIL_FROM: 'Cabover <hello@cabover.test>',
    PROXY_HOOK_CMD: hook, PROXY_HOOK_URL: `http://127.0.0.1:${hookSrv.address().port}/route`, PROXY_HOOK_SECRET: 'hooksecret',
  });
  t.after(async () => { await s.stop(); await stripe.close(); await smtp.close(); await new Promise(r => hookSrv.close(r)); fs.rmSync(dir, { recursive: true, force: true }); });
  const site = s.client('cabover.test');
  const send = event => site.post('/api/stripe/webhook', event, { 'Stripe-Signature': signWebhook(JSON.stringify(event), secret) });

  // The front door.
  assert.match((await site.get('/')).text, /owner-operators/);
  assert.doesNotMatch((await site.get('/signup')).text, /name="slug"/, 'no address before paying');
  assert.equal((await site.get('/api/site')).json.open, true);

  // Sign up with just a business name and email; Stripe gets a subscription checkout with the trial.
  assert.equal((await site.post('/api/signup', { businessName: 'Acme Freight', email: 'not-an-email' })).status, 400);
  let r = await site.post('/api/signup', { businessName: 'Acme Freight', email: 'jo@acme.test' });
  assert.equal(r.status, 400, 'must agree to the terms');
  assert.match(r.json.error, /Terms of Service/);
  r = await site.post('/api/signup', { businessName: 'Acme Freight', email: 'jo@acme.test', agree: 'yes' });
  assert.match(s.app.control.db.prepare('SELECT agreed_terms FROM signups ORDER BY created DESC LIMIT 1').get().agreed_terms, /^2026-12-07@20\d\d-/);
  assert.equal((await site.get('/terms')).status, 200);
  assert.match((await site.get('/privacy')).text, /Privacy Policy/);
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.url, 'https://checkout.stripe.test/pay/1');
  const call = stripe.calls[0];
  assert.equal(call.auth, 'Bearer sk_test_123');
  assert.equal(call.params.get('mode'), 'subscription');
  assert.equal(call.params.get('line_items[0][price]'), 'price_15');
  assert.equal(call.params.get('subscription_data[trial_period_days]'), '14');
  assert.equal(call.params.get('customer_email'), 'jo@acme.test');
  const signupId = call.params.get('client_reference_id');
  assert.equal((await site.get('/api/signup/status?session_id=cs_test_1')).json.state, 'waiting');
  assert.equal((await site.post('/api/signup/claim', { session_id: 'cs_test_1', slug: 'acme', username: 'jo', password: 'a good long password' })).status, 404, 'nothing to finish before payment');

  // Stripe's webhook: unsigned or stale is refused; a signed one marks it paid, once. No workspace yet.
  const paidEvt = { id: 'evt_1', type: 'checkout.session.completed', data: { object: {
    id: 'cs_test_1', object: 'checkout.session', mode: 'subscription', status: 'complete', payment_status: 'no_payment_required',
    client_reference_id: signupId, customer: 'cus_123', subscription: 'sub_123' } } };
  assert.equal((await site.post('/api/stripe/webhook', paidEvt)).status, 400);
  const old = signWebhook(JSON.stringify(paidEvt), secret, Math.floor(Date.now() / 1000) - 3600);
  assert.equal((await site.post('/api/stripe/webhook', paidEvt, { 'Stripe-Signature': old })).status, 400);
  assert.equal((await send(paidEvt)).status, 200);
  assert.equal((await send(paidEvt)).json.duplicate, true);
  assert.equal(s.app.control.list().length, 0, 'the workspace waits for the customer to pick an address');

  // The "finish setting up" email, in case they close the tab.
  assert.ok(await until(() => smtp.messages.length === 1), 'email sent');
  assert.equal(smtp.auths[0], '\0cabover\0mailpass');
  assert.match(smtp.messages[0], /^Subject: Finish setting up Cabover$/m);
  const claim = smtp.body(smtp.messages[0]).match(/welcome\?claim=([a-f0-9]+)/)[1];

  // Welcome page: address, username and password together.
  r = await site.get('/api/signup/status?claim=' + claim);
  assert.deepEqual([r.json.state, r.json.businessName, r.json.baseDomain], ['ready', 'Acme Freight', 'cabover.test']);
  assert.equal((await site.post('/api/signup/claim', { claim, slug: 'www', username: 'jo', password: 'a good long password' })).status, 409, 'reserved address');
  assert.equal((await site.post('/api/signup/claim', { claim, slug: 'acme', username: 'jo', password: 'short' })).status, 400);
  assert.equal(s.app.control.list().length, 0, 'a refused attempt leaves nothing behind');
  r = await site.post('/api/signup/claim', { session_id: 'cs_test_1', slug: 'acme', username: 'jo', password: 'a good long password', displayName: 'Jo' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.routed, true);
  const handoff = new URL(r.json.url);
  assert.equal(handoff.host, 'acme.cabover.test');
  assert.equal((await site.get('/api/signup/check?slug=acme')).json.available, false);
  assert.equal((await site.post('/api/signup/claim', { claim, slug: 'acme2', username: 'eve', password: 'a good long password' })).status, 404, 'finishing works once');
  assert.equal((await site.get('/api/signup/status?claim=' + claim)).json.state, 'claimed');
  const ws = s.app.control.bySlug('acme');
  assert.equal(ws.name, 'Acme Freight');
  assert.equal(s.app.control.billing(ws.id).stripe_customer, 'cus_123');

  // The proxy step ran both ways: the command and the signed webhook.
  assert.equal(fs.readFileSync(hookLog, 'utf8').trim(), 'add acme acme.cabover.test https://acme.cabover.test acme');
  assert.equal(hooks.length, 1);
  assert.deepEqual(JSON.parse(hooks[0].body), { action: 'add', slug: 'acme', host: 'acme.cabover.test', url: 'https://acme.cabover.test' });
  const crypto = require('node:crypto');
  assert.equal(hooks[0].sig, 'sha256=' + crypto.createHmac('sha256', 'hooksecret').update(hooks[0].body).digest('hex'));

  // Signed straight in by the one-time pass.
  const acme = s.client('acme.cabover.test');
  r = await acme.get(handoff.pathname + handoff.search);
  assert.equal(r.status, 302);
  r = await acme.get('/api/session');
  assert.equal(r.json.user.username, 'jo');
  assert.equal(r.json.user.role, 'owner');
  assert.equal(r.json.user.email, 'jo@acme.test', 'sign-up email saved for resets');
  assert.equal(r.json.billing, true);
  const again = s.client('acme.cabover.test');
  await again.get(handoff.pathname + handoff.search);
  assert.equal(again.cookie, '', 'the pass only works once');
  assert.ok(await until(() => smtp.messages.length === 2));
  assert.match(smtp.body(smtp.messages[1]), /Username: jo/);
  assert.ok(!smtp.body(smtp.messages[1]).includes('a good long password'), 'passwords are never emailed');

  // Billing: owners get Stripe's portal; Stripe's subscription status sets read-only or active.
  r = await acme.post('/api/billing/portal');
  assert.equal(r.json.url, 'https://billing.stripe.test/p/1');
  assert.equal(stripe.calls.at(-1).params.get('customer'), 'cus_123');
  assert.equal((await acme.put('/api/doc?p=fuel/1', { gallons: 100 })).status, 200);
  await send({ id: 'evt_2', type: 'customer.subscription.updated', data: { object: { id: 'sub_123', status: 'unpaid' } } });
  assert.equal(s.app.control.bySlug('acme').status, 'readonly');
  assert.equal((await acme.put('/api/doc?p=fuel/1', { gallons: 1 })).status, 423);
  assert.equal((await acme.get('/api/doc?p=fuel/1')).json.data.gallons, 100, 'still readable');
  await send({ id: 'evt_3', type: 'customer.subscription.updated', data: { object: { id: 'sub_123', status: 'active' } } });
  assert.equal(s.app.control.bySlug('acme').status, 'active');

  // Re-running the proxy step from the command line.
  const { main: cli } = require('../src/cli');
  const out = [];
  const code = await cli(['proxy-sync', 'acme'], { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', DATA_DIR: s.dataDir, PROXY_HOOK_CMD: hook }, l => out.push(l));
  assert.equal(code, 0, out.join('\n'));
  assert.equal(fs.readFileSync(hookLog, 'utf8').trim().split('\n').length, 2);
});

test('a failing proxy step still finishes sign-up and says how to retry', async () => {
  const { createProxyHook } = require('../src/proxy');
  const logs = [];
  const hook = createProxyHook({ cmd: '/bin/false', log: l => logs.push(l), retryDelayMs: 1 });
  const r = await hook.add('acme', 'acme.cabover.test', 'https://acme.cabover.test');
  assert.equal(r.ok, false);
  assert.equal(logs.filter(l => /attempt \d failed/.test(l)).length, 3);
  assert.deepEqual(await createProxyHook({}).add('a', 'b', 'c'), { ok: true, skipped: true });
});

test('sign-ups are closed without Stripe settings', async t => {
  const s = await start({ CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test' });
  t.after(s.stop);
  const site = s.client('cabover.test');
  assert.equal((await site.get('/api/site')).json.open, false);
  assert.equal((await site.post('/api/signup', { slug: 'acme', businessName: 'A', email: 'a@b.test' })).status, 503);
  assert.equal((await site.post('/api/stripe/webhook', {})).status, 404);
});

test('webhook signatures and form encoding', () => {
  const raw = '{"id":"evt"}';
  assert.deepEqual(verifyWebhook(raw, signWebhook(raw, 's1'), 's1'), { id: 'evt' });
  assert.throws(() => verifyWebhook(raw, signWebhook(raw, 's2'), 's1'));
  assert.throws(() => verifyWebhook(raw + ' ', signWebhook(raw, 's1'), 's1'));
  assert.equal(formEncode({ a: [{ b: 1 }], c: 'x y', d: undefined }), 'a%5B0%5D%5Bb%5D=1&c=x%20y');
});

test('the mailer refuses to log in over an unencrypted connection', async t => {
  const smtp = await fakeSmtp();
  t.after(smtp.close);
  const m = createMailer({ url: `smtp://u:p@127.0.0.1:${smtp.port}` });
  await assert.rejects(m.send({ to: 'a@b.test', subject: 'hi', text: 'x' }), /STARTTLS/);
  assert.equal(smtp.auths.length, 0, 'no password was sent');
  assert.throws(() => createMailer({ url: 'http://x' }));
});

test('forgot password: emailed one-hour link, no account fishing, signs out everywhere', async t => {
  const smtp = await fakeSmtp();
  const env = { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', SMTP_URL: `smtp://127.0.0.1:${smtp.port}?insecure=1` };
  const s = await start(env);
  t.after(async () => { await s.stop(); await smtp.close(); });
  const { main: cli } = require('../src/cli');
  const lines = [];
  cli(['create', 'acme', 'Acme'], { ...env, DATA_DIR: s.dataDir }, l => lines.push(l));
  const code = lines.join('\n').match(/: (\S+-\S+)$/m)[1];
  const jo = s.client('acme.cabover.test');
  await jo.post('/api/setup', { code, username: 'jo', password: 'original password here' });
  assert.equal((await jo.put('/api/me', { email: 'bad' })).status, 400);
  assert.equal((await jo.put('/api/me', { email: 'Jo@Acme.test' })).json.email, 'Jo@Acme.test');
  assert.equal((await jo.get('/api/session')).json.resetByEmail, true);

  const anon = s.client('acme.cabover.test');
  const known = await anon.post('/api/password/forgot', { who: 'jo@acme.test' });
  const unknown = await anon.post('/api/password/forgot', { who: 'nobody' });
  assert.equal(known.status, 200);
  assert.deepEqual(known.json, unknown.json, 'same answer either way');
  assert.ok(await until(() => smtp.messages.length === 1));
  await new Promise(r => setTimeout(r, 100));
  assert.equal(smtp.messages.length, 1, 'no email for an unknown account');
  const link = new URL(smtp.body(smtp.messages[0]).match(/https:\/\/\S+/)[0]);
  assert.equal(link.host, 'acme.cabover.test', 'the link uses the workspace address, not the request header');
  const token = link.searchParams.get('t');

  // A forged Host header can't redirect the link elsewhere.
  await s.client('acme.cabover.test').post('/api/password/forgot', { who: 'jo' }, { 'X-Forwarded-Host': 'evil.test' });
  assert.ok(await until(() => smtp.messages.length === 2));
  assert.ok(!smtp.messages[1].includes('evil'));

  assert.equal((await anon.post('/api/password/reset', { token, password: 'short' })).status, 400);
  assert.equal((await anon.post('/api/password/reset', { token, password: 'a brand new password' })).status, 200);
  assert.equal((await anon.post('/api/password/reset', { token, password: 'another new password' })).status, 400, 'links work once');
  assert.equal((await jo.get('/api/doc?p=x/1')).status, 401, 'old sessions are signed out');
  assert.equal((await anon.post('/api/login', { username: 'jo', password: 'a brand new password' })).status, 200);
  assert.ok(await until(() => smtp.messages.some(m => /password was changed/.test(m))));
  assert.match((await anon.get('/reset')).text, /<title>Cabover<\/title>/);
});

test('self-hosted reset without email: the command line prints a link', async t => {
  const s = await start();
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { code: s.app.setupCodes.default, username: 'jo', password: 'original password here' });
  assert.equal((await web.get('/api/session')).json.resetByEmail, false);
  const { main: cli } = require('../src/cli');
  const out = [];
  assert.equal(cli(['reset-link', 'default', 'jo'], { DATA_DIR: s.dataDir }, l => out.push(l)), 0);
  const token = out.join('\n').match(/reset\?t=([a-f0-9]+)/)[1];
  assert.equal((await web.post('/api/password/reset', { token, password: 'a brand new password' })).status, 200);
  assert.equal((await web.post('/api/login', { username: 'jo', password: 'a brand new password' })).status, 200);
});

test('Caddy step: one route per workspace through the admin API, safe to repeat; TLS check', async t => {
  const calls = [];
  let routes = [{ '@id': 'cabover-site' }];
  const caddy = http.createServer((req, res) => {
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      calls.push(`${req.method} ${req.url}`);
      const id = (req.url.match(/^\/id\/(.+)$/) || [])[1];
      if (req.method === 'DELETE' && id) {
        if (!routes.some(r => r['@id'] === id)) { res.statusCode = 404; return res.end('{"error":"unknown object ID"}'); }
        routes = routes.filter(r => r['@id'] !== id); return res.end();
      }
      if (req.method === 'PUT' && req.url === '/config/apps/http/servers/srv0/routes/0') { routes.unshift(JSON.parse(b)); return res.end(); }
      if (req.method === 'GET' && req.url === '/config/apps/http/servers/srv0/routes') { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify(routes)); }
      res.statusCode = 400; res.end('nope');
    });
  });
  await new Promise(r => caddy.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => caddy.close(r)));
  const { createProxyHook } = require('../src/proxy');
  const hook = createProxyHook({ caddy: { adminUrl: `http://127.0.0.1:${caddy.address().port}`, upstream: '127.0.0.1:8080', server: 'srv0' }, log: () => {}, retryDelayMs: 1 });
  assert.equal((await hook.add('acme', 'acme.cabover.cc', 'https://acme.cabover.cc')).ok, true);
  assert.equal((await hook.add('acme', 'acme.cabover.cc', 'https://acme.cabover.cc')).ok, true, 'running twice is harmless');
  assert.equal(routes.filter(r => r['@id'] === 'cabover-acme').length, 1);
  const r0 = routes[0];
  assert.deepEqual(r0.match, [{ host: ['acme.cabover.cc'] }]);
  assert.deepEqual(r0.handle[0].upstreams, [{ dial: '127.0.0.1:8080' }]);
  assert.deepEqual((await hook.caddyStatus()).routes, ['acme']);
  assert.equal((await hook.remove('acme', 'acme.cabover.cc', '')).ok, true);
  assert.equal(routes.length, 1);

  // Caddy's on-demand TLS check only says yes to real addresses.
  const s = await start({ CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test' });
  t.after(s.stop);
  const { main: cli } = require('../src/cli');
  cli(['create', 'acme'], { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', DATA_DIR: s.dataDir }, () => {});
  const local = s.client('127.0.0.1');
  assert.equal((await local.get('/api/tls-check?domain=acme.cabover.test')).status, 200);
  assert.equal((await local.get('/api/tls-check?domain=cabover.test')).status, 200);
  assert.equal((await local.get('/api/tls-check?domain=nope.cabover.test')).status, 404);
  assert.equal((await local.get('/api/tls-check?domain=evil.com')).status, 404);
});

test('business card QR link: counts scans and credits the sign-ups that follow', async t => {
  const stripe = await fakeStripe();
  const s = await start({
    CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', PUBLIC_URL: 'https://cabover.test',
    STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_PRICE_ID: 'price_15', STRIPE_API_BASE: stripe.base,
  });
  t.after(async () => { await s.stop(); await stripe.close(); });
  const c = s.app.control;
  const phone = s.client('cabover.test');
  let r = await phone.get('/card');
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, '/');
  assert.match(r.headers['set-cookie'][0], /^cabover_from=card;.*Max-Age=2592000.*HttpOnly.*SameSite=Lax.*Secure/);
  await phone.get('/card'); // the same phone again
  await s.client('cabover.test').get('/card', { 'User-Agent': 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' }); // a link preview, not a person
  let st = c.sourceStats('card');
  assert.equal(st.scans, 2); assert.equal(st.people, 1); assert.equal(st.scansRecent, 2);

  // The phone signs up: credited to the card. Someone who came another way isn't.
  assert.equal((await phone.post('/api/signup', { businessName: 'Card Co', email: 'a@card.test', agree: 'yes' })).status, 200);
  assert.equal((await s.client('cabover.test').post('/api/signup', { businessName: 'Web Co', email: 'b@web.test', agree: 'yes' })).status, 200);
  const rows = c.recentSignups();
  assert.equal(rows.find(x => x.email === 'a@card.test').source, 'card');
  assert.equal(rows.find(x => x.email === 'b@web.test').source, null);
  // A forged cookie value isn't stored.
  const forged = s.client('cabover.test'); forged.cookie = 'cabover_from=<script>';
  await forged.post('/api/signup', { businessName: 'X', email: 'x@x.test', agree: 'yes' });
  assert.equal(c.recentSignups().find(x => x.email === 'x@x.test').source, null);

  st = c.sourceStats('card');
  assert.equal(st.started, 1); assert.equal(st.trials, 0, 'not a trial until checkout finishes');
  const su = rows.find(x => x.email === 'a@card.test');
  c.markPaid(su.id, { customer: 'cus_1', subscription: 'sub_1' }, 'h1', Date.now() + 1e6);
  assert.equal(c.sourceStats('card').trials, 0, 'paid but not set up yet: not counted');
  const ws = c.create({ slug: 'cardco', name: 'Card Co' });
  c.markClaimed(su.id, ws.id, 'cardco');
  assert.equal(c.sourceStats('card').trials, 1, 'counted once the workspace is set up');
  c.setBilling(ws.id, { email: 'a@card.test', customer: 'cus_1', subscription: 'sub_1', status: 'active' });
  assert.equal(c.sourceStats('card').paying, 0, 'not paying until a real invoice is paid');
  c.recordPayment(ws.id);
  assert.equal(c.sourceStats('card').paying, 1);
});

test('a free workspace from the admin dashboard: emailed link, no card, never billed', async t => {
  const smtp = await fakeSmtp(), stripe = await fakeStripe();
  const s = await start({
    CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test', PUBLIC_URL: 'https://cabover.test',
    STRIPE_SECRET_KEY: 'sk_test_123', STRIPE_WEBHOOK_SECRET: 'whsec_x', STRIPE_PRICE_ID: 'price_15', STRIPE_API_BASE: stripe.base,
    SMTP_URL: `smtp://cabover:mailpass@127.0.0.1:${smtp.port}?insecure=1`, MAIL_FROM: 'Cabover <hello@cabover.test>',
  });
  t.after(async () => { await s.stop(); await smtp.close(); await stripe.close(); });
  const siteApi = s.app.site;
  assert.throws(() => siteApi.startFree({ businessName: 'Pal Freight', email: 'nope' }), /real email/);
  const r = siteApi.startFree({ businessName: 'Pal Freight', email: 'pal@pal.test' });
  assert.match(r.link, /welcome\?claim=/);
  assert.ok(await until(() => smtp.messages.length === 1));
  assert.match(smtp.body(smtp.messages[0]), /at no cost/);
  const claim = r.link.split('claim=')[1];
  const site = s.client('cabover.test');
  const res = await site.post('/api/signup/claim', { claim, slug: 'pal', username: 'pal', password: 'a good long password' });
  assert.equal(res.status, 200, res.text);
  const ws = s.app.control.bySlug('pal');
  const b = s.app.control.billing(ws.id);
  assert.equal(b.sub_status, 'free'); assert.equal(b.stripe_customer, null);
  assert.equal(stripe.calls.length, 0, 'Stripe is never asked for anything');
  assert.equal(res.json.waitForCert, false, 'no Caddy here, so nothing to wait for');
  assert.equal((await site.get('/api/signup/ready?slug=nope')).status, 404, 'only real workspaces can be checked');
  assert.equal(ws.status, 'active');
  assert.ok(await until(() => smtp.messages.length === 2), 'the “all set” email went out');
});
