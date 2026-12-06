'use strict';
// The control plane: which workspaces exist, their status, and their data keys (locked by the master key).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { newKey, wrapKey, unwrapKey, toBuffer } = require('./crypto');

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const RESERVED = new Set(['www', 'app', 'api', 'admin', 'mail', 'smtp', 'billing', 'status', 'help', 'support', 'docs', 'static', 'assets', 'cdn']);
const STATUSES = ['active', 'readonly', 'closed'];

class Control {
  constructor(dataDir, masterKey) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dataDir = dataDir;
    this.masterKey = masterKey;
    this.db = new DatabaseSync(path.join(dataDir, 'control.db'));
    this.db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS workspaces(
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', wrapped_key BLOB NOT NULL, created INTEGER NOT NULL);`);
    this.q = {
      add: this.db.prepare('INSERT INTO workspaces(id,slug,name,status,wrapped_key,created) VALUES(?,?,?,?,?,?)'),
      bySlug: this.db.prepare('SELECT id,slug,name,status,created FROM workspaces WHERE slug=?'),
      byId: this.db.prepare('SELECT id,slug,name,status,created FROM workspaces WHERE id=?'),
      key: this.db.prepare('SELECT wrapped_key FROM workspaces WHERE id=?'),
      all: this.db.prepare('SELECT id,slug,name,status,created FROM workspaces ORDER BY created'),
      status: this.db.prepare('UPDATE workspaces SET status=? WHERE id=?'),
      rename: this.db.prepare('UPDATE workspaces SET name=? WHERE id=?'),
    };
  }

  create({ slug, name }) {
    slug = String(slug || '').toLowerCase();
    if (!SLUG.test(slug)) throw new Error('Use 1–32 lowercase letters, numbers or dashes for the workspace address.');
    if (RESERVED.has(slug)) throw new Error(`"${slug}" is reserved.`);
    if (this.q.bySlug.get(slug)) throw new Error(`"${slug}" is already taken.`);
    name = cleanName(name) || slug;
    const id = crypto.randomBytes(12).toString('hex');
    this.q.add.run(id, slug, name, 'active', wrapKey(this.masterKey, newKey(), id), Date.now());
    fs.mkdirSync(this.workspaceDir(id), { recursive: true });
    return this.byId(id);
  }

  bySlug(slug) { return this.q.bySlug.get(String(slug).toLowerCase()) || null; }
  byId(id) { return this.q.byId.get(String(id)) || null; }
  list() { return this.q.all.all(); }
  setStatus(id, status) {
    if (!STATUSES.includes(status)) throw new Error('status must be one of ' + STATUSES.join(', '));
    this.q.status.run(status, id);
  }
  rename(id, name) { const n = cleanName(name); if (n) this.q.rename.run(n, id); }
  workspaceDir(id) { return path.join(this.dataDir, 'workspaces', id); }

  /** The workspace's data key, unlocked. */
  dataKey(id) {
    const row = this.q.key.get(id);
    if (!row) throw new Error('no such workspace');
    return unwrapKey(this.masterKey, toBuffer(row.wrapped_key), id);
  }

  close() { this.db.close(); }
}

const cleanName = n => String(n || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);

module.exports = { Control, SLUG, RESERVED, STATUSES };
