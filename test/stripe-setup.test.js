'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { main: cli } = require('../src/cli');

test('stripe-setup: makes product, price, portal and webhook once; running again reuses them', async t => {
  const db = { products: [], prices: [], portals: [], hooks: [] }, log = [];
  let n = 0;
  const srv = http.createServer((req, res) => {
    let body = ''; req.on('data', d => { body += d; }); req.on('end', () => {
      assert.equal(req.headers.authorization, 'Bearer sk_test_abc123');
      const u = new URL(req.url, 'http://x'), p = new URLSearchParams(body), send = (o, s = 200) => { res.statusCode = s; res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(o)); };
      log.push(`${req.method} ${u.pathname}`);
      const meta = () => ({ cabover: p.get('metadata[cabover]') });
      if (u.pathname === '/v1/products' && req.method === 'GET') return send({ data: db.products });
      if (u.pathname === '/v1/products') {
        const prod = { id: `prod_${++n}`, name: p.get('name'), metadata: meta(), tax_code: p.get('tax_code') };
        db.products.push(prod);
        db.prices.push({ id: `price_${++n}`, product: prod.id, unit_amount: +p.get('default_price_data[unit_amount]'), currency: p.get('default_price_data[currency]'), recurring: { interval: p.get('default_price_data[recurring][interval]') } });
        return send(prod);
      }
      if (u.pathname === '/v1/prices' && req.method === 'GET') return send({ data: db.prices.filter(x => x.product === u.searchParams.get('product')) });
      if (u.pathname === '/v1/billing_portal/configurations' && req.method === 'GET') return send({ data: db.portals });
      if (u.pathname.startsWith('/v1/billing_portal/configurations')) {
        const cfg = { id: u.pathname.split('/')[4] || `bpc_${++n}`, metadata: meta(), cancelMode: p.get('features[subscription_cancel][mode]'), planSwitch: p.get('features[subscription_update][enabled]') };
        if (!u.pathname.split('/')[4]) db.portals.push(cfg);
        return send(cfg);
      }
      if (u.pathname === '/v1/webhook_endpoints' && req.method === 'GET') return send({ data: db.hooks });
      if (u.pathname === '/v1/webhook_endpoints') {
        const h = { id: `we_${++n}`, url: p.get('url'), metadata: meta(), secret: `whsec_${n}`, events: [...p.keys()].filter(k => k.startsWith('enabled_events')).map(k => p.get(k)) };
        db.hooks.push(h); return send(h);
      }
      if (req.method === 'DELETE') { db.hooks = db.hooks.filter(h => !u.pathname.endsWith(h.id)); return send({ deleted: true }); }
      send({ error: { message: 'unexpected ' + req.url } }, 400);
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  t.after(() => new Promise(r => srv.close(r)));
  const env = { STRIPE_SECRET_KEY: 'sk_test_abc123', PUBLIC_URL: 'https://cabover.test', STRIPE_API_BASE: `http://127.0.0.1:${srv.address().port}` };
  const out1 = []; assert.equal(await cli(['stripe-setup'], env, l => out1.push(l)), 0, out1.join('\n'));
  const text = out1.join('\n');
  assert.match(text, /STRIPE_PRICE_ID=price_\d+/); assert.match(text, /STRIPE_WEBHOOK_SECRET=whsec_\d+/); assert.match(text, /STRIPE_PORTAL_CONFIG=bpc_\d+/);
  assert.ok(!text.includes('sk_test_abc123'), 'the secret key is never printed in full');
  assert.equal(db.products[0].tax_code, 'txcd_10103001');
  assert.equal(db.prices[0].unit_amount, 1500); assert.equal(db.prices[0].recurring.interval, 'month');
  assert.equal(db.portals[0].cancelMode, 'at_period_end'); assert.equal(db.portals[0].planSwitch, 'false');
  assert.equal(db.hooks[0].url, 'https://cabover.test/api/stripe/webhook');
  assert.deepEqual(db.hooks[0].events.sort(), ['checkout.session.completed', 'customer.subscription.deleted', 'customer.subscription.updated', 'invoice.paid']);

  const out2 = []; assert.equal(await cli(['stripe-setup'], env, l => out2.push(l)), 0);
  assert.equal(db.products.length, 1, 'no duplicate product'); assert.equal(db.prices.length, 1); assert.equal(db.portals.length, 1);
  assert.equal(db.hooks.length, 1, 'webhook replaced, not doubled');
  assert.match(out2.join('\n'), /Found the product/);
  // Bad inputs are explained.
  const out3 = []; assert.equal(await cli(['stripe-setup'], { PUBLIC_URL: 'https://x.test' }, l => out3.push(l)), 1);
  assert.match(out3.join('\n'), /Stripe secret key/);
});

test('stripe-setup explains a wrong key before calling Stripe', async () => {
  const { stripeSetup } = require('../src/stripe-setup');
  const run = k => stripeSetup({ secretKey: k, publicUrl: 'https://cabover.test', out: () => {}, fetchImpl: () => { throw new Error('should not call Stripe'); } });
  await assert.rejects(run('pk_live_abc'), /publishable key/);
  await assert.rejects(run('whsec_abc'), /starts with whsec_/);
  await assert.rejects(run('a long admin password'), /If your browser filled the box in/);
});
