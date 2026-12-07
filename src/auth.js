'use strict';
// Accounts, roles, sessions, setup codes and guessing limits. All of it lives in the workspace's own database.
const crypto = require('node:crypto');
const { sha256, randomToken, seal, open, toBuffer } = require('./crypto');
const { base32, totpMatch } = require('./totp');

const ROLES = ['viewer', 'member', 'admin', 'owner'];
const can = (role, need) => ROLES.indexOf(role) >= ROLES.indexOf(need) && ROLES.includes(role);
const USERNAME = /^[a-z0-9][a-z0-9._-]{1,39}$/;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/;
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
      all: db.prepare('SELECT id, username, display_name, role, disabled, created, email_enc, invited, totp_enc, (SELECT COUNT(*) FROM passkeys p WHERE p.user_id=users.id) AS passkeys FROM users ORDER BY created'),
      add: db.prepare('INSERT INTO users(id,username,display_name,role,pw_hash,created) VALUES(?,?,?,?,?,?)'),
      setPw: db.prepare('UPDATE users SET pw_hash=? WHERE id=?'),
      sesAdd: db.prepare('INSERT INTO sessions(token_hash,user_id,created,expires,agent) VALUES(?,?,?,?,?)'),
      sesGet: db.prepare('SELECT s.token_hash, s.expires, u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?'),
      sesTouch: db.prepare('UPDATE sessions SET expires=? WHERE token_hash=?'),
      sesDel: db.prepare('DELETE FROM sessions WHERE token_hash=?'),
      sesDelUserExcept: db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?'),
      sesPurge: db.prepare('DELETE FROM sessions WHERE expires<?'),
      sesDelUser: db.prepare('DELETE FROM sessions WHERE user_id=?'),
      setEmail: db.prepare('UPDATE users SET email_hash=?, email_enc=? WHERE id=?'),
      byEmail: db.prepare('SELECT * FROM users WHERE email_hash=?'),
      rsAdd: db.prepare('INSERT INTO resets(token_hash,user_id,expires) VALUES(?,?,?)'),
      rsGet: db.prepare('SELECT * FROM resets WHERE token_hash=?'),
      rsDelUser: db.prepare('DELETE FROM resets WHERE user_id=?'),
      rsPurge: db.prepare('DELETE FROM resets WHERE expires<?'),
      setRole: db.prepare('UPDATE users SET role=? WHERE id=?'),
      setDisabled: db.prepare('UPDATE users SET disabled=? WHERE id=?'),
      setName: db.prepare('UPDATE users SET display_name=? WHERE id=?'),
      setInvited: db.prepare('UPDATE users SET invited=? WHERE id=?'),
      activeOwners: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='owner' AND disabled=0"),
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

  /**
   * Adds someone without a password: they choose their own from a one-time link (returned, valid 7 days).
   * Nobody else ever sees or sets their password.
   */
  invite({ username, displayName, role }) {
    const u = this.create({ username, displayName, role, password: randomToken(24) + 'Aa1!' });
    this.q.setInvited.run(1, u.id);
    return { user: publicUser(this.q.byId.get(u.id)), token: this.issueReset(u.id, 7 * 864e5) };
  }

  /**
   * Changes someone's role, name or on/off switch. `actor` is the signed-in user making the change.
   * Admins manage everyone but owners; only owners touch owners. Nobody changes their own role or switches
   * themselves off, and there is always at least one active owner.
   */
  update(actor, id, { role, disabled, displayName } = {}) {
    const u = this.q.byId.get(String(id || ''));
    if (!u) throw userError('That person isn’t here.', 404);
    const self = u.id === actor.id;
    if ((u.role === 'owner' || role === 'owner') && actor.role !== 'owner') throw userError('Only an owner can change an owner.', 403);
    if (role !== undefined && role !== u.role) {
      if (!ROLES.includes(role)) throw userError('Unknown role.');
      if (self) throw userError('You can’t change your own role. Ask another owner or admin.', 409);
    }
    if (disabled !== undefined && !!disabled !== !!u.disabled && self) throw userError('You can’t switch yourself off.', 409);
    const losingOwner = u.role === 'owner' && !u.disabled && ((role !== undefined && role !== 'owner') || disabled === true);
    if (losingOwner && this.q.activeOwners.get().n <= 1) throw userError('There has to be at least one owner. Make someone else an owner first.', 409);
    if (displayName !== undefined) {
      const name = String(displayName).replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 60);
      if (!name) throw userError('Enter a name.');
      this.q.setName.run(name, u.id);
    }
    if (role !== undefined && role !== u.role) this.q.setRole.run(role, u.id);
    if (disabled !== undefined && !!disabled !== !!u.disabled) {
      this.q.setDisabled.run(disabled ? 1 : 0, u.id);
      if (disabled) { this.q.sesDelUser.run(u.id); this.q.rsDelUser.run(u.id); }
    }
    return publicUser(this.q.byId.get(u.id));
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
  purge() { this.q.sesPurge.run(Date.now()); this.q.rsPurge.run(Date.now()); }

  /* ---- email and password resets ---- */
  emailOf(u) {
    const row = typeof u === 'string' ? this.q.byId.get(u) : u;
    return row && row.email_enc ? open(this.ws.key, toBuffer(row.email_enc), `${this.ws.id}:email:${row.id}`).toString() : '';
  }
  setEmail(userId, email) {
    email = String(email || '').trim();
    if (email && (!EMAIL.test(email) || email.length > 200)) throw userError('Enter a valid email address, or leave it empty.');
    if (!email) return this.q.setEmail.run(null, null, userId);
    this.q.setEmail.run(sha256(email.toLowerCase()), seal(this.ws.key, email, `${this.ws.id}:email:${userId}`), userId);
  }
  /** Users who can get a reset email for "username or email": enabled, with an email on file. */
  resetTargets(who) {
    who = String(who || '').trim();
    if (!who) return [];
    const rows = who.includes('@') ? this.q.byEmail.all(sha256(who.toLowerCase())) : [this.q.byName.get(who.toLowerCase())].filter(Boolean);
    return rows.filter(u => !u.disabled && u.email_enc).map(u => ({ user: publicUser(u), email: this.emailOf(u) }));
  }
  /** A one-time reset token, valid for an hour unless given longer. Only its hash is stored. */
  issueReset(userId, ttlMs = 3600e3) {
    const token = randomToken(32);
    this.q.rsAdd.run(sha256(token), userId, Date.now() + ttlMs);
    return token;
  }
  /** Sets a new password from a reset token; signs the user out everywhere and voids their other reset links. */
  useReset(token, password) {
    const r = /^[a-f0-9]{64}$/.test(String(token || '')) ? this.q.rsGet.get(sha256(token)) : null;
    if (!r || r.expires < Date.now()) throw userError('This reset link has expired or was already used. Ask for a new one.', 400);
    const bad = checkPassword(password); if (bad) throw userError(bad);
    const target = this.q.byId.get(r.user_id);
    if (!target || target.disabled) throw userError('This reset link has expired or was already used. Ask for a new one.', 400);
    this.q.setPw.run(hashPassword(password), r.user_id);
    this.q.setInvited.run(0, r.user_id);
    this.q.rsDelUser.run(r.user_id);
    this.q.sesDelUser.run(r.user_id);
    return publicUser(this.q.byId.get(r.user_id));
  }

  /* ---- authenticator codes and recovery codes ---- */
  hasTotp(userId) { return !!this.q.byId.get(userId)?.totp_enc; }
  /** Starts setting up an authenticator app: a new secret, kept aside (15 minutes) until a code from it is entered. */
  startTotp(userId) {
    const u = this.q.byId.get(userId);
    const secret = crypto.randomBytes(20);
    this.ws.setSetting(`totp_pending:${userId}`, { secret: secret.toString('base64'), until: Date.now() + 15 * 60e3 });
    const key = base32(secret);
    const label = encodeURIComponent(`${this.ws.record?.name || 'Cabover'}:${u.username}`);
    return { key, uri: `otpauth://totp/${label}?secret=${key}&issuer=${encodeURIComponent(this.ws.record?.name || 'Cabover')}&algorithm=SHA1&digits=6&period=30` };
  }
  /** Finishes setup with a code from the app. Returns the recovery codes, shown once. */
  confirmTotp(userId, code) {
    const p = this.ws.getSetting(`totp_pending:${userId}`);
    if (!p || p.until < Date.now()) throw userError('That setup expired. Start again.', 400);
    const secret = Buffer.from(p.secret, 'base64');
    const step = totpMatch(secret, code);
    if (step == null) throw userError('That code isn’t right. Check the time on your phone and try the newest code.', 400);
    this.ws.db.prepare('UPDATE users SET totp_enc=?, totp_last=? WHERE id=?').run(seal(this.ws.key, secret, `${this.ws.id}:totp:${userId}`), step, userId);
    this.ws.deleteSetting(`totp_pending:${userId}`);
    return this.newRecoveryCodes(userId);
  }
  disableTotp(userId) { this.ws.db.prepare('UPDATE users SET totp_enc=NULL, totp_last=0, recovery_enc=NULL WHERE id=?').run(userId); }
  /** Ten single-use recovery codes, for when the phone is lost. Only their hashes are kept. */
  newRecoveryCodes(userId) {
    const codes = Array.from({ length: 10 }, () => base32(crypto.randomBytes(5)).toLowerCase().replace(/(.{4})(.{4})/, '$1-$2'));
    const hashes = codes.map(c => sha256(c.replace(/-/g, '')));
    this.ws.db.prepare('UPDATE users SET recovery_enc=? WHERE id=?').run(seal(this.ws.key, JSON.stringify(hashes), `${this.ws.id}:recovery:${userId}`), userId);
    return codes;
  }
  recoveryLeft(userId) {
    const u = this.q.byId.get(userId);
    return u?.recovery_enc ? JSON.parse(open(this.ws.key, toBuffer(u.recovery_enc), `${this.ws.id}:recovery:${userId}`).toString()).length : 0;
  }
  /** Checks the second step of signing in: a current authenticator code (each used once) or a recovery code. */
  checkSecondFactor(userId, code) {
    const u = this.q.byId.get(userId);
    if (!u?.totp_enc) return null;
    const c = String(code || '').trim().toLowerCase().replace(/[\s-]/g, '');
    if (/^\d{6}$/.test(c)) {
      const step = totpMatch(open(this.ws.key, toBuffer(u.totp_enc), `${this.ws.id}:totp:${userId}`), c);
      if (step == null || step <= u.totp_last) return null;
      this.ws.db.prepare('UPDATE users SET totp_last=? WHERE id=?').run(step, userId);
      return 'code';
    }
    if (!u.recovery_enc || !/^[a-z2-7]{8}$/.test(c)) return null;
    const hashes = JSON.parse(open(this.ws.key, toBuffer(u.recovery_enc), `${this.ws.id}:recovery:${userId}`).toString());
    const i = hashes.indexOf(sha256(c));
    if (i < 0) return null;
    hashes.splice(i, 1);
    this.ws.db.prepare('UPDATE users SET recovery_enc=? WHERE id=?').run(seal(this.ws.key, JSON.stringify(hashes), `${this.ws.id}:recovery:${userId}`), userId);
    return 'recovery';
  }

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
const publicUser = u => u && ({ id: u.id, username: u.username, displayName: u.display_name, role: u.role, disabled: !!u.disabled, created: u.created, hasEmail: !!u.email_enc, invited: !!u.invited, twoFactor: !!u.totp_enc, passkeys: u.passkeys ?? undefined });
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
