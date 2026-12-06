'use strict';
// AES-256-GCM envelope encryption. Every sealed value is: version (1 byte) | iv (12) | tag (16) | ciphertext.
const crypto = require('node:crypto');

const KEY_BYTES = 32;
const VERSION = 1;
const HEADER = 1 + 12 + 16;

const newKey = () => crypto.randomBytes(KEY_BYTES);

function checkKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) throw new Error('encryption key must be 32 bytes');
}

/** Encrypt `plaintext` (Buffer or string). `aad` binds the result to where it is stored. */
function seal(key, plaintext, aad = '') {
  checkKey(key);
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(Buffer.from(String(aad)));
  const ct = Buffer.concat([c.update(Buffer.isBuffer(plaintext) ? plaintext : Buffer.from(String(plaintext))), c.final()]);
  return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), ct]);
}

/** Decrypt a value made by seal(). Throws if the key, the aad or the bytes are wrong. */
function open(key, sealed, aad = '') {
  checkKey(key);
  const b = toBuffer(sealed);
  if (b.length < HEADER || b[0] !== VERSION) throw new Error('not a sealed value');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(1, 13));
  d.setAuthTag(b.subarray(13, HEADER));
  d.setAAD(Buffer.from(String(aad)));
  return Buffer.concat([d.update(b.subarray(HEADER)), d.final()]);
}

const sealJSON = (key, value, aad) => seal(key, JSON.stringify(value), aad);
const openJSON = (key, sealed, aad) => JSON.parse(open(key, sealed, aad).toString('utf8'));

/** Lock a data key with a key-encryption key. `label` ties it to its owner (e.g. the workspace id). */
const wrapKey = (kek, key, label) => { checkKey(key); return seal(kek, key, 'key:' + label); };
const unwrapKey = (kek, wrapped, label) => open(kek, wrapped, 'key:' + label);

/** Derive a key from a passphrase (used for export packages). */
function passphraseKey(passphrase, salt) {
  return crypto.scryptSync(String(passphrase).normalize('NFKC'), salt, KEY_BYTES, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
}

const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');

/** node:sqlite returns BLOBs as Uint8Array; make them Buffers without copying. */
function toBuffer(v) {
  if (Buffer.isBuffer(v)) return v;
  if (v instanceof Uint8Array) return Buffer.from(v.buffer, v.byteOffset, v.byteLength);
  throw new Error('expected bytes');
}

module.exports = { KEY_BYTES, newKey, seal, open, sealJSON, openJSON, wrapKey, unwrapKey, passphraseKey, sha256, randomToken, toBuffer };
