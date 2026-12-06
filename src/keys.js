'use strict';
// The master key locks every workspace's data key. Losing it means losing the data.
const fs = require('node:fs');
const path = require('node:path');
const { KEY_BYTES, newKey } = require('./crypto');

function loadMasterKey(config, log = console.log) {
  if (config.masterKey) {
    const k = Buffer.from(config.masterKey, 'base64');
    if (k.length !== KEY_BYTES) throw new Error('MASTER_KEY must be 32 bytes, base64-encoded');
    return k;
  }
  const file = config.masterKeyFile;
  if (fs.existsSync(file)) {
    const k = Buffer.from(fs.readFileSync(file, 'utf8').trim(), 'base64');
    if (k.length !== KEY_BYTES) throw new Error(`${file} does not hold a valid master key`);
    return k;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const k = newKey();
  fs.writeFileSync(file, k.toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
  log(`Created a new master key at ${file}. Back it up: without it, your data can't be read.`);
  return k;
}

module.exports = { loadMasterKey };
