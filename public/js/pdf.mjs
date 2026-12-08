// A small PDF writer for Cabover's reports: US Letter pages, Helvetica text, lines, boxes, JPEG images, and tables
// that continue across pages. No dependencies; runs in the browser (and in Node for tests).

// Helvetica and Helvetica-Bold widths for characters 32–126, from the standard font metrics (per 1000 em).
const W = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const WB = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];
// Characters outside ASCII that WinAnsiEncoding can print: [code, width, bold width].
const EXTRA = {
  '—': [0x97, 1000, 1000], '–': [0x96, 556, 556], '’': [0x92, 222, 278], '‘': [0x91, 222, 278],
  '“': [0x93, 333, 500], '”': [0x94, 333, 500], '•': [0x95, 350, 350], '…': [0x85, 1000, 1000],
  '·': [0xB7, 278, 278], '×': [0xD7, 584, 584], '−': [0x2D, 333, 333], ' ': [0x20, 278, 278], '¢': [0xA2, 556, 556],
};
const REPLACE = { '→': '->', '←': '<-', '≤': '<=', '≥': '>=' };

/** Turns text into WinAnsi bytes (as a latin1 string) plus its width in 1/1000 em. */
function encode(str, bold) {
  let out = '', w = 0;
  for (let ch of String(str ?? '')) {
    if (REPLACE[ch]) { const r = encode(REPLACE[ch], bold); out += r.s; w += r.w; continue; }
    const c = ch.codePointAt(0);
    if (c >= 32 && c <= 126) { out += ch; w += (bold ? WB : W)[c - 32]; }
    else if (EXTRA[ch]) { out += String.fromCharCode(EXTRA[ch][0]); w += EXTRA[ch][bold ? 2 : 1]; }
    else if (c >= 0xA0 && c <= 0xFF) { out += ch; w += bold ? 611 : 556; }
    else if (c === 9 || c === 10) { out += ' '; w += 278; }
    else { out += '?'; w += bold ? 611 : 556; }
  }
  return { s: out, w };
}
export const textWidth = (str, size, bold = false) => encode(str, bold).w * size / 1000;
const esc = s => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const f = n => (Math.round(n * 100) / 100).toString();
const rgb = c => c.map(v => f(v / 255)).join(' ');

export const PAGE = { w: 612, h: 792, margin: 42 };

export class PDF {
  constructor({ title = 'Report', author = 'Cabover' } = {}) {
    this.title = title; this.author = author; this.pages = []; this.images = []; this.page = null;
  }
  addPage() { this.page = { ops: [] }; this.pages.push(this.page); return this.page; }
  op(s) { this.page.ops.push(s); }

  /** Text with its top-left at (x, y) measured from the page's top-left. align: left | right | center. */
  text(x, y, str, { size = 10, bold = false, color = [30, 22, 16], align = 'left', maxWidth } = {}) {
    let t = String(str ?? '');
    if (maxWidth && textWidth(t, size, bold) > maxWidth) {
      while (t.length > 1 && textWidth(t + '…', size, bold) > maxWidth) t = t.slice(0, -1);
      t = t.trimEnd() + '…';
    }
    const e = encode(t, bold), w = e.w * size / 1000;
    const tx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.op(`BT ${rgb(color)} rg /${bold ? 'F2' : 'F1'} ${f(size)} Tf ${f(tx)} ${f(PAGE.h - y - size * 0.8)} Td (${esc(e.s)}) Tj ET`);
    return w;
  }
  rect(x, y, w, h, { fill, stroke, width = 0.75 } = {}) {
    const parts = [];
    if (fill) parts.push(`${rgb(fill)} rg`);
    if (stroke) parts.push(`${rgb(stroke)} RG ${f(width)} w`);
    parts.push(`${f(x)} ${f(PAGE.h - y - h)} ${f(w)} ${f(h)} re ${fill && stroke ? 'B' : fill ? 'f' : 'S'}`);
    this.op(parts.join(' '));
  }
  line(x1, y1, x2, y2, { color = [200, 190, 175], width = 0.75 } = {}) {
    this.op(`${rgb(color)} RG ${f(width)} w ${f(x1)} ${f(PAGE.h - y1)} m ${f(x2)} ${f(PAGE.h - y2)} l S`);
  }
  /** A JPEG (bytes) drawn into the box at (x, y, w, h). */
  image(jpeg, pxW, pxH, x, y, w, h) {
    const name = `Im${this.images.length + 1}`;
    this.images.push({ name, jpeg, pxW, pxH });
    this.op(`q ${f(w)} 0 0 ${f(h)} ${f(x)} ${f(PAGE.h - y - h)} cm /${name} Do Q`);
  }

  /** Builds the file. `footer(i, n)` may draw on each page last (e.g. page numbers). */
  finish(footer) {
    if (footer) this.pages.forEach((p, i) => { this.page = p; footer(i + 1, this.pages.length); });
    const chunks = [], offsets = [];
    let size = 0;
    const push = c => { chunks.push(c); size += typeof c === 'string' ? c.length : c.length; };
    const obj = (n, body) => { offsets[n] = size; push(`${n} 0 obj\n`); for (const b of [].concat(body)) push(b); push('\nendobj\n'); };
    push('%PDF-1.4\n%âãÏÓ\n');
    const nImg = this.images.length, firstImg = 5, firstPage = firstImg + nImg;
    const pageIds = this.pages.map((_, i) => firstPage + i * 2);
    obj(1, `<< /Type /Catalog /Pages 2 0 R >>`);
    obj(2, `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${this.pages.length} >>`);
    obj(3, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`);
    obj(4, `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`);
    this.images.forEach((im, i) => obj(firstImg + i, [`<< /Type /XObject /Subtype /Image /Width ${im.pxW} /Height ${im.pxH} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.jpeg.length} >>\nstream\n`, im.jpeg, '\nendstream']));
    const xobjects = nImg ? `/XObject << ${this.images.map((im, i) => `/${im.name} ${firstImg + i} 0 R`).join(' ')} >>` : '';
    this.pages.forEach((p, i) => {
      const content = p.ops.join('\n');
      obj(pageIds[i], `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> ${xobjects} >> /Contents ${pageIds[i] + 1} 0 R >>`);
      obj(pageIds[i] + 1, [`<< /Length ${content.length} >>\nstream\n`, content, '\nendstream']);
    });
    const infoId = firstPage + this.pages.length * 2;
    const date = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
    obj(infoId, `<< /Title (${esc(encode(this.title).s)}) /Author (${esc(encode(this.author).s)}) /Producer (Cabover) /CreationDate (D:${date}Z) >>`);
    const xref = size, count = infoId + 1;
    let x = `xref\n0 ${count}\n0000000000 65535 f \n`;
    for (let n = 1; n < count; n++) x += `${String(offsets[n]).padStart(10, '0')} 00000 n \n`;
    push(x + `trailer\n<< /Size ${count} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
    const out = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) {
      if (typeof c === 'string') { for (let i = 0; i < c.length; i++) out[at++] = c.charCodeAt(i) & 0xff; }
      else { out.set(c, at); at += c.length; }
    }
    return out;
  }
}

/** Splits text into lines no wider than maxWidth. */
export function wrap(str, size, maxWidth, bold = false) {
  const lines = [];
  for (const para of String(str ?? '').split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? line + ' ' + word : word;
      if (textWidth(next, size, bold) <= maxWidth || !line) line = next; else { lines.push(line); line = word; }
    }
    lines.push(line);
  }
  return lines;
}

/* ---------------- report layout ---------------- */
const INK = [43, 26, 16], MUTED = [107, 84, 68], LINE = [226, 214, 194], ZEBRA = [250, 245, 236], HEAD = [241, 230, 210];
const STRIPES = [[224, 96, 31], [242, 165, 26], [168, 54, 28]];

/**
 * Lays out a report spec as a PDF:
 * { title, period, business: {name, ids, address}, generated, sections: [
 *     {h, note, kv: [[label, value, 'tot'?]]} | {h, note, cols: [{label, align, w}], rows: [[...]], totals: [...]} | {h, note, text} ],
 *   images: [{caption, jpeg, pxW, pxH} | {caption, missing: 'why'}],
 *   brand: {logo: {jpeg, pxW, pxH}, accent: [r, g, b], band: stripes|bar|line|none, logoAt: left|right|none, footer} (optional) }
 */
export function renderReport(spec) {
  const pdf = new PDF({ title: `${spec.title} · ${spec.period}`, author: spec.business?.name || 'Cabover' });
  const M = PAGE.margin, CW = PAGE.w - 2 * M, BOTTOM = PAGE.h - 46;
  let y;
  const newPage = first => {
    pdf.addPage();
    if (first) {
      y = M;
      // The business's choices (Settings → Reports): colour, the band under the title, where the logo sits.
      const B = spec.brand || {}, accent = B.accent, place = B.logoAt || 'left';
      const logo = place === 'none' ? null : B.logo;
      let tx = M, tw = CW;
      if (logo) {
        const lh = 46, lw = Math.min(140, (logo.pxW / logo.pxH) * lh), lh2 = lw / (logo.pxW / logo.pxH);
        if (place === 'right') { pdf.image(logo.jpeg, logo.pxW, logo.pxH, M + CW - lw, y - 12, lw, lh2); tw = CW - lw - 12; }
        else { pdf.image(logo.jpeg, logo.pxW, logo.pxH, M, y - 12, lw, lh2); tx = M + lw + 12; tw = CW - lw - 12; }
      }
      pdf.text(tx, y, spec.business?.name || '', { size: 15, bold: true, color: INK, maxWidth: tw });
      y += 19;
      const sub = [spec.business?.ids, spec.business?.address].filter(Boolean).join(' · ');
      if (sub) { pdf.text(tx, y, sub, { size: 9, color: MUTED, maxWidth: tw }); y += 13; }
      if (logo) y = Math.max(y, M + 40);
      y += 10;
      pdf.text(M, y, spec.title, { size: 22, bold: true, color: accent || STRIPES[0], maxWidth: CW }); y += 27;
      pdf.text(M, y, spec.period, { size: 11, color: INK }); y += 18;
      const band = B.band || 'stripes';
      const mix = (c, to, t) => c.map((v, i) => Math.round(v + (to[i] - v) * t));
      const stripes = accent ? [accent, mix(accent, [255, 255, 255], 0.45), mix(accent, [0, 0, 0], 0.3)] : STRIPES;
      if (band === 'stripes') { stripes.forEach((c, i) => pdf.rect(M, y + i * 3.2, CW, 3.2, { fill: c })); y += 9.6 + 16; }
      else if (band === 'bar') { pdf.rect(M, y, CW, 5, { fill: accent || STRIPES[0] }); y += 5 + 16; }
      else if (band === 'line') { pdf.line(M, y + 1, M + CW, y + 1, { color: INK, width: 0.9 }); y += 2 + 16; }
      else y += 8;
    } else {
      y = M;
      pdf.text(M, y, `${spec.business?.name || ''} · ${spec.title} · ${spec.period}`, { size: 8, color: MUTED, maxWidth: CW });
      y += 20;
    }
  };
  const room = h => { if (y + h > BOTTOM) { newPage(false); return true; } return false; };
  newPage(true);

  for (const sec of spec.sections || []) {
    room(60);
    if (sec.h) { pdf.text(M, y, sec.h, { size: 13, bold: true, color: INK }); y += 20; }
    if (sec.text) for (const ln of wrap(sec.text, 10, CW)) { room(14); pdf.text(M, y, ln, { size: 10, color: INK }); y += 14; }
    if (sec.kv) {
      for (const [label, value, kind] of sec.kv) {
        room(18);
        if (kind === 'tot') pdf.line(M, y - 2, M + CW, y - 2, { color: INK, width: 0.9 });
        pdf.text(M + 4, y + 2, label, { size: 10, bold: kind === 'tot', color: INK, maxWidth: CW - 130 });
        pdf.text(M + CW - 4, y + 2, value, { size: 10, bold: kind === 'tot', color: INK, align: 'right' });
        y += 18;
        if (kind !== 'tot') pdf.line(M, y - 2, M + CW, y - 2, { color: LINE, width: 0.5 });
      }
    }
    if (sec.cols) {
      let size = 8.5;
      const rowH = 15, pad = 4;
      // Column widths: the widest text in each column, scaled to fit the page. A table too wide for the page
      // (the monthly summary, say) gets smaller type, down to 6 pt, rather than overlapping columns.
      const measure = sz => sec.cols.map((c, i) => c.w || Math.min(220, Math.max(textWidth(c.label, sz, true),
        ...sec.rows.slice(0, 400).map(r => textWidth(r[i], sz)), sec.totals ? textWidth(sec.totals[i], sz, true) : 0) + pad * 2));
      let want = measure(size);
      { const t0 = want.reduce((a, b) => a + b, 0); const pads = pad * 2 * sec.cols.length; if (t0 > CW) { size = Math.max(6, Math.floor(size * (CW - pads) / (t0 - pads) * 20) / 20); want = measure(size); } }
      const total = want.reduce((a, b) => a + b, 0);
      const widths = want.map(w => w * Math.min(1.6, CW / total));
      const used = widths.reduce((a, b) => a + b, 0), scale = CW / used;
      for (let i = 0; i < widths.length; i++) widths[i] *= scale;
      const xs = widths.map((_, i) => M + widths.slice(0, i).reduce((a, b) => a + b, 0));
      const drawRow = (cells, { bold = false, fill } = {}) => {
        if (fill) pdf.rect(M, y, CW, rowH, { fill });
        cells.forEach((c, i) => {
          const right = sec.cols[i].align === 'right';
          pdf.text(right ? xs[i] + widths[i] - pad : xs[i] + pad, y + 3.5, c ?? '', { size, bold, color: INK, align: right ? 'right' : 'left', maxWidth: widths[i] - pad * 2 });
        });
        y += rowH;
      };
      const header = () => drawRow(sec.cols.map(c => c.label), { bold: true, fill: HEAD });
      room(rowH * 3); header();
      sec.rows.forEach((r, i) => { if (room(rowH)) header(); drawRow(r, { fill: i % 2 ? ZEBRA : null }); });
      if (!sec.rows.length) { pdf.text(M + pad, y + 3.5, 'Nothing in this period.', { size, color: MUTED }); y += rowH; }
      if (sec.totals) { room(rowH + 2); pdf.line(M, y, M + CW, y, { color: INK, width: 0.9 }); y += 1; drawRow(sec.totals, { bold: true }); }
    }
    if (sec.note) { y += 4; for (const ln of wrap(sec.note, 8.5, CW)) { room(12); pdf.text(M, y, ln, { size: 8.5, color: MUTED }); y += 12; } }
    y += 18;
  }

  // Receipts, one per page.
  for (const im of spec.images || []) {
    newPage(false);
    pdf.text(M, y, im.caption, { size: 11, bold: true, color: INK, maxWidth: CW }); y += 20;
    if (im.missing) { for (const ln of wrap(im.missing, 10, CW)) { pdf.text(M, y, ln, { size: 10, color: MUTED }); y += 14; } continue; }
    const boxH = BOTTOM - y - 6, s = Math.min(CW / im.pxW, boxH / im.pxH);
    pdf.image(im.jpeg, im.pxW, im.pxH, M, y, im.pxW * s, im.pxH * s);
  }

  return pdf.finish((i, n) => {
    pdf.line(M, PAGE.h - 34, M + CW, PAGE.h - 34, { color: LINE, width: 0.5 });
    pdf.text(M, PAGE.h - 28, [spec.brand?.footer || 'Made with Cabover', spec.generated].filter(Boolean).join(' · '), { size: 7.5, color: MUTED, maxWidth: PAGE.w - 2 * M - 70 });
    pdf.text(M + CW, PAGE.h - 28, `Page ${i} of ${n}`, { size: 7.5, color: MUTED, align: 'right' });
  });
}
