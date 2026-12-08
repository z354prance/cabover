// Reading load paperwork (rate confirmations, load sheets) into trips you check before saving.
// Each format is a reader: { id, name, carrier, test(text), read(lines, cells) }. The first reader whose test
// matches wins; the general one reads common labels on anyone's rate confirmation and always comes last.
// Readers find things by their printed labels, not by position, so small layout changes don't break them.
// No DOM here, so the readers can be tested on their own.

const AMT = /\$\s?(-?[\d,]+\.\d\d)/;
export const amt = s => { const m = String(s || '').match(AMT); return m ? +m[1].replace(/,/g, '') : null; };
export const amts = s => [...String(s || '').matchAll(/\$\s?(-?[\d,]+\.\d\d)/g)].map(m => +m[1].replace(/,/g, ''));
export const usDate = s => {
  const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/);
  if (!m) return '';
  const y = m[3].length === 2 ? '20' + m[3] : m[3];
  return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
};
/** "SPRINGDALE, AR 72762" → "Springdale, AR". */
export const city = s => {
  const m = String(s || '').match(/([A-Za-z][A-Za-z .'-]*?[A-Za-z])\s*,\s*([A-Z]{2})\b/) || String(s || '').match(/([A-Za-z][A-Za-z .'-]*?[A-Za-z])\s+([A-Z]{2})\s+\d{5}\b/);
  return m ? `${m[1].replace(/\s+/g, ' ').trim().toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase())}, ${m[2]}` : '';
};
const r2 = v => Math.round(v * 100) / 100;
/** Fuel surcharge lines go to their own field; everything else is an accessorial. */
function splitAcc(R) {
  let fsc = 0, acc = 0;
  for (const x of R.accLines) if (/fuel\s*sur/i.test(x.name)) fsc += x.amt; else acc += x.amt;
  return { fsc: R.accLines.some(x => /fuel\s*sur/i.test(x.name)) ? r2(fsc) : null, acc: r2(acc) };
}

/* ---------- Landstar customer rate confirmation ---------- */
const RC_SECS = /^(Agency\s+Information|Billing\s+Information|Load\s+Origin|Rate\s+Summary|Commodities|Stops|Accessorials?|Equipment|Additional\s+Comments|Confirmed\s+By|JIT:)\b/i;
function landstarRateCon(lines, cells = []) {
  const R = { warnings: [], accLines: [], kind: 'Landstar rate confirmation' }, txt = lines.join('\n');
  const find = re => ((txt.match(re) || [])[1] || '').trim();
  const sec = start => { const i = lines.findIndex(l => start.test(l)); if (i < 0) return []; const out = []; for (let j = i + 1; j < lines.length && !RC_SECS.test(lines[j]); j++) out.push(lines[j]); return out; };
  R.trip = find(/FREIGHT\s*BILL\s*(?:NUMBER|NO\.?|#)\s*:?\s*([A-Z0-9-]+)/i);
  R.load = find(/Load\s*Number\s*:?\s*([A-Z0-9-]+)/i);
  R.agent = find(/Landstar\s*-\s*([A-Z0-9&' ]+?)\s+Customer\s+Rate/i) || ((sec(/^Agency\s+Information/i).join('\n').match(/Name\s*:?\s*(.+)/i) || [])[1] || '').trim();
  R.customer = ((sec(/^Billing\s+Information/i).join('\n').match(/Company\s*:?\s*(.+)/i) || [])[1] || '').trim();
  // Cities: the Load Origin / Destination row first, then the stops table (first stop is pickup, last is delivery).
  const cz = lines.filter(l => /City,\s*State\s*ZIP\s*:/i.test(l)).pop() || '';
  const parts = cz.split(/City,\s*State\s*ZIP\s*:?/i).map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) { R.pickup = city(parts[0]); R.delivery = city(parts[1]); }
  const stopIdx = [];
  { const i = lines.findIndex(l => /^Stops\b/i.test(l)); if (i >= 0) for (let j = i + 1; j < lines.length && !RC_SECS.test(lines[j]); j++) if (!/^Address\b/i.test(lines[j]) && city(lines[j])) stopIdx.push(j); }
  const stopCity = j => city((cells[j] || []).find(x => /^[A-Za-z .'-]+,\s*[A-Z]{2}(\s+\d{5}(-\d{4})?)?$/.test(x.trim())) || lines[j]);
  if (stopIdx.length) { R.stops = stopIdx.length; R.pickup ||= stopCity(stopIdx[0]); R.delivery ||= stopCity(stopIdx[stopIdx.length - 1]); }
  const stops = stopIdx.map(j => lines[j]);
  R.date = usDate(find(/Pickup\s*Date\/?\s*Time\s*:?\s*([\d/]+)/i)) || usDate(stops[0]) || usDate(find(/^Date\s*:?\s*([\d/]+)/im));
  R.miles = +(find(/Total\s*Miles\s*:?\s*([\d,]+)/i).replace(/,/g, '')) || null;
  // Rate summary: "Invoice Line Haul | Invoice Accessorial | Total Revenue", amounts on that line or the next.
  { const i = lines.findIndex(l => /Invoice\s*Line\s*Haul/i.test(l)); if (i >= 0) { let a = amts(lines[i]); if (!a.length) a = amts(lines[i + 1]); if (a.length) { R.gross = a[0]; if (a.length > 2) { R.accTotal = a[1]; R.total = a[2]; } else if (a.length === 2) R.total = a[1]; } } }
  if (R.gross == null) { const a = sec(/^Commodities\b/i).flatMap(amts); if (a.length) R.gross = a[a.length - 1]; }
  for (const l of sec(/^Accessorials?\b/i)) {
    if (/^Description\b/i.test(l) || /^Total\s*:?/i.test(l.trim()) || /\bTotal\s*:\s*\$/i.test(l)) continue;
    const a = amts(l); if (!a.length) continue;
    R.accLines.push({ name: l.replace(/\$\s?-?[\d,]+\.\d\d/g, '').replace(/\s+\d+(\.\d+)?\s*$/, '').trim(), amt: a[a.length - 1] });
  }
  const s = splitAcc(R); R.fsc = R.accLines.length ? s.fsc : (R.accTotal ?? null); R.acc = s.acc;
  { const eq = sec(/^Equipment\b/i).filter(l => !/Trailer\s*Type/i.test(l)); if (eq[0]) R.trailer = eq[0].split(/\s+/)[0]; }
  if (!R.trip) R.warnings.push('Couldn’t find the freight bill number.');
  if (R.gross == null) R.warnings.push('Couldn’t find the invoice line haul.');
  if (!R.pickup || !R.delivery) R.warnings.push('Couldn’t find both cities.');
  if (!R.miles) R.warnings.push('Couldn’t find total miles.');
  if (R.total != null && R.gross != null && Math.abs(R.gross + (R.fsc || 0) + R.acc - R.total) > 0.02) R.warnings.push(`Line haul and accessorials don’t add up to the total printed ($${R.total.toFixed(2)}).`);
  return R;
}

/* ---------- Landstar BCO Load Detail ---------- */
function landstarLoadDetail(lines) {
  const R = { warnings: [], accLines: [], kind: 'Landstar BCO Load Detail' }, txt = lines.join('\n');
  const find = re => ((txt.match(re) || [])[1] || '').trim();
  R.trip = find(/Freight\s*Bill\s*#\s*([A-Z0-9-]+)/i);
  R.code = find(/Posting\s*Code\s*:?\s*([A-Z0-9]{2,4})\b/i);
  R.load = find(/\bLoad\s*#\s*([A-Z0-9-]+)/i);
  R.agent = find(/Agency\s*Name\s*:?\s*(.+)/i);
  R.trailer = find(/\bEquipment\s+([A-Z][A-Z ]*?)\s*,/i) || find(/Trailer\s*#\s*(\S+)/i);
  R.miles = +(find(/Total\s*Distance\s*:?\s*([\d,]+)/i).replace(/,/g, '')) || null;
  const at = lines.map((l, i) => (/^Stop\s*#\s*\d+/i.test(l) ? i : -1)).filter(i => i >= 0);
  const block = k => lines.slice(at[k], at[k + 1] ?? lines.length);
  if (at.length) {
    const first = block(0), last = block(at.length - 1);
    const cityOf = b => city((b.find(l => /^City\s*ST\s*Zip/i.test(l)) || '').replace(/^City\s*ST\s*Zip\s*/i, '').toUpperCase());
    R.pickup = cityOf(first); R.delivery = cityOf(last); R.stops = at.length;
    R.date = usDate(first.find(l => /^(Appointment|Target)/i.test(l)));
    R.customer = (first.find(l => /^Company\s/i.test(l)) || '').replace(/^Company\s+/i, '').trim();
  }
  R.gross = amt(find(/Total\s*Line\s*Haul\s*(\$[\d,]+\.\d\d)/i)) ?? amt(find(/^Line\s*Haul\s*(\$[\d,]+\.\d\d)/im));
  { const m = txt.match(/Fuel\s*Surcharge\s*\$\s?(\d*\.\d+)\s+([\d,]+(?:\.\d+)?)\s+\$/i); if (m) { R.fscRate = +m[1]; R.fscMiles = +m[2].replace(/,/g, ''); } }
  { const i = lines.findIndex(l => /^Capacity\s+Accessorials/i.test(l)); if (i >= 0) for (let j = i + 1; j < lines.length && !/^(Total\s+Price|Vendor\s+Charges)/i.test(lines[j]); j++) { const l = lines[j]; if (/^Description\b/i.test(l)) continue; const a = amts(l); if (a.length) R.accLines.push({ name: l.replace(/\$\s?[\d,]+\.\d\d/g, '').trim(), amt: a[a.length - 1] }); } }
  const s = splitAcc(R); R.fsc = s.fsc; R.acc = s.acc;
  if (R.fsc == null && R.fscRate && R.fscMiles) R.fsc = r2(R.fscRate * R.fscMiles);
  R.total = amt(find(/Total\s*Customer\s*Charges\s*(\$[\d,]+\.\d\d)/i));
  if (!R.trip) R.warnings.push('Couldn’t find the freight bill number.');
  if (R.gross == null) R.warnings.push('Couldn’t find the line haul.');
  if (!R.pickup || !R.delivery) R.warnings.push('Couldn’t find both cities.');
  if (!R.miles) R.warnings.push('Couldn’t find the total distance.');
  return R;
}

/* ---------- Anyone's rate confirmation: common labels ---------- */
function general(lines) {
  const R = { warnings: [], accLines: [], kind: 'rate confirmation' }, txt = lines.join('\n');
  const find = re => ((txt.match(re) || [])[1] || '').trim();
  R.trip = find(/(?:Load|Trip|Order|Confirmation|Pro|Reference)\s*(?:Number|No\.?|#|ID)\s*:?\s*([A-Z0-9][A-Z0-9-]{2,})/i);
  R.customer = find(/(?:Shipper|Customer|Bill\s*To)\s*(?:Name)?\s*:\s*(.+)/i).slice(0, 60);
  R.agent = find(/(?:Broker|Agent|Carrier\s*Rep)\s*(?:Name)?\s*:\s*(.+)/i).slice(0, 60);
  const label = re => { const l = lines.find(x => re.test(x)); return l ? amts(l).pop() ?? null : null; };
  R.gross = label(/\b(Line\s*Haul|Linehaul|Flat\s*Rate|Base\s*Rate|Freight\s*Charge)\b/i);
  const fsc = label(/Fuel\s*(Surcharge|Sur\.?|FSC)|\bFSC\b/i);
  R.total = label(/\b(Total\s*(Rate|Pay|Carrier\s*Pay|Charges?|Amount)|Agreed\s*Rate)\b/i);
  if (fsc != null) { R.fsc = fsc; R.accLines.push({ name: 'Fuel surcharge', amt: fsc }); }
  if (R.gross == null && R.total != null) { R.gross = R.total - (R.fsc || 0); R.warnings.push('Only a total was found; it’s used as line haul.'); }
  R.acc = R.total != null && R.gross != null ? Math.max(0, r2(R.total - R.gross - (R.fsc || 0))) : 0;
  R.miles = +(find(/(?:Total\s*)?(?:Miles|Distance)\s*:?\s*([\d,]{2,})/i).replace(/,/g, '')) || null;
  const cityAfter = re => { const i = lines.findIndex(l => re.test(l)); if (i < 0) return ''; for (let j = i; j < Math.min(lines.length, i + 6); j++) { const c = city(lines[j].replace(re, '')); if (c) return c; } return ''; };
  R.pickup = cityAfter(/\b(Pick\s*-?\s*up|Shipper|Origin)\b/i);
  R.delivery = cityAfter(/\b(Deliver(y)?|Consignee|Destination|Drop)\b/i);
  R.date = usDate(find(/(?:Pick\s*-?\s*up|Ship)\s*Date\s*:?\s*([\d/]+)/i)) || usDate(txt);
  if (!R.trip) R.warnings.push('Couldn’t find a load or trip number.');
  if (R.gross == null) R.warnings.push('Couldn’t find the rate.');
  if (!R.pickup || !R.delivery) R.warnings.push('Couldn’t find both cities.');
  return R;
}

export const READERS = [
  { id: 'landstar-detail', name: 'Landstar BCO Load Detail', carrier: 'landstar', test: t => /BCO\s+Load\s+Detail/i.test(t), read: landstarLoadDetail },
  { id: 'landstar-ratecon', name: 'Landstar rate confirmation', carrier: 'landstar', test: t => /landstar/i.test(t) && /freight\s*bill/i.test(t), read: landstarRateCon },
  { id: 'general', name: 'Any rate confirmation', carrier: null, test: () => true, read: general },
];

/** Reads one PDF's lines with the first reader that recognises it. */
export function readPaper(lines, cells) {
  const text = lines.join('\n');
  if (!text.trim()) return { warnings: ['This PDF has no readable text (it may be a scan or photo). Type the trip in by hand.'], accLines: [], kind: 'unreadable' };
  const r = READERS.find(x => x.test(text));
  const R = r.read(lines, cells || lines.cells || []);
  R.reader = r.id;
  if (r.id === 'general') R.warnings.unshift('This isn’t a format Cabover knows, so it read the usual labels. Check every field.');
  return R;
}

/** "GOOGLE DEDICATED TEAM % BERMAN" → "Google Dedicated Team % Berman"; mixed-case names are left alone. */
const tidy = s => (s && s === s.toUpperCase() && /[A-Z]{3}/.test(s) ? s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()).replace(/\b(Llc|Inc|Usa|Ltd)\b/g, w => w.toUpperCase()) : s || '');

/**
 * The trip a reading turns into: only what's printed on the paper. Miles go in as dispatched (the paper doesn't
 * know what you drove). Paid a share of line haul (`share`)? The booked line haul goes in, and your line haul and
 * total pay are worked out only once your % is given; nothing is assumed.
 */
export function toTrip(R, pct = null, share = pct != null && pct < 100) {
  const code = R.code || (/^[A-Z]{3}$/.test(R.agent || '') ? R.agent : '');
  const p = +pct > 0 && +pct <= 100 ? +pct : null;
  const lineHaul = R.gross == null ? null : share ? (p ? r2(R.gross * p / 100) : null) : R.gross;
  const t = {
    date: R.date || '', trip: R.trip ? code + R.trip : '', load: R.load || '', agent: R.agent || '', customer: tidy(R.customer),
    pickup: R.pickup || '', delivery: R.delivery || '', trailer: R.trailer || '',
    dispatch: R.miles || null, actual: null,
    lineHaul, fsc: R.fsc ?? null, other: R.acc || null,
    revenue: lineHaul == null ? null : r2(lineHaul + (R.fsc || 0) + (R.acc || 0)),
    source: R.reader || 'paper',
  };
  if (share) { t.gross = R.gross ?? null; t.pct = p; }
  if (R.accLines?.length) t.accLines = R.accLines;
  return t;
}

/** Digits only, so "ABC1234567" and "1234567" match. */
const digits = x => String(x || '').replace(/\D/g, '');
export const findDup = (R, trips) => (R.trip && digits(R.trip).length >= 4 ? trips.find(t => digits(t.trip).endsWith(digits(R.trip)) || (R.load && t.load === R.load)) : null) || null;

/** A reading handed from the paperwork screen to the trip form (one load at a time). */
export const pending = { trip: null };
