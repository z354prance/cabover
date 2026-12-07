'use strict';
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const { loadConfig } = require('./config');
const { loadMasterKey } = require('./keys');
const { Control } = require('./control');
const { WorkspacePool } = require('./workspace');
const { Accounts } = require('./auth');
const { createApp } = require('./app');
const { readSettings, merged, fingerprint } = require('./server-settings');

/** Opens the data, prepares self-hosted mode, and returns an HTTP server that isn't listening yet. */
function boot(env = process.env, log = console.log) {
  let config = loadConfig(env);
  if (config.quiet) log = () => {};
  const control = new Control(config.dataDir, loadMasterKey(config, log));
  // Stripe, email and backup settings saved from the admin dashboard win over the settings file.
  const overrides = readSettings(control);
  let configUsedOverrides = false;
  if (Object.keys(overrides).length) {
    try { config = loadConfig(merged(env, overrides)); configUsedOverrides = true; }
    catch (e) { log(`The settings saved in the admin dashboard don't work together (${e.message}). Using the settings file only.`); control.addLog('error', `Dashboard settings ignored: ${e.message}`); }
  }
  // What this run started with (as a hash), so the dashboard can tell when saved settings still need a restart.
  control.setKV('server_settings_applied', fingerprint(control, configUsedOverrides ? overrides : {}));
  Object.defineProperty(config, 'fileEnv', { value: env }); // the admin dashboard shows where each setting comes from
  const idleMin = Number(env.WORKSPACE_IDLE_MINUTES || 15);
  const pool = new WorkspacePool(control, { idleMs: (idleMin > 0 ? idleMin : 15) * 60e3 });
  const stopSweeping = env.CABOVER_NO_SCHEDULE === '1' ? () => {} : pool.startSweeping();
  const setupCodes = {};

  if (config.mode === 'selfhost') {
    if (!control.bySlug('default')) control.create({ slug: 'default', name: env.WORKSPACE_NAME || 'Cabover' });
    const code = new Accounts(pool.get(control.bySlug('default')), config).issueSetupCode();
    if (code) {
      setupCodes.default = code;
      log(`\n  Cabover is ready for first-time setup.\n  Open it in your browser and enter this setup code: ${code}\n  (A new code is printed each time Cabover starts until the owner account exists.)\n`);
    }
  }

  // Problems and notable events also go to the control database, for the admin dashboard.
  const print = log, text = a => a.map(x => (x instanceof Error ? x.stack || x.message : String(x))).join(' ');
  const opsLog = (...a) => print(...a);
  opsLog.note = (...a) => { print(...a); control.addLog('info', text(a)); };
  opsLog.warn = (...a) => { print(...a); control.addLog('warn', text(a)); };
  opsLog.error = (...a) => { print(...a); control.addLog('error', text(a)); };
  // Backups and the hosted-only parts aren't in a single-business package; load them only when present.
  const hasBackups = fs.existsSync(path.join(__dirname, 'backup.js'));
  const backups = hasBackups ? require('./backup').createBackups({ config, control, pool, log: opsLog }) : null;
  const handler = createApp({ config, control, pool, log, backups });
  const stopBackups = !backups || env.CABOVER_NO_SCHEDULE === '1' ? () => {} : backups.schedule();
  const server = http.createServer(handler);
  server.headersTimeout = 30e3;
  server.requestTimeout = 120e3;
  const close = () => new Promise(r => { stopBackups(); stopSweeping(); handler.close(); server.closeAllConnections?.(); server.close(() => { pool.closeAll(); control.close(); r(); }); });
  return { config, control, pool, server, setupCodes, close, backups, site: handler.site };
}

module.exports = { boot };
