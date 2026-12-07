'use strict';
// Just enough ZIP for Cabover's downloads: writing (stored or deflated, streamed entry by entry) and reading.
// No ZIP64, so a single archive stays under 4 GB.
const zlib = require('node:zlib');

const LIMIT = 0xffffffff;
function dosTime(d) {
  return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
}

/** Writes a zip to `write(buffer)`. add() each file, then finish(). Directories are implied by the paths. */
function zipWriter(write) {
  const central = [];
  let offset = 0;
  const now = dosTime(new Date());
  const out = b => { write(b); offset += b.length; };
  return {
    /** `mode` is 0o644 or 0o755 (for scripts); `compress` false for things already compressed (photos). */
    add(name, data, { compress = true, mode = 0o644 } = {}) {
      data = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
      const nameBuf = Buffer.from(name.replace(/\\/g, '/'), 'utf8');
      const crc = zlib.crc32(data);
      const body = compress ? zlib.deflateRawSync(data, { level: 6 }) : data;
      const method = compress && body.length < data.length ? 8 : 0;
      const stored = method ? body : data;
      if (offset + stored.length > LIMIT) throw new Error('The download is too big for one zip file.');
      const local = Buffer.alloc(30);
      local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(method, 8);
      local.writeUInt16LE(now.time, 10); local.writeUInt16LE(now.date, 12); local.writeUInt32LE(crc, 14);
      local.writeUInt32LE(stored.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBuf.length, 26);
      central.push({ nameBuf, crc, method, csize: stored.length, size: data.length, offset, mode });
      out(local); out(nameBuf); out(stored);
    },
    finish() {
      const start = offset;
      for (const e of central) {
        const c = Buffer.alloc(46);
        c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(0x0314, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8);
        c.writeUInt16LE(e.method, 10); c.writeUInt16LE(now.time, 12); c.writeUInt16LE(now.date, 14); c.writeUInt32LE(e.crc, 16);
        c.writeUInt32LE(e.csize, 20); c.writeUInt32LE(e.size, 24); c.writeUInt16LE(e.nameBuf.length, 28);
        c.writeUInt32LE(((0o100000 | e.mode) << 16) >>> 0, 38); c.writeUInt32LE(e.offset, 42);
        out(c); out(e.nameBuf);
      }
      const end = Buffer.alloc(22);
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length, 8); end.writeUInt16LE(central.length, 10);
      end.writeUInt32LE(offset - start, 12); end.writeUInt32LE(start, 16);
      out(end);
    },
  };
}

/** Reads a zip held in memory. Returns [{ name, data() }]. Throws on anything malformed. */
function readZip(buf, { maxEntries = 200000, maxTotal = 2 * 1024 ** 3 } = {}) {
  const bad = () => Object.assign(new Error('That file isn’t a zip file, or it’s damaged.'), { status: 400, expose: true });
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw bad();
  const count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
  if (count > maxEntries || cdOff > buf.length) throw bad();
  const entries = [];
  let at = cdOff, total = 0;
  for (let n = 0; n < count; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50) throw bad();
    const method = buf.readUInt16LE(at + 10), crc = buf.readUInt32LE(at + 16), csize = buf.readUInt32LE(at + 20), size = buf.readUInt32LE(at + 24);
    const nl = buf.readUInt16LE(at + 28), xl = buf.readUInt16LE(at + 30), cl = buf.readUInt16LE(at + 32), loc = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nl).toString('utf8');
    at += 46 + nl + xl + cl;
    if (name.endsWith('/')) continue;
    if (loc + 30 > buf.length || buf.readUInt32LE(loc) !== 0x04034b50) throw bad();
    const start = loc + 30 + buf.readUInt16LE(loc + 26) + buf.readUInt16LE(loc + 28);
    if (start + csize > buf.length || (method !== 0 && method !== 8)) throw bad();
    total += size; if (total > maxTotal) throw Object.assign(new Error('That zip file is too big.'), { status: 413, expose: true });
    entries.push({
      name, size,
      data() {
        const raw = buf.subarray(start, start + csize);
        let d;
        try { d = method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: size + 1 }) : raw; } catch { throw bad(); }
        if (d.length !== size || zlib.crc32(d) !== crc) throw bad();
        return d;
      },
    });
  }
  return entries;
}

module.exports = { zipWriter, readZip };
