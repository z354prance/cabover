'use strict';
// Tells your reverse proxy about workspace addresses. Any of these, alone or together:
//   CADDY_ADMIN_URL built in: adds/removes a route per workspace through Caddy's admin API (e.g. http://127.0.0.1:2019);
//                   Caddy then gets the HTTPS certificate for that address by itself
//                   CADDY_UPSTREAM is where Caddy sends traffic (default 127.0.0.1:<PORT>), CADDY_SERVER the server name (srv0)
//   PROXY_HOOK_CMD  an executable run as:  <cmd> add|remove <slug> <host> <url>   (no shell; 30 s limit)
//   PROXY_HOOK_URL  receives a POST of {"action","slug","host","url"} signed with PROXY_HOOK_SECRET
//                   (header X-Cabover-Signature: sha256=<hex HMAC of the body>)
// Each attempt is retried 3 times. Failures are logged and can be re-run with:  node src/cli.js proxy-sync <slug>
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

function createProxyHook({ cmd, url, secret, caddy, timeoutMs = 30e3, log = console.log, fetchImpl = fetch, retryDelayMs = 2000 }) {
  const enabled = !!(cmd || url || caddy?.adminUrl);
  const routeId = slug => `cabover-${slug}`;

  async function caddyCall(method, p, body) {
    const r = await fetchImpl(caddy.adminUrl.replace(/\/+$/, '') + p, {
      // Newer Caddy versions refuse admin requests without an Origin; this one names the admin address itself.
      method, headers: { Origin: new URL(caddy.adminUrl).origin, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await r.text().catch(() => '');
    return { status: r.status, text };
  }
  async function caddyStep(action, slug, host) {
    // Remove any old copy first so running this twice is harmless.
    const del = await caddyCall('DELETE', `/id/${routeId(slug)}`);
    if (del.status >= 400 && del.status !== 404 && !/unknown object ID|not found/i.test(del.text)) throw new Error(`Caddy refused to remove ${host}: HTTP ${del.status} ${del.text.slice(0, 200)}`);
    if (action === 'remove') return;
    const route = {
      '@id': routeId(slug), match: [{ host: [host] }], terminal: true,
      handle: [{ handler: 'reverse_proxy', upstreams: [{ dial: caddy.upstream }] }],
    };
    const put = await caddyCall('PUT', `/config/apps/http/servers/${encodeURIComponent(caddy.server || 'srv0')}/routes/0`, route);
    if (put.status >= 400) throw new Error(`Caddy refused the route for ${host}: HTTP ${put.status} ${put.text.slice(0, 200)}`);
  }
  /** Is Caddy's admin interface answering, and how many Cabover routes does it have? */
  async function caddyStatus() {
    if (!caddy?.adminUrl) return null;
    try {
      const r = await caddyCall('GET', `/config/apps/http/servers/${encodeURIComponent(caddy.server || 'srv0')}/routes`);
      if (r.status !== 200) return { ok: false, error: `HTTP ${r.status}` };
      const routes = JSON.parse(r.text || '[]');
      return { ok: true, routes: routes.filter(x => String(x['@id'] || '').startsWith('cabover-') && x['@id'] !== 'cabover-site').map(x => x['@id'].slice(8)) };
    } catch (e) { return { ok: false, error: e.message }; }
  }

  const runCmd = args => new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, env: { ...process.env, CABOVER_ACTION: args[0], CABOVER_SLUG: args[1], CABOVER_HOST: args[2], CABOVER_URL: args[3] } },
      (err, stdout, stderr) => (err ? reject(new Error(`${cmd} failed: ${String(stderr || err.message).trim().slice(0, 500)}`)) : resolve(stdout)));
  });
  const callUrl = async payload => {
    const body = JSON.stringify(payload);
    const sig = crypto.createHmac('sha256', secret || '').update(body).digest('hex');
    const r = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Cabover-Signature': 'sha256=' + sig }, body, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`proxy webhook answered HTTP ${r.status}`);
  };

  async function run(action, slug, host, wsUrl) {
    if (!enabled) return { ok: true, skipped: true };
    let lastErr;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        if (caddy?.adminUrl) await caddyStep(action, slug, host);
        if (cmd) await runCmd([action, slug, host, wsUrl]);
        if (url) await callUrl({ action, slug, host, url: wsUrl });
        (log.note || log)(`proxy: ${action} ${host} done`);
        return { ok: true };
      } catch (e) {
        lastErr = e;
        (log.warn || log)(`proxy: ${action} ${host} attempt ${attempt} failed: ${e.message}`);
        if (attempt < 3) await new Promise(r => setTimeout(r, retryDelayMs * attempt));
      }
    }
    return { ok: false, error: lastErr.message };
  }
  return { enabled, caddyStatus, add: (slug, host, u) => run('add', slug, host, u), remove: (slug, host, u) => run('remove', slug, host, u) };
}

module.exports = { createProxyHook };
