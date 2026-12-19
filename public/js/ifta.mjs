// IFTA (International Fuel Tax Agreement) quarterly fuel-tax calculation.
// Pure functions over one year's records + optional per-quarter overrides/rates.
import * as C from './calc.mjs';

export const IFTA_QUARTERS = [
  { q: 1, key: 'q1', label: 'Q1', months: [0, 1, 2], period: 'Jan–Mar', due: y => `${y}-04-30` },
  { q: 2, key: 'q2', label: 'Q2', months: [3, 4, 5], period: 'Apr–Jun', due: y => `${y}-07-31` },
  { q: 3, key: 'q3', label: 'Q3', months: [6, 7, 8], period: 'Jul–Sep', due: y => `${y}-10-31` },
  { q: 4, key: 'q4', label: 'Q4', months: [9, 10, 11], period: 'Oct–Dec', due: y => `${+y + 1}-01-31` },
];

/**
 * Starter US 48-state IFTA diesel tax rates ($/gal) and surcharges.
 * Rates change quarterly; users can override any jurisdiction's rate per quarter.
 * Note: OR is a weight-mile state ($0 IFTA diesel rate); IN, KY, VA have separate surcharges.
 */
export const IFTA_RATES = {
  AL: { name: 'Alabama', rate: 0.30, surcharge: 0 },
  AR: { name: 'Arkansas', rate: 0.285, surcharge: 0 },
  AZ: { name: 'Arizona', rate: 0.26, surcharge: 0 },
  CA: { name: 'California', rate: 0.99, surcharge: 0 },
  CO: { name: 'Colorado', rate: 0.205, surcharge: 0 },
  CT: { name: 'Connecticut', rate: 0.492, surcharge: 0 },
  DE: { name: 'Delaware', rate: 0.22, surcharge: 0 },
  FL: { name: 'Florida', rate: 0.3827, surcharge: 0 },
  GA: { name: 'Georgia', rate: 0.362, surcharge: 0 },
  IA: { name: 'Iowa', rate: 0.325, surcharge: 0 },
  ID: { name: 'Idaho', rate: 0.32, surcharge: 0 },
  IL: { name: 'Illinois', rate: 0.785, surcharge: 0 },
  IN: { name: 'Indiana', rate: 0.59, surcharge: 0 },
  KS: { name: 'Kansas', rate: 0.26, surcharge: 0 },
  KY: { name: 'Kentucky', rate: 0.246, surcharge: 0.102 },
  LA: { name: 'Louisiana', rate: 0.20, surcharge: 0 },
  MA: { name: 'Massachusetts', rate: 0.24, surcharge: 0 },
  MD: { name: 'Maryland', rate: 0.4685, surcharge: 0 },
  ME: { name: 'Maine', rate: 0.312, surcharge: 0 },
  MI: { name: 'Michigan', rate: 0.463, surcharge: 0 },
  MN: { name: 'Minnesota', rate: 0.285, surcharge: 0 },
  MO: { name: 'Missouri', rate: 0.27, surcharge: 0 },
  MS: { name: 'Mississippi', rate: 0.18, surcharge: 0 },
  MT: { name: 'Montana', rate: 0.2975, surcharge: 0 },
  NC: { name: 'North Carolina', rate: 0.404, surcharge: 0 },
  ND: { name: 'North Dakota', rate: 0.23, surcharge: 0 },
  NE: { name: 'Nebraska', rate: 0.29, surcharge: 0 },
  NH: { name: 'New Hampshire', rate: 0.222, surcharge: 0 },
  NJ: { name: 'New Jersey', rate: 0.494, surcharge: 0 },
  NM: { name: 'New Mexico', rate: 0.21, surcharge: 0 },
  NV: { name: 'Nevada', rate: 0.27, surcharge: 0 },
  NY: { name: 'New York', rate: 0.3995, surcharge: 0 },
  OH: { name: 'Ohio', rate: 0.47, surcharge: 0 },
  OK: { name: 'Oklahoma', rate: 0.19, surcharge: 0 },
  OR: { name: 'Oregon', rate: 0.0, surcharge: 0 },
  PA: { name: 'Pennsylvania', rate: 0.741, surcharge: 0 },
  RI: { name: 'Rhode Island', rate: 0.37, surcharge: 0 },
  SC: { name: 'South Carolina', rate: 0.28, surcharge: 0 },
  SD: { name: 'South Dakota', rate: 0.28, surcharge: 0 },
  TN: { name: 'Tennessee', rate: 0.27, surcharge: 0 },
  TX: { name: 'Texas', rate: 0.20, surcharge: 0 },
  UT: { name: 'Utah', rate: 0.365, surcharge: 0 },
  VA: { name: 'Virginia', rate: 0.318, surcharge: 0.145 },
  VT: { name: 'Vermont', rate: 0.31, surcharge: 0 },
  WA: { name: 'Washington', rate: 0.494, surcharge: 0 },
  WI: { name: 'Wisconsin', rate: 0.329, surcharge: 0 },
  WV: { name: 'West Virginia', rate: 0.357, surcharge: 0 },
  WY: { name: 'Wyoming', rate: 0.24, surcharge: 0 },
};

export const IFTA_STATES = Object.keys(IFTA_RATES).sort();

/** Extracts the 2-letter state code from the end of a fill-up location, e.g. "Pilot, Joplin, MO" -> "MO". */
export function parseState(loc) {
  const m = String(loc || '').trim().match(/\b([A-Z]{2})\b\s*$/i);
  return m ? m[1].toUpperCase() : null;
}

const monthOf = d => (d && /^\d{4}-\d{2}/.test(String(d)) ? +String(d).slice(5, 7) - 1 : -1);

/** Current IFTA quarter (1..4) for a YYYY-MM-DD date string. */
export function quarterOf(dateStr) {
  const m = monthOf(dateStr);
  return m >= 0 ? Math.floor(m / 3) + 1 : 1;
}

/**
 * Calculates one IFTA quarter (q = 1..4) from a year's records and optional quarterly overrides.
 *
 * `iftaMeta` shape (saved at `years/<year>/meta/ifta`):
 *   { q1: { miles: { MO: 1200 }, rates: { MO: { rate: 0.27, surcharge: 0 } }, mpgOverride: null }, ... }
 */
export function calcIftaQuarter(D, year, q = 1, iftaMeta = {}) {
  const metaQ = IFTA_QUARTERS.find(x => x.q === Number(q)) || IFTA_QUARTERS[0];
  const saved = (iftaMeta && iftaMeta[metaQ.key]) || {};
  const savedMiles = saved.miles || {};
  const savedRates = saved.rates || {};
  const inQ = r => metaQ.months.includes(monthOf(r.date));

  // 1. Tax-paid highway diesel gallons by state (excludes reefer & DEF).
  const fuelByState = {};
  let totalGal = 0, unknownGal = 0, unknownFills = 0;
  for (const f of (D.fuel || [])) {
    if (f.type !== 'diesel' || !inQ(f)) continue;
    const gal = C.n(f.gal);
    if (!gal) continue;
    totalGal += gal;
    const st = parseState(f.loc);
    if (st) fuelByState[st] = (fuelByState[st] || 0) + gal;
    else { unknownGal += gal; unknownFills++; }
  }

  // 2. Per-trip state miles logged on trips in this quarter + total trip miles for reference.
  const tripStateMiles = {};
  let tripTotalMiles = 0;
  for (const t of (D.trips || [])) {
    if (!inQ(t)) continue;
    tripTotalMiles += C.n(t.actual);
    if (t.stateMiles && typeof t.stateMiles === 'object') {
      for (const [rawSt, mi] of Object.entries(t.stateMiles)) {
        const st = String(rawSt || '').trim().toUpperCase();
        const v = C.n(mi);
        if (/^[A-Z]{2}$/.test(st) && v > 0) tripStateMiles[st] = (tripStateMiles[st] || 0) + v;
      }
    }
  }

  // 3. Union of all jurisdictions seen in fuel, trips, or manual overrides.
  const allStates = new Set([
    ...Object.keys(fuelByState),
    ...Object.keys(tripStateMiles),
    ...Object.keys(savedMiles).map(s => s.toUpperCase()),
  ]);

  let totalMiles = 0;
  const rawRows = [...allStates].sort().map(st => {
    const hasOverride = savedMiles[st] !== undefined && savedMiles[st] !== null && savedMiles[st] !== '';
    const tripMi = tripStateMiles[st] || 0;
    const miles = hasOverride ? Math.max(0, C.n(savedMiles[st])) : tripMi;
    const taxPaidGal = fuelByState[st] || 0;
    totalMiles += miles;
    const base = IFTA_RATES[st] || { name: st, rate: 0, surcharge: 0 };
    const ovRate = savedRates[st] || {};
    const rate = ovRate.rate !== undefined && ovRate.rate !== null && ovRate.rate !== '' ? C.n(ovRate.rate) : base.rate;
    const surcharge = ovRate.surcharge !== undefined && ovRate.surcharge !== null && ovRate.surcharge !== '' ? C.n(ovRate.surcharge) : base.surcharge;
    const customRate = (ovRate.rate !== undefined && ovRate.rate !== null && ovRate.rate !== '') || (ovRate.surcharge !== undefined && ovRate.surcharge !== null && ovRate.surcharge !== '');
    return {
      state: st,
      name: base.name,
      miles,
      tripMiles: tripMi,
      source: hasOverride ? 'override' : (tripMi > 0 ? 'trips' : 'fuel'),
      taxPaidGal,
      rate,
      surcharge,
      customRate,
    };
  });

  // 4. Fleet MPG (IFTA standard rounds to 2 decimal places).
  const mpgOverride = saved.mpgOverride !== undefined && saved.mpgOverride !== null && saved.mpgOverride !== '' ? C.n(saved.mpgOverride) : null;
  const computedMpg = totalGal > 0 && totalMiles > 0 ? Math.round((totalMiles / totalGal) * 100) / 100 : 0;
  const fleetMpg = mpgOverride && mpgOverride > 0 ? Math.round(mpgOverride * 100) / 100 : computedMpg;

  // 5. Per-jurisdiction taxable gallons, net gallons, tax, and surcharge.
  let totalTaxableGal = 0, totalTaxPaidGal = 0, totalNetTaxableGal = 0, totalTaxDue = 0, totalSurchargeDue = 0;
  const rows = rawRows.map(r => {
    const taxableGal = fleetMpg > 0 ? r.miles / fleetMpg : 0;
    const netTaxableGal = taxableGal - r.taxPaidGal;
    const taxDue = netTaxableGal * r.rate;
    const surchargeDue = taxableGal * r.surcharge;
    const totalDue = taxDue + surchargeDue;
    totalTaxableGal += taxableGal;
    totalTaxPaidGal += r.taxPaidGal;
    totalNetTaxableGal += netTaxableGal;
    totalTaxDue += taxDue;
    totalSurchargeDue += surchargeDue;
    return { ...r, taxableGal, netTaxableGal, taxDue, surchargeDue, totalDue };
  });

  return {
    year: String(year),
    q: metaQ.q,
    key: metaQ.key,
    label: `${metaQ.label} ${year}`,
    period: metaQ.period,
    due: metaQ.due(year),
    rows,
    totalMiles,
    tripTotalMiles,
    totalGal,
    unknownGal,
    unknownFills,
    fleetMpg,
    computedMpg,
    mpgOverride,
    totalTaxableGal,
    totalTaxPaidGal,
    totalNetTaxableGal,
    totalTaxDue,
    totalSurchargeDue,
    netBalance: totalTaxDue + totalSurchargeDue,
  };
}
