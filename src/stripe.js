'use strict';
// The few Stripe calls Cabover needs, over plain HTTPS (no SDK), plus webhook signature checks.
const crypto = require('node:crypto');

/** Stripe takes form-encoded bodies with bracketed keys: line_items[0][price]=... */
function formEncode(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') formEncode(v, key, out);
    else out.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(v)));
  }
  return out.join('&');
}

function createStripe({ secretKey, apiBase = 'https://api.stripe.com', fetchImpl = fetch }) {
  async function call(path, params) {
    const r = await fetchImpl(apiBase + path, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formEncode(params),
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Stripe: ${body.error?.message || 'HTTP ' + r.status}`), { status: 502 });
    return body;
  }
  async function get(path, query = {}) {
    const qs = new URLSearchParams(Object.entries(query).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)])).toString();
    const r = await fetchImpl(apiBase + path + (qs ? '?' + qs : ''), { headers: { Authorization: `Bearer ${secretKey}` } });
    const body = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(`Stripe: ${body.error?.message || 'HTTP ' + r.status}`), { status: 502 });
    return body;
  }
  return {
    /**
     * Every balance transaction (payments, refunds, Stripe's fees…) created in [from, to), seconds since 1970.
     * Read-only; pages through Stripe's list 100 at a time, up to `max`.
     */
    async balanceTransactions({ from, to, max = 5000 }) {
      const out = [];
      let after = null;
      for (;;) {
        const page = await get('/v1/balance_transactions', { limit: 100, 'created[gte]': from, 'created[lt]': to, starting_after: after });
        out.push(...(page.data || []));
        if (!page.has_more || !page.data?.length || out.length >= max) return out;
        after = page.data.at(-1).id;
      }
    },
    /** One price (for the monthly amount a subscription pays). */
    price(id) { return get(`/v1/prices/${encodeURIComponent(id)}`); },
    /** A Stripe-hosted payment page for one subscription with a free trial. */
    checkoutSession({ priceId, trialDays, email, signupId, slug, successUrl, cancelUrl, expiresAt }) {
      return call('/v1/checkout/sessions', {
        mode: 'subscription',
        line_items: [{ price: priceId, quantity: 1 }],
        subscription_data: { trial_period_days: trialDays || undefined, metadata: { slug } },
        payment_method_collection: 'always',
        customer_email: email,
        client_reference_id: signupId,
        metadata: { signup: signupId, slug },
        success_url: successUrl,
        cancel_url: cancelUrl,
        expires_at: expiresAt,
      });
    },
    /** Stripe's own page where a customer changes their card or cancels. */
    portalSession({ customer, returnUrl, configuration }) {
      return call('/v1/billing_portal/sessions', { customer, return_url: returnUrl, configuration: configuration || undefined });
    },
  };
}

/**
 * Checks a webhook's Stripe-Signature header (t=timestamp,v1=hmac) against the raw body.
 * Returns the parsed event, or throws.
 */
function verifyWebhook(rawBody, header, secret, toleranceSec = 300, now = Date.now()) {
  const parts = String(header || '').split(',').map(s => s.split('='));
  const t = parts.find(([k]) => k === 't')?.[1];
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!t || !sigs.length) throw sigError('missing signature');
  if (Math.abs(now / 1000 - Number(t)) > toleranceSec) throw sigError('signature too old');
  const want = Buffer.from(crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex'));
  if (!sigs.some(s => s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), want))) throw sigError('bad signature');
  return JSON.parse(rawBody);
}
/** For tests and local tools: makes a valid signature header. */
function signWebhook(rawBody, secret, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex')}`;
}
function sigError(m) { return Object.assign(new Error(m), { status: 400, expose: true }); }

/** Stripe subscription status -> Cabover workspace status. Unpaid means read-only, never locked out. */
function workspaceStatusFor(subStatus) {
  return ['active', 'trialing', 'past_due'].includes(subStatus) ? 'active' : 'readonly';
}

module.exports = { createStripe, verifyWebhook, signWebhook, formEncode, workspaceStatusFor };
