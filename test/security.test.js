'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { start } = require('./helpers');
const { totpAt } = require('../src/totp');
const { main: cli } = require('../src/cli');

const OWNER = { username: 'jerry', password: 'long enough password', displayName: 'Jerry' };
const b32decode = s => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = 0, v = 0; const out = []; for (const ch of s) { v = (v << 5) | A.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
const codeNow = (key, offset = 0) => totpAt(b32decode(key), Math.floor(Date.now() / 30e3) + offset);

test('authenticator codes: set up, sign in with a code once, recovery codes, turning off', async t => {
  const s = await start({ CABOVER_NO_SCHEDULE: '1' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  const st = await web.post('/api/security/totp/start', {});
  assert.match(st.json.uri, /^otpauth:\/\/totp\/.*secret=[A-Z2-7]+/);
  assert.equal((await web.post('/api/security/totp/confirm', { code: '000000' })).status, 400);
  const conf = await web.post('/api/security/totp/confirm', { code: codeNow(st.json.key) });
  assert.equal(conf.status, 200, conf.text);
  assert.equal(conf.json.codes.length, 10);
  assert.equal((await web.get('/api/security')).json.twoFactor, true);

  // Password alone isn't enough now.
  const c = s.client();
  let r = await c.post('/api/login', { username: 'jerry', password: OWNER.password });
  assert.equal(r.json.needCode, true); assert.equal(r.json.user, undefined);
  assert.equal(r.headers['set-cookie'], undefined, 'no session yet');
  const ticket = r.json.ticket;
  assert.equal((await c.post('/api/login/code', { ticket, code: '123456' })).status, 401);
  // The code used at setup can't be used again (replay); the next step's can.
  r = await c.post('/api/login/code', { ticket, code: codeNow(st.json.key, 1) });
  assert.equal(r.status, 200, r.text);
  assert.ok((await c.get('/api/session')).json.user);
  assert.equal((await c.post('/api/login/code', { ticket, code: codeNow(st.json.key, 1) })).status, 401, 'tickets are single-use');

  // A recovery code works once.
  const c2 = s.client();
  const t2 = (await c2.post('/api/login', { username: 'jerry', password: OWNER.password })).json.ticket;
  r = await c2.post('/api/login/code', { ticket: t2, code: conf.json.codes[0].toUpperCase() });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.recoveryLeft, 9);
  const c3 = s.client();
  const t3 = (await c3.post('/api/login', { username: 'jerry', password: OWNER.password })).json.ticket;
  assert.equal((await c3.post('/api/login/code', { ticket: t3, code: conf.json.codes[0] })).status, 401);

  // Five wrong codes and the ticket is gone.
  for (let i = 0; i < 5; i++) await c3.post('/api/login/code', { ticket: t3, code: '000000' });
  const gone = await c3.post('/api/login/code', { ticket: t3, code: codeNow(st.json.key) });
  assert.ok([401, 429].includes(gone.status) && gone.json.restart, 'even the right code needs the password again');

  // New recovery codes and turning off need the password.
  assert.equal((await web.post('/api/security/recovery', { password: 'nope nope nope' })).status, 401);
  assert.equal((await web.post('/api/security/recovery', { password: OWNER.password })).json.codes.length, 10);
  // An admin can turn codes off for someone else; the CLI can too.
  await web.post('/api/users', { username: 'dana', displayName: 'Dana', role: 'admin', password: 'dana has a password' });
  const dana = s.client(); await dana.post('/api/login', { username: 'dana', password: 'dana has a password' });
  const jerryId = (await web.get('/api/users')).json.users.find(u => u.username === 'jerry').id;
  assert.equal((await dana.raw(`/api/users/${jerryId}`, { method: 'PATCH', body: Buffer.from('{"twoFactorOff":true}'), headers: { 'Content-Type': 'application/json' } })).status, 403, 'not an owner’s');
  assert.equal(cli(['codes-off', 'default', 'jerry'], { DATA_DIR: s.dataDir }, () => {}), 0);
  assert.equal((await web.get('/api/security')).json.twoFactor, false);
  r = await s.client().post('/api/login', { username: 'jerry', password: OWNER.password });
  assert.ok(r.json.user, 'password alone again');
});

test('passkeys: add, sign in without a password, wrong site and replays refused, remove', async t => {
  const s = await start({ CABOVER_NO_SCHEDULE: '1' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  const origin = `http://127.0.0.1:${s.port}`, rpId = '127.0.0.1';
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const b64u = b => Buffer.from(b).toString('base64url');
  const authData = (rp, count, flags = 0x05) => { const b = Buffer.alloc(37); crypto.createHash('sha256').update(rp).digest().copy(b); b[32] = flags; b.writeUInt32BE(count, 33); return b; };
  const cdj = (type, challenge, o = origin) => Buffer.from(JSON.stringify({ type, challenge, origin: o }));

  const opt = (await web.post('/api/passkeys/register-options', {}, { Host: `127.0.0.1:${s.port}` })).json;
  assert.equal(opt.rp.id, rpId);
  const credId = b64u(crypto.randomBytes(32));
  let r = await web.post('/api/passkeys/register', { id: credId, name: 'Test phone', clientDataJSON: b64u(cdj('webauthn.create', opt.challenge)), authenticatorData: b64u(authData(rpId, 0)), publicKey: b64u(publicKey.export({ type: 'spki', format: 'der' })), alg: -7 });
  assert.equal(r.status, 200, r.text);
  assert.equal((await web.get('/api/security')).json.passkeys[0].name, 'Test phone');

  const signIn = async ({ count = 1, rp = rpId, o = origin, key = privateKey, reuse } = {}) => {
    const lo = reuse || (await s.client().post('/api/passkeys/login-options', {})).json;
    const cd = cdj('webauthn.get', lo.challenge, o), ad = authData(rp, count);
    const sig = crypto.sign('sha256', Buffer.concat([ad, crypto.createHash('sha256').update(cd).digest()]), key);
    const c = s.client();
    const res = await c.post('/api/passkeys/login', { id: credId, clientDataJSON: b64u(cd), authenticatorData: b64u(ad), signature: b64u(sig), userHandle: null });
    return { res, c, lo };
  };
  const ok = await signIn({ count: 1 });
  assert.equal(ok.res.status, 200, ok.res.text);
  assert.equal((await ok.c.get('/api/session')).json.user.username, 'jerry');
  assert.equal((await signIn({ reuse: ok.lo, count: 2 })).res.status, 400, 'a challenge works once');
  assert.equal((await signIn({ count: 3, o: 'https://evil.test' })).res.status, 400, 'other origins refused');
  assert.equal((await signIn({ count: 4, rp: 'evil.test' })).res.status, 400, 'other sites refused');
  assert.equal((await signIn({ count: 5, key: crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey })).res.status, 401, 'wrong key refused');
  assert.equal((await signIn({ count: 1 })).res.status, 401, 'counter going backwards refused');
  assert.equal((await web.del(`/api/passkeys/${credId}`)).status, 200);
  assert.equal((await signIn({ count: 9 })).res.status, 401);
});
