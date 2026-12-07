// How this business runs Cabover: features on or off, its expense categories, and what Home shows.
// Kept as records (meta/features, meta/categories, meta/home), so they sync live and travel in backups.
import { store } from './store.mjs';
import * as C from './calc.mjs';

export const FEATURES = [
  { id: 'prime', name: 'Prime settlements', note: 'Prime’s fee groups and reading Prime statement PDFs', on: true },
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
export const groups = () => C.GROUPS.filter(g => g !== 'Prime fees & services' || on('prime'));
/** Tax settings with per diem left out when that feature is off. */
export const taxSettings = () => (on('perDiem') ? store.settings : { ...store.settings, rate: 0 });
/** Break-even: worked out from the books (every cost ÷ miles), unless the business set its own rate (Settings → How you run). */
export const breakEvenRate = () => { const b = store.prefs.breakeven; return b?.mode === 'manual' && +b.rate > 0 ? +b.rate : null; };
export const breakEven = T => breakEvenRate() ?? T.breakEven;
export const homeShows = id => !(store.prefs.home?.hidden || []).includes(id);
