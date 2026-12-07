'use strict';
// Cabover desktop: one file to double-click. Runs the single-business app on this computer, keeps its data in a
// "data" folder next to the program, and opens the browser. Built by desktop/build.js into a Node single-file app.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFile } = require('node:child_process');

// node:sqlite still prints an "experimental" notice; it's noise for someone double-clicking an app.
const emit = process.emitWarning;
process.emitWarning = (w, ...a) => { const type = typeof a[0] === 'string' ? a[0] : a[0]?.type; if (type === 'ExperimentalWarning') return; emit.call(process, w, ...a); };

const appDir = path.dirname(process.execPath);
const root = path.join(appDir, '.cabover');
const VERSION = globalThis.__CABOVER_BUILD__;

/** Unpacks the app's pages, pictures and readers next to the program (once per version). */
function unpack() {
  const stamp = path.join(root, 'version');
  try { if (fs.readFileSync(stamp, 'utf8') === VERSION) return; } catch {}
  const sea = require('node:sea');
  for (const key of globalThis.__CABOVER_ASSETS__) {
    const out = path.join(root, key);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, Buffer.from(sea.getAsset(key)));
  }
  fs.writeFileSync(stamp, VERSION);
}

function openBrowser(url) {
  if (process.env.CABOVER_NO_BROWSER) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  execFile(cmd, args, { windowsHide: true }, () => {});
}

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces())) for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return a.address;
  return null;
}

async function main() {
  console.log('Cabover is starting…');
  unpack();
  process.env.DATA_DIR ||= path.join(appDir, 'data');
  process.env.CABOVER_MODE = 'selfhost';
  const { boot } = globalThis.__CABOVER_REQUIRE__('./boot');
  const app = boot(process.env);
  let port = Number(process.env.PORT) || 8080;
  for (;;) {
    try {
      await new Promise((ok, bad) => { app.server.once('error', bad); app.server.listen(port, process.env.HOST || undefined, () => { app.server.off('error', bad); ok(); }); });
      break;
    } catch (e) {
      if (e.code !== 'EADDRINUSE' || port > 8120) throw e;
      port++;
    }
  }
  const url = `http://localhost:${port}`, lan = lanAddress();
  console.log(`\n  Cabover is running for ${app.control.list()[0]?.name || 'your business'}.`);
  console.log(`  Open ${url} in your browser (it should open by itself).`);
  if (lan) console.log(`  From a phone on the same Wi-Fi: http://${lan}:${port}`);
  console.log(`  Your data is in ${process.env.DATA_DIR}`);
  console.log('\n  Leave this window open while you use Cabover. Close it to stop.\n');
  openBrowser(url);
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => app.close().then(() => process.exit(0)));
}

main().catch(e => {
  console.error('\nCabover couldn’t start:', e.message);
  if (process.platform === 'win32') setTimeout(() => {}, 60e3); // keep the window open long enough to read it
  process.exitCode = 1;
});
