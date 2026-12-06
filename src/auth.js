'use strict';
// Accounts, roles, sessions, setup codes and guessing limits. All of it lives in the workspace's own database.
const crypto = require('node:crypto');
const { sha256, randomToken } = require('./crypto');

const ROLES = ['viewer', 'member', 'admin', 'owner'];
const can = (role, need) => ROLES.indexOf(role) >= ROLES.indexOf(need) && ROLES.includes(role);
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,39}$/;
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/* ---------- passwords ---------- */
function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(String(pw).normalize('NFKC'), salt, 32, SCRYPT);
  return `scrypt$${SCRYPT.N}$${salt.toString('hex')}$${h.toString('hex')}`;
}
function verifyPassword(pw, stored) {
  const [alg, n, s, h] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const want = Buffer.from(h, 'hex');
  const got = crypto.scryptSync(String(pw).normalize('NFKC'), Buffer.from(s, 'hex'), want.length, { ...SCRYPT, N: Number(n) });
  return crypto.timingSafeEqual(want, got);
}
// Used when the username doesn't exist, so a failed login takes the same time either way.
const DUMMY_HASH = hashPassword('not-a-real-password');

function checkPassword(pw) {
  pw = String(pw || '');
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (pw.length > 200) return 'Use at most 200 characters.';
  return null;
}

/* ---------- accounts and sessions (bound to one workspace) ---------- */
class Accounts {
  constructor(ws, { sessionDays = 60 } = {}) {
    this.ws = ws;
    this.sessionMs = sessionDays * 864e5;
    const db = ws.db;
    this.q = {
      count: db.prepare('SELECT COUNT(*) AS n FROM users'),
      byName: db.prepare('SELECT * FROM users WHERE username=?'),
      byId: db.prepare('SELECT * FROM users WHERE id=?'),
      all: db.prepare('SELECT id, username, display_name, role, disabled, created FROM users ORDER BY created'),
      add: db.prepare('INSERT INTO users(id,username,display_name,role,pw_hash,created) VALUES(?,?,?,?,?,?)'),
      setPw: db.prepare('UPDATE users SET pw_hash=? WHERE id=?'),
      sesAdd: db.prepare('INSERT INTO sessions(token_hash,user_id,created,expires,agent) VALUES(?,?,?,?,?)'),
      sesGet: db.prepare('SELECT s.token_hash, s.expires, u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?'),
      sesTouch: db.prepare('UPDATE sessions SET expires=? WHERE token_hash=?'),
      sesDel: db.prepare('DELETE FROM sessions WHERE token_hash=?'),
      sesDelUserExcept: db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?'),
      sesPurge: db.prepare('DELETE FROM sessions WHERE expires<?'),
    };
  }

  count() { return this.q.count.get().n; }
  list() { return this.q.all.all().map(publicUser); }

  create({ username, password, displayName, role }) {
    username = String(username || '').trim().toLowerCase();
    if (!USERNAME.test(username)) throw userError('Usernames are 2–40 lowercase letters, numbers, dots, dashes or underscores.');
    if (!ROLES.includes(role)) throw userError('Unknown role.');
    const bad = checkPassword(password); if (bad) throw userError(bad);
    if (this.q.byName.get(username)) throw userError('That username is taken.');
    const name = String(displayName || username).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60) || username;
    const id = crypto.randomBytes(9).toString('hex');
    this.q.add.run(id, username, name, role, hashPassword(password), Date.now());
    return publicUser(this.q.byId.get(id));
  }

  /** Returns the user if the password is right. Always does the same amount of work. */
  verify(username, password) {
    const u = this.q.byName.get(String(username || '').trim().toLowerCase());
    const ok = verifyPassword(password || '', u ? u.pw_hash : DUMMY_HASH);
    return u && ok && !u.disabled ? publicUser(u) : null;
  }

  changePassword(userId, current, next, keepToken) {
    const u = this.q.byId.get(userId);
    if (!u || !verifyPassword(current || '', u.pw_hash)) throw userError('Your current password isn’t right.', 401);
    const bad = checkPassword(next); if (bad) throw userError(bad);
    this.q.setPw.run(hashPassword(next), userId);
    this.q.sesDelUserExcept.run(userId, sha256(keepToken || ''));
  }

  /** Starts a session; returns the raw token for the cookie. Only its hash is stored. */
  startSession(userId, agent) {
    const token = randomToken(32);
    this.q.sesAdd.run(sha256(token), userId, Date.now(), Date.now() + this.sessionMs, String(agent || '').slice(0, 200));
    return token;
  }
  sessionUser(token) {
    if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
    const h = sha256(token);
    const r = this.q.sesGet.get(h);
    if (!r || r.expires < Date.now() || r.disabled) return null;
    if (r.expires - Date.now() < this.sessionMs - 864e5) this.q.sesTouch.run(Date.now() + this.sessionMs, h); // rolling, at most daily
    return publicUser(r);
  }
  endSession(token) { if (token) this.q.sesDel.run(sha256(String(token))); }
  endOtherSessions(userId, keepToken) { this.q.sesDelUserExcept.run(userId, sha256(String(keepToken || ''))); }
  purge() { this.q.sesPurge.run(Date.now()); }

  /* ---- first-run setup code ---- */
  /** Makes a new one-time setup code (valid 7 days) if the workspace has no users yet. */
  issueSetupCode() {
    if (this.count() > 0) return null;
    const code = Array.from(crypto.randomBytes(10), b => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('').replace(/(.{5})(?=.)/g, '$1-');
    this.ws.setSetting('setup_code', { hash: sha256(normCode(code)), expires: Date.now() + 7 * 864e5 });
    return code;
  }
  checkSetupCode(code) {
    const s = this.ws.getSetting('setup_code');
    if (!s || s.expires < Date.now()) return false;
    const given = sha256(normCode(code));
    return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(s.hash));
  }
  clearSetupCode() { this.ws.deleteSetting('setup_code'); }
}

const normCode = c => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const publicUser = u => u && ({ id: u.id, username: u.username, displayName: u.display_name, role: u.role, disabled: !!u.disabled, created: u.created });
function userError(message, status = 400) { return Object.assign(new Error(message), { status, expose: true }); }

/* ---------- guessing limits ---------- */
class Limiter {
  constructor({ max, windowMs }) { this.max = max; this.windowMs = windowMs; this.hits = new Map(); }
  blocked(key) { const h = this.hits.get(key); return !!h && h.n >= this.max && Date.now() - h.t < this.windowMs; }
  fail(key) {
    const h = this.hits.get(key);
    if (!h || Date.now() - h.t > this.windowMs) this.hits.set(key, { n: 1, t: Date.now() }); else h.n++;
    if (this.hits.size > 10000) this.prune();
  }
  reset(key) { this.hits.delete(key); }
  prune() { const now = Date.now(); for (const [k, h] of this.hits) if (now - h.t > this.windowMs) this.hits.delete(k); }
}

/**
 * The visitor's address. X-Forwarded-For is only believed when TRUST_PROXY says how many proxies are in front:
 * with N proxies, the real client is the Nth address from the right.
 */
function clientIp(req, trustProxy) {
  const direct = req.socket.remoteAddress || '?';
  if (!trustProxy) return direct;
  const chain = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean);
  return chain.length >= trustProxy ? chain[chain.length - trustProxy] : direct;
}

module.exports = { ROLES, can, Accounts, Limiter, clientIp, hashPassword, verifyPassword, checkPassword, userError };
