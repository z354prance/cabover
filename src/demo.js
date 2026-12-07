'use strict';
// The live demo at demo.<BASE_DOMAIN>: one shared, look-only workspace holding a made-up driver's year.
// Visitors are signed in as a viewer with one click; nothing they do can change it (the app refuses every change
// for this workspace). The sample year is rebuilt when Cabover starts in a new year or the sample changes.
const crypto = require('node:crypto');
const { receiptPng } = require('./receipt-art');

const SLUG = 'demo';
const SEED_VERSION = 5;
const NAME = 'Red Oak Freight (demo)';

/** A small repeatable random number source, so the sample is the same every time. */
function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const LANES = [
  ['Springfield, MO', 'Dallas, TX', 'Walmart DC'], ['Dallas, TX', 'Atlanta, GA', 'Kroger'], ['Atlanta, GA', 'Columbus, OH', 'Target DC'],
  ['Columbus, OH', 'Chicago, IL', 'General Mills'], ['Chicago, IL', 'Denver, CO', 'Costco'], ['Denver, CO', 'Salt Lake City, UT', 'Home Depot'],
  ['Salt Lake City, UT', 'Phoenix, AZ', 'Sysco'], ['Phoenix, AZ', 'Ontario, CA', 'Amazon'], ['Ontario, CA', 'Laredo, TX', 'Tyson Foods'],
  ['Laredo, TX', 'Memphis, TN', 'Nestlé'], ['Memphis, TN', 'Harrisburg, PA', 'Lowe’s'], ['Harrisburg, PA', 'Joplin, MO', 'Hershey'],
  ['Joplin, MO', 'Fort Worth, TX', 'Walmart DC'], ['Fort Worth, TX', 'Oklahoma City, OK', 'Dollar General'], ['Oklahoma City, OK', 'Springfield, MO', 'Kraft Heinz'],
];
const MILES = [450, 790, 560, 360, 1000, 525, 660, 350, 1240, 980, 900, 1090, 380, 210, 330];
// Made-up truck stops, so the demo's receipt pictures don't copy any real company's.
const STOPS = ['Prairie Star Travel Center, Joplin, MO', 'Lone Peak Fuel, Amarillo, TX', 'Iron Horse Travel Center, Gary, IN', 'Crossroads Truck Stop, Nashville, TN',
  'Big Sky Fuel, Laramie, WY', 'Red Mesa Travel Plaza, Tucson, AZ', 'Bluebonnet Fuel, Little Rock, AR', 'Sunset Truck Stop, Ontario, CA',
  'Prairie Star Travel Center, Oklahoma City, OK', 'Keystone Fuel Plaza, Carlisle, PA', 'Big Sky Fuel, Salt Lake City, UT', 'Bluebonnet Fuel, Ennis, TX'];
const REEFER_CUSTOMERS = new Set(['Kroger', 'General Mills', 'Sysco', 'Tyson Foods', 'Nestlé', 'Hershey', 'Kraft Heinz']);
// Students: one trained in each sample year (and one still riding along in the current year), [id, name, first week, last week, notes].
const STUDENTS = {
  2: [['stu-a', 'Marcus Webb', 9, 20, 'Finished, now leased on his own truck']],
  1: [['stu-b', 'Danielle Ortiz', 30, 41, 'Finished, now a company driver']],
  0: [['stu1', 'Jordan Ellis', 14, 25, 'Finished, now a company driver'], ['stu2', 'Tyler Brooks', 44, 60, 'Still training']],
};

const TEMPLATE = [
  { name: 'Truck lease', amt: 785, group: 'Truck payment & lease' },
  { name: 'Occupational accident', amt: 38.5, group: 'Insurance' },
  { name: 'Physical damage', amt: 61.75, group: 'Insurance' },
  { name: 'Base plate & permits', amt: 27.9, group: 'Permits & road taxes' },
  { name: 'Satellite & trip pak', amt: 16, group: 'Prime fees & services' },
  { name: 'Health plan', amt: 92.4, group: 'Health' },
];

/**
 * A sample year's records, as [path, data] pairs, from January 1 up to `until`. `ago` is how many years
 * before the current one this is: earlier years pay a little less, so the business grows year to year.
 */
function sampleYear(year, until, ago = 0) {
  const r = rng(year * 31 + SEED_VERSION);
  const lift = 1 - ago * 0.05;
  const pick = a => a[Math.floor(r() * a.length)];
  const cents = x => Math.round(x * 100) / 100;
  const iso = d => d.toISOString().slice(0, 10);
  const out = [];
  const last = until.toISOString().slice(0, 10);
  // Nothing dated after `until`: the week in progress shows the loads and fuel so far, and no settlement yet.
  const put = (kind, id, data) => { if (data.date <= last) out.push([`years/${year}/${kind}/${id}`, data]); };
  let odo = 412800 - ago * 128000 + Math.floor(r() * 4000), lane = Math.floor(r() * LANES.length), tripNo = 70210 + Math.floor(r() * 500);
  // Week endings: Fridays.
  const first = new Date(Date.UTC(year, 0, 1));
  first.setUTCDate(first.getUTCDate() + ((5 - first.getUTCDay() + 7) % 7));
  if (first.getUTCDate() < 7) first.setUTCDate(first.getUTCDate() + 7); // so the first week's loads fall in this year
  let week = 0;
  for (let end = first; end.getTime() - 6 * 864e5 <= until.getTime() && end.getUTCFullYear() === year; end = new Date(end.getTime() + 7 * 864e5), week++) {
    const home = week % 6 === 5 && end.getTime() < until.getTime() - 21 * 864e5; // a week home every six weeks (not in the last few weeks shown)
    let weekMiles = 0;
    const nums = [];
    const loads = home ? 0 : 3;
    for (let i = 0; i < loads; i++) {
      const [from, to, customer] = LANES[lane]; const miles = MILES[lane] + Math.round((r() - 0.5) * 40);
      lane = (lane + 1) % LANES.length;
      const day = new Date(end.getTime() - (6 - i * 2) * 864e5);
      const lineHaul = cents(miles * (1.5 + r() * 0.26) * lift * (REEFER_CUSTOMERS.has(customer) ? 1.16 : 1)), /* refrigerated pays more */ fsc = cents(miles * (0.44 + r() * 0.08)), other = r() < 0.2 ? pick([75, 100, 150]) : null;
      tripNo += 1 + Math.floor(r() * 9); nums.push(String(tripNo));
      const deadhead = Math.round(miles * 0.08), dispatch = miles - Math.round(r() * 18);
      put('trips', `d${week}t${i}`, { trip: String(tripNo), date: iso(day), pickup: from, delivery: to, customer, trailer: `R${53000 + Math.floor(r() * 900)}`,
        lineHaul, fsc, other, revenue: cents(lineHaul + fsc + (other || 0)), actual: miles, dispatch, deadhead });
      // Refrigerated loads burn reefer fuel, logged on its own.
      if (REEFER_CUSTOMERS.has(customer)) {
        const g = cents(22 + r() * 26), rp = Math.round((3.45 + ago * 0.12 + r() * 0.4) * 1000) / 1000;
        put('fuel', `d${week}t${i}rf`, { date: iso(day), type: 'reefer', trip: String(tripNo), loc: pick(STOPS), gal: g, cost: cents(g * rp), ppg: rp, odo: null, miles: null, partial: false });
      }
      weekMiles += miles + Math.round(miles * 0.08); // plus deadhead
    }
    // Fuel: a fill about every 1,000 miles; each fill's miles are since the last one.
    const fills = Math.round(weekMiles / 1000);
    let left = weekMiles;
    for (let f = 0; f < fills; f++) {
      const miles = f === fills - 1 ? left : Math.round(weekMiles / fills + (r() - 0.5) * 80);
      left -= miles; odo += miles;
      const gal = cents(miles / (7.1 + r() * 0.9)), ppg = Math.round((3.48 + ago * 0.12 + r() * 0.4) * 1000) / 1000;
      const day = new Date(end.getTime() - (5 - f * 2) * 864e5);
      put('fuel', `d${week}f${f}`, { date: iso(day), type: 'diesel', trip: nums[Math.min(f, nums.length - 1)] || '', loc: pick(STOPS), gal, cost: cents(gal * ppg), ppg, odo, miles, partial: (week * 3 + f) % 11 === 4 });
      if (f === 0 && week % 2 === 0) put('fuel', `d${week}def`, { date: iso(day), type: 'def', trip: '', loc: pick(STOPS), gal: 10, cost: cents(10 * (3.9 + r() * 0.6)), ppg: null, odo: null, miles: null, partial: false });
    }
    // The settlement week: fixed costs, a fuel discount, and a mileage charge for maintenance.
    const items = TEMPLATE.map(i => ({ ...i }));
    if (weekMiles) items.push({ name: 'Maintenance escrow', amt: cents(weekMiles * 0.06), group: 'Mileage charge' });
    put('fixed', `d${week}w`, { date: iso(end), items, fuelDiscount: home ? 0 : cents(60 + r() * 80), credits: !home && r() < 0.25 ? [{ name: 'Safety bonus', amt: 150 }] : [],
      note: home ? 'Home time' : '', source: 'prime', weeks: 1 });
    // Road expenses.
    const exp = (cat, cost, desc, d = 2, trip = '', student = '') => put('expenses', `d${week}e${cat.replace(/\W/g, '')}${Math.floor(r() * 1e6)}`, { date: iso(new Date(end.getTime() - d * 864e5)), cost: cents(cost), cat, desc, trip, ...(student ? { student } : {}) });
    if (!home) {
      if (r() < 0.35) exp('Lumper', 65 + r() * 110, 'Unload at receiver', 3, pick(nums));
      if (r() < 0.6) exp('Parking & scales', 14.5, 'Scale ticket', 4);
      if (r() < 0.35) exp('Tolls', 18 + r() * 60, pick(['PA Turnpike', 'Ohio Turnpike', 'Kansas Turnpike', 'Oklahoma Turnpike']), 1, pick(nums));
      if (r() < 0.25) exp('Washout', 45 + r() * 30, 'Trailer washout', 2, pick(nums));
      exp('Meals', 38 + r() * 40, 'Groceries & meals on the road', 0);
      if (r() < 0.15) exp('Lodging & laundry', 12 + r() * 10, 'Laundry', 1);
    }
    if (week % 4 === 1) exp('Phone & tech', 89.99, 'Phone & hotspot', 5);
    if (week % 13 === 7) exp('Repairs', 180 + r() * 420, pick(['Air leak repair', 'Brake chamber', 'Headlight & wiring', 'Alternator belt']), 3);
    if (week === 19 || week === 41) exp('Tires', 1260 + r() * 300, 'Two steer tires, mounted', 2);
    for (const [sid, , from, to] of STUDENTS[ago] || []) {
      if (week < from || week > to) continue;
      // A student rides along; the carrier pays training pay that more than covers their wages.
      const wages = home ? 0 : cents(700 + r() * 120);
      if (wages) put('studentpay', `d${week}sp${sid}`, { date: iso(end), student: sid, wages, taxes: cents(wages * 0.0765), workComp: 18.4, other: week === from ? 35 : 0, trainingPay: cents(wages * 1.35), note: week === from ? 'First week, with the payroll setup fee' : '' });
      if (week === from) exp('Students', 95, 'Drug test and permit copy', 4, '', sid);
      if (!home && r() < 0.5) exp('Students', 30 + r() * 25, 'Student’s meals on the road', 1, '', sid);
    }
    if (!home && week % 7 === 2) exp('Truck washes', 48 + r() * 20, 'Tractor wash', 2);
    if (week % 9 === 3) exp('Supplies', 25 + r() * 45, pick(['Straps & bungees', 'Gloves & wipers', 'Light bulbs & fuses']), 2);
  }
  // The students themselves, dated by the week they started.
  for (const [sid, name, from, to, notes] of STUDENTS[ago] || []) {
    const start = new Date(first.getTime() + (from * 7 - 6) * 864e5), end = new Date(first.getTime() + to * 7 * 864e5);
    if (start > until) continue;
    put('students', sid, { name, start: iso(start), end: end <= until ? iso(end) : '', notes, date: iso(start) });
  }
  return out;
}

/* ---------- receipt pictures ---------- */
const mdy = iso => `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(2, 4)}`;
const usd = v => '$' + v.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
const split = (a, b, big) => ({ text: [a, b], align: 'split', big });
const center = (text, big) => ({ text, align: 'center', big });

/** The printed lines of a receipt for a demo fuel stop or expense. */
function receiptLines(kind, d, n) {
  const time = `${String(5 + (n * 7) % 14).padStart(2, '0')}:${String((n * 17) % 60).padStart(2, '0')}`;
  if (kind === 'fuel') {
    const parts = String(d.loc).split(', '), st = parts.pop(), city = parts.pop(), vendor = parts.join(', ');
    const product = { diesel: 'DIESEL #2', reefer: 'REEFER DIESEL', def: 'DEF BULK' }[d.type] || 'FUEL';
    return [center(vendor.length > 17 ? vendor.replace(/ (Travel Center|Travel Plaza|Fuel Plaza|Truck Stop)$/, '') : vendor, true), center(`${city}, ${st}`), center(`STORE #${100 + (n * 37) % 800}`), '',
      split(mdy(d.date), `${time}  PUMP ${String(1 + n % 14).padStart(2, '0')}`), '-',
      split(product, usd(d.cost)), split('GALLONS', d.gal.toFixed(3)), split('PRICE/GAL', '$' + (d.cost / d.gal).toFixed(3)), '-',
      split('TOTAL', usd(d.cost), true), '', split('FLEET CARD', '****' + (4100 + n % 90)), ...(d.trip ? [split('TRIP', d.trip)] : []), '', center('THANK YOU, DRIVE SAFE')];
  }
  const head = {
    Lumper: ['DOCKSIDE LUMPERS', 'LUMPER RECEIPT'], 'Parking & scales': ['CERTIFIED SCALE', 'WEIGH TICKET'], Tolls: [String(d.desc).toUpperCase(), 'TOLL RECEIPT'],
    Repairs: ['ROADSIDE REPAIR', `INVOICE #${20400 + n * 13}`], Tires: ['MIDWEST TIRE', `INVOICE #${71000 + n * 7}`], Washout: ['CLEAN TRAILER', 'TRAILER WASHOUT'],
    'Truck washes': ['SHINE TRUCK WASH', 'WASH RECEIPT'],
  }[d.cat] || [String(d.desc).toUpperCase(), 'RECEIPT'];
  const part = f => Math.round(d.cost * f * 100) / 100; // the lines add up to the total, to the cent
  const body = {
    Lumper: [split('PO #', String(4471800 + n * 91)), split('CARRIER', 'RED OAK FREIGHT'), split('PALLETS', String(18 + n % 9)), split('UNLOAD FEE', usd(d.cost))],
    'Parking & scales': [split('STEER', '11,840 LB'), split('DRIVE', '33,560 LB'), split('TRAILER', '32,900 LB'), split('GROSS', '78,300 LB'), split('WEIGH FEE', usd(d.cost))],
    Repairs: [String(d.desc).toUpperCase(), split('PARTS', usd(part(0.55))), split('LABOR 1.5 HR', usd(d.cost - part(0.55)))],
    Tires: [split('2 X 295/75R22.5', usd(part(0.86))), split('MOUNT & BALANCE', usd(part(0.1))), split('DISPOSAL', usd(d.cost - part(0.86) - part(0.1)))],
  }[d.cat] || [split(String(d.desc).toUpperCase().slice(0, 22), usd(d.cost))];
  return [center(head[0].slice(0, 17), true), center(head[1]), '', split(mdy(d.date), time), '-', ...body, '-', split('TOTAL', usd(d.cost), true), '', center('PAID - THANK YOU')];
}

/**
 * Receipt pictures for the current year: the latest fuel stops of each type, the latest lumpers, scales,
 * tolls and washes, and every repair and tire bill (so the tax package shows them), plus two snapped
 * receipts not attached to anything yet. Returns [files, docs].
 */
function demoReceipts(rows, year, now) {
  const cur = rows.filter(([p]) => p.startsWith(`years/${year}/`)).map(([p, d]) => ({ kind: p.split('/')[2], id: p.split('/')[3], d }));
  const newest = list => [...list].sort((a, b) => b.d.date.localeCompare(a.d.date));
  const pickFuel = t => newest(cur.filter(x => x.kind === 'fuel' && x.d.type === t));
  const pickExp = (c, k) => newest(cur.filter(x => x.kind === 'expenses' && x.d.cat === c)).slice(0, k);
  const chosen = [...pickFuel('diesel').slice(0, 6), ...pickFuel('reefer').slice(0, 2), ...pickFuel('def').slice(0, 1),
    ...pickExp('Lumper', 4), ...pickExp('Parking & scales', 2), ...pickExp('Tolls', 2), ...pickExp('Washout', 2), ...pickExp('Truck washes', 1),
    ...pickExp('Repairs', 99), ...pickExp('Tires', 99)];
  const files = [], docs = [];
  const add = (x, i, linked) => {
    const fid = crypto.randomBytes(12).toString('hex'), bytes = receiptPng(receiptLines(x.kind, x.d, i), i + 7);
    const name = x.kind === 'fuel' ? `${String(x.d.loc).split(', ')[0]} receipt` : `${x.d.cat} receipt`;
    files.push([fid, bytes, { type: 'image/png', name, size: bytes.length, created: Date.parse(x.d.date), by: 'demo' }]);
    docs.push([`years/${year}/receipts/r${i}`, { date: x.d.date, asset: fid, type: 'image/png', name, size: bytes.length, expense: linked ? x.id : '', kind: linked ? x.kind : '', note: '', ts: Date.parse(x.d.date) }]);
  };
  chosen.forEach((x, i) => add(x, i, true));
  // Two snapped but not sorted: Cabover can read them into a fuel stop or an expense.
  const day = k => new Date(now.getTime() - k * 864e5).toISOString().slice(0, 10);
  if (day(1).startsWith(String(year))) add({ kind: 'fuel', d: { date: day(1), type: 'diesel', loc: 'Prairie Star Travel Center, Joplin, MO', gal: 131.207, cost: 497.29, trip: '' } }, chosen.length, false);
  if (day(2).startsWith(String(year))) add({ kind: 'expenses', d: { date: day(2), cat: 'Lumper', desc: 'Unload at receiver', cost: 165 } }, chosen.length + 1, false);
  return [files, docs];
}

function createDemo({ config, control, pool, accountsFor, proxy, log }) {
  const note = (...a) => (log.note || log)(...a);
  const host = `${SLUG}.${config.baseDomain}`;

  function record() { return control.bySlug(SLUG); }

  /** Makes sure the demo exists, has this year's sample, has its viewer, and is routed. */
  async function ensure(now = new Date()) {
    let rec = record();
    if (!rec) { rec = control.create({ slug: SLUG, name: NAME, allowReserved: true }); note('Live demo workspace created.'); }
    if (rec.status !== 'active') control.setStatus(rec.id, 'active');
    const ws = pool.get(rec);
    const acc = accountsFor(ws);
    const year = now.getUTCFullYear();
    const want = `${SEED_VERSION}:${year}`;
    if (ws.getSetting('demo_seed') !== want) {
      ws.db.exec("DELETE FROM docs");
      require('node:fs').rmSync(ws.fileDir(), { recursive: true, force: true }); // the old sample's receipt pictures
      const rows = [...sampleYear(year - 2, new Date(Date.UTC(year - 2, 11, 31)), 2), ...sampleYear(year - 1, new Date(Date.UTC(year - 1, 11, 31)), 1), ...sampleYear(year, now)];
      const odo = rows.reduce((a, [p, d]) => (p.startsWith(`years/${year}/fuel/`) && d.odo > a ? d.odo : a), 0);
      const ago = (days) => new Date(now.getTime() - days * 864e5).toISOString().slice(0, 10);
      const service = [
        { id: 'oil', name: 'Oil and filters', everyMiles: 25000, everyMonths: 6, lastOdo: odo - 23400, lastDate: ago(95) },
        { id: 'grease', name: 'Grease the chassis', everyMiles: 15000, everyMonths: 3, lastOdo: odo - 16100, lastDate: ago(70) },
        { id: 'fuelf', name: 'Fuel filters', everyMiles: 50000, everyMonths: 12, lastOdo: odo - 31000, lastDate: ago(130) },
        { id: 'dryer', name: 'Air dryer cartridge', everyMiles: 100000, everyMonths: 12, lastOdo: odo - 41000, lastDate: ago(160) },
        { id: 'dot', name: 'Annual DOT inspection', everyMonths: 12, lastOdo: null, lastDate: ago(300) },
      ];
      const [files, receiptDocs] = demoReceipts(rows, year, now);
      for (const [fid, bytes, meta] of files) ws.putFile(fid, bytes, meta);
      ws.putMany([
        ...rows, ...receiptDocs,
        ['meta/categories', { renamed: {}, hidden: [], custom: ['Truck washes'] }],
        ['meta/features', { students: true }],
        ['meta/maintenance', { items: service }],
        ['meta/fixedTemplate', { items: TEMPLATE }],
        ['meta/years', { years: [String(year - 2), String(year - 1), String(year)] }],
        ['meta/company', { name: 'Red Oak Freight', owner: 'Sam Rivera', phone: '(417) 555-0142', usdot: '3194477', mc: '118204', address: '2210 W Kearney St, Springfield, MO 65803', email: 'sam@redoakfreight.example' }],
      ]);
      ws.setSetting('demo_seed', want);
      note(`Live demo filled with sample years ${year - 2} to ${year}.`);
    }
    if (!demoUser(acc)) acc.create({ username: 'demo', password: crypto.randomBytes(24).toString('base64url'), displayName: 'Demo visitor', role: 'viewer' });
    const routed = await proxy.add(SLUG, host, `${new URL(config.publicUrl || `https://${config.baseDomain}`).protocol}//${host}`);
    control.setProxyState(rec.id, routed);
    return rec;
  }
  const demoUser = acc => acc.list().find(u => u.username === 'demo' && !u.disabled);
  const isDemo = rec => !!rec && rec.slug === SLUG;

  return { ensure, isDemo, demoUser, SLUG, host };
}

module.exports = { createDemo, sampleYear, demoReceipts, receiptLines, DEMO_SLUG: SLUG };
