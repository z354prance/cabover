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
  { id: 'trips', name: 'Trips: best and worst' },
  { id: 'diesel', name: 'Diesel price paid, by month' },
  { id: 'cats', name: 'Where expenses went' },
  { id: 'latest', name: 'Latest entries' },
  { id: 'tax', name: 'Tax set-aside' },
  { id: 'receipts', name: 'Receipts to sort' },
  { id: 'service', name: 'Maintenance coming due' },
];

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
export const homeShows = id => !(store.prefs.home?.hidden || []).includes(id);
