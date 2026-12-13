'use strict';
// The control plane: which workspaces exist, their status, and their data keys (locked by the master key).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { newKey, wrapKey, unwrapKey, toBuffer } = require('./crypto');

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
const RESERVED = new Set(['www', 'app', 'api', 'admin', 'mail', 'smtp', 'billing', 'status', 'help', 'support', 'docs', 'static', 'assets', 'cdn', 'demo']);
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
  status TEXT NOT NULL DEFAULT 'active', wrapped_key BLOB NOT NULL, created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS billing(
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id), email TEXT, stripe_customer TEXT,
  stripe_subscription TEXT UNIQUE, sub_status TEXT, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS signups(
  id TEXT PRIMARY KEY, slug TEXT NOT NULL, business_name TEXT NOT NULL, email TEXT NOT NULL,
  state TEXT NOT NULL, created INTEGER NOT NULL, hold_until INTEGER NOT NULL,
  stripe_session TEXT UNIQUE, workspace_id TEXT, claim_hash TEXT UNIQUE, claim_until INTEGER);
CREATE INDEX IF NOT EXISTS signups_slug ON signups(slug);
CREATE TABLE IF NOT EXISTS stripe_events(id TEXT PRIMARY KEY, type TEXT NOT NULL, received INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS proxy_state(workspace_id TEXT PRIMARY KEY, ok INTEGER NOT NULL, message TEXT, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS operators(
  id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, pw_hash TEXT NOT NULL, totp BLOB NOT NULL,
  totp_last INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, disabled INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS op_sessions(token_hash TEXT PRIMARY KEY, operator_id TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_log(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, level TEXT NOT NULL, msg TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS kv(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS downloads(id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, workspace_id TEXT, user_name TEXT, detail TEXT);
CREATE INDEX IF NOT EXISTS downloads_ts ON downloads(ts);
CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, user_id TEXT NOT NULL, user_name TEXT, page TEXT, status TEXT NOT NULL DEFAULT 'open',
  created INTEGER NOT NULL, updated INTEGER NOT NULL, unread_admin INTEGER NOT NULL DEFAULT 1, unread_user INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS feedback_msgs(id INTEGER PRIMARY KEY AUTOINCREMENT, feedback_id TEXT NOT NULL, ts INTEGER NOT NULL, from_admin INTEGER NOT NULL, author TEXT, body TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS feedback_ws ON feedback(workspace_id, user_id);
CREATE TABLE IF NOT EXISTS visits(source TEXT NOT NULL, day TEXT NOT NULL, scans INTEGER NOT NULL DEFAULT 0, people INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(source, day));`);
    const suCols = this.db.prepare('PRAGMA table_info(signups)').all().map(c => c.name);
    const billCols = this.db.prepare('PRAGMA table_info(billing)').all().map(c => c.name);
    if (!billCols.includes('first_paid')) this.db.exec('ALTER TABLE billing ADD COLUMN first_paid INTEGER; ALTER TABLE billing ADD COLUMN last_paid INTEGER;');
    const fbCols = this.db.prepare('PRAGMA table_info(feedback)').all().map(c => c.name);
    for (const [c, t] of [['agent', 'TEXT'], ['shot', 'BLOB'], ['shot_mime', 'TEXT'], ['deleted_at', 'INTEGER']]) if (!fbCols.includes(c)) this.db.exec(`ALTER TABLE feedback ADD COLUMN ${c} ${t}`);
    if (!suCols.includes('agreed_terms')) this.db.exec('ALTER TABLE signups ADD COLUMN agreed_terms TEXT');
    if (!suCols.includes('source')) this.db.exec('ALTER TABLE signups ADD COLUMN source TEXT');
    if (!suCols.includes('stripe_customer')) this.db.exec('ALTER TABLE signups ADD COLUMN stripe_customer TEXT; ALTER TABLE signups ADD COLUMN stripe_subscription TEXT;');
    this.q = {
      add: this.db.prepare('INSERT INTO workspaces(id,slug,name,status,wrapped_key,created) VALUES(?,?,?,?,?,?)'),
      bySlug: this.db.prepare('SELECT id,slug,name,status,created FROM workspaces WHERE slug=?'),
      byId: this.db.prepare('SELECT id,slug,name,status,created FROM workspaces WHERE id=?'),
      key: this.db.prepare('SELECT wrapped_key FROM workspaces WHERE id=?'),
      all: this.db.prepare('SELECT id,slug,name,status,created FROM workspaces ORDER BY created'),
      status: this.db.prepare('UPDATE workspaces SET status=? WHERE id=?'),
      rename: this.db.prepare('UPDATE workspaces SET name=? WHERE id=?'),
      billGet: this.db.prepare('SELECT * FROM billing WHERE workspace_id=?'),
      billBySub: this.db.prepare('SELECT * FROM billing WHERE stripe_subscription=?'),
      billPut: this.db.prepare(`INSERT INTO billing(workspace_id,email,stripe_customer,stripe_subscription,sub_status,updated) VALUES(?,?,?,?,?,?)
        ON CONFLICT(workspace_id) DO UPDATE SET email=excluded.email, stripe_customer=excluded.stripe_customer,
        stripe_subscription=excluded.stripe_subscription, sub_status=excluded.sub_status, updated=excluded.updated`),
      billStatus: this.db.prepare('UPDATE billing SET sub_status=?, updated=? WHERE workspace_id=?'),
      suAdd: this.db.prepare('INSERT INTO signups(id,slug,business_name,email,state,created,hold_until) VALUES(?,?,?,?,?,?,?)'),
      suGet: this.db.prepare('SELECT * FROM signups WHERE id=?'),
      suBySession: this.db.prepare('SELECT * FROM signups WHERE stripe_session=?'),
      suByClaim: this.db.prepare('SELECT * FROM signups WHERE claim_hash=?'),
      suHeld: this.db.prepare("SELECT id FROM signups WHERE slug=? AND state='pending' AND hold_until>?"),
      suSession: this.db.prepare('UPDATE signups SET stripe_session=? WHERE id=?'),
      suPaid: this.db.prepare("UPDATE signups SET state='ready', stripe_customer=?, stripe_subscription=?, claim_hash=?, claim_until=? WHERE id=? AND state='pending'"),
      suClaimed: this.db.prepare("UPDATE signups SET state='claimed', workspace_id=?, slug=? WHERE id=? AND state='ready'"),
      evSeen: this.db.prepare('INSERT OR IGNORE INTO stripe_events(id,type,received) VALUES(?,?,?)'),
      evHas: this.db.prepare('SELECT 1 FROM stripe_events WHERE id=?'),
    };
  }

  /* ---- billing (hosted) ---- */
  billing(id) { return this.q.billGet.get(id) || null; }
  billingBySubscription(sub) { return this.q.billBySub.get(String(sub || '')) || null; }
  setBilling(id, { email, customer, subscription, status }) { this.q.billPut.run(id, email || null, customer || null, subscription || null, status || null, Date.now()); }
  setBillingStatus(id, status) { this.q.billStatus.run(status, Date.now(), id); }
  /** A paid (non-zero) invoice: the trial is over and money changed hands. */
  recordPayment(id, at = Date.now()) { this.db.prepare('UPDATE billing SET first_paid=COALESCE(first_paid, ?), last_paid=? WHERE workspace_id=?').run(at, at, id); }
  /** The desktop app is for subscribers who are past the free trial and have paid. */
  desktopEligible(id) { const b = this.billing(id); return !!(b && b.first_paid && b.sub_status === 'active'); }

  /* ---- sign-ups (hosted) ---- */
  /** Why an address can't be used, or null if it's free. Pending sign-ups hold their address for a while. */
  slugProblem(slug) {
    slug = String(slug || '').toLowerCase();
    if (!SLUG.test(slug)) return 'Use 1–32 lowercase letters, numbers or dashes.';
    if (RESERVED.has(slug) || slug === 'default') return 'That address is reserved.';
    if (this.q.bySlug.get(slug) || this.q.suHeld.get(slug, Date.now())) return 'That address is taken.';
    return null;
  }
  /** A sign-up waiting for payment. The workspace address is chosen after paying. */
  startSignup({ businessName, email, agreed = null, source = null }) {
    const id = crypto.randomBytes(12).toString('hex');
    this.q.suAdd.run(id, '', cleanName(businessName) || 'My business', String(email).trim(), 'pending', Date.now(), 0);
    if (agreed) this.db.prepare('UPDATE signups SET agreed_terms=? WHERE id=?').run(String(agreed), id);
    if (source) this.db.prepare('UPDATE signups SET source=? WHERE id=?').run(String(source), id);
    return this.q.suGet.get(id);
  }
  signup(id) { return this.q.suGet.get(String(id || '')) || null; }
  signupBySession(sessionId) { return this.q.suBySession.get(String(sessionId || '')) || null; }
  signupByClaim(hash) { return this.q.suByClaim.get(String(hash || '')) || null; }
  attachSession(signupId, sessionId) { this.q.suSession.run(sessionId, signupId); }
  /** Payment went through: the sign-up can now be finished. False if it was already handled. */
  markPaid(signupId, { customer, subscription }, claimHash, claimUntil) { return this.q.suPaid.run(customer || null, subscription || null, claimHash, claimUntil, signupId).changes > 0; }
  /** The customer finished setup: links the workspace. False if another request got there first. */
  markClaimed(signupId, workspaceId, slug) { return this.q.suClaimed.run(workspaceId, slug, signupId).changes > 0; }
  deleteWorkspaceRecord(id) {
    this.db.prepare('DELETE FROM feedback_msgs WHERE feedback_id IN (SELECT id FROM feedback WHERE workspace_id=?)').run(id);
    for (const t of ['billing', 'proxy_state', 'feedback', 'downloads']) this.db.prepare(`DELETE FROM ${t} WHERE workspace_id=?`).run(id);
    this.db.prepare('DELETE FROM workspaces WHERE id=?').run(id);
  }

  /* ---- self-host downloads: the free one from the home page (anonymous: time, and computer and browser type, no
     address) and packages owners download from inside their company (which business and person). ---- */
  downloadAdd({ kind, source, workspaceId = null, userName = null, detail = null }) {
    this.db.prepare('INSERT INTO downloads(ts,kind,source,workspace_id,user_name,detail) VALUES(?,?,?,?,?,?)').run(Date.now(), kind, source, workspaceId, userName, detail ? String(detail).slice(0, 120) : null);
  }
  downloads(limit = 200) {
    const rows = this.db.prepare('SELECT d.*, w.slug, w.name FROM downloads d LEFT JOIN workspaces w ON w.id=d.workspace_id ORDER BY d.ts DESC LIMIT ?').all(limit);
    const since = Date.now() - 30 * 864e5;
    const count = (where, ...a) => this.db.prepare(`SELECT COUNT(*) n FROM downloads WHERE ${where}`).get(...a).n;
    return {
      rows: rows.map(r => ({ ts: r.ts, kind: r.kind, source: r.source, detail: r.detail, user: r.user_name, workspace: r.workspace_id ? { slug: r.slug || '(removed)', name: r.name || '' } : null })),
      home: { recent: count("source='home' AND ts>=?", since), all: count("source='home'") },
      app: { recent: count("source='app' AND ts>=?", since), all: count("source='app'"), businesses: this.db.prepare("SELECT COUNT(DISTINCT workspace_id) n FROM downloads WHERE source='app'").get().n },
    };
  }

  /* ---- feedback: what customers send with the Feedback button (text, the screen they were on, their browser, one
     optional screenshot) and the conversation with the operators. A conversation marked done takes no more replies
     from the customer (they send new feedback); an operator's reply opens it again unless sent as done. Deleting
     keeps it 10 minutes for Undo. ---- */
  feedbackAdd(wsId, user, body, { page, agent, shot, mime } = {}) {
    const id = require('node:crypto').randomBytes(9).toString('base64url'), now = Date.now();
    this.db.prepare('INSERT INTO feedback(id,workspace_id,user_id,user_name,page,agent,shot,shot_mime,status,created,updated,unread_admin,unread_user) VALUES(?,?,?,?,?,?,?,?,?,?,?,1,0)')
      .run(id, wsId, user.id, user.name || null, page || null, agent || null, shot || null, shot ? mime : null, 'open', now, now);
    this.db.prepare('INSERT INTO feedback_msgs(feedback_id,ts,from_admin,author,body) VALUES(?,?,0,?,?)').run(id, now, user.name || null, String(body).slice(0, 4000));
    return id;
  }
  feedbackMsg(id, fromAdmin, author, body, { done = false } = {}) {
    const now = Date.now();
    this.db.prepare('INSERT INTO feedback_msgs(feedback_id,ts,from_admin,author,body) VALUES(?,?,?,?,?)').run(id, now, fromAdmin ? 1 : 0, author || null, String(body).slice(0, 4000));
    if (fromAdmin) this.db.prepare('UPDATE feedback SET updated=?, status=?, unread_user=1, unread_admin=0 WHERE id=?').run(now, done ? 'closed' : 'open', id);
    else this.db.prepare('UPDATE feedback SET updated=?, unread_admin=1 WHERE id=?').run(now, id);
  }
  feedbackGet(id) { return this.db.prepare('SELECT id,workspace_id,user_id,user_name,page,agent,status,created,updated,unread_admin,unread_user,shot IS NOT NULL AS has_shot FROM feedback WHERE id=? AND deleted_at IS NULL').get(String(id || '')) || null; }
  feedbackShot(id) { return this.db.prepare('SELECT shot, shot_mime FROM feedback WHERE id=? AND deleted_at IS NULL AND shot IS NOT NULL').get(String(id || '')) || null; }
  feedbackThreads(where = '1=1', ...args) {
    // Deleted ones go for good once their 10 minutes of Undo are up.
    const gone = Date.now() - 10 * 60e3;
    this.db.prepare('DELETE FROM feedback_msgs WHERE feedback_id IN (SELECT id FROM feedback WHERE deleted_at IS NOT NULL AND deleted_at<?)').run(gone);
    this.db.prepare('DELETE FROM feedback WHERE deleted_at IS NOT NULL AND deleted_at<?').run(gone);
    const rows = this.db.prepare(`SELECT id,workspace_id,user_id,user_name,page,agent,status,created,updated,unread_admin,unread_user,shot IS NOT NULL AS has_shot FROM feedback WHERE deleted_at IS NULL AND ${where} ORDER BY created DESC LIMIT 500`).all(...args);
    const msgs = this.db.prepare('SELECT ts, from_admin, author, body FROM feedback_msgs WHERE feedback_id=? ORDER BY id');
    return rows.map(r => ({ ...r, has_shot: !!r.has_shot, messages: msgs.all(r.id).map(m => ({ ts: m.ts, fromAdmin: !!m.from_admin, author: m.author, body: m.body })) }));
  }
  feedbackForUser(wsId, userId) { return this.feedbackThreads('workspace_id=? AND user_id=?', wsId, userId); }
  feedbackUnreadForUser(wsId, userId) { return this.db.prepare('SELECT COUNT(*) n FROM feedback WHERE workspace_id=? AND user_id=? AND unread_user=1 AND deleted_at IS NULL').get(wsId, userId).n; }
  feedbackUnreadForAdmin() { return this.db.prepare('SELECT COUNT(*) n FROM feedback WHERE unread_admin=1 AND deleted_at IS NULL').get().n; }
  feedbackSeen(id, byAdmin) { this.db.prepare(`UPDATE feedback SET ${byAdmin ? 'unread_admin' : 'unread_user'}=0 WHERE id=?`).run(id); }
  feedbackStatus(id, status) { this.db.prepare('UPDATE feedback SET status=?, unread_admin=0 WHERE id=?').run(status === 'closed' ? 'closed' : 'open', id); }
  feedbackDelete(id) { this.db.prepare('UPDATE feedback SET deleted_at=? WHERE id=?').run(Date.now(), id); }
  feedbackRestore(id) { return this.db.prepare('UPDATE feedback SET deleted_at=NULL WHERE id=?').run(String(id || '')).changes > 0; }
  /* ---- operations log (shown in the admin dashboard) ---- */
  addLog(level, msg) {
    this.db.prepare('INSERT INTO ops_log(ts,level,msg) VALUES(?,?,?)').run(Date.now(), level, String(msg).slice(0, 2000));
    if (Math.random() < 0.02) this.db.prepare('DELETE FROM ops_log WHERE id <= (SELECT MAX(id) - 3000 FROM ops_log)').run();
  }
  logs(limit = 200, sinceMs = 0) { return this.db.prepare('SELECT ts, level, msg FROM ops_log WHERE ts >= ? ORDER BY id DESC LIMIT ?').all(sinceMs, limit); }
  getKV(k) { const r = this.db.prepare('SELECT value FROM kv WHERE key=?').get(k); return r ? JSON.parse(r.value) : null; }
  setKV(k, v) { if (v == null) this.db.prepare('DELETE FROM kv WHERE key=?').run(k); else this.db.prepare('INSERT INTO kv(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(k, JSON.stringify(v)); }
  /* ---- where visitors came from (the business card's QR code): daily counts only, nothing about the person ---- */
  /** A visit through a tracked link. `isNew` is false when the same browser came through it before. */
  recordVisit(source, isNew, at = Date.now()) {
    const day = new Date(at).toISOString().slice(0, 10);
    this.db.prepare('INSERT INTO visits(source,day,scans,people) VALUES(?,?,1,?) ON CONFLICT(source,day) DO UPDATE SET scans=scans+1, people=people+excluded.people').run(String(source), day, isNew ? 1 : 0);
  }
  /** Scans, trials started and paying customers that came through a tracked link. */
  sourceStats(source, days = 30) {
    const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const sum = this.db.prepare('SELECT COALESCE(SUM(scans),0) AS scans, COALESCE(SUM(people),0) AS people FROM visits WHERE source=? AND day>=?');
    const all = sum.get(source, ''), recent = sum.get(source, since);
    // A sign-up counts once it's finished: paid and the workspace set up. Abandoned checkouts don't count.
    const trials = this.db.prepare("SELECT COUNT(*) AS n FROM signups WHERE source=? AND state='claimed'").get(source).n;
    const started = this.db.prepare('SELECT COUNT(*) AS n FROM signups WHERE source=?').get(source).n;
    const paying = this.db.prepare("SELECT COUNT(*) AS n FROM signups s JOIN billing b ON b.workspace_id=s.workspace_id WHERE s.source=? AND b.first_paid IS NOT NULL AND b.sub_status='active'").get(source).n;
    const lastScan = this.db.prepare('SELECT MAX(day) AS d FROM visits WHERE source=?').get(source).d;
    return { scans: all.scans, people: all.people, scansRecent: recent.scans, peopleRecent: recent.people, days, started, trials, paying, lastScan };
  }
  recentSignups(limit = 100) { return this.db.prepare('SELECT id, slug, business_name, email, state, created, workspace_id, claim_until, source FROM signups ORDER BY created DESC LIMIT ?').all(limit); }
  setClaim(signupId, hash, until) { this.db.prepare("UPDATE signups SET claim_hash=?, claim_until=? WHERE id=? AND state='ready'").run(hash, until, signupId); }
  pruneSignups(olderThanMs) { return this.db.prepare("DELETE FROM signups WHERE state='pending' AND created < ?").run(Date.now() - olderThanMs).changes; }
  lastStripeEvent() { return this.db.prepare('SELECT MAX(received) AS t, COUNT(*) AS n FROM stripe_events').get(); }

  /* ---- reverse proxy step results ---- */
  setProxyState(id, r) { this.db.prepare('INSERT INTO proxy_state(workspace_id,ok,message,at) VALUES(?,?,?,?) ON CONFLICT(workspace_id) DO UPDATE SET ok=excluded.ok, message=excluded.message, at=excluded.at').run(id, r.ok ? 1 : 0, r.error || (r.skipped ? 'no proxy step set up' : 'ok'), Date.now()); }
  proxyStates() { return Object.fromEntries(this.db.prepare('SELECT * FROM proxy_state').all().map(r => [r.workspace_id, { ok: !!r.ok, message: r.message, at: r.at }])); }

  /** Stripe may send an event more than once; these remember which ones were handled. */
  eventHandled(id) { return !!this.q.evHas.get(String(id)); }
  recordEvent(id, type) { this.q.evSeen.run(String(id), String(type), Date.now()); }

  create({ slug, name, allowReserved = false }) {
    slug = String(slug || '').toLowerCase();
    if (!SLUG.test(slug)) throw new Error('Use 1–32 lowercase letters, numbers or dashes for the workspace address.');
    if (RESERVED.has(slug) && !allowReserved) throw new Error(`"${slug}" is reserved.`);
    if (this.q.bySlug.get(slug)) throw new Error(`"${slug}" is already taken.`);
    name = cleanName(name) || slug;
    const id = crypto.randomBytes(12).toString('hex');
    this.q.add.run(id, slug, name, 'active', wrapKey(this.masterKey, newKey(), id), Date.now());
    fs.mkdirSync(this.workspaceDir(id), { recursive: true });
    return this.byId(id);
  }

  /**
   * Puts a workspace's record back as a backup had it (same id, address, name and locked data key), with its
   * billing row if it has none now. Used when restoring a company; the key must be the one its data was locked with.
   */
  restoreRecord({ id, slug, name, status, wrapped_key, created }, billing) {
    try { unwrapKey(this.masterKey, toBuffer(wrapped_key), id); } catch { throw Object.assign(new Error('This backup was made with a different master key, so this server can’t open it.'), { status: 409, expose: true }); }
    if (this.byId(id)) this.db.prepare('UPDATE workspaces SET wrapped_key=? WHERE id=?').run(wrapped_key, id);
    else {
      const other = this.bySlug(slug);
      if (other) throw Object.assign(new Error(`The address ${slug} is now used by ${other.name}.`), { status: 409, expose: true });
      this.q.add.run(id, slug, cleanName(name) || slug, STATUSES.includes(status) ? status : 'active', wrapped_key, created || Date.now());
    }
    if (billing && !this.billing(id)) this.db.prepare('INSERT INTO billing(workspace_id,email,stripe_customer,stripe_subscription,sub_status,updated) VALUES(?,?,?,?,?,?)')
      .run(id, billing.email, billing.stripe_customer, billing.stripe_subscription, billing.sub_status, Date.now());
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
