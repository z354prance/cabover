'use strict';
// Draws the demo's receipt pictures: thermal-printer style text on a strip of paper, as a grayscale PNG.
// No image libraries: a small bitmap font (printable ASCII, 13 × 25 px, made from DejaVu Sans Mono Bold,
// whose license allows this) and a plain PNG writer on top of node:zlib. Only the live demo uses it.
const zlib = require('node:zlib');

const GW = 13, GH = 25, FIRST = 32, COUNT = 95;
const FONT = zlib.inflateSync(Buffer.from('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', 'base64'));

const CRC = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc32 = buf => { let c = -1; for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
function chunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'ascii');
  const tail = Buffer.alloc(4); tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, tail]);
}
/** Grayscale pixels (one byte each, rows top to bottom) to a PNG file. */
function png(w, h, px) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w + 1)] = 0; px.copy(raw, y * (w + 1) + 1, y * w, y * w + w); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

const COLS = 34, PAD = 26, EDGE = 22, LINE = 30;
/**
 * A receipt picture. `lines` are strings (left-aligned, cut to the paper's 34 characters), '' for a gap,
 * '-' for a dashed rule, or { text, align: 'center' | 'right' | 'split', big } where split puts
 * text[0] left and text[1] right. Big lines are twice the size. `seed` varies the paper's shading a little.
 */
function receiptPng(lines, seed = 1) {
  const rows = lines.map(l => (typeof l === 'string' ? { text: l } : l));
  const paperW = COLS * GW + PAD * 2, W = paperW + EDGE * 2;
  const paperH = PAD * 2 + rows.reduce((a, r) => a + (r.big ? LINE * 2 : LINE), 0), H = paperH + EDGE * 2;
  const px = Buffer.alloc(W * H, 205);
  let s = seed >>> 0; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  // The backdrop (a dashboard or clipboard) and the paper with a torn top and bottom edge.
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px[y * W + x] = 196 + ((x * 7 + y * 13) % 9);
  const tear = Array.from({ length: paperW }, (_, i) => 3 + Math.round(3 * Math.sin(i * 0.9 + seed) + 2 * rnd()));
  for (let y = 0; y < paperH; y++) for (let x = 0; x < paperW; x++) {
    if (y < tear[x] || y > paperH - tear[paperW - 1 - x]) continue;
    px[(y + EDGE) * W + x + EDGE] = 247 - Math.round((x / paperW) * 6) - (rnd() < 0.02 ? 6 : 0);
  }
  const put = (ch, x0, y0, k) => {
    const c = ch.charCodeAt(0) - FIRST;
    if (c < 0 || c >= COUNT) return;
    const g = c * GW * GH;
    for (let y = 0; y < GH * k; y++) for (let x = 0; x < GW * k; x++) {
      const a = FONT[g + Math.floor(y / k) * GW + Math.floor(x / k)];
      if (!a) continue;
      const i = (y0 + y) * W + x0 + x, ink = 34;
      px[i] = Math.round(px[i] - (px[i] - ink) * (a / 255) * 0.92);
    }
  };
  let y = EDGE + PAD;
  for (const r of rows) {
    const k = r.big ? 2 : 1, cols = Math.floor(COLS / k);
    let text = r.text;
    if (text === '-') text = '- '.repeat(COLS / 2).trimEnd();
    if (r.align === 'split') { const [a, b] = text; text = a + ' '.repeat(Math.max(1, cols - a.length - b.length)) + b; }
    text = String(text).toUpperCase().slice(0, cols);
    const start = r.align === 'center' ? Math.floor((cols - text.length) / 2) : r.align === 'right' ? cols - text.length : 0;
    for (let i = 0; i < text.length; i++) put(text[i], EDGE + PAD + (start + i) * GW * k, y, k);
    y += LINE * k;
  }
  return png(W, H, px);
}

module.exports = { receiptPng };
