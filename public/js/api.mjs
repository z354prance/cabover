// Talking to the Cabover server.

export async function api(url, opt = {}) {
  const r = await fetch(url, { ...opt, headers: { 'Content-Type': 'application/json', ...(opt.headers || {}) } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(body.error || 'Something went wrong. Please try again.'), { status: r.status });
  return body;
}
export const post = (url, data, method = 'POST') => api(url, { method, body: JSON.stringify(data ?? {}) });
export const get = url => api(url);

/** Uploads a receipt file; returns {id, type, name, size}. */
export async function uploadFile(file) {
  const r = await fetch('/api/files', {
    method: 'POST', body: file,
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'receipt') },
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.error || 'The upload didn’t work.');
  return body;
}
