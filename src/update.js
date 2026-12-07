'use strict';
// Self-hosted copies can check once a day whether a newer Cabover is out. It sends nothing but the request itself
// (no data, no identifiers) and can be turned off: UPDATE_CHECK=0, or the switch in Settings.
const { VERSION } = require('./version');

const newer = (a, b) => { // is a newer than b?
  const p = v => String(v || '').split('.').map(n => parseInt(n, 10) || 0);
  const x = p(a), y = p(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
};

function createUpdateCheck({ url, enabled = true, log = () => {}, skip = () => false }) {
  let latest = null, checkedAt = 0, error = null, timer = null;
  async function check() {
    if (!enabled || !url || skip()) return;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10e3), headers: { Accept: 'application/json' } });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      if (typeof j.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(j.version)) throw new Error('unexpected answer');
      latest = { version: j.version, download: typeof j.download === 'string' && /^https:\/\//.test(j.download) ? j.download : null, notes: typeof j.notes === 'string' ? j.notes.slice(0, 500) : '' };
      error = null;
    } catch (e) { error = e.message; }
    checkedAt = Date.now();
  }
  return {
    status: () => ({ current: VERSION, enabled, latest: latest?.version || null, newer: !!(latest && newer(latest.version, VERSION)), download: latest?.download || null, notes: latest?.notes || '', checkedAt, error }),
    check,
    start() { if (!enabled || !url) return () => {}; const first = setTimeout(check, 30e3); first.unref(); timer = setInterval(check, 24 * 3600e3); timer.unref(); return () => { clearTimeout(first); clearInterval(timer); }; },
  };
}

module.exports = { createUpdateCheck, newer, VERSION };
