// One year's records, kept in memory and refreshed live. Paths: years/<year>/<kind>/<id>.
import { api, post } from './api.mjs';
import * as outbox from './outbox.mjs';
import { reshape } from './demoshape.mjs';

export const KINDS = ['fuel', 'trips', 'expenses', 'fixed', 'receipts', 'students', 'studentpay'];
const listeners = new Set();

export const store = {
  year: String(new Date().getFullYear()),
  data: Object.fromEntries(KINDS.map(k => [k, []])),
  settings: {}, ifta: {}, template: { items: [] }, company: {}, years: [], prefs: {},
  loaded: false,
  demo: false, // the live demo: setup changes (features, categories, Home cards) stay in this tab only
};
const DEMO_PREFS = 'cabover-demo-prefs';
const DEMO_IFTA = 'cabover-demo-ifta';
const demoPrefs = () => { try { return JSON.parse(sessionStorage.getItem(DEMO_PREFS) || '{}'); } catch { return {}; } };
const demoIfta = () => { try { return JSON.parse(sessionStorage.getItem(DEMO_IFTA) || '{}'); } catch { return {}; } };

export const onChange = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const notify = () => { for (const fn of listeners) fn(); };

const coll = (y, k) => api(`/api/collection?p=${encodeURIComponent(`years/${y}/${k}`)}`).then(rows => rows.map(r => ({ ...r.data, id: r.id })));
const doc = p => api(`/api/doc?p=${encodeURIComponent(p)}`).then(r => (r.exists ? r.data : null));

export async function load(year = store.year) {
  const [lists, settings, ifta, template, company, years, features, categories, home, carriers, primeCodes, maintenance, menu, reports, breakeven] = await Promise.all([
    Promise.all(KINDS.map(k => coll(year, k))),
    doc(`years/${year}/meta/settings`), doc(`years/${year}/meta/ifta`), doc('meta/fixedTemplate'), doc('meta/company'), doc('meta/years'),
    doc('meta/features'), doc('meta/categories'), doc('meta/home'), doc('meta/carriers'), doc('meta/primeCodes'), doc('meta/maintenance'),
    doc('meta/menu'), doc('meta/reports'), doc('meta/breakeven'),
  ]);
  store.prefs = { features: features || {}, categories: categories || {}, home: home || {}, carriers: carriers || {}, primeCodes: primeCodes || {}, maintenance: maintenance || { items: [] }, menu: menu || {}, reports: reports || {}, breakeven: breakeven || {} };
  if (store.demo) Object.assign(store.prefs, demoPrefs());
  store.year = String(year);
  KINDS.forEach((k, i) => { store.data[k] = lists[i].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))); });
  store.settings = settings || {};
  store.ifta = store.demo ? (demoIfta()[String(year)] || ifta || {}) : (ifta || {});
  store.template = template || { items: [] };
  store.company = company || {};
  const now = String(new Date().getFullYear());
  store.years = [...new Set([...(years?.years || []), now, store.year])].sort().reverse();
  if (store.demo) { demoRaw = { data: { ...store.data }, template: store.template }; demoShape(); }
  await applyWaiting(year);
  store.loaded = true;
  notify();
}

/** The demo's sample as stored, and the same books reshaped for the carrier and share the visitor picked. */
let demoRaw = null;
function demoShape() {
  if (!demoRaw) return;
  const out = reshape(demoRaw, store.prefs.features || {});
  for (const k of KINDS) store.data[k] = out.data[k] || [];
  store.template = out.template;
}

export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const yearOf = r => (/^\d{4}-/.test(r.date || '') ? r.date.slice(0, 4) : store.year);

/** Saves a record in the year of its date. Moving a record to another year removes the old copy. */
export async function save(kind, rec, oldYear) {
  const id = rec.id || newId();
  const { id: _drop, ...data } = rec;
  const y = yearOf(rec);
  await post(`/api/doc?p=${encodeURIComponent(`years/${y}/${kind}/${id}`)}`, data, 'PUT');
  if (oldYear && oldYear !== y) await api(`/api/doc?p=${encodeURIComponent(`years/${oldYear}/${kind}/${id}`)}`, { method: 'DELETE' });
  if (!store.years.includes(y)) {
    store.years = [...new Set([...store.years, y])].sort().reverse();
    post('/api/doc?p=meta%2Fyears', { years: [...store.years].sort() }, 'PUT').catch(() => {});
  }
  if (y === store.year) {
    const list = store.data[kind].filter(r => r.id !== id);
    list.push({ ...data, id });
    store.data[kind] = list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  } else if (oldYear === store.year) {
    store.data[kind] = store.data[kind].filter(r => r.id !== id);
  }
  notify();
  return id;
}

export async function remove(kind, rec) {
  await api(`/api/doc?p=${encodeURIComponent(`years/${yearOf(rec)}/${kind}/${rec.id}`)}`, { method: 'DELETE' });
  store.data[kind] = store.data[kind].filter(r => r.id !== rec.id);
  notify();
}

export async function saveMeta(path, data) {
  if (store.demo) {
    if (/^years\/\d{4}\/meta\/ifta$/.test(path)) {
      const y = path.slice(6, 10);
      store.ifta = data;
      try { sessionStorage.setItem(DEMO_IFTA, JSON.stringify({ ...demoIfta(), [y]: data })); } catch {}
      notify();
      return;
    }
    const k = path.slice(5);
    if (!/^meta\/(features|categories|home|menu|reports|breakeven)$/.test(path)) throw new Error('This is the live demo, so changes are switched off. Start a free trial to keep your own books.');
    store.prefs[k] = data;
    try { sessionStorage.setItem(DEMO_PREFS, JSON.stringify({ ...demoPrefs(), [k]: data })); } catch {}
    if (k === 'features') demoShape(); // picking a carrier or a share reshapes the sample books
    notify();
    return;
  }
  await post(`/api/doc?p=${encodeURIComponent(path)}`, data, 'PUT');
  if (path === 'meta/fixedTemplate') store.template = data;
  else if (path === 'meta/company') store.company = data;
  else if (path.endsWith('/meta/settings')) store.settings = data;
  else if (path.endsWith('/meta/ifta')) store.ifta = data;
  else if (/^meta\/(features|categories|home|menu|reports|breakeven|carriers|primeCodes|maintenance)$/.test(path)) store.prefs[path.slice(5)] = data;
  notify();
}

/** Other devices' changes arrive as events; reload the year shortly after. */
let es, timer;
export function live() {
  es?.close();
  es = new EventSource('/api/events');
  es.onmessage = e => {
    let p = '';
    try { p = JSON.parse(e.data).path; } catch {}
    if (p === '*' || p.startsWith(`years/${store.year}/`) || p.startsWith('meta/')) {
      clearTimeout(timer);
      timer = setTimeout(() => load().catch(() => {}), 400);
    }
  };
}

/** Shows changes still waiting in the outbox (made without signal) on top of what the server last sent. */
async function applyWaiting(year) {
  let waiting = [];
  try { waiting = await outbox.all(); } catch { return; }
  for (const it of waiting) {
    if (it.type !== 'doc') continue;
    const p = new URLSearchParams(it.url.split('?')[1] || '').get('p') || '';
    const m = /^years\/(\d{4})\/(\w+)\/(.+)$/.exec(p);
    let data = null; try { data = it.body ? JSON.parse(it.body) : null; } catch {}
    if (m && m[1] === String(year) && store.data[m[2]]) {
      const list = store.data[m[2]].filter(r => r.id !== m[3]);
      if (it.method === 'PUT' && data) list.push({ ...data, id: m[3] });
      store.data[m[2]] = list.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    } else if (it.method === 'PUT' && data) {
      if (p === 'meta/fixedTemplate') store.template = data;
      else if (p === 'meta/company') store.company = data;
      else if (p === `years/${year}/meta/settings`) store.settings = data;
      else if (/^meta\/(features|categories|home|menu|reports|breakeven|carriers|primeCodes|maintenance)$/.test(p)) store.prefs[p.slice(5)] = data;
    }
  }
}
