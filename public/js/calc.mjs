// Cabover's numbers. Pure functions over one year's records.
// Record shapes:
//   fuel      {date, type: diesel|reefer|def, trip, loc, gal, cost, ppg, odo, miles, partial}
//   trips     {trip, date, pickup, delivery, customer, lineHaul, fsc, other, revenue, actual, trailer, fuelCost?}
//   expenses  {date, cost, desc, cat, trip, student}
//   fixed     {date, note, items:[{name, amt, group}], fuelDiscount, credits:[{name, amt}], source, weeks}
//   studentpay{date, student, wages, taxes, workComp, other, trainingPay}

export const n = v => (v === '' || v == null || Number.isNaN(+v) ? 0 : +v);
export const CATS = ['Lumper', 'Washout', 'Repairs', 'Tires', 'Students', 'Insurance', 'Permits & fees', 'Tolls', 'Parking & scales', 'Cash fuel', 'Meals', 'Lodging & laundry', 'Phone & tech', 'Supplies', 'Other'];
export const GROUPS = ['Truck payment & lease', 'Insurance', 'Permits & road taxes', 'Prime fees & services', 'Health', 'Mileage charge', 'Repairs (Prime shop)', 'Claims & damage', 'Other fixed'];
export const FUEL_TYPES = { diesel: 'Diesel', reefer: 'Reefer', def: 'DEF' };
export const TAX_DEFAULTS = { rate: 80, pct: 80, set: 25 }; // per diem $/day, deductible %, set-aside % of profit

export const tripKey = t => String(t ?? '').trim();
export const fxSum = d => (d.items || []).reduce((a, i) => a + n(i.amt), 0);
export const fxCred = d => (d.credits || []).reduce((a, c) => a + n(c.amt), 0);
export const fxDisc = d => n(d.fuelDiscount);
export const spCost = p => n(p.wages) + n(p.taxes) + n(p.workComp) + n(p.other);
export const tripRevenue = t => (t.revenue != null && t.revenue !== '' ? n(t.revenue) : n(t.lineHaul) + n(t.fsc) + n(t.other));
export const mpgOf = f => (f.miles && f.gal && !f.partial ? n(f.miles) / n(f.gal) : null);
const monthOf = d => (d ? +String(d).slice(5, 7) - 1 : -1);

/** Miles since the previous full diesel fill, from odometers, for a new fill-up. */
export function milesSinceLastFill(fuel, odo, date, excludeId) {
  if (!n(odo)) return null;
  const prev = fuel.filter(f => f.id !== excludeId && f.type === 'diesel' && n(f.odo) && !f.partial && n(f.odo) < n(odo) && (!date || !f.date || f.date <= date))
    .sort((a, b) => n(b.odo) - n(a.odo))[0];
  return prev ? n(odo) - n(prev.odo) : null;
}

/** Fuel and expenses grouped by trip number. */
export function byTrip(D) {
  const fuel = {}, exp = {};
  for (const f of D.fuel) { const k = tripKey(f.trip); if (k) fuel[k] = (fuel[k] || 0) + n(f.cost); }
  for (const e of D.expenses) { const k = tripKey(e.trip); if (k) exp[k] = (exp[k] || 0) + n(e.cost); }
  return { fuel, exp };
}

/** One trip: pay, its fuel and expenses, what was kept, and the rate per mile. */
export function tripCalc(t, idx) {
  const k = tripKey(t.trip);
  const fuel = t.fuelCost != null && t.fuelCost !== '' ? n(t.fuelCost) : (idx.fuel[k] || 0);
  const exp = idx.exp[k] || 0, pay = tripRevenue(t);
  return { pay, fuel, exp, kept: pay - fuel - exp, rpm: n(t.actual) ? pay / n(t.actual) : null };
}

export function totals(D) {
  const freight = D.trips.reduce((a, t) => a + tripRevenue(t), 0);
  const train = (D.studentpay || []).reduce((a, p) => a + n(p.trainingPay), 0);
  const cred = D.fixed.reduce((a, d) => a + fxCred(d), 0);
  const fuelLog = D.fuel.reduce((a, f) => a + n(f.cost), 0);
  const disc = D.fixed.reduce((a, d) => a + fxDisc(d), 0);
  const exp = D.expenses.reduce((a, e) => a + n(e.cost), 0);
  const fixed = D.fixed.reduce((a, d) => a + fxSum(d), 0);
  const stud = (D.studentpay || []).reduce((a, p) => a + spCost(p), 0);
  const miles = D.trips.reduce((a, t) => a + n(t.actual), 0);
  const diesel = D.fuel.filter(f => f.type === 'diesel');
  const full = diesel.filter(mpgOf);
  const gal = diesel.reduce((a, f) => a + n(f.gal), 0);
  const rev = freight + train + cred, fuel = fuelLog - disc;
  const costs = fuel + exp + fixed + stud;
  return {
    freight, train, cred, rev, fuelLog, disc, fuel, exp, fixed, stud, costs, net: rev - costs, miles,
    mpg: full.length ? full.reduce((a, f) => a + n(f.miles), 0) / full.reduce((a, f) => a + n(f.gal), 0) : null,
    ppg: gal ? diesel.reduce((a, f) => a + n(f.cost), 0) / gal : null,
    keptPerMile: miles ? (rev - costs) / miles : null,
    revPerMile: miles ? rev / miles : null,
    breakEven: miles ? costs / miles : null, // the rate per mile that just covers every cost
    weeks: D.fixed.reduce((a, d) => a + (n(d.weeks) || 1), 0),
  };
}

export function monthly(D) {
  const m = Array.from({ length: 12 }, () => ({ rev: 0, fuel: 0, exp: 0, fixed: 0, stud: 0 }));
  for (const t of D.trips) { const i = monthOf(t.date); if (i >= 0) m[i].rev += tripRevenue(t); }
  for (const f of D.fuel) { const i = monthOf(f.date); if (i >= 0) m[i].fuel += n(f.cost); }
  for (const e of D.expenses) { const i = monthOf(e.date); if (i >= 0) m[i].exp += n(e.cost); }
  for (const d of D.fixed) { const i = monthOf(d.date); if (i >= 0) { m[i].fixed += fxSum(d); m[i].fuel -= fxDisc(d); m[i].rev += fxCred(d); } }
  for (const p of D.studentpay || []) { const i = monthOf(p.date); if (i >= 0) { m[i].stud += spCost(p); m[i].rev += n(p.trainingPay); } }
  for (const x of m) x.net = x.rev - x.fuel - x.exp - x.fixed - x.stud;
  return m;
}

/** Days away from home, estimated from dates with fuel or expenses (short gaps count as on the road). */
export function estDays(D, inRange = () => true) {
  const ds = [...new Set([...D.fuel, ...D.expenses].map(r => r.date).filter(d => d && inRange(d)))].sort();
  let days = 0;
  for (let i = 0; i < ds.length; i++) {
    days++;
    if (i) { const gap = (new Date(ds[i]) - new Date(ds[i - 1])) / 864e5; if (gap > 1 && gap <= 3) days += gap - 1; }
  }
  return days;
}

const QUARTERS = [[0, 1, 2], [3, 4], [5, 6, 7], [8, 9, 10, 11]]; // IRS estimated-tax periods
const DUE = y => [`${y}-04-15`, `${y}-06-15`, `${y}-09-15`, `${+y + 1}-01-15`];
const PERIOD = ['Jan–Mar', 'Apr–May', 'Jun–Aug', 'Sep–Dec'];

/** Profit after per diem, self-employment tax, the set-aside, and quarterly payments. Planning numbers only. */
export function taxes(D, year, settings = {}) {
  const s = { ...TAX_DEFAULTS, ...settings };
  const T = totals(D), m = monthly(D);
  const est = estDays(D);
  const days = s.days != null && s.days !== '' ? n(s.days) : est;
  const perDiem = days * n(s.rate) * n(s.pct) / 100;
  const profit = T.net - perDiem;
  const se = Math.max(0, profit * 0.9235 * 0.153);
  const aside = Math.max(0, profit * n(s.set) / 100);
  const due = DUE(year);
  const quarters = QUARTERS.map((months, i) => {
    const inQ = d => months.includes(monthOf(d));
    const qDays = est ? estDays(D, inQ) / est * days : 0;
    const p = months.reduce((a, k) => a + m[k].net, 0) - qDays * n(s.rate) * n(s.pct) / 100;
    return { q: i + 1, period: PERIOD[i], due: due[i], profit: p, aside: Math.max(0, p * n(s.set) / 100) };
  });
  return { settings: s, T, est, days, perDiem, profit, se, aside, quarters };
}

/** The next estimated payment on or after `today` (YYYY-MM-DD). */
export function nextPayment(tax, today) {
  return tax.quarters.find(q => q.due >= today) || null;
}

/* ---------- the week, a load check, and maintenance ---------- */
const addDays = (d, k) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + k); return x.toISOString().slice(0, 10); };

/** The Monday–Sunday week holding `day` (YYYY-MM-DD). */
export function weekOf(day) {
  const dow = (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
  const from = addDays(day, -dow);
  return { from, to: addDays(from, 6) };
}

/** Only the records dated from..to (inclusive). */
export function inRange(D, from, to) {
  const keep = r => r.date && r.date >= from && r.date <= to;
  return Object.fromEntries(Object.entries(D).map(([k, v]) => [k, Array.isArray(v) ? v.filter(keep) : v]));
}

/** This week so far against all of last week: what was kept, miles, rate, fuel, and the best-paying load. */
export function weekSummary(D, today) {
  const cur = weekOf(today), prev = weekOf(addDays(cur.from, -7));
  const now = inRange(D, cur.from, today), before = inRange(D, prev.from, prev.to);
  const idx = byTrip(D);
  const best = now.trips.map(t => ({ t, c: tripCalc(t, idx) })).filter(x => x.c.rpm != null).sort((a, b) => b.c.rpm - a.c.rpm)[0] || null;
  const fixedIn = r => r.fixed.length > 0;
  return { from: cur.from, to: cur.to, prevFrom: prev.from, prevTo: prev.to, now: totals(now), before: totals(before), best, loads: now.trips.length, settled: fixedIn(now) };
}

/** What this business's loads cost per mile, from its own records: the starting point for a load check. */
export function costRates(D) {
  const T = totals(D);
  const diesel = D.fuel.filter(f => f.type === 'diesel');
  const gal = diesel.reduce((a, f) => a + n(f.gal), 0), dCost = diesel.reduce((a, f) => a + n(f.cost), 0);
  const otherFuel = T.fuelLog - dCost; // reefer and DEF
  return {
    year: { miles: T.miles, breakEven: T.breakEven },
    mpg: T.mpg ? Math.round(T.mpg * 10) / 10 : null,
    price: gal ? Math.round(Math.max(0, dCost - T.disc) / gal * 1000) / 1000 : null, // after fuel discounts
    running: T.miles ? Math.round((T.exp + otherFuel) / T.miles * 1000) / 1000 : null, // road expenses, reefer, DEF
    fixed: T.miles ? Math.round((T.fixed + T.stud) / T.miles * 1000) / 1000 : null, // truck, insurance and other weekly costs
  };
}

/** Is this load worth it? Pay against fuel, running costs, its share of fixed costs and any extras. */
export function loadCheck({ pay, loaded, deadhead = 0, extra = 0 }, r) {
  const miles = n(loaded) + n(deadhead);
  const gal = n(r.mpg) ? miles / n(r.mpg) : 0;
  const fuel = gal * n(r.price), running = miles * n(r.running), fixed = miles * n(r.fixed);
  const costs = fuel + running + fixed + n(extra);
  return {
    miles, gal, fuel, running, fixed, extra: n(extra), costs,
    kept: n(pay) - costs, beforeFixed: n(pay) - costs + fixed,
    perMile: miles ? n(pay) / miles : null, perLoaded: n(loaded) ? n(pay) / n(loaded) : null,
    breakEvenPay: costs, breakEvenRate: miles ? costs / miles : null,
  };
}

/** The highest odometer reading logged (fuel stops), the truck's current miles as far as Cabover knows. */
export const lastOdometer = D => D.fuel.reduce((a, f) => Math.max(a, n(f.odo)), 0) || null;

/** Where a service item stands: miles and days left until it's due (negative when overdue). */
export function serviceDue(item, odo, today) {
  const miles = n(item.everyMiles) && n(item.lastOdo) && odo ? n(item.lastOdo) + n(item.everyMiles) - odo : null;
  let days = null;
  if (n(item.everyMonths) && item.lastDate) {
    const d = new Date(item.lastDate + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() + n(item.everyMonths));
    days = Math.round((d - new Date(today + 'T12:00:00Z')) / 864e5);
  }
  const over = (miles != null && miles < 0) || (days != null && days < 0);
  const soon = !over && ((miles != null && miles <= Math.max(1000, n(item.everyMiles) * 0.1)) || (days != null && days <= 14));
  return { miles, days, state: over ? 'over' : soon ? 'soon' : miles == null && days == null ? 'unknown' : 'ok' };
}

/** Starting intervals for a typical over-the-road diesel tractor. Every truck's manual differs: edit to match. */
export const SERVICE_STARTERS = [
  { name: 'Oil and filters', everyMiles: 25000, everyMonths: 6 },
  { name: 'Fuel filters', everyMiles: 50000, everyMonths: 12 },
  { name: 'Grease the chassis', everyMiles: 15000, everyMonths: 3 },
  { name: 'Air dryer cartridge', everyMiles: 100000, everyMonths: 12 },
  { name: 'Annual DOT inspection', everyMonths: 12 },
  { name: 'Coolant check', everyMiles: 50000, everyMonths: 12 },
];
