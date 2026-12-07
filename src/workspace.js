'use strict';
// One workspace = one SQLite file. Records and settings are encrypted with the workspace's data key.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { seal, open, sealJSON, openJSON, toBuffer } = require('./crypto');
const { splitPath } = require('./paths');

class Workspace {
  constructor(record, dir, dataKey) {
    this.id = record.id;
    this.record = record;
    this.dir = dir;
    this.key = dataKey;
    this.db = new DatabaseSync(path.join(dir, 'workspace.db'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS docs(path TEXT PRIMARY KEY, coll TEXT NOT NULL, id TEXT NOT NULL, data BLOB NOT NULL, updated INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS docs_coll ON docs(coll);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS users(
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL, role TEXT NOT NULL,
  pw_hash TEXT NOT NULL, disabled INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created INTEGER NOT NULL, expires INTEGER NOT NULL, agent TEXT);
CREATE TABLE IF NOT EXISTS resets(
  token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT OR IGNORE INTO meta(key,value) VALUES('schema','1');`);
    // Schema 2: an optional email per user for password resets, stored encrypted plus a hash for lookups.
    const cols = this.db.prepare('PRAGMA table_info(users)').all().map(c => c.name);
    if (!cols.includes('email_hash')) this.db.exec('ALTER TABLE users ADD COLUMN email_hash TEXT; ALTER TABLE users ADD COLUMN email_enc BLOB; CREATE INDEX IF NOT EXISTS users_email ON users(email_hash);');
    this.db.exec("UPDATE meta SET value='2' WHERE key='schema' AND value='1'");
    // Schema 3: people added by invitation who haven't chosen a password yet.
    if (!cols.includes('invited')) this.db.exec('ALTER TABLE users ADD COLUMN invited INTEGER NOT NULL DEFAULT 0');
    this.db.exec("UPDATE meta SET value='3' WHERE key='schema' AND value='2'");
    // Schema 4: authenticator codes, recovery codes and passkeys.
    if (!cols.includes('totp_enc')) this.db.exec('ALTER TABLE users ADD COLUMN totp_enc BLOB; ALTER TABLE users ADD COLUMN totp_last INTEGER NOT NULL DEFAULT 0; ALTER TABLE users ADD COLUMN recovery_enc BLOB;');
    this.db.exec(`CREATE TABLE IF NOT EXISTS passkeys(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, pubkey BLOB NOT NULL, alg INTEGER NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0, name TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER);
CREATE INDEX IF NOT EXISTS passkeys_user ON passkeys(user_id);`);
    this.db.exec("UPDATE meta SET value='4' WHERE key='schema' AND value='3'");
    this.q = {
      get: this.db.prepare('SELECT data FROM docs WHERE path=?'),
      list: this.db.prepare('SELECT id, path, data FROM docs WHERE coll=? ORDER BY id'),
      put: this.db.prepare('INSERT INTO docs(path,coll,id,data,updated) VALUES(?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET data=excluded.data, updated=excluded.updated'),
      del: this.db.prepare('DELETE FROM docs WHERE path=?'),
      setGet: this.db.prepare('SELECT value FROM settings WHERE key=?'),
      setPut: this.db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'),
      setDel: this.db.prepare('DELETE FROM settings WHERE key=?'),
    };
    this.listeners = new Set();
  }

  /* ---- records ---- */
  aadDoc(p) { return `${this.id}:doc:${p}`; }
  getDoc(p) {
    const r = this.q.get.get(p);
    return r ? openJSON(this.key, toBuffer(r.data), this.aadDoc(p)) : undefined;
  }
  listDocs(coll) {
    return this.q.list.all(coll).map(r => ({ id: r.id, data: openJSON(this.key, toBuffer(r.data), this.aadDoc(r.path)) }));
  }
  putDoc(p, data, { quiet = false } = {}) {
    const s = splitPath(p, true);
    if (!s) throw badRequest('bad path');
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw badRequest('A record must be an object.');
    this.q.put.run(p, s.coll, s.id, sealJSON(this.key, data, this.aadDoc(p)), Date.now());
    if (!quiet) this.emit(p);
  }
  /** Writes many records in one transaction (imports). */
  putMany(entries) {
    this.db.exec('BEGIN');
    try { for (const [p, d] of entries) this.putDoc(p, d, { quiet: true }); this.db.exec('COMMIT'); }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
    this.emit('*');
  }

  /* ---- files (receipts), encrypted on disk ---- */
  fileDir() { return path.join(this.dir, 'files'); }
  filePath(id) {
    if (!/^[a-f0-9]{24}$/.test(id)) throw badRequest('bad file id');
    return path.join(this.fileDir(), id);
  }
  putFile(id, bytes, meta) {
    fs.mkdirSync(this.fileDir(), { recursive: true });
    fs.writeFileSync(this.filePath(id), seal(this.key, bytes, `${this.id}:file:${id}`));
    this.putDoc(`files/${id}`, meta, { quiet: true });
  }
  getFile(id) {
    const meta = this.getDoc(`files/${id}`);
    if (!meta) return null;
    let sealed;
    try { sealed = fs.readFileSync(this.filePath(id)); } catch { return null; }
    return { meta, bytes: open(this.key, sealed, `${this.id}:file:${id}`) };
  }
  deleteFile(id) {
    try { fs.unlinkSync(this.filePath(id)); } catch {}
    this.q.del.run(`files/${id}`);
  }
  deleteDoc(p) { this.q.del.run(p); this.emit(p); }

  /* ---- settings (encrypted) ---- */
  getSetting(k, fallback) {
    const r = this.q.setGet.get(k);
    return r ? openJSON(this.key, toBuffer(r.value), `${this.id}:setting:${k}`) : fallback;
  }
  setSetting(k, v) { this.q.setPut.run(k, sealJSON(this.key, v, `${this.id}:setting:${k}`)); }
  deleteSetting(k) { this.q.setDel.run(k); }

  /* ---- live updates ---- */
  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(p) { for (const fn of this.listeners) { try { fn(p); } catch {} } }

  close() { this.db.close(); }
}

/**
 * Opens workspaces as they're used, and closes ones nobody has touched for a while (idleMs, default 15 minutes),
 * so memory stays flat with hundreds of customers. A workspace with someone watching live (an open app) stays open.
 */
class WorkspacePool {
  constructor(control, { idleMs = 15 * 60e3 } = {}) { this.control = control; this.open = new Map(); this.idleMs = idleMs; }
  get(record) {
    let ws = this.open.get(record.id);
    if (!ws) {
      ws = new Workspace(record, this.control.workspaceDir(record.id), this.control.dataKey(record.id));
      this.open.set(record.id, ws);
    }
    ws.record = record; // status and name can change
    ws.lastUsed = Date.now();
    return ws;
  }
  /** Runs fn with a workspace without keeping it open afterwards if it wasn't already (dashboards, counts). */
  peek(record, fn) {
    const was = this.open.has(record.id);
    const ws = this.get(record);
    try { return fn(ws); } finally { if (!was) this.close(record.id); }
  }
  close(id) { const ws = this.open.get(id); if (ws) { this.open.delete(id); try { ws.close(); } catch {} } }
  /** Closes workspaces idle longer than idleMs with nobody connected. Returns how many it closed. */
  sweep(now = Date.now()) {
    let n = 0;
    for (const [id, ws] of this.open) if (!ws.listeners.size && now - (ws.lastUsed || 0) > this.idleMs) { this.close(id); n++; }
    return n;
  }
  /** Sweeps every minute until the returned function is called. */
  startSweeping() { const t = setInterval(() => this.sweep(), 60e3); t.unref(); return () => clearInterval(t); }
  closeAll() { for (const ws of this.open.values()) ws.close(); this.open.clear(); }
}

function badRequest(message) { return Object.assign(new Error(message), { status: 400, expose: true }); }

module.exports = { Workspace, WorkspacePool };
