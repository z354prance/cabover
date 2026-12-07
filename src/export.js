'use strict';
// What a workspace owner can take with them:
//   dataBackup()     their records, settings and receipt files, readable (JSON + the original photos), in one zip
//   restoreBackup()  puts such a zip back (records with the same ID are replaced)
//   selfHostPackage() a single-business copy of the app with their workspace, re-keyed under a new master key,
//                    plus instructions. Nothing about other customers, billing or the hosted service goes in it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { zipWriter, readZip } = require('./zip');
const { seal, open, newKey, toBuffer } = require('./crypto');
const { splitPath } = require('./paths');

const FORMAT = 'cabover-data';
const SKIP_SETTINGS = new Set(['handoff', 'setup_code']);
const EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif', 'application/pdf': '.pdf' };
const safeName = s => String(s || 'cabover').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'cabover';
const stamp = () => new Date().toISOString().slice(0, 10);

function allDocPaths(ws) { return ws.db.prepare('SELECT path FROM docs ORDER BY path').all().map(r => r.path); }
function allSettingKeys(ws) { return ws.db.prepare('SELECT key FROM settings ORDER BY key').all().map(r => r.key).filter(k => !SKIP_SETTINGS.has(k)); }
function fileIds(ws) {
  try { return fs.readdirSync(ws.fileDir()).filter(f => /^[a-f0-9]{24}$/.test(f)); } catch { return []; }
}

/* ---------------- data backup ---------------- */
function dataBackup(ws, record, write) {
  const z = zipWriter(write);
  const records = {}, files = {};
  for (const p of allDocPaths(ws)) {
    const d = ws.getDoc(p);
    if (p.startsWith('files/')) files[p.slice(6)] = d; else records[p] = d;
  }
  const settings = {};
  for (const k of allSettingKeys(ws)) settings[k] = ws.getSetting(k);
  const receipts = [];
  for (const id of fileIds(ws)) {
    const f = ws.getFile(id);
    if (!f) continue;
    const name = `receipts/${id}${EXT[f.meta.type] || ''}`;
    z.add(name, f.bytes, { compress: !/^image\/(jpeg|webp|heic|heif)$/.test(f.meta.type) });
    receipts.push({ id, file: name, ...f.meta });
  }
  z.add('cabover-data.json', JSON.stringify({ format: FORMAT, version: 1, exported: new Date().toISOString(), business: record.name, records, settings, receipts }, null, 1));
  z.add('README.txt', `Cabover data backup for ${record.name}, made ${stamp()}.

cabover-data.json   every record (trips, fuel, expenses, fixed costs, students, settings), readable as JSON
receipts/           your receipt photos and PDFs, as they were uploaded

To put this back into Cabover: Settings, Restore from a backup, and choose this zip file.
This file isn't encrypted. Keep it somewhere private.
`);
  z.finish();
  return { records: Object.keys(records).length, receipts: receipts.length };
}

function restoreBackup(ws, zipBuf) {
  const entries = readZip(zipBuf);
  const byName = new Map(entries.map(e => [e.name, e]));
  const main = byName.get('cabover-data.json');
  if (!main) throw Object.assign(new Error('That zip isn’t a Cabover data backup (cabover-data.json is missing).'), { status: 400, expose: true });
  let data;
  try { data = JSON.parse(main.data().toString('utf8')); } catch { data = null; }
  if (!data || data.format !== FORMAT || typeof data.records !== 'object') throw Object.assign(new Error('That zip isn’t a Cabover data backup.'), { status: 400, expose: true });
  const docs = [];
  for (const [p, d] of Object.entries(data.records || {})) {
    if (/^files(\/|$)/.test(p) || !splitPath(p, true) || !d || typeof d !== 'object' || Array.isArray(d)) continue;
    docs.push([p, d]);
  }
  let receipts = 0;
  for (const r of Array.isArray(data.receipts) ? data.receipts : []) {
    if (!r || !/^[a-f0-9]{24}$/.test(r.id) || typeof r.file !== 'string') continue;
    const e = byName.get(r.file);
    if (!e) continue;
    const { id, file, ...meta } = r;
    ws.putFile(id, e.data(), { type: String(meta.type || 'application/octet-stream'), name: String(meta.name || 'receipt').slice(0, 120), size: e.size, created: Number(meta.created) || Date.now(), by: String(meta.by || '') });
    receipts++;
  }
  if (data.settings && typeof data.settings === 'object') {
    const st = data.settings;
    if (st.theme && typeof st.theme === 'object') { try { ws.setSetting('theme', require('./theme').validateTheme(st.theme)); } catch {} }
    if (typeof st.short_name === 'string') ws.setSetting('short_name', st.short_name.replace(/[\u0000-\u001f<>]/g, '').slice(0, 12));
    const L = st.logo;
    if (L && ['image/png', 'image/jpeg', 'image/webp'].includes(L.type) && [L.data, L.icon192, L.icon512].every(x => typeof x === 'string' && /^[A-Za-z0-9+/=]+$/.test(x) && x.length < 2e6))
      ws.setSetting('logo', { type: L.type, data: L.data, icon192: L.icon192, icon512: L.icon512, updated: Date.now() });
  }
  if (docs.length) ws.putMany(docs); else ws.emit('*');
  return { records: docs.length, receipts };
}

/* ---------------- self-host package ---------------- */
const APP_ROOT = path.join(__dirname, '..');
// Only what one business needs. Sign-up, billing, routing, the admin dashboard and offsite backups stay behind.
const APP_SRC = ['index.js', 'boot.js', 'config.js', 'keys.js', 'control.js', 'workspace.js', 'auth.js', 'theme.js', 'http.js', 'paths.js', 'crypto.js', 'app.js', 'mailer.js', 'cli.js', 'zip.js', 'export.js', 'totp.js', 'passkeys.js', 'version.js', 'update.js', 'server-settings.js'];
const PUBLIC_SKIP = /^(site|admin)(\/|$)/;

/** Copies one workspace into a fresh single-business data folder, encrypted under a brand-new master key. */
function copyWorkspace(src, record, dataDir) {
  const { Control } = require('./control');
  const { WorkspacePool } = require('./workspace');
  const masterKey = newKey();
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'master.key'), masterKey.toString('base64') + '\n', { mode: 0o600 });
  const control = new Control(dataDir, masterKey);
  const pool = new WorkspacePool(control);
  try {
    const dst = pool.get(control.create({ slug: 'default', name: record.name }));
    dst.db.exec('BEGIN');
    try {
      for (const p of allDocPaths(src)) dst.putDoc(p, src.getDoc(p), { quiet: true });
      for (const k of allSettingKeys(src)) dst.setSetting(k, src.getSetting(k));
      const cols = 'id, username, display_name, role, pw_hash, disabled, created, email_hash, email_enc, invited';
      const ins = dst.db.prepare(`INSERT INTO users(${cols}) VALUES(?,?,?,?,?,?,?,?,?,?)`);
      for (const u of src.db.prepare(`SELECT ${cols} FROM users`).all()) {
        const email = u.email_enc ? seal(dst.key, open(src.key, toBuffer(u.email_enc), `${src.id}:email:${u.id}`), `${dst.id}:email:${u.id}`) : null;
        ins.run(u.id, u.username, u.display_name, u.role, u.pw_hash, u.disabled, u.created, u.email_hash, email, u.invited || 0);
      }
      dst.db.exec('COMMIT');
    } catch (e) { dst.db.exec('ROLLBACK'); throw e; }
    fs.mkdirSync(dst.fileDir(), { recursive: true });
    let files = 0;
    for (const id of fileIds(src)) {
      const f = src.getFile(id);
      if (!f) continue;
      fs.writeFileSync(dst.filePath(id), seal(dst.key, f.bytes, `${dst.id}:file:${id}`));
      files++;
    }
    return { files };
  } finally { pool.closeAll(); control.close(); }
}

/** Fills the kit's templates. {{#data}}…{{/data}} is kept only with a customer's data, {{^data}}…{{/data}} only without. */
function fillTemplate(s, { name, withData }) {
  return s.replace(/\{\{([#^])data\}\}([\s\S]*?)\{\{\/data\}\}/g, (_, k, body) => ((k === '#') === withData ? body : ''))
    .replaceAll('{{BUSINESS}}', name).replaceAll('{{DATE}}', stamp());
}

/** Adds the data folder (a re-keyed copy of one workspace) under `prefix`. */
function addData(z, dataDir, prefix) {
  const walk = sub => {
    for (const d of fs.readdirSync(path.join(dataDir, sub), { withFileTypes: true })) {
      const r = sub ? `${sub}/${d.name}` : d.name;
      if (d.isDirectory()) walk(r);
      else if (!/-(wal|shm)$/.test(d.name)) z.add(`${prefix}${r}`, fs.readFileSync(path.join(dataDir, r)), { compress: !/^workspaces\/[^/]+\/files\//.test(r) });
    }
  };
  walk('');
}

/**
 * The single-business app as a zip. With `src` (a workspace), its data, logins and branding come along under a new
 * master key; with src = null it's the blank, free download from the sign-up site.
 */
function selfHostPackage(src, record, write) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-pkg-'));
  try {
    const dataDir = path.join(tmp, 'data');
    const copied = src ? copyWorkspace(src, record, dataDir) : { files: 0 };
    const z = zipWriter(write);
    const kit = path.join(APP_ROOT, 'selfhost-kit');
    const fill = s => fillTemplate(s, { name: record.name, withData: !!src });
    // No links back to the hosted service's code: the package is complete source by itself.
    for (const f of APP_SRC) z.add(`cabover/src/${f}`, fs.readFileSync(path.join(APP_ROOT, 'src', f), 'utf8').replace(/https:\/\/github\.com\/[\w.-]+\/cabover/g, ''));
    const addDir = (rel, skip) => {
      const walk = sub => {
        for (const d of fs.readdirSync(path.join(APP_ROOT, rel, sub), { withFileTypes: true })) {
          const r = sub ? `${sub}/${d.name}` : d.name;
          if (skip && skip.test(r)) continue;
          if (d.isDirectory()) walk(r);
          else z.add(`cabover/${rel}/${r}`, fs.readFileSync(path.join(APP_ROOT, rel, r)), { compress: !/\.(png|ico|jpe?g|webp)$/.test(d.name) });
        }
      };
      walk('');
    };
    addDir('public', PUBLIC_SKIP);
    addDir('brand', null);
    for (const f of fs.readdirSync(kit).filter(f => f !== 'DESKTOP.txt')) {
      const body = fs.readFileSync(path.join(kit, f));
      const text = /\.(md|txt|yml|sh|cmd|json)$|^Dockerfile$/.test(f) ? Buffer.from(fill(body.toString('utf8'))) : body;
      z.add(`cabover/${f}`, text, { mode: /\.sh$/.test(f) ? 0o755 : 0o644 });
    }
    z.add('cabover/entrypoint.sh', fs.readFileSync(path.join(APP_ROOT, 'entrypoint.sh')), { mode: 0o755 });
    z.add('cabover/LICENSE', fs.readFileSync(path.join(APP_ROOT, 'LICENSE')));
    if (src) addData(z, dataDir, 'cabover/data/');
    z.finish();
    return copied;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const DESKTOP_OS = ['windows', 'mac', 'linux'];
/** Which desktop builds are on this server (DESKTOP_DIR/<os>/ with something in it). */
function desktopBuilds(desktopDir) {
  return DESKTOP_OS.filter(os2 => { try { return fs.readdirSync(path.join(desktopDir, os2)).some(f => !f.startsWith('.')); } catch { return false; } });
}
/** The subscriber desktop app for one system, with this workspace's data beside it. */
function desktopPackage(src, record, desktopDir, system, write) {
  if (!DESKTOP_OS.includes(system)) throw Object.assign(new Error('Unknown system.'), { status: 400, expose: true });
  const buildDir = path.join(desktopDir, system);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-desk-'));
  try {
    const dataDir = path.join(tmp, 'data');
    const copied = copyWorkspace(src, record, dataDir);
    const z = zipWriter(write);
    const walk = sub => {
      for (const d of fs.readdirSync(path.join(buildDir, sub), { withFileTypes: true })) {
        const r = sub ? `${sub}/${d.name}` : d.name;
        if (d.name.startsWith('.')) continue;
        const full = path.join(buildDir, r);
        if (d.isDirectory()) walk(r);
        else { const st = fs.statSync(full); z.add(`Cabover/${r}`, fs.readFileSync(full), { mode: st.mode & 0o111 ? 0o755 : 0o644 }); }
      }
    };
    walk('');
    addData(z, dataDir, 'Cabover/data/');
    z.add('Cabover/README.txt', fillTemplate(fs.readFileSync(path.join(APP_ROOT, 'selfhost-kit', 'DESKTOP.txt'), 'utf8'), { name: record.name, withData: true }));
    z.finish();
    return copied;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { dataBackup, restoreBackup, selfHostPackage, desktopPackage, desktopBuilds, copyWorkspace, safeName, stamp, APP_SRC, DESKTOP_OS };
