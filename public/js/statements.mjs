// Reading settlement statements (PDF) in the browser. Nothing is uploaded to read them.
//   Prime: read automatically, line codes and all, and checked against Prime's own printed totals.
//   Any other carrier: Cabover lists every line with an amount; the first time, you say what each one is
//   (a fixed cost, pay, trip pay, a fuel discount, or skip). It remembers that for the carrier, so the next
//   statement mostly fills itself in.
import * as C from './calc.mjs';

/* ---------------- PDF to text lines ---------------- */
let pdfjs = null;
async function pdfLib() {
  if (!pdfjs) {
    pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  }
  return pdfjs;
}
/** The text of a PDF as lines, top to bottom, with each line's pieces joined left to right. */
export async function readPdf(file) {
  const lib = await pdfLib();
  const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
  const out = [], cells = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    const rows = [];
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const y = it.transform[5], x = it.transform[4];
      let r = rows.find(r2 => Math.abs(r2.y - y) < 2.5);
      if (!r) { r = { y, items: [] }; rows.push(r); }
      r.items.push({ x, s: it.str });
    }
    rows.sort((a, b) => b.y - a.y);
    for (const r of rows) {
      const parts = r.items.sort((a, b) => a.x - b.x).map(i => i.s.trim());
      cells.push(parts);
      out.push(parts.join(' ').replace(/\s+/g, ' ').trim());
    }
  }
  await doc.destroy();
  out.cells = cells; // each line's separate text pieces, which helps tell table columns apart
  return out;
}

/* ---------------- shared helpers ---------------- */
export const NUM = /^\(?-?\$?[\d,]*\.\d\d\)?[-+]{0,2}$/;
export const val = t => {
  const neg = /-\+?$/.test(t) || t.startsWith('-') || /^\(.*\)$/.test(t.replace(/[-+]+$/, ''));
  const v = parseFloat(t.replace(/[-+,$()]/g, ''));
  return neg ? -v : v;
};
const r2 = x => Math.round(x * 100) / 100;
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/* ---------------- Prime ---------------- */
// Line codes on Prime statements, by section. Unknown codes are asked about in the review and remembered.
const PRIME_FIXED = {
  NP: ['Truck payment', 'Truck payment & lease'], AP: ['APU rental', 'Truck payment & lease'], NE: ['TNT deferred payment', 'Truck payment & lease'],
  OW: ['Occupational accident insurance', 'Insurance'], LP: ['License & permits', 'Permits & road taxes'], LF: ['Federal highway use tax', 'Permits & road taxes'],
  SF: ['Fuel tax charges', 'Permits & road taxes'], AS: ['Accounting service', 'Prime fees & services'], PE: ['Direct primary care', 'Health'],
  S3: ['Sleep monitor', 'Health'], NQ: ['Navigation charge', 'Prime fees & services'], IM: ['Image trips', 'Prime fees & services'],
  FC: ['Fuel card charge', 'Prime fees & services'], MG: ['Mileage charge', 'Mileage charge'], EZ: ['Tolls (E-ZPass)', 'Other fixed'],
  ND: ['Deferred fixed costs', 'Truck payment & lease'], OS: ['Statement preparation', 'Prime fees & services'],
  PW: ['Weigh station bypass (DriveWyze)', 'Prime fees & services'], LC: ['Liability claim', 'Claims & damage'], PT: ['Trailer physical damage', 'Claims & damage'],
  ML: ['Pick up / drop loaded trailer fee', 'Prime fees & services'], PQ: ['Prime store & café', 'Other fixed'],
};
const PRIME_REPAIR = new Set(['SH', 'UR', 'AU', 'D4']); // Prime shop invoices: repairs, PM service, detailing
const PRIME_IGNORE = new Set(['WA', 'UT', 'TI']); // advances (your own money paid back) and tires paid from the tire reserve
const PRIME_CREDIT = {
  ET: 'EZ Pass toll pay', VT: 'Service incentive', YT: 'Safety incentive', VS: 'Service incentive', YS: 'Safety incentive', DL: 'Transit delay pay',
  PS: 'Stop / pickup pay', EB: 'Extra pay', SV: 'Shuttle pay', XL: 'Driver reimbursement', DT: 'Detention', EP: 'Extra pay', LR: 'Longevity', HT: 'Toll pay',
};
const PRIME_SKIP = new Set(['UF', 'UE', 'RF', 'TW', 'WI', 'UW', 'EF', 'PB']); // fuel and washes (already in your logs), savings
// Section titles are matched loosely so small layout changes don't break reading.
const PRIME_SECS = [[/REVENUE\s+SECTION/i, 'rev'], [/REIMBURSE?MENTS?\s+SECTION/i, 'reimb'], [/DEDUCTIONS?\s+SECTION/i, 'ded'], [/WAGE\s+EXPENSES?/i, 'wage'],
  [/^\s*ACCOUNTS\s*$|OPERATING\s+STATEMENT|SETTLEMENT\s+RECAP|^\s*INTEREST\s*$|PAYROLL\s+RECAP/i, '']];

/** One Prime line: code, optional order #, sequence and date columns, a description, and amounts read from the right. */
function primeLine(l) {
  const t = l.trim().split(/\s+/);
  if (t.length < 2 || !/^[A-Z0-9]{2}$/.test(t[0])) return null;
  let i = 1, order = null, mmdd = null;
  if (/^[A-Z0-9]{7}$/.test(t[i] || '') && /\d{4}/.test(t[i])) order = t[i++];
  if (/^\d\d$/.test(t[i] || '') && /^\d{1,2}$/.test(t[i + 1] || '') && /^\d{4}$/.test(t[i + 2] || '')) i++;
  if (/^\d{1,2}$/.test(t[i] || '') && /^\d{4}$/.test(t[i + 1] || '')) i++;
  if (/^\d{4}$/.test(t[i] || '') && +t[i].slice(0, 2) >= 1 && +t[i].slice(0, 2) <= 12) { mmdd = t[i]; i++; }
  if (!order && !mmdd) return null;
  const rest = t.slice(i);
  while (rest.length && /^([#*+]+|SOLO|TEAM)$/i.test(rest[rest.length - 1])) rest.pop();
  const nums = [];
  while (rest.length && NUM.test(rest[rest.length - 1])) nums.unshift(rest.pop());
  return { code: t[0], order: order && /^\d{7}$/.test(order) ? order : null, mmdd, nums, desc: rest.join(' '), text: t.slice(i).join(' ') };
}

/** Is this a Prime settlement statement? */
export const looksPrime = lines => /SETTLEMENTS?\s+DATE|PRIME\s+INC/i.test(lines.slice(0, 60).join('\n'));

/**
 * Reads a Prime statement. `learned` holds your answers for codes Prime added later ({'ded:XX': {as, name, group}}).
 * Returns { date, fixed: [{name, group, amt, code?}], fuelDiscount, credits: [{name, amt, code?}], trips: {order: {...}},
 *           student, warnings, unknown: [{key, sec, code, desc, amt}], check: [{name, got, want, ok}] }
 */
export function parsePrime(lines, file = '', learned = {}) {
  const txt = lines.join('\n');
  const R = { kind: 'prime', date: null, fixed: [], fuelDiscount: 0, credits: [], trips: {}, student: null, warnings: [], unknown: [] };
  const dm = txt.match(/SETTLEMENTS?\s+DATE:?\s*(\d\d)\/(\d\d)\/(\d\d)/i) || txt.match(/WEEK\s+ENDING:?\s*(\d\d)\/(\d\d)\/(\d\d)/i) || txt.match(/PAYROLL\s+ENDING:?\s*(\d\d)\/(\d\d)\/(\d\d)/i);
  if (dm) R.date = `20${dm[1]}-${dm[2]}-${dm[3]}`; // Prime prints YY/MM/DD
  else {
    const fm = String(file).match(/(20\d\d)(\d\d)(\d\d)/);
    if (fm) {
      const d = new Date(+fm[1], +fm[2] - 1, +fm[3]); d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7));
      R.date = iso(d);
      R.warnings.push('No settlement date is printed, so the date comes from the file name. Check it’s the right week.');
    } else R.warnings.push('No settlement date found. Is this a Prime settlement statement?');
  }
  let sec = '';
  const fx = {}, extra = [], cred = {};
  const wage = { wages: 0, taxes: 0, workComp: 0, other: 0, code: '' };
  const sum = { rev: 0, ded: 0, wage: 0, reimb: 0 };
  const addFx = (n, g, a) => { fx[n + '|' + g] = (fx[n + '|' + g] || 0) + a; };
  const unknown = (sk, p, amt) => {
    const key = sk + ':' + p.code, u = learned[key];
    const name = (p.desc || p.code).replace(/\s+A\d{6}.*$/, '').trim();
    if (u) {
      if (u.as === 'ignore') return;
      if (u.as === 'income') { extra.push({ kind: 'credit', name: u.name || name, amt: sk === 'ded' ? -amt : amt }); return; }
      extra.push({ kind: 'fixed', name: u.name || name, group: u.group || 'Other fixed', amt: sk === 'ded' ? amt : -amt }); return;
    }
    R.unknown.push({ key, sec: sk, code: p.code, desc: name, amt });
    extra.push({ kind: sk === 'ded' ? 'fixed' : 'credit', name, group: 'Other fixed', amt, code: key });
  };
  for (const raw of lines) {
    const l = raw.trim();
    let hit = null;
    for (const [re, v] of PRIME_SECS) if (re.test(l)) { hit = v; break; }
    if (hit !== null) { sec = hit; continue; }
    if (!sec) continue;
    const p = primeLine(l);
    if (!p || !p.nums.length) continue;
    const { code, order, desc, nums } = p;
    if (sec === 'rev') {
      const amt = val(nums[nums.length - 1]); sum.rev += amt;
      if (!amt) continue;
      if (code === 'LM') { R.credits.push({ name: 'Lumper reimbursement', amt }); continue; }
      if (order) {
        const t = R.trips[order] || (R.trips[order] = { trip: order, lineHaul: 0, fsc: 0, other: 0, route: '', miles: null });
        if (code === 'RV') { t.lineHaul += amt; const mi = p.text.match(/TRIP\s+REVENUE\s+(\d+)/i); if (mi) { t.miles = +mi[1]; t.mmdd = p.mmdd; } }
        else if (code === 'FS' || code === 'FN') t.fsc += amt; else t.other += amt;
        continue;
      }
      if (PRIME_CREDIT[code]) { R.credits.push({ name: PRIME_CREDIT[code], amt }); continue; }
      unknown('rev', p, amt); continue;
    }
    if (sec === 'ded') {
      const amt = val(nums[nums.length >= 2 ? 1 : 0]); sum.ded += amt;
      if (code === 'UD' || code === 'RD' || code === 'ED') { R.fuelDiscount += -val(nums[nums.length - 1]); continue; }
      if (code === 'BB') { R.credits.push({ name: 'Truck wash discount', amt: -val(nums[nums.length - 1]) }); continue; }
      if (code === 'PF') { wage.other += amt; continue; }
      if (PRIME_SKIP.has(code) || PRIME_IGNORE.has(code) || !amt) continue;
      if (PRIME_REPAIR.has(code)) {
        const inv = (desc.match(/Inv#\s*(\S+)/i) || [])[1], what = desc.replace(/Inv#\s*\S+/i, '').replace(/\s+A\d{6}$/, '').trim().toLowerCase();
        extra.push({ kind: 'fixed', name: 'Prime shop' + (what ? ': ' + what : '') + (inv ? ` (inv ${inv})` : ''), group: 'Repairs (Prime shop)', amt }); continue;
      }
      if (PRIME_FIXED[code]) { const [n, g] = PRIME_FIXED[code]; addFx(n, g, amt); continue; }
      unknown('ded', p, amt); continue;
    }
    if (sec === 'reimb') {
      const amt = val(nums[nums.length >= 2 ? 1 : 0]); sum.reimb += amt;
      if (!amt) continue;
      if (code === 'EF' || code === 'NT' || code === 'NU') continue; // emergency-fund withdrawals and tire-reserve offsets
      if (/FUEL\s+DISC/i.test(desc)) { R.fuelDiscount += amt; continue; }
      if (/^(DF|DU|WC|WD|2S)$/.test(code) && /REIMB/i.test(desc)) { cred['Student pay reimbursed'] = (cred['Student pay reimbursed'] || 0) + amt; continue; }
      if (code === 'SF' || code === 'SR') { addFx('Fuel tax refunds', 'Permits & road taxes', -amt); continue; }
      if (PRIME_REPAIR.has(code) || code === 'AW') { extra.push({ kind: 'fixed', name: 'Prime shop repair reimbursed', group: 'Repairs (Prime shop)', amt: -amt }); continue; }
      if (PRIME_FIXED[code]) { const [n, g] = PRIME_FIXED[code]; addFx(n + ' refund', g, -amt); continue; }
      if (code === 'PC') { cred['Petty cash reimbursed'] = (cred['Petty cash reimbursed'] || 0) + amt; continue; }
      if (code === 'RF') { cred['Reefer fuel reimbursed'] = (cred['Reefer fuel reimbursed'] || 0) + amt; continue; }
      if (/^(WI|TW|UW)$/.test(code)) { cred['Washes reimbursed'] = (cred['Washes reimbursed'] || 0) + amt; continue; }
      unknown('reimb', p, amt); continue;
    }
    if (sec === 'wage') {
      const a = val(nums[nums.length - 1]); sum.wage += a;
      const fm = p.text.match(/FOR\s+([A-Z0-9]{4,8})/i); if (fm) wage.code = fm[1];
      if (code === 'WD') wage.wages += a; else if (code === 'DF' || code === 'DU') wage.taxes += a; else if (code === 'WC') wage.workComp += a; else wage.other += a;
    }
  }
  for (const e of extra) if (e.kind === 'credit' && !e.code) cred[e.name] = (cred[e.name] || 0) + e.amt;
  R.fixed = [...Object.entries(fx).map(([k, amt]) => { const [name, group] = k.split('|'); return { name, group, amt: r2(amt) }; }),
    ...extra.filter(e => e.kind === 'fixed').map(({ kind, ...i }) => ({ ...i, amt: r2(i.amt) }))].filter(i => i.amt);
  for (const c of R.credits) cred[c.name] = (cred[c.name] || 0) + c.amt;
  R.credits = [...Object.entries(cred).map(([name, amt]) => ({ name, amt: r2(amt) })),
    ...extra.filter(e => e.kind === 'credit' && e.code).map(({ kind, group, ...c }) => ({ ...c, amt: r2(c.amt) }))].filter(c => c.amt);
  R.fuelDiscount = r2(R.fuelDiscount);
  for (const t of Object.values(R.trips)) {
    const rm = txt.match(new RegExp(t.trip + '[^\\n]*TRIP REVENUE[^\\n]*\\n([^\\n]*)', 'i'));
    if (rm && !NUM.test(rm[1].trim().split(' ')[0]) && !primeLine(rm[1])) t.route = rm[1].replace(/\s[\d.]+$/, '').trim();
    for (const k of ['lineHaul', 'fsc', 'other']) t[k] = r2(t[k]);
  }
  if (wage.wages || wage.taxes || wage.workComp) {
    const em = txt.match(new RegExp('EMPLOYEE:?\\s*' + (wage.code || '[A-Z0-9]+') + '\\s+([A-Z][A-Z .\'-]+?)\\s+(SICK|\\n)', 'i'));
    const nm = em ? em[1].trim().toLowerCase().replace(/\b\w/g, c => c.toUpperCase()) : (wage.code || 'Student');
    R.student = { name: nm, code: wage.code, wages: r2(wage.wages), taxes: r2(wage.taxes), workComp: r2(wage.workComp), other: r2(wage.other) };
  } else if (wage.other) R.fixed.push({ name: 'Payroll fee', group: 'Prime fees & services', amt: r2(wage.other) });
  const pr = re => { const m = txt.match(re); return m ? val(m[1] + (m[2] || '')) : null; };
  // The tire fund: Prime holds back a little a mile for tires ("excess mile/tire amount", under Accounts). Prime's
  // operating statement counts it as a tire expense; tires later paid from the fund are skipped (code TI) so it isn't counted twice.
  { const tire = pr(/EXCESS\s+MILE\/TIRE\s+AMOUNT:?\s+([\d,]*\.\d\d)(-?)/i); if (tire) R.fixed.push({ name: 'Tire fund (excess mile/tire)', group: 'Repairs (Prime shop)', amt: r2(Math.abs(tire)) }); }
  const chk = [];
  const tRev = pr(/TOTAL\s+REV(?:ENUE)?\s+([\d,]*\.\d\d)(-?)/i), tDed = pr(/TOTAL\s+DEDUCTIONS\s+FROM\s+TRUCK\s+([\d,]*\.\d\d)(-?)/i),
    tWage = pr(/TOTAL\s+WAGE\s+EXPENSE:?\s+([\d,]*\.\d\d)(-?)/i), tReimb = pr(/TOTAL\s+REIMBURSED:?\s+([\d,]*\.\d\d)(-?)/i);
  if (tRev != null) chk.push(['Revenue', sum.rev, tRev]);
  if (tDed != null) chk.push(['Deductions', sum.ded, tDed]);
  if (tWage != null) chk.push(['Student wages & taxes', sum.wage, tWage]);
  if (tReimb != null) chk.push(['Reimbursements', sum.reimb, tReimb]);
  R.check = chk.map(([name, a, b]) => ({ name, got: r2(a), want: b, ok: Math.abs(a - b) < 0.015 }));
  if (R.date && !chk.length) R.warnings.push('Prime’s printed totals weren’t found, so the numbers couldn’t be double-checked.');
  return R;
}

/** "L KANSAS CITY MO E JOPLIN MO" style routes into pickup and delivery. */
export function routeParts(r) {
  const s = String(r || '').split(/ (?=[EL] )/);
  const legs = s.slice(1).map(x => ({ t: x[0], city: x.slice(2) }));
  const li = legs.findIndex(l => l.t === 'L');
  return { pickup: li < 0 ? s[0] : (li === 0 ? s[0] : legs[li - 1].city), delivery: legs.length ? legs[legs.length - 1].city : '' };
}

/* ---------------- any other carrier: learn the statement ---------------- */
const DATE = /\b(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})\b/;
const SKIP_DEFAULT = /^(TOTAL|SUB ?TOTAL|NET|BALANCE|GROSS|CHECK|PAGE|AMOUNT|DESCRIPTION|YTD|YEAR TO DATE)\b/i;

/** A line's name without its numbers, dates and reference numbers: the same charge reads the same every week. */
export function normLabel(text) {
  return String(text).toUpperCase()
    .replace(/\b\d{1,2}\/\d{1,2}(\/\d{2,4})?\b/g, ' ')
    .replace(/\(?-?\$?[\d,]*\.\d\d\)?[-+]{0,2}/g, ' ')
    .replace(/#?\b[A-Z]*\d[A-Z\d-]{2,}\b/g, ' ')
    .replace(/[^A-Z&/ ]+/g, ' ')
    .replace(/\s+/g, ' ').trim().slice(0, 60);
}

/**
 * Reads any statement into lines with amounts. `rules` are what you said about this carrier's lines before:
 * { [label]: {as: 'fixed'|'income'|'trip'|'fuelDiscount'|'skip', group?} }, and `amountCol` picks the last amount on a
 * line, or the one before it (statements whose last column is year-to-date).
 */
export function parseGeneric(lines, file = '', { rules = {}, amountCol } = {}) {
  const txt = lines.join('\n');
  const R = { kind: 'generic', date: null, lines: [], warnings: [] };
  const ytd = /\bYTD\b|YEAR[- ]TO[- ]DATE/i.test(txt);
  R.amountCol = amountCol || (ytd ? 'beforeLast' : 'last');
  const toIso = m => { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; };
  const keyed = lines.find(l => /(SETTLEMENT|PAY|WEEK|PERIOD|CHECK|STATEMENT)\s*(DATE|ENDING|END)/i.test(l) && DATE.test(l));
  const dm = (keyed || lines.find(l => DATE.test(l)) || '').match(DATE);
  if (dm) R.date = toIso(dm); else R.warnings.push('No date found on the statement. Enter the settlement date.');
  if (!keyed && dm) R.warnings.push('Check the date: the statement doesn’t say which date is the settlement date.');
  lines.forEach((l, i) => {
    const t = l.trim().split(/\s+/);
    const nums = [];
    while (t.length && NUM.test(t[t.length - 1])) nums.unshift(t.pop());
    if (!nums.length || !/[A-Za-z]{2}/.test(t.join(' '))) return;
    const label = normLabel(t.join(' '));
    if (!label) return;
    const amount = val(R.amountCol === 'beforeLast' && nums.length >= 2 ? nums[nums.length - 2] : nums[nums.length - 1]);
    if (!amount) return;
    const ref = (l.match(/\b\d{5,10}\b/) || [])[0] || '';
    const rule = rules[label];
    R.lines.push({ i, text: t.join(' '), label, amount: r2(amount), nums: nums.map(val), ref, as: rule ? rule.as : (SKIP_DEFAULT.test(label) ? 'skip' : ''), group: rule?.group || guessGroup(label), known: !!rule });
  });
  if (!R.lines.length) R.warnings.push('No lines with amounts were found. If this is a scanned statement (a picture of paper), enter the week by hand.');
  return R;
}

/** A first guess at a fixed cost's group from its wording; you can change it in the review. */
export function guessGroup(label) {
  if (/INSUR|BOBTAIL|OCC ACC|PHYS DAM|CARGO|LIABIL/.test(label)) return 'Insurance';
  if (/LEASE|TRUCK PAY|TRACTOR|ESCROW|EQUIP/.test(label)) return 'Truck payment & lease';
  if (/PERMIT|PLATE|LICEN|IFTA|HUT|HIGHWAY USE|2290|FUEL TAX|IRP/.test(label)) return 'Permits & road taxes';
  if (/HEALTH|MEDICAL|DENTAL|VISION/.test(label)) return 'Health';
  if (/MILEAGE|PER MILE/.test(label)) return 'Mileage charge';
  if (/CLAIM|DAMAGE|DEDUCTIBLE/.test(label)) return 'Claims & damage';
  return 'Other fixed';
}

/** Turns a reviewed generic statement into a settlement week, trips and the rules to remember. */
export function genericResult(R, carrier) {
  const items = [], credits = [], trips = {}, rules = {};
  let fuelDiscount = 0;
  for (const l of R.lines) {
    if (!l.as) continue;
    rules[l.label] = l.as === 'fixed' ? { as: 'fixed', group: l.group } : { as: l.as };
    const amt = Math.abs(l.amount), name = l.text.replace(/\s+/g, ' ').slice(0, 80);
    if (l.as === 'fixed') items.push({ name, group: l.group, amt: l.amount < 0 && /REFUND|CREDIT|REIMB/i.test(l.label) ? -amt : amt });
    else if (l.as === 'income') credits.push({ name, amt });
    else if (l.as === 'fuelDiscount') fuelDiscount += amt;
    else if (l.as === 'trip') {
      const k = l.ref || `${carrier}-${l.i}`;
      const t = trips[k] || (trips[k] = { trip: l.ref || '', lineHaul: 0, fsc: 0, other: 0, route: name });
      if (/FUEL|FSC|SURCH/i.test(l.label)) t.fsc += amt; else t.lineHaul += amt;
    }
  }
  return { items, credits, fuelDiscount: r2(fuelDiscount), trips: Object.values(trips).map(t => ({ ...t, lineHaul: r2(t.lineHaul), fsc: r2(t.fsc) })), rules };
}

export const KIND_LABELS = { '': 'Choose…', fixed: 'Fixed cost', income: 'Pay to you', trip: 'Trip pay', fuelDiscount: 'Fuel discount', skip: 'Skip' };
export const fxSumItems = items => items.reduce((a, i) => a + C.n(i.amt), 0);
