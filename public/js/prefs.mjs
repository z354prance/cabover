// How this business runs Cabover: features on or off, its expense categories, and what Home shows.
// Kept as records (meta/features, meta/categories, meta/home), so they sync live and travel in backups.
import { store } from './store.mjs';
import * as C from './calc.mjs';

/**
 * The carrier the business is leased to. It sets the fee groups for settlement lines, the starter usual week,
 * what the statement and load-paperwork readers offer first, and the usual share of line haul.
 * Saved in meta/features as `carrier`; businesses from before this follow their old Prime switch.
 */
const T = (name, group) => ({ name, group, amt: null });
export const CARRIERS = {
  prime: {
    name: 'Prime Inc.', note: 'Leased to Prime: Prime’s fee groups, and Prime statement PDFs read automatically.',
    groups: ['Truck payment & lease', 'Insurance', 'Permits & road taxes', 'Prime fees & services', 'Health', 'Mileage charge', 'Repairs (Prime shop)', 'Claims & damage', 'Other fixed'],
    starter: [T('Truck lease', 'Truck payment & lease'), T('Occupational accident', 'Insurance'), T('Physical damage', 'Insurance'), T('Base plate & permits', 'Permits & road taxes'), T('Satellite & trip pak', 'Prime fees & services'), T('Health plan', 'Health'), T('Mileage charge', 'Mileage charge')],
  },
  landstar: {
    name: 'Landstar (BCO)', note: 'Paid a share of each load’s line haul; reads Landstar rate confirmations and BCO Load Detail sheets.', pct: 72,
    groups: ['Truck payment & lease', 'Insurance', 'Permits & road taxes', 'Landstar fees & services', 'Trailer rental', 'Driver pay & payroll taxes', 'Health', 'Repairs', 'Claims & damage', 'Other fixed'],
    starter: [T('Truck payment', 'Truck payment & lease'), T('Physical damage & liability insurance', 'Insurance'), T('APU', 'Truck payment & lease'), T('CPP', 'Landstar fees & services'), T('Driver payroll & taxes', 'Driver pay & payroll taxes'), T('Health insurance', 'Health'), T('Permits', 'Permits & road taxes'), T('Trailer payment', 'Trailer rental'), T('Weekly dues', 'Landstar fees & services')],
  },
  other: {
    name: 'Another carrier', note: 'Any carrier: teach the statement reader your settlement once, and it remembers.',
    groups: ['Truck payment & lease', 'Insurance', 'Permits & road taxes', 'Carrier fees & services', 'Trailer rental', 'Driver pay & payroll taxes', 'Health', 'Mileage charge', 'Repairs', 'Claims & damage', 'Other fixed'],
    starter: [T('Truck payment', 'Truck payment & lease'), T('Insurance', 'Insurance'), T('Plates & permits', 'Permits & road taxes'), T('ELD & communications', 'Carrier fees & services'), T('Trailer rental', 'Trailer rental'), T('Health insurance', 'Health')],
  },
};
export function carrier() {
  const f = store.prefs.features || {};
  return CARRIERS[f.carrier] ? f.carrier : f.prime === false ? 'other' : 'prime';
}
/** Your share of each load's line haul, as a percent (100 when you keep all of it). Each load can override it. */
export function payPct() {
  const v = Number(store.prefs.features?.payPct);
  return v > 0 && v <= 100 ? v : 100;
}

export const FEATURES = [
  { id: 'students', name: 'Trainer & students', note: 'Student pay, training income and the students report', on: null },
  { id: 'reefer', name: 'Reefer fuel', note: 'Log reefer gallons separately from diesel', on: true },
  { id: 'byState', name: 'Fuel by state', note: 'Gallons by state for fuel-tax (IFTA) reporting', on: true },
  { id: 'perDiem', name: 'Per diem', note: 'Days on the road and the meal deduction in tax estimates', on: true },
];
export const HOME_CARDS = [
  { id: 'dollar', name: 'Where each dollar went' },
  { id: 'week', name: 'This week' },
  { id: 'kpis', name: 'Per mile, this month and fuel' },
  { id: 'chart', name: 'Money in and out, by month' },
  { id: 'diesel', name: 'Diesel price paid, by month' },
  { id: 'cats', name: 'Where expenses went' },
  { id: 'latest', name: 'Latest entries' },
  { id: 'receipts', name: 'Receipts to sort' },
  { id: 'service', name: 'Maintenance coming due' },
  { id: 'losing', name: 'Trips below break-even' },
];
/**
 * Home, under "You keep": blocks in the business's order. Some can be full width, two thirds or one third on a computer
 * (narrow ones sit side by side). "Needs a look" gathers maintenance, receipts and losing trips (each switchable).
 */
export const HOME_BLOCKS = [
  { id: 'week', name: 'This week', sizes: null },
  { id: 'needs', name: 'Needs a look', note: 'A ticker of what’s due or waiting', sizes: null },
  { id: 'kpis', name: 'Per mile, this month and fuel', sizes: null },
  { id: 'chart', name: 'Money in and out, by month', sizes: ['full', 'wide', 'narrow'], size: 'wide' },
  { id: 'diesel', name: 'Diesel price paid, by month', sizes: ['full', 'wide', 'narrow'], size: 'narrow' },
  { id: 'latest', name: 'Latest entries', sizes: ['full', 'wide', 'narrow'], size: 'wide' },
  { id: 'cats', name: 'Where expenses went', sizes: ['full', 'wide', 'narrow'], size: 'narrow' },
  { id: 'goal', name: 'Covering your fixed costs, by month', sizes: ['full', 'wide', 'narrow'], size: 'wide' },
  { id: 'split', name: 'Who gets the load money', note: 'Shows once loads have a booked line haul and your %', sizes: ['full', 'wide', 'narrow'], size: 'narrow' },
  { id: 'fsc', name: 'Fuel surcharge against fuel', note: 'Shows once trips have a fuel surcharge', sizes: ['full', 'wide', 'narrow'], size: 'full' },
];
export const SIZE_NAMES = { full: 'Full', wide: 'Two thirds', narrow: 'One third' };
export const homeOrder = () => {
  const saved = (store.prefs.home?.order || []).filter(id => HOME_BLOCKS.some(b => b.id === id));
  return [...saved, ...HOME_BLOCKS.map(b => b.id).filter(id => !saved.includes(id))];
};
export const homeSize = id => {
  const b = HOME_BLOCKS.find(x => x.id === id), v = store.prefs.home?.sizes?.[id];
  return b?.sizes?.includes(v) ? v : (b?.size || 'full');
};

/** Every screen the menu can list (Settings stays at the bottom of the sidebar, always). */
export const MENU = [
  { id: '', name: 'Home', icon: 'home' }, { id: 'trips', name: 'Trips', icon: 'truck' }, { id: 'fuel', name: 'Fuel', icon: 'fuel' },
  { id: 'expenses', name: 'Expenses', icon: 'receipt' }, { id: 'fixed', name: 'Costs & settlements', short: 'Settlements', icon: 'week' },
  { id: 'receipts', name: 'Receipts', icon: 'camera' }, { id: 'money', name: 'Money & taxes', short: 'Money', icon: 'money' },
  { id: 'loadcheck', name: 'Load check', icon: 'calc' }, { id: 'maintenance', name: 'Maintenance', short: 'Service', icon: 'wrench' },
  { id: 'reports', name: 'Reports', icon: 'doc' }, { id: 'students', name: 'Students', icon: 'user', feature: 'students' },
];
const menuCfg = () => store.prefs.menu || {};
/** The sidebar, in the business's order, without hidden items (Home can't be hidden) or switched-off features. */
export function menuItems({ all = false } = {}) {
  const order = (menuCfg().order || []).filter(id => MENU.some(m => m.id === id));
  const list = [...order, ...MENU.map(m => m.id).filter(id => !order.includes(id))].map(id => MENU.find(m => m.id === id));
  return list.filter(m => (!m.feature || on(m.feature)) && (all || m.id === '' || !(menuCfg().hidden || []).includes(m.id)));
}
export const menuHidden = id => id !== '' && (menuCfg().hidden || []).includes(id);
/** The phone tab bar: three picks around the + button, then More. */
export const TAB_DEFAULT = ['', 'trips', 'money'];
export function tabPicks() {
  const t = menuCfg().tabs;
  const ok = Array.isArray(t) && t.length === 3 && t.every(id => MENU.some(m => m.id === id && (!m.feature || on(m.feature))));
  return ok ? t : TAB_DEFAULT;
}

/** Is a feature on? Trainer & students turns itself on once there are student records, unless switched off. */
export function on(id) {
  if (id === 'prime') return carrier() === 'prime';
  const set = store.prefs.features?.[id];
  if (typeof set === 'boolean') return set;
  if (id === 'students') return !!(store.data.students.length || store.data.studentpay.length);
  return FEATURES.find(f => f.id === id)?.on ?? true;
}

/* ---- expense categories: renamed (shown under a new name), hidden, and the business's own ---- */
const cats = () => ({ renamed: {}, hidden: [], custom: [], ...(store.prefs.categories || {}) });
export const catLabel = key => cats().renamed[key] || key || 'Other';
/** Categories to choose from, in order. `keep` stays listed even if hidden (an entry already using it). */
export function catList(keep) {
  const c = cats();
  const base = C.CATS.filter(k => (k !== 'Students' || on('students')) && !c.hidden.includes(k));
  const list = [...base.filter(k => k !== 'Other'), ...c.custom.filter(k => !c.hidden.includes(k)), 'Other'];
  if (keep && !list.includes(keep)) list.unshift(keep);
  return list;
}
export const allCats = () => [...C.CATS, ...cats().custom];
export const catsConfig = cats;

export const fuelTypes = () => Object.fromEntries(Object.entries(C.FUEL_TYPES).filter(([k]) => k !== 'reefer' || on('reefer')));
/** Fee groups for settlement lines: the carrier's, plus any group the usual week already uses. */
export const groups = () => [...new Set([...CARRIERS[carrier()].groups, ...(store.template.items || []).map(i => i.group).filter(Boolean)])];
/** Tax settings with per diem left out when that feature is off. */
export const taxSettings = () => (on('perDiem') ? store.settings : { ...store.settings, rate: 0 });
/** Break-even: worked out from the books (every cost ÷ miles), unless the business set its own rate (Settings → How you run). */
export const breakEvenRate = () => { const b = store.prefs.breakeven; return b?.mode === 'manual' && +b.rate > 0 ? +b.rate : null; };
export const breakEven = T => breakEvenRate() ?? T.breakEven;
export const homeShows = id => !(store.prefs.home?.hidden || []).includes(id);
