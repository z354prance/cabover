'use strict';
// Authenticator-app codes (TOTP, RFC 6238: SHA-1, 30-second steps, 6 digits), for customers and admin operators.
const crypto = require('node:crypto');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = 0, val = 0, out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function totpAt(secret, counter) {
  const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', secret).update(b).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0');
}
/** The time step a code belongs to (allowing one step of clock drift), or null. */
function totpMatch(secret, code, now = Date.now()) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) return null;
  const c = Math.floor(now / 30e3);
  for (const k of [c, c - 1, c + 1]) if (crypto.timingSafeEqual(Buffer.from(totpAt(secret, k)), Buffer.from(code))) return k;
  return null;
}

module.exports = { B32, base32, totpAt, totpMatch };
