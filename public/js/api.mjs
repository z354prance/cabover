// Talking to the Cabover server. Without signal, changes to records (and receipt photos) wait on the phone
// in the outbox and are sent when it's back; anything else asks to try again later.
import * as outbox from './outbox.mjs';

const OFFLINE_MSG = 'No signal right now. Try again when you’re back online.';
const queueable = (url, method) => /^\/api\/doc\?/.test(url) && (method === 'PUT' || method === 'DELETE');

export async function api(url, opt = {}) {
  const method = (opt.method || 'GET').toUpperCase();
  let r;
  try {
    r = await fetch(url, { ...opt, headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  } catch (e) {
    if (!outbox.isOffline(e)) throw e;
    if (queueable(url, method)) { await outbox.add({ type: 'doc', method, url, body: opt.body ?? null }); return { ok: true, queued: true }; }
    throw Object.assign(new Error(OFFLINE_MSG), { offline: true });
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || 'Something went wrong. Please try again.'), { status: r.status });
  return body;
}
export const post = (url, data, method = 'POST') => api(url, { method, body: JSON.stringify(data ?? {}) });
export const get = url => api(url);

/** Uploads a receipt file; returns {id, type, name, size}. Without signal it waits in the outbox under a placeholder id. */
export async function uploadFile(file) {
  let r;
  try {
    r = await fetch('/api/files', {
      method: 'POST', body: file,
      headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'receipt') },
    });
  } catch (e) {
    if (!outbox.isOffline(e)) throw e;
    const tmp = 'pending-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    await outbox.add({ type: 'file', tmp, blob: file, name: file.name || 'receipt', mime: file.type || '' });
    return { id: tmp, type: file.type, name: file.name || 'receipt', size: file.size, queued: true };
  }
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || 'The upload didn’t work.');
  return body;
}
