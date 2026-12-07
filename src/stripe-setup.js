'use strict';
// Sets up everything Cabover needs in a Stripe account in one go, from just the secret key:
// the product and monthly price, a customer portal configuration, and the webhook endpoint.
// Safe to run again: it finds what it made before (tagged with metadata cabover=1) instead of making duplicates.
//
//   STRIPE_SECRET_KEY=sk_... PUBLIC_URL=https://cabover.cc node src/cli.js stripe-setup
//
// It prints the settings to put in the server's settings file. Run it once against the sandbox key to test, and
// once against the live key to go live; nothing has to be clicked through in the dashboard either time
// (except the customer email settings, which Stripe only offers in the dashboard).
const { formEncode } = require('./stripe');

const EVENTS = ['checkout.session.completed', 'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.paid'];

async function stripeSetup({ secretKey, publicUrl, apiBase = 'https://api.stripe.com', price = 1500, out = console.log, fetchImpl = fetch, saving = false }) {
  const k = String(secretKey || '');
  if (!/^(sk|rk)_(test|live)_/.test(k)) {
    const start = (k.match(/^[a-z]{2,6}_/) || [])[0];
    throw new Error(!k ? 'Paste your Stripe secret key (sk_test_… for the sandbox, sk_live_… for live).'
      : start === 'pk_' ? 'That’s the publishable key (pk_…). Use the secret key under it: sk_live_… (or sk_test_… for the sandbox), from Stripe → Developers → API keys.'
      : start ? `That key starts with ${start}, not sk_. Use the secret key: sk_live_… (or sk_test_… for the sandbox), from Stripe → Developers → API keys.`
      : 'That isn’t a Stripe secret key. It starts with sk_live_ (or sk_test_ for the sandbox): Stripe → Developers → API keys → Secret key → Reveal. If your browser filled the box in, clear it and paste the key.');
  }
  if (!/^https:\/\//.test(String(publicUrl || ''))) throw new Error('Set PUBLIC_URL to your sign-up site, e.g. https://cabover.cc (Stripe sends events there).');
  const live = /_live_/.test(secretKey);
  const req = async (method, path, params) => {
    const r = await fetchImpl(apiBase + path + (method === 'GET' && params ? '?' + formEncode(params) : ''), {
      method, headers: { Authorization: `Bearer ${secretKey}`, ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}) },
      body: method === 'POST' ? formEncode(params || {}) : undefined,
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`Stripe said: ${body.error?.message || 'HTTP ' + r.status}`);
    return body;
  };
  out(`Setting up Stripe (${live ? 'LIVE: real payments' : 'sandbox / test'}) for ${publicUrl} …`);

  // 1. Product and $15/month price.
  const products = await req('GET', '/v1/products', { limit: 100, active: 'true' });
  let product = products.data.find(p => p.metadata?.cabover === '1');
  if (!product) {
    product = await req('POST', '/v1/products', {
      name: 'Cabover hosted bookkeeping',
      description: 'Your own private Cabover workspace for fuel, trips, expenses, receipts, settlement statements, tax estimates and PDF reports. 14 days free, then $15/month. Cancel anytime.',
      tax_code: 'txcd_10103001', // Software as a service (SaaS), business use
      metadata: { cabover: '1' },
      default_price_data: { currency: 'usd', unit_amount: price, recurring: { interval: 'month' }, tax_behavior: 'exclusive' },
    });
    out(`  ✓ Created the product "${product.name}".`);
  } else out(`  ✓ Found the product "${product.name}" from before.`);
  const prices = await req('GET', '/v1/prices', { product: product.id, active: 'true', limit: 100 });
  let priceObj = prices.data.find(p => p.unit_amount === price && p.currency === 'usd' && p.recurring?.interval === 'month');
  if (!priceObj) {
    priceObj = await req('POST', '/v1/prices', { product: product.id, currency: 'usd', unit_amount: price, recurring: { interval: 'month' }, tax_behavior: 'exclusive' });
    out(`  ✓ Created the $${(price / 100).toFixed(2)}/month price.`);
  } else out(`  ✓ Found the $${(price / 100).toFixed(2)}/month price.`);

  // 2. Customer portal: change card, see invoices, cancel at the end of the paid month. No plan switching.
  const portals = await req('GET', '/v1/billing_portal/configurations', { limit: 100, active: 'true' });
  let portal = portals.data.find(c => c.metadata?.cabover === '1');
  const portalParams = {
    business_profile: { headline: 'Manage your Cabover subscription', privacy_policy_url: `${publicUrl}/privacy`, terms_of_service_url: `${publicUrl}/terms` },
    features: {
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      customer_update: { enabled: true, allowed_updates: { 0: 'email', 1: 'address' } },
      subscription_cancel: { enabled: true, mode: 'at_period_end', cancellation_reason: { enabled: true, options: { 0: 'too_expensive', 1: 'missing_features', 2: 'switched_service', 3: 'unused', 4: 'other' } } },
      subscription_update: { enabled: false },
    },
    default_return_url: publicUrl,
  };
  if (!portal) { portal = await req('POST', '/v1/billing_portal/configurations', { ...portalParams, metadata: { cabover: '1' } }); out('  ✓ Set up the customer portal (change card, invoices, cancel at the end of the month).'); }
  else { portal = await req('POST', `/v1/billing_portal/configurations/${portal.id}`, portalParams); out('  ✓ Updated the customer portal settings.'); }

  // 3. Webhook. Stripe only shows the signing secret when the endpoint is created, so an old one is replaced.
  const url = `${publicUrl.replace(/\/$/, '')}/api/stripe/webhook`;
  const hooks = await req('GET', '/v1/webhook_endpoints', { limit: 100 });
  for (const old of hooks.data.filter(w => w.url === url || w.metadata?.cabover === '1')) {
    await req('DELETE', `/v1/webhook_endpoints/${old.id}`);
    out('  ✓ Replaced the earlier webhook (its signing secret can’t be shown again).');
  }
  const hook = await req('POST', '/v1/webhook_endpoints', { url, enabled_events: Object.fromEntries(EVENTS.map((e, i) => [i, e])), description: 'Cabover sign-ups and billing', metadata: { cabover: '1' } });
  out(`  ✓ Added the webhook: ${url}`);

  out(saving ? '\nThe settings (also saved for you below):\n' : '\nPut these lines in the server’s settings file (cabover.env), replacing any older Stripe lines:\n');
  out(`STRIPE_SECRET_KEY=${secretKey.slice(0, 8)}…   (the same key you just used; not printed in full)`);
  out(`STRIPE_PRICE_ID=${priceObj.id}`);
  out(`STRIPE_WEBHOOK_SECRET=${hook.secret}`);
  out(`STRIPE_PORTAL_CONFIG=${portal.id}`);
  out('\nOne thing Stripe only lets you do in its dashboard: Settings → Billing → Subscriptions and emails. Turn on');
  out('trial-ending reminders, failed-payment emails (with Smart Retries) and receipts for successful payments.');
  return { priceId: priceObj.id, webhookSecret: hook.secret, portalId: portal.id, productId: product.id };
}

module.exports = { stripeSetup, EVENTS };
