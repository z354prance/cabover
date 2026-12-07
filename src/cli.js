'use strict';
// Workspace admin for the hosted service:  node src/cli.js <command> ...
const { loadConfig } = require('./config');
const { loadMasterKey } = require('./keys');
const { Control, STATUSES } = require('./control');
const { WorkspacePool } = require('./workspace');
const { Accounts } = require('./auth');

const USAGE = `Usage: node src/cli.js <command>
  list                              List workspaces
  create <slug> [name...]           Create a workspace and print its one-time setup code
  setup-code <slug>                 Print a new setup code (only while it has no users)
  status <slug> <${STATUSES.join('|')}>   Change a workspace's status
  reset-link <slug> <username>      Print a one-hour password reset link (self-hosted: slug is "default")
  codes-off <slug> <username>       Turn off someone's authenticator codes (lost phone and recovery codes)
  stripe-setup                      Set up Stripe from STRIPE_SECRET_KEY: product, price, customer portal, webhook
  backup-now                        Send an encrypted backup offsite now (needs BACKUP_S3_* or BACKUP_TO_DIR)
  backup-list                       List the backup snapshots offsite
  backup-restore <snapshot|latest> <new-dir> [--from <folder>]
                                    Restore a snapshot and its receipts into an empty folder to use as DATA_DIR
                                    (needs the master key; --from reads a downloaded copy instead of the bucket)
  admin-setup                       Print a one-hour code to create an admin dashboard account (hosted mode)
  proxy-sync <slug|--all> [remove]  Run the reverse proxy step (Caddy / PROXY_HOOK_CMD / PROXY_HOOK_URL) for a workspace,
                                    or --all to add every open workspace (e.g. after rebuilding the proxy)`;

function main(argv, env = process.env, out = console.log) {
  const [cmd, slug, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help') { out(USAGE); return 0; }
  if (cmd === 'stripe-setup') {
    // Needs only the secret key and the site address, so it runs before the rest of the Stripe settings exist.
    const publicUrl = env.PUBLIC_URL || (env.BASE_DOMAIN ? `https://${env.BASE_DOMAIN}` : '');
    return require('./stripe-setup').stripeSetup({ secretKey: env.STRIPE_SECRET_KEY, publicUrl, apiBase: env.STRIPE_API_BASE || undefined, out, saving: !!(env.DATA_DIR || env.MASTER_KEY_FILE) })
      .then(r => {
        // On the server, save the result straight into the dashboard settings, so nothing has to be copied by hand.
        if (!(env.DATA_DIR || env.MASTER_KEY_FILE)) return 0; // not on a server: the lines above are the result
        let control;
        try {
          const cfg = loadConfig(env);
          control = new Control(cfg.dataDir, loadMasterKey(cfg, () => {}));
          const { readSettings, writeSettings } = require('./server-settings');
          writeSettings(control, { ...readSettings(control), STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY, STRIPE_PRICE_ID: r.priceId, STRIPE_WEBHOOK_SECRET: r.webhookSecret, STRIPE_PORTAL_CONFIG: r.portalId });
          out('\nSaved in Cabover’s settings (the admin dashboard shows them). Restart Cabover to use them: sudo cabover restart');
        } catch (e) { out(`\n(Couldn’t save into Cabover’s settings here: ${e.message}. Use the lines above instead.)`); }
        finally { control?.close(); }
        return 0;
      }, e => { out(`Stripe setup stopped: ${e.message}`); return 1; });
  }
  const config = loadConfig(env);
  const control = new Control(config.dataDir, loadMasterKey(config, out));
  const pool = new WorkspacePool(control);
  let later = null; // async work to run after the databases are closed
  let keepOpen = false;
  const url = s => config.mode === 'hosted' ? `https://${s}.${config.baseDomain}` : (config.publicUrl || `http://localhost:${config.port}`);
  try {
    if (cmd === 'list') {
      for (const w of control.list()) out(`${w.slug.padEnd(24)} ${w.status.padEnd(9)} ${w.name}`);
      return 0;
    }
    const need = () => { const w = control.bySlug(slug || ''); if (!w) throw new Error(`No workspace called "${slug}".`); return w; };
    if (cmd === 'create') {
      const w = control.create({ slug, name: rest.join(' ') });
      const code = new Accounts(pool.get(w), config).issueSetupCode();
      out(`Created ${w.slug} at ${url(w.slug)}\nSetup code (valid 7 days): ${code}`);
      return 0;
    }
    if (cmd === 'setup-code') {
      const code = new Accounts(pool.get(need()), config).issueSetupCode();
      out(code ? `Setup code (valid 7 days): ${code}` : 'That workspace already has an owner; use a password reset instead.');
      return code ? 0 : 1;
    }
    const { createBackups, restore } = cmd.startsWith('backup') ? require('./backup') : {};
    if (cmd === 'backup-now') {
      const b = createBackups({ config, control, pool, log: out });
      keepOpen = true; // the databases stay open until the backup is done
      return (async () => {
        try {
          const st = await b.run('command line');
          out(st.ok ? `Sent ${st.name} to ${b.destinations.join(' + ')}: ${st.newFiles} new receipt files (${Math.round(st.newBytes / 1024)} KB), ${st.files} in all.` : `Backup failed: ${st.error || st.shipped.filter(x => !x.ok).map(x => `${x.where}: ${x.error}`).join('; ')}`);
          return st.ok ? 0 : 1;
        } finally { pool.closeAll(); control.close(); }
      })();
    }
    if (cmd === 'backup-list' || cmd === 'backup-restore') {
      const b = createBackups({ config, control, pool, log: out });
      const fromAt = rest.indexOf('--from'), fromDir = fromAt >= 0 ? rest[fromAt + 1] : null;
      const into = rest.filter((_, i) => i !== fromAt && i !== fromAt + 1)[0];
      if (!b.configured && !fromDir) throw new Error('No offsite destination is set up (BACKUP_S3_* or BACKUP_TO_DIR). For a downloaded copy, use --from <folder>.');
      keepOpen = true;
      return (async () => {
        try {
          if (cmd === 'backup-list') {
            const list = await b.listSnapshots();
            if (!list.length) out('No backup snapshots offsite yet.');
            for (const n of list) out(n);
            return 0;
          }
          if (!slug || !into) throw new Error('Usage: backup-restore <snapshot|latest> <new-dir> [--from <folder>]');
          const r = await restore({ from: fromDir || b.firstDestination, snapshot: slug, intoDir: into, masterKey: control.masterKey, passphrase: config.backup.passphrase });
          out(`Restored ${r.snapshot}: ${r.databases} databases and ${r.files} receipt files into ${into}.`);
          if (r.missing.length) out(`${r.missing.length} receipt files couldn’t be restored:\n  ${r.missing.slice(0, 20).join('\n  ')}`);
          out(`Start Cabover with DATA_DIR=${into} and the same master key (MASTER_KEY_FILE).`);
          return r.missing.length ? 1 : 0;
        } finally { pool.closeAll(); control.close(); }
      })();
    }
    if (cmd === 'admin-setup') {
      if (config.mode !== 'hosted') throw new Error('The admin dashboard is part of hosted mode (CABOVER_MODE=hosted).');
      out(`Open https://admin.${config.baseDomain} and enter this code within an hour: ${require('./admin').issueAdminSetupCode(control)}`);
      out('You will also need an authenticator app (Google Authenticator, Authy, 1Password, Bitwarden…).');
      return 0;
    }
    if (cmd === 'codes-off') {
      const w = need(), acc = new Accounts(pool.get(w), config);
      const u = acc.q.byName.get(String(rest[0] || '').toLowerCase());
      if (!u) throw new Error(`No user called "${rest[0]}" in ${w.slug}.`);
      acc.disableTotp(u.id);
      out(`Authenticator codes are off for ${u.username}. They sign in with their password and can set codes up again in Settings.`);
      return 0;
    }
    if (cmd === 'reset-link') {
      const w = need(), acc = new Accounts(pool.get(w), config);
      const u = acc.q.byName.get(String(rest[0] || '').toLowerCase());
      if (!u) throw new Error(`No user called "${rest[0]}" in ${w.slug}.`);
      out(`Reset link for ${u.username} (valid 1 hour, once):\n${url(w.slug)}/reset?t=${acc.issueReset(u.id)}`);
      return 0;
    }
    if (cmd === 'status') {
      const w = need(); control.setStatus(w.id, rest[0]); out(`${w.slug} is now ${rest[0]}.`);
      if (rest[0] === 'closed' && config.mode === 'hosted') later = () => proxyStep('remove', w.slug);
      return later || 0;
    }
    if (cmd === 'proxy-sync') {
      const slugs = slug === '--all' ? control.list().filter(w => w.status !== 'closed').map(w => w.slug) : [need().slug];
      const action = rest[0] === 'remove' ? 'remove' : 'add';
      later = async () => { let bad = 0; for (const sl of slugs) bad += await proxyStep(action, sl); out(`${slugs.length - bad} of ${slugs.length} done.`); return bad ? 1 : 0; };
      return later;
    }
    out(USAGE); return 1;
  } catch (e) { out('Error: ' + e.message); return 1; }
  finally {
    if (!keepOpen) { pool.closeAll(); control.close(); }
    if (later) { const run = later; later = null; return run(); } // eslint-disable-line no-unsafe-finally
  }

  async function proxyStep(action, slug) {
    const hook = require('./proxy').createProxyHook({ cmd: config.proxyHookCmd, url: config.proxyHookUrl, secret: config.proxyHookSecret, caddy: config.caddy, log: out, retryDelayMs: 500 });
    if (!hook.enabled) { out('No proxy step is set up (PROXY_HOOK_CMD or PROXY_HOOK_URL).'); return 1; }
    const host = config.mode === 'hosted' ? `${slug}.${config.baseDomain}` : 'localhost';
    const r = await hook[action](slug, host, url(slug));
    const c2 = new Control(config.dataDir, loadMasterKey(config, out));
    try { const w = c2.bySlug(slug); if (w) c2.setProxyState(w.id, r); } finally { c2.close(); }
    return r.ok ? 0 : 1;
  }
}

if (require.main === module) Promise.resolve(main(process.argv.slice(2))).then(code => { process.exitCode = code; });
module.exports = { main };
