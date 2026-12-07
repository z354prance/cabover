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
  // Backup settings never stop Cabover from starting: anything wrong turns that part off and shows on the admin dashboard.
  const backupProblems = [];
  const bint = (v, d, min, max, name) => {
    if (v === undefined || v === '') return d;
    const n = Number(v);
    if (Number.isInteger(n) && n >= min && n <= max) return n;
    backupProblems.push(`${name} must be a whole number from ${min} to ${max}; using ${d}.`); return d;
  };
  let s3 = null;
  if (env.BACKUP_S3_BUCKET) {
    const endpoint = s3Endpoint(env.BACKUP_S3_ENDPOINT);
    s3 = { endpoint, region: s3Region(endpoint) || env.BACKUP_S3_REGION || 'us-east-1', bucket: String(env.BACKUP_S3_BUCKET).trim(),
      accessKey: String(env.BACKUP_S3_ACCESS_KEY || '').trim(), secretKey: String(env.BACKUP_S3_SECRET_KEY || '').trim(), prefix: env.BACKUP_S3_PREFIX || 'cabover/' };
    if (!s3.endpoint) { backupProblems.push(`The bucket's address (BACKUP_S3_ENDPOINT) isn't a web address: "${String(env.BACKUP_S3_ENDPOINT || '').slice(0, 80)}". The bucket is off until it's fixed.`); s3 = null; }
    else if (!s3.accessKey || !s3.secretKey) { backupProblems.push('The bucket needs its access key and secret key. The bucket is off until they’re set.'); s3 = null; }
  }
  for (const old of ['BACKUP_DIR', 'BACKUP_KEEP', 'BACKUP_CMD']) if (env[old]) backupProblems.push(`${old} is no longer used: backups go to a bucket, a mounted folder or this server.`);
  let toDir = env.BACKUP_TO_DIR ? path.resolve(env.BACKUP_TO_DIR) : '';
  if (toDir && (toDir === dataDir || toDir.startsWith(dataDir + path.sep))) { backupProblems.push('The backup folder can’t be inside Cabover’s data folder: it should be on another machine (a mounted share). It’s off until it’s changed.'); toDir = ''; }
  const backup = {
    toDir,
    keepRemote: bint(env.BACKUP_KEEP_REMOTE, 30, 1, 3650, 'BACKUP_KEEP_REMOTE'),
    everyHours: bint(env.BACKUP_EVERY_HOURS, 24, 0, 24 * 30, 'BACKUP_EVERY_HOURS'),
    passphrase: env.BACKUP_PASSPHRASE || '', s3,
    // A copy kept on this server too, to download from the admin dashboard. Not a backup on its own: it goes with the server.
    localDir: ['1', 'on', 'yes', 'true'].includes(String(env.BACKUP_LOCAL || '').toLowerCase()) ? path.join(dataDir, 'backups') : '',
    keepLocal: bint(env.BACKUP_KEEP_LOCAL, 7, 1, 365, 'BACKUP_KEEP_LOCAL'),
    problems: backupProblems,
  };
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

/** A bucket's address as a web address: "s3.us-west-004.backblazeb2.com" becomes https://…; anything unusable is ''. */
function s3Endpoint(v) {
  let t = String(v || '').trim().replace(/\/+$/, '');
  if (!t) return '';
  if (!/^https?:\/\//i.test(t)) t = 'https://' + t;
  try { const u = new URL(t); return u.hostname.includes('.') || u.hostname === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) ? u.origin : ''; } catch { return ''; }
}
/** The region a bucket's address names (Backblaze B2: s3.<region>.backblazeb2.com; Cloudflare R2: auto). */
function s3Region(endpoint) {
  const h = endpoint ? new URL(endpoint).hostname : '';
  const m = h.match(/^s3\.([a-z0-9-]+)\.(backblazeb2|wasabisys|amazonaws)\.com$/) || h.match(/^s3[.-]([a-z0-9-]+)\.amazonaws\.com$/);
  if (m) return m[1];
  if (h.endsWith('.r2.cloudflarestorage.com')) return 'auto';
  return '';
}
module.exports.s3Endpoint = s3Endpoint;
module.exports.s3Region = s3Region;
