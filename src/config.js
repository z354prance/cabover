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
  return {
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
