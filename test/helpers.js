'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { boot } = require('../src/boot');

/** Boots Cabover on a random port with a fresh data folder. */
async function start(env = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-test-'));
  const app = boot({ DATA_DIR: dataDir, CABOVER_QUIET: '1', DEMO: 'off', ...env }); // the live demo only where a test asks for it
  await new Promise(r => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const stop = async () => { await app.close(); fs.rmSync(dataDir, { recursive: true, force: true }); };
  return { app, port, dataDir, stop, client: (host) => client(port, host) };
}

/** A tiny HTTP client that keeps cookies, like one browser. */
function client(port, host) {
  let jar = '';
  const req = (method, url, body, headers = {}) => new Promise((resolve, reject) => {
    const isRaw = Buffer.isBuffer(body);
    const data = body === undefined ? null : isRaw ? body : Buffer.from(JSON.stringify(body));
    const r = http.request({ host: '127.0.0.1', port, method, path: url, headers: {
      ...(host ? { Host: host } : {}), ...(jar ? { Cookie: jar } : {}),
      ...(data ? { 'Content-Type': 'application/json', 'Content-Length': data.length } : {}), ...headers,
      ...(isRaw ? { 'Content-Length': data.length } : {}),
    } }, res => {
      const chunks = []; res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const set = res.headers['set-cookie'];
        if (set) for (const c of set) { const [kv] = c.split(';'); jar = kv.endsWith('=') ? '' : kv; }
        const text = Buffer.concat(chunks).toString();
        let json; try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
  return {
    get: (u, h) => req('GET', u, undefined, h), post: (u, b, h) => req('POST', u, b ?? {}, h),
    put: (u, b, h) => req('PUT', u, b, h), del: (u, h) => req('DELETE', u, undefined, h),
    raw: (u, { method = 'GET', body, headers } = {}) => req(method, u, body, headers),
    get cookie() { return jar; }, set cookie(v) { jar = v; },
  };
}

module.exports = { start };
