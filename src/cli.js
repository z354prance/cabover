'use strict';
// Workspace admin for the hosted service:  node src/cli.js <command> ...
const { loadConfig } = require('./config');
const { loadMasterKey } = require('./keys');
const { Control, STATUSES } = require('./control');
const { WorkspacePool } = require('./workspace');
const { Accounts } = require('./auth');
const { createProxyHook } = require('./proxy');
const { issueAdminSetupCode } = require('./admin');
const { createBackups, restore } = require('./backup');

const USAGE = `Usage: node src/cli.js <command>
  list                              List workspaces
  create <slug> [name...]           Create a workspace and print its one-time setup code
  setup-code <slug>                 Print a new setup code (only while it has no users)
  status <slug> <${STATUSES.join('|')}>   Change a workspace's status
  reset-link <slug> <username>      Print a one-hour password reset link (self-hosted: slug is "default")
  backup-now                        Make an encrypted backup now (and send it offsite if set up)
  backup-list                       List the backups kept on this server
  backup-restore <file> <new-dir>   Unpack a backup into an empty folder to use as DATA_DIR (needs the master key)
  admin-setup                       Print a one-hour code to create an admin dashboard account (hosted mode)
  proxy-sync <slug|--all> [remove]  Run the reverse proxy step (Caddy / PROXY_HOOK_CMD / PROXY_HOOK_URL) for a workspace,
                                    or --all to add every open workspace (e.g. after rebuilding the proxy)`;

function main(argv, env = process.env, out = console.log) {
  const [cmd, slug, ...rest] = argv;
  if (!cmd || cmd === 'help' || cmd === '--help') { out(USAGE); return 0; }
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
    if (cmd === 'backup-now') {
      const b = createBackups({ config, control, pool, log: out });
      keepOpen = true; // the databases stay open until the backup is done
      return (async () => {
        try {
          const st = await b.run('command line');
          out(st.ok ? `Saved ${st.name} (${Math.round(st.size / 1024)} KB) in ${b.dir}${st.offsite ? ' and sent it offsite' : ''}.` : `Backup failed: ${st.error || st.shipped.filter(x => !x.ok).map(x => x.error).join('; ')}`);
          return st.ok ? 0 : 1;
        } finally { pool.closeAll(); control.close(); }
      })();
    }
    if (cmd === 'backup-list') {
      const b = createBackups({ config, control, pool, log: out });
      const list = b.listLocal();
      if (!list.length) out(`No backups in ${b.dir} yet.`);
      for (const f of list) out(`${f.name}  ${Math.round(f.size / 1024)} KB`);
      return 0;
    }
    if (cmd === 'backup-restore') {
      const n = restore(slug, rest[0], { masterKey: control.masterKey, passphrase: config.backup.passphrase });
      out(`Restored ${n} files into ${rest[0]}. Copy your master key there (master.key) or set MASTER_KEY_FILE, then start Cabover with DATA_DIR=${rest[0]}.`);
      return 0;
    }
    if (cmd === 'admin-setup') {
      if (config.mode !== 'hosted') throw new Error('The admin dashboard is part of hosted mode (CABOVER_MODE=hosted).');
      out(`Open https://admin.${config.baseDomain} and enter this code within an hour: ${issueAdminSetupCode(control)}`);
      out('You will also need an authenticator app (Google Authenticator, Authy, 1Password, Bitwarden…).');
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
    const hook = createProxyHook({ cmd: config.proxyHookCmd, url: config.proxyHookUrl, secret: config.proxyHookSecret, caddy: config.caddy, log: out, retryDelayMs: 500 });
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
