'use strict';
// Server settings changed from the admin dashboard: Stripe, email and backups. They sit in the control database,
// encrypted with the master key, and win over the same lines in the settings file (cabover.env). A value of ''
// means "switched off here", even if the settings file has one. Cabover reads them when it starts, so saving
// restarts it.
const crypto = require('node:crypto');
const { sealJSON, openJSON } = require('./crypto');

const KV = 'server_settings';
const AAD = 'server-settings';
const KEYS = [
  'SMTP_URL', 'MAIL_FROM',
  'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_ID', 'STRIPE_PORTAL_CONFIG', 'TRIAL_DAYS', 'PRICE_LABEL',
  'BACKUP_S3_ENDPOINT', 'BACKUP_S3_REGION', 'BACKUP_S3_BUCKET', 'BACKUP_S3_ACCESS_KEY', 'BACKUP_S3_SECRET_KEY', 'BACKUP_S3_PREFIX',
  'BACKUP_TO_DIR', 'BACKUP_LOCAL', 'BACKUP_KEEP_LOCAL', 'BACKUP_KEEP_REMOTE', 'BACKUP_EVERY_HOURS', 'BACKUP_PASSPHRASE',
];
/** Never sent to the browser, only whether they're set. */
const SECRET = new Set(['SMTP_URL', 'STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'BACKUP_S3_SECRET_KEY', 'BACKUP_PASSPHRASE']);

function readSettings(control) {
  const v = control.getKV(KV);
  if (!v) return {};
  try { return openJSON(control.masterKey, Buffer.from(v, 'base64'), AAD); } catch { return {}; }
}
function writeSettings(control, values) {
  const clean = {};
  for (const k of KEYS) if (values[k] !== undefined && values[k] !== null) clean[k] = String(values[k]).trim();
  control.setKV(KV, Object.keys(clean).length ? sealJSON(control.masterKey, clean, AAD).toString('base64') : null);
}
/** The environment with the dashboard's settings on top ('' removes a line). */
function merged(env, overrides) {
  const out = { ...env };
  for (const [k, v] of Object.entries(overrides || {})) { if (v === '') delete out[k]; else out[k] = v; }
  return out;
}

/** A keyed fingerprint of a set of settings, to tell whether the saved ones are the ones running (no secrets in it). */
const fingerprint = (control, values) => crypto.createHmac('sha256', control.masterKey).update('settings:' + JSON.stringify(values || {})).digest('hex');

module.exports = { readSettings, writeSettings, merged, fingerprint, KEYS, SECRET };
