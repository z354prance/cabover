'use strict';
const path = require('node:path');

/** Read settings from environment variables. Pass an object instead of process.env in tests. */
function loadConfig(env = process.env) {
  const mode = (env.CABOVER_MODE || 'selfhost').toLowerCase();
  if (!['selfhost', 'hosted'].includes(mode)) throw new Error('CABOVER_MODE must be "selfhost" or "hosted"');
  const trust = env.TRUST_PROXY === undefined || env.TRUST_PROXY === '' ? 0 : Number(env.TRUST_PROXY);
  if (!Number.isInteger(trust) || trust < 0 || trust > 5) throw new Error('TRUST_PROXY must be a whole number of proxies, 0 to 5');
  const baseDomain = String(env.BASE_DOMAIN || '').toLowerCase().replace(/^\.+|\.+$/g, '');
  if (mode === 'hosted' && !baseDomain) throw new Error('hosted mode needs BASE_DOMAIN, for example cabover.cc');
  const dataDir = path.resolve(env.DATA_DIR || path.join(__dirname, '..', 'data'));
  const publicUrl = String(env.PUBLIC_URL || (baseDomain ? `https://${baseDomain}` : '')).replace(/\/+$/, '');
  const stripe = env.STRIPE_SECRET_KEY ? {
    secretKey: env.STRIPE_SECRET_KEY,
    webhookSecret: env.STRIPE_WEBHOOK_SECRET || '',
    priceId: env.STRIPE_PRICE_ID || '',
    apiBase: env.STRIPE_API_BASE || 'https://api.stripe.com',
  } : null;
  if (stripe && (!stripe.webhookSecret || !stripe.priceId)) throw new Error('With STRIPE_SECRET_KEY set, also set STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_ID.');
  const trialDays = env.TRIAL_DAYS === undefined || env.TRIAL_DAYS === '' ? 14 : Number(env.TRIAL_DAYS);
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90) throw new Error('TRIAL_DAYS must be 0 to 90.');
  return {
    publicUrl,
    stripe,
    trialDays,
    priceLabel: env.PRICE_LABEL || '$15/month',
    sourceUrl: env.SOURCE_URL || 'https://github.com/z354prance/cabover',
    smtpUrl: env.SMTP_URL || '',
    proxyHookCmd: env.PROXY_HOOK_CMD || '',
    proxyHookUrl: env.PROXY_HOOK_URL || '',
    proxyHookSecret: env.PROXY_HOOK_SECRET || '',
    caddy: env.CADDY_ADMIN_URL ? { adminUrl: env.CADDY_ADMIN_URL, upstream: env.CADDY_UPSTREAM || `127.0.0.1:${Number(env.PORT) || 8080}`, server: env.CADDY_SERVER || 'srv0' } : null,
    mailFrom: env.MAIL_FROM || '',
    mode,
    port: Number(env.PORT) || 8080,
    dataDir,
    masterKeyFile: env.MASTER_KEY_FILE ? path.resolve(env.MASTER_KEY_FILE) : path.join(dataDir, 'master.key'),
    masterKey: env.MASTER_KEY || '',
    trustProxy: trust,
    baseDomain,
    sessionDays: 60,
    quiet: env.CABOVER_QUIET === '1',
  };
}

module.exports = { loadConfig };
