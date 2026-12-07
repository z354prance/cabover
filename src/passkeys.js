'use strict';
// Passkeys (WebAuthn): sign in with the phone's or computer's fingerprint, face or PIN instead of a password.
// The browser gives us the public key directly (getPublicKey(), SPKI), so no attestation or CBOR parsing is needed:
// we check the signed challenge, the site, that the person was verified, and the signature counter.
const crypto = require('node:crypto');

const b64u = buf => Buffer.from(buf).toString('base64url');
const fromB64u = s => Buffer.from(String(s || ''), 'base64url');
const CHALLENGE_MS = 5 * 60e3;

function createPasskeys() {
  const challenges = new Map(); // challenge -> { kind, wsId, userId?, until }
  const prune = () => { const now = Date.now(); for (const [k, v] of challenges) if (v.until < now) challenges.delete(k); };
  const take = (challenge, kind, wsId) => {
    const c = challenges.get(challenge);
    challenges.delete(challenge);
    if (!c || c.kind !== kind || c.wsId !== wsId || c.until < Date.now()) throw err('That passkey request expired. Try again.');
    return c;
  };
  const err = (m, status = 400) => Object.assign(new Error(m), { status, expose: true });

  /** Checks the browser's clientDataJSON: right ceremony, our challenge, our origin. Returns the challenge. */
  function clientData(json, type, origin) {
    let cd;
    try { cd = JSON.parse(fromB64u(json).toString('utf8')); } catch { throw err('That passkey response couldn’t be read.'); }
    if (cd.type !== type) throw err('That passkey response is for something else.');
    if (cd.origin !== origin) throw err('That passkey belongs to another address.');
    return cd.challenge;
  }
  /** authenticatorData: right site (rpIdHash), the person was present and verified (flags), signature counter. */
  function authData(buf, rpId) {
    if (buf.length < 37) throw err('That passkey response is too short.');
    if (!buf.subarray(0, 32).equals(crypto.createHash('sha256').update(rpId).digest())) throw err('That passkey belongs to another site.');
    const flags = buf[32];
    if (!(flags & 0x01) || !(flags & 0x04)) throw err('The passkey didn’t confirm it was you (fingerprint, face or PIN).');
    return { signCount: buf.readUInt32BE(33) };
  }

  return {
    /** Options for adding a passkey to a signed-in user. */
    registerOptions(ws, user, rp) {
      prune();
      const challenge = b64u(crypto.randomBytes(32));
      challenges.set(challenge, { kind: 'create', wsId: ws.id, userId: user.id, until: Date.now() + CHALLENGE_MS });
      const existing = ws.db.prepare('SELECT id FROM passkeys WHERE user_id=?').all(user.id);
      return {
        challenge, rp: { id: rp.id, name: rp.name },
        user: { id: b64u(Buffer.from(user.id)), name: user.username, displayName: user.displayName || user.username },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', requireResidentKey: true, userVerification: 'required' },
        excludeCredentials: existing.map(c => ({ type: 'public-key', id: c.id })),
        timeout: CHALLENGE_MS, attestation: 'none',
      };
    },
    /** Saves a new passkey after checking what the browser sent back. */
    register(ws, user, rp, origin, b) {
      const challenge = clientData(b.clientDataJSON, 'webauthn.create', origin);
      const c = take(challenge, 'create', ws.id);
      if (c.userId !== user.id) throw err('That passkey request was for someone else.');
      const { signCount } = authData(fromB64u(b.authenticatorData), rp.id);
      const alg = Number(b.alg);
      if (alg !== -7 && alg !== -257) throw err('This passkey uses a kind of key Cabover doesn’t support.');
      const spki = fromB64u(b.publicKey);
      try { crypto.createPublicKey({ key: spki, format: 'der', type: 'spki' }); } catch { throw err('That passkey’s key couldn’t be read.'); }
      const id = String(b.id || '');
      if (!/^[A-Za-z0-9_-]{16,1400}$/.test(id)) throw err('That passkey’s id couldn’t be read.');
      if (ws.db.prepare('SELECT 1 FROM passkeys WHERE id=?').get(id)) throw err('That passkey is already added.', 409);
      const name = String(b.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 40) || 'Passkey';
      ws.db.prepare('INSERT INTO passkeys(id,user_id,pubkey,alg,sign_count,name,created) VALUES(?,?,?,?,?,?,?)').run(id, user.id, spki, alg, signCount, name, Date.now());
      return { id, name };
    },
    /** Options for signing in with any passkey saved for this workspace (the browser offers the matching ones). */
    loginOptions(ws, rp) {
      prune();
      const challenge = b64u(crypto.randomBytes(32));
      challenges.set(challenge, { kind: 'get', wsId: ws.id, until: Date.now() + CHALLENGE_MS });
      return { challenge, rpId: rp.id, userVerification: 'required', timeout: CHALLENGE_MS, allowCredentials: [] };
    },
    /** Checks a sign-in. Returns the user id, or throws. */
    login(ws, rp, origin, b) {
      const challenge = clientData(b.clientDataJSON, 'webauthn.get', origin);
      take(challenge, 'get', ws.id);
      const cred = ws.db.prepare('SELECT * FROM passkeys WHERE id=?').get(String(b.id || ''));
      if (!cred) throw err('That passkey isn’t set up for this account. Sign in with your password, then add it in Settings.', 401);
      const ad = fromB64u(b.authenticatorData);
      const { signCount } = authData(ad, rp.id);
      const signed = Buffer.concat([ad, crypto.createHash('sha256').update(fromB64u(b.clientDataJSON)).digest()]);
      const key = crypto.createPublicKey({ key: Buffer.from(cred.pubkey), format: 'der', type: 'spki' });
      const ok = cred.alg === -257
        ? crypto.verify('sha256', signed, { key, padding: crypto.constants.RSA_PKCS1_PADDING }, fromB64u(b.signature))
        : crypto.verify('sha256', signed, key, fromB64u(b.signature));
      if (!ok) throw err('That passkey’s signature didn’t check out.', 401);
      // A counter that goes backwards means a copied key; most phones always send 0, which is fine.
      if (signCount && cred.sign_count && signCount <= cred.sign_count) throw err('That passkey may have been copied. Remove it and add it again.', 401);
      if (b.userHandle && fromB64u(b.userHandle).toString() !== cred.user_id) throw err('That passkey belongs to someone else.', 401);
      ws.db.prepare('UPDATE passkeys SET sign_count=?, last_used=? WHERE id=?').run(signCount, Date.now(), cred.id);
      return cred.user_id;
    },
    list: (ws, userId) => ws.db.prepare('SELECT id, name, created, last_used FROM passkeys WHERE user_id=? ORDER BY created').all(userId),
    remove: (ws, userId, id) => ws.db.prepare('DELETE FROM passkeys WHERE id=? AND user_id=?').run(String(id), userId).changes > 0,
  };
}

module.exports = { createPasskeys, b64u, fromB64u };
