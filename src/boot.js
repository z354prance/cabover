'use strict';
const http = require('node:http');
const { loadConfig } = require('./config');
const { loadMasterKey } = require('./keys');
const { Control } = require('./control');
const { WorkspacePool } = require('./workspace');
const { Accounts } = require('./auth');
const { createApp } = require('./app');

/** Opens the data, prepares self-hosted mode, and returns an HTTP server that isn't listening yet. */
function boot(env = process.env, log = console.log) {
  const config = loadConfig(env);
  if (config.quiet) log = () => {};
  const control = new Control(config.dataDir, loadMasterKey(config, log));
  const pool = new WorkspacePool(control);
  const setupCodes = {};

  if (config.mode === 'selfhost') {
    if (!control.bySlug('default')) control.create({ slug: 'default', name: env.WORKSPACE_NAME || 'Cabover' });
    const code = new Accounts(pool.get(control.bySlug('default')), config).issueSetupCode();
    if (code) {
      setupCodes.default = code;
      log(`\n  Cabover is ready for first-time setup.\n  Open it in your browser and enter this setup code: ${code}\n  (A new code is printed each time Cabover starts until the owner account exists.)\n`);
    }
  }

  const handler = createApp({ config, control, pool, log });
  const server = http.createServer(handler);
  server.headersTimeout = 30e3;
  server.requestTimeout = 120e3;
  const close = () => new Promise(r => { handler.close(); server.closeAllConnections?.(); server.close(() => { pool.closeAll(); control.close(); r(); }); });
  return { config, control, pool, server, setupCodes, close };
}

module.exports = { boot };
