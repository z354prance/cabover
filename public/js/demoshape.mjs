// The live demo's books, reshaped for the carrier a visitor picks (Prime, Landstar, or another carrier) and the
// share of line haul they set. The sample is written as a Prime driver's; this rewrites it in the browser so the
// same year reads like a Landstar BCO's or anyone else's: freight bill numbers with agent codes, line haul booked and
// your %, load numbers, the carrier's fee groups. What you were paid stays the same, so every total still matches.
// Names here (agents, load numbers) are made up.

const AGENTS = [['BSL', 'Bluestem Logistics - BSL'], ['RVR', 'Red River Freight - RVR'], ['OKG', 'Ozark Gateway Transport - OKG'], ['PLN', 'Plains Line Agency - PLN'], ['GLF', 'Gulf Coast Cargo - GLF']];
const hash = s => { let x = 2166136261; for (const c of String(s)) { x ^= c.charCodeAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };
const r2 = v => Math.round(v * 100) / 100;

/** The fee group a Prime group becomes for another carrier. */
function regroup(group, car) {
  if (car === 'prime') return group;
  if (group === 'Prime fees & services') return car === 'landstar' ? 'Landstar fees & services' : 'Carrier fees & services';
  if (group === 'Repairs (Prime shop)') return 'Repairs';
  if (group === 'Mileage charge' && car === 'landstar') return 'Trailer rental';
  return group;
}
function rename(name, car) {
  if (car === 'prime') return name;
  if (car === 'landstar') {
    if (/satellite|trip pak/i.test(name)) return 'Weekly dues';
    if (/maintenance escrow/i.test(name)) return 'Trailer rental';
    if (/mileage charge/i.test(name)) return 'Trailer rental';
  }
  return String(name).replace(/\bPrime\b\s*/g, '');
}

/** New trip numbers: Landstar's are a 3-letter agent code and a 7-digit freight bill. */
function tripNumbers(trips, car) {
  const map = {};
  if (car !== 'landstar') return map;
  for (const t of trips) {
    if (!t.trip || map[t.trip]) continue;
    const h = hash(t.trip), [code] = AGENTS[h % AGENTS.length];
    map[t.trip] = code + String(5000000 + (h % 1999999)).padStart(7, '0');
  }
  return map;
}

/**
 * The demo's records as the visitor has set it up. `raw` is the sample as stored: {data, template}.
 * Returns {data, template} without changing `raw`.
 */
export function reshape(raw, features = {}) {
  // The same rules as Settings: an old Prime switch turned off means another carrier.
  const car = ['prime', 'landstar', 'other'].includes(features.carrier) ? features.carrier : features.prime === false ? 'other' : 'prime';
  const pct = Number(features.payPct);
  const share = pct > 0 && pct < 100 ? pct : 100;
  const nums = tripNumbers(raw.data.trips || [], car);
  const reTrip = t => (t && nums[t]) || t;
  const data = {};
  for (const [k, list] of Object.entries(raw.data)) data[k] = list.map(r => ({ ...r }));
  for (const t of data.trips) {
    const h = hash(t.trip || t.id);
    if (car === 'landstar') {
      t.trip = reTrip(t.trip); t.agent = AGENTS[h % AGENTS.length][1]; t.load = String(27000000 + (h % 900000));
    } else if (car === 'other') {
      t.load = 'LD-' + String(40000 + (h % 50000));
    }
    if (share < 100 && t.lineHaul != null) {
      // What you were paid stays the same: the booked line haul is what that pay is your share of.
      t.pct = share; t.gross = r2(+t.lineHaul / share * 100);
    }
  }
  for (const k of ['fuel', 'expenses', 'receipts']) for (const r of data[k] || []) if (r.trip) r.trip = reTrip(r.trip);
  for (const w of data.fixed) {
    w.items = (w.items || []).map(i => ({ ...i, name: rename(i.name, car), group: regroup(i.group, car) }));
    w.credits = (w.credits || []).map(c => ({ ...c, name: rename(c.name, car) }));
    if (car !== 'prime' && w.source === 'prime') w.source = 'statement';
  }
  const template = { ...raw.template, items: (raw.template.items || []).map(i => ({ ...i, name: rename(i.name, car), group: regroup(i.group, car) })) };
  return { data, template };
}

/** A made-up rate confirmation, as pdf.js would give its lines, so demo visitors can try the paperwork reader. */
export function sampleLines(car, date) {
  const [m, d, y] = [+date.slice(5, 7), +date.slice(8, 10), date.slice(0, 4)];
  const us = `${m}/${d}/${y}`;
  if (car === 'landstar') return [
    'Landstar - BSL Customer Rate Confirmation Agreement',
    'FREIGHT BILL NUMBER: 6123457', `Date: ${us}`, 'Load Number: 27344120',
    'Agency Information', 'Name: BSL',
    'Billing Information', 'Company: PRAIRIE MILLS SUPPLY CO',
    'Load Origin Load Destination',
    'City, State ZIP: JOPLIN, MO 64801 City, State ZIP: MEMPHIS, TN 38118',
    `Pickup Date/Time: ${us} 08:00`, 'Total Miles: 438',
    'Rate Summary', 'Invoice Line Haul Invoice Accessorial Total Revenue', '$1,540.00 $376.55 $1,916.55',
    'Accessorials', 'Description Quantity Revenue', 'FUEL SURCHARGE 451 $331.55', 'DETENTION 1 $45.00', 'Total: $376.55',
    'Equipment', 'Trailer Type Trailer Truck Operator(s) Container', 'VAN 1 583001',
  ];
  return [
    'Bluestem Brokerage Rate Confirmation', `Load # BB-${String(m).padStart(2, '0')}${d}18`, `Ship Date: ${us}`,
    'Shipper:', 'Prairie Mills Supply Co', 'Joplin, MO 64801', 'Consignee:', 'Riverbend Grocers', 'Memphis, TN 38118',
    'Miles: 438', 'Line Haul $1,540.00', 'Fuel Surcharge $331.55', 'Total Carrier Pay $1,916.55',
  ];
}
