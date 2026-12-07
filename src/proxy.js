'use strict';
// Tells your reverse proxy about workspace addresses. Two ways, use either or both:
//   PROXY_HOOK_CMD  an executable run as:  <cmd> add|remove <slug> <host> <url>   (no shell; 30 s limit)
//   PROXY_HOOK_URL  receives a POST of {"action","slug","host","url"} signed with PROXY_HOOK_SECRET
//                   (header X-Cabover-Signature: sha256=<hex HMAC of the body>)
// Each attempt is retried 3 times. Failures are logged and can be re-run with:  node src/cli.js proxy-sync <slug>
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');

function createProxyHook({ cmd, url, secret, timeoutMs = 30e3, log = console.log, fetchImpl = fetch, retryDelayMs = 2000 }) {
  const enabled = !!(cmd || url);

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
        if (cmd) await runCmd([action, slug, host, wsUrl]);
        if (url) await callUrl({ action, slug, host, url: wsUrl });
        log(`proxy: ${action} ${host} done`);
        return { ok: true };
      } catch (e) {
        lastErr = e;
        log(`proxy: ${action} ${host} attempt ${attempt} failed: ${e.message}`);
        if (attempt < 3) await new Promise(r => setTimeout(r, retryDelayMs * attempt));
      }
    }
    return { ok: false, error: lastErr.message };
  }
  return { enabled, add: (slug, host, u) => run('add', slug, host, u), remove: (slug, host, u) => run('remove', slug, host, u) };
}

module.exports = { createProxyHook };
