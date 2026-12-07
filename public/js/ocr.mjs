// Reading text from pictures on this device: receipt photos and scanned statements. Uses Tesseract (WebAssembly);
// nothing is uploaded to read them. The engine and English model (~11 MB) download the first time and are cached.

let workerP = null;
async function worker(onProgress) {
  if (!workerP) {
    workerP = (async () => {
      const T = await import('/vendor/tesseract/tesseract.esm.min.js');
      const createWorker = T.createWorker || T.default?.createWorker;
      return createWorker('eng', 1, {
        workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/tesseract', langPath: '/vendor/tesseract/lang',
        workerBlobURL: false, gzip: true,
        logger: m => { if (m.status === 'recognizing text' && worker.progress) worker.progress(m.progress); },
      });
    })().catch(e => { workerP = null; throw e; });
  }
  worker.progress = onProgress || null;
  return workerP;
}

/** Text lines from an image (Blob, canvas or image), top to bottom. */
export async function readImage(src, onProgress) {
  const w = await worker(onProgress);
  const { data } = await w.recognize(src);
  return String(data.text || '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** Text lines from a scanned PDF: each page drawn at print resolution, then read. */
export async function readScannedPdf(file, onPage) {
  const lib = await import('/vendor/pdfjs/pdf.min.mjs');
  lib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const out = [];
  for (let p = 1; p <= Math.min(doc.numPages, 12); p++) {
    onPage?.(p, doc.numPages);
    const page = await doc.getPage(p);
    const vp = page.getViewport({ scale: 2.5 });
    const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
    await page.render({ canvasContext: g, viewport: vp }).promise;
    out.push(...await readImage(c));
  }
  await doc.destroy();
  return out;
}

/* ---------------- what a receipt says ---------------- */
const MONEY = /\$?\s?(\d{1,5}(?:,\d{3})*[.,]\d{2})\b/g;
const num = s => parseFloat(String(s).replace(/,(?=\d{3}\b)/g, '').replace(',', '.'));

/**
 * Pulls the useful parts out of a receipt's text: the total, the date, and for fuel the gallons, price per gallon,
 * and where (city, state). Anything it isn't sure about is left out rather than guessed.
 */
export function parseReceipt(lines, today = new Date().toISOString().slice(0, 10)) {
  const out = {};
  const up = lines.map(l => l.toUpperCase());
  const amountsIn = l => [...l.matchAll(MONEY)].map(m => num(m[1])).filter(x => x > 0 && x < 100000);
  // Total: the last amount on a TOTAL / AMOUNT DUE / SALE line (not SUBTOTAL or TAX), else the biggest amount.
  for (let i = up.length - 1; i >= 0; i--) {
    const l = up[i];
    if (/SUB\s*-?TOTAL|\bTAX\b(?!.*TOTAL)|CHANGE|TENDER|CASH BACK|SAVINGS|DISCOUNT/.test(l)) continue;
    if (/\bTOTAL\b|AMOUNT DUE|AMT DUE|BALANCE DUE|\bSALE\b|FUEL SALE|PURCHASE|AMOUNT\b/.test(l)) {
      const a = amountsIn(l);
      if (a.length) { out.total = a[a.length - 1]; break; }
      const next = amountsIn(up[i + 1] || '');
      if (next.length) { out.total = next[0]; break; }
    }
  }
  if (out.total == null) { const all = up.flatMap(amountsIn); if (all.length) out.total = Math.max(...all); }
  // Date: mm/dd/yy(yy), mm-dd-yyyy or yyyy-mm-dd; not in the future, not over a year old.
  const year = +today.slice(0, 4);
  for (const l of up) {
    let m = l.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})\b/), d = null;
    if (m) { const y = m[3].length === 2 ? 2000 + +m[3] : +m[3]; d = `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
    else if ((m = l.match(/\b(20\d\d)-(\d\d)-(\d\d)\b/))) d = `${m[1]}-${m[2]}-${m[3]}`;
    if (d && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d) && d <= today && +d.slice(0, 4) >= year - 1) { out.date = d; break; }
  }
  // Fuel: gallons and price per gallon.
  for (const l of up) {
    if (out.gallons == null) {
      const g = l.match(/(?:GALLONS?|GALS?|VOLUME|QTY)\D{0,6}(\d{1,4}[.,]\d{1,3})/) || l.match(/(\d{1,4}[.,]\d{2,3})\s*(?:GAL|G\b)/);
      if (g) { const v = num(g[1]); if (v > 0.5 && v < 400) out.gallons = v; }
    }
    if (out.ppg == null) {
      const p = l.match(/(?:PRICE|PPG|\/\s*GAL|PER GAL|@)\D{0,8}(\d[.,]\d{3})/) || l.match(/(\d[.,]\d{3})\s*\/\s*G/);
      if (p) { const v = num(p[1]); if (v > 0.5 && v < 15) out.ppg = v; }
    }
  }
  out.fuel = out.gallons != null || up.some(l => /DIESEL|UNLEADED|\bDEF\b|PUMP\s*#?\s*\d|FUEL/.test(l));
  if (/\bDEF\b/.test(up.join(' ')) && !/DIESEL/.test(up.join(' '))) out.fuelType = 'def';
  else if (/REEFER/.test(up.join(' '))) out.fuelType = 'reefer';
  // Where: "City, ST 12345" (or "City ST 12345").
  for (const l of lines) {
    const m = l.match(/([A-Za-z][A-Za-z .'-]{1,30}?),?\s+([A-Z]{2})\s+\d{5}(?:-\d{4})?\b/);
    if (m && STATES.has(m[2])) { out.where = `${m[1].trim().replace(/\b\w+/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase())}, ${m[2]}`; break; }
  }
  // Who: the first line that looks like a name (letters, not an address or a number).
  const who = lines.find(l => /^[A-Za-z][A-Za-z'&. -]{2,40}$/.test(l) && !/RECEIPT|WELCOME|THANK|CUSTOMER|COPY/i.test(l));
  if (who) out.vendor = who.toLowerCase().replace(/(^|[\s&.-])(\w)/g, (m, sep, c) => sep + c.toUpperCase()).slice(0, 40);
  return out;
}

export const STATES = new Set('AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'.split(' '));
