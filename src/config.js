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
    portalConfig: env.STRIPE_PORTAL_CONFIG || '',
  } : null;
  if (stripe && (!stripe.webhookSecret || !stripe.priceId)) throw new Error('With STRIPE_SECRET_KEY set, also set STRIPE_WEBHOOK_SECRET and STRIPE_PRICE_ID.');
  const trialDays = env.TRIAL_DAYS === undefined || env.TRIAL_DAYS === '' ? 14 : Number(env.TRIAL_DAYS);
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90) throw new Error('TRIAL_DAYS must be 0 to 90.');
  const int = (v, d, min, max, name) => { if (v === undefined || v === '') return d; const n = Number(v); if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`); return n; };
  const s3 = env.BACKUP_S3_BUCKET ? {
    endpoint: env.BACKUP_S3_ENDPOINT || '', region: env.BACKUP_S3_REGION || 'us-east-1', bucket: env.BACKUP_S3_BUCKET,
    accessKey: env.BACKUP_S3_ACCESS_KEY || '', secretKey: env.BACKUP_S3_SECRET_KEY || '', prefix: env.BACKUP_S3_PREFIX || 'cabover/',
  } : null;
  if (s3 && (!s3.endpoint || !s3.accessKey || !s3.secretKey)) throw new Error('With BACKUP_S3_BUCKET set, also set BACKUP_S3_ENDPOINT, BACKUP_S3_ACCESS_KEY and BACKUP_S3_SECRET_KEY.');
  for (const old of ['BACKUP_DIR', 'BACKUP_KEEP', 'BACKUP_CMD']) if (env[old]) throw new Error(`${old} is no longer used: backups only go offsite now (BACKUP_S3_* or BACKUP_TO_DIR).`);
  const backup = {
    toDir: env.BACKUP_TO_DIR ? path.resolve(env.BACKUP_TO_DIR) : '',
    keepRemote: int(env.BACKUP_KEEP_REMOTE, 30, 1, 3650, 'BACKUP_KEEP_REMOTE'),
    everyHours: int(env.BACKUP_EVERY_HOURS, 24, 0, 24 * 30, 'BACKUP_EVERY_HOURS'),
    passphrase: env.BACKUP_PASSPHRASE || '', s3,
    // A copy kept on this server too, to download from the admin dashboard. Not a backup on its own: it goes with the server.
    localDir: ['1', 'on', 'yes', 'true'].includes(String(env.BACKUP_LOCAL || '').toLowerCase()) ? path.join(dataDir, 'backups') : '',
    keepLocal: int(env.BACKUP_KEEP_LOCAL, 7, 1, 365, 'BACKUP_KEEP_LOCAL'),
  };
  if (backup.toDir && (backup.toDir === dataDir || backup.toDir.startsWith(dataDir + path.sep))) throw new Error('BACKUP_TO_DIR can’t be inside DATA_DIR: it should be a folder on another machine (a mounted share).');
  return {
    host: env.HOST || '',
    // Self-hosted: check once a day for a newer version (UPDATE_CHECK=0 turns it off).
    updateCheck: env.UPDATE_CHECK !== '0' && (env.CABOVER_MODE || 'selfhost') !== 'hosted',
    updateUrl: env.UPDATE_URL || 'https://cabover.cc/api/version',
    backup,
    publicUrl,
    stripe,
    trialDays,
    priceLabel: env.PRICE_LABEL || '$15/month',
    // Subscriber-only desktop app builds: DESKTOP_DIR/<windows|mac|linux>/ (whatever is in each is shipped).
    demo: (env.CABOVER_MODE || 'selfhost') === 'hosted' && env.DEMO !== 'off',
    desktopDir: path.resolve(env.DESKTOP_DIR || path.join(dataDir, 'desktop')),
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
