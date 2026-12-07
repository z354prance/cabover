'use strict';
// The live demo at demo.<BASE_DOMAIN>: one shared, look-only workspace holding a made-up driver's year.
// Visitors are signed in as a viewer with one click; nothing they do can change it (the app refuses every change
// for this workspace). The sample year is rebuilt when Cabover starts in a new year or the sample changes.
const crypto = require('node:crypto');

const SLUG = 'demo';
const SEED_VERSION = 4;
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
const STOPS = ['Pilot, Joplin, MO', 'Love’s, Amarillo, TX', 'TA, Gary, IN', 'Pilot, Nashville, TN', 'Love’s, Laramie, WY', 'Flying J, Tucson, AZ',
  'Pilot, Little Rock, AR', 'TA, Ontario, CA', 'Love’s, Oklahoma City, OK', 'Pilot, Carlisle, PA', 'Flying J, Salt Lake City, UT', 'Love’s, Ennis, TX'];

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
    const home = week % 6 === 5 && end.getTime() <= until.getTime(); // a week home every six weeks (never the week in progress)
    let weekMiles = 0;
    const nums = [];
    const loads = home ? 0 : 3;
    for (let i = 0; i < loads; i++) {
      const [from, to, customer] = LANES[lane]; const miles = MILES[lane] + Math.round((r() - 0.5) * 40);
      lane = (lane + 1) % LANES.length;
      const day = new Date(end.getTime() - (6 - i * 2) * 864e5);
      const lineHaul = cents(miles * (1.5 + r() * 0.26) * lift), fsc = cents(miles * (0.44 + r() * 0.08)), other = r() < 0.2 ? pick([75, 100, 150]) : null;
      tripNo += 1 + Math.floor(r() * 9); nums.push(String(tripNo));
      put('trips', `d${week}t${i}`, { trip: String(tripNo), date: iso(day), pickup: from, delivery: to, customer, trailer: `R${53000 + Math.floor(r() * 900)}`,
        lineHaul, fsc, other, revenue: cents(lineHaul + fsc + (other || 0)), actual: miles });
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
      put('fuel', `d${week}f${f}`, { date: iso(day), type: 'diesel', trip: nums[Math.min(f, nums.length - 1)] || '', loc: pick(STOPS), gal, cost: cents(gal * ppg), ppg, odo, miles, partial: false });
      if (f === 0 && week % 2 === 0) put('fuel', `d${week}def`, { date: iso(day), type: 'def', trip: '', loc: pick(STOPS), gal: 10, cost: cents(10 * (3.9 + r() * 0.6)), ppg: null, odo: null, miles: null, partial: false });
    }
    // The settlement week: fixed costs, a fuel discount, and a mileage charge for maintenance.
    const items = TEMPLATE.map(i => ({ ...i }));
    if (weekMiles) items.push({ name: 'Maintenance escrow', amt: cents(weekMiles * 0.06), group: 'Mileage charge' });
    put('fixed', `d${week}w`, { date: iso(end), items, fuelDiscount: home ? 0 : cents(60 + r() * 80), credits: !home && r() < 0.25 ? [{ name: 'Safety bonus', amt: 150 }] : [],
      note: home ? 'Home time' : '', source: 'manual', weeks: 1 });
    // Road expenses.
    const exp = (cat, cost, desc, d = 2, trip = '') => put('expenses', `d${week}e${cat.replace(/\W/g, '')}${Math.floor(r() * 1e6)}`, { date: iso(new Date(end.getTime() - d * 864e5)), cost: cents(cost), cat, desc, trip });
    if (!home) {
      if (r() < 0.35) exp('Lumper', 65 + r() * 110, 'Unload at receiver', 3, pick(nums));
      if (r() < 0.6) exp('Parking & scales', 14.5, 'CAT scale', 4);
      if (r() < 0.35) exp('Tolls', 18 + r() * 60, pick(['PA Turnpike', 'Ohio Turnpike', 'Kansas Turnpike', 'Oklahoma Turnpike']), 1, pick(nums));
      if (r() < 0.25) exp('Washout', 45 + r() * 30, 'Trailer washout', 2, pick(nums));
      exp('Meals', 38 + r() * 40, 'Groceries & meals on the road', 0);
      if (r() < 0.15) exp('Lodging & laundry', 12 + r() * 10, 'Laundry', 1);
    }
    if (week % 4 === 1) exp('Phone & tech', 89.99, 'Phone & hotspot', 5);
    if (week % 13 === 7) exp('Repairs', 180 + r() * 420, pick(['Air leak repair', 'Brake chamber', 'Headlight & wiring', 'Alternator belt']), 3);
    if (week === 19 || week === 41) exp('Tires', 1260 + r() * 300, 'Two steer tires, mounted', 2);
    if (!ago && week >= 14 && week <= 25) {
      // A student rides along for twelve weeks; the carrier pays training pay that more than covers their wages.
      const wages = home ? 0 : cents(700 + r() * 120);
      if (wages) put('studentpay', `d${week}sp`, { date: iso(end), student: 'stu1', wages, taxes: cents(wages * 0.0765), workComp: 18.4, other: 0, trainingPay: cents(wages * 1.35), note: '' });
    }
    if (week % 9 === 3) exp('Supplies', 25 + r() * 45, pick(['Straps & bungees', 'Gloves & wipers', 'Light bulbs & fuses']), 2);
  }
  if (!ago && until >= new Date(Date.UTC(year, 3, 10))) put('students', 'stu1', { name: 'Jordan Ellis', start: `${year}-04-06`, end: `${year}-06-26`, notes: 'Finished training, now a company driver', date: `${year}-04-06` });
  return out;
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
      ws.putMany([
        ...rows,
        ['meta/maintenance', { items: service }],
        ['meta/fixedTemplate', { items: TEMPLATE }],
        ['meta/years', { years: [String(year - 2), String(year - 1), String(year)] }],
        ['meta/company', { name: 'Red Oak Freight', owner: 'Sam Rivera' }],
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

module.exports = { createDemo, sampleYear, DEMO_SLUG: SLUG };
