// Entries made without signal wait here, on the phone, and are sent in order when it's back.
// Kept in IndexedDB (it holds receipt photos too) and only for this workspace's address.
const DB = 'cabover-outbox', STORE = 'q';
let dbp;
function db() {
  return dbp ||= new Promise((ok, no) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { autoIncrement: true });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction(STORE, mode), s = t.objectStore(STORE);
    const out = fn(s);
    t.oncomplete = () => ok(out && 'result' in out ? out.result : undefined);
    t.onerror = () => no(t.error);
  });
}
const changed = () => dispatchEvent(new Event('outbox'));

/** Adds a waiting request: {type:'doc', method, url, body} or {type:'file', tmp, blob, name, mime}. */
export async function add(item) { await tx('readwrite', s => s.add({ ...item, at: Date.now() })); changed(); }

/** Every waiting request, oldest first, each with its key. */
export async function all() {
  const d = await db();
  return new Promise((ok, no) => {
    const out = [], r = d.transaction(STORE).objectStore(STORE).openCursor();
    r.onsuccess = () => { const c = r.result; if (!c) return ok(out); out.push({ key: c.key, ...c.value }); c.continue(); };
    r.onerror = () => no(r.error);
  });
}
export async function count() { try { return await tx('readonly', s => s.count()); } catch { return 0; } }
async function del(key) { await tx('readwrite', s => s.delete(key)); }
async function put(key, item) { await tx('readwrite', s => s.put(item, key)); }

/** A network failure (no signal), as opposed to the server saying no. */
export const isOffline = e => e instanceof TypeError || e?.name === 'TypeError' || e?.offline;

let flushing = false;
/**
 * Sends what's waiting, oldest first. Stops at the first network failure (still no signal) or when the sign-in has
 * expired, and tries again later. Something the server refuses outright is dropped and reported, so one bad entry
 * can't hold up the rest. Returns {sent, dropped: [messages], stuck: reason|null}.
 */
export async function flush() {
  if (flushing) return { sent: 0, dropped: [], stuck: 'busy' };
  flushing = true;
  const res = { sent: 0, dropped: [], stuck: null };
  try {
    const ids = {}; // photo placeholders → the ids the server gave them
    for (const it of await all()) {
      try {
        if (it.type === 'file') {
          const r = await fetch('/api/files', { method: 'POST', body: it.blob, headers: { 'Content-Type': it.mime || 'application/octet-stream', 'X-File-Name': encodeURIComponent(it.name || 'receipt') } });
          if (r.status === 401) { res.stuck = 'signin'; break; }
          const body = await r.json().catch(() => ({}));
          if (!r.ok) { if (r.status >= 500) { res.stuck = 'server'; break; } res.dropped.push(body.error || 'A receipt photo couldn’t be saved.'); await del(it.key); continue; }
          ids[it.tmp] = body.id;
          // Later entries that point at this photo now point at the real one, even if sending stops halfway.
          for (const { key, ...later } of await all()) if (later.type === 'doc' && later.body?.includes(it.tmp)) await put(key, { ...later, body: later.body.split(it.tmp).join(body.id) });
        } else {
          let body = it.body;
          for (const [tmp, real] of Object.entries(ids)) if (body?.includes(tmp)) body = body.split(tmp).join(real);
          const r = await fetch(it.url, { method: it.method, body, headers: { 'Content-Type': 'application/json' } });
          if (r.status === 401) { res.stuck = 'signin'; break; }
          if (!r.ok) {
            if (r.status >= 500) { res.stuck = 'server'; break; }
            const b = await r.json().catch(() => ({}));
            res.dropped.push(b.error || 'An entry couldn’t be saved.');
          }
        }
        await del(it.key); res.sent++;
      } catch (e) { if (isOffline(e)) { res.stuck = 'offline'; break; } throw e; }
    }
  } finally { flushing = false; changed(); }
  return res;
}
