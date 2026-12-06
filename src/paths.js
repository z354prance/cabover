'use strict';
// Record paths look like "fuel/abc123" (a document) or "fuel" (a collection), up to 8 levels deep.
const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;

function splitPath(p, wantDoc) {
  if (typeof p !== 'string' || p.length > 1000) return null;
  const s = p.split('/');
  if (s.length > 16 || !s.every(x => SEG.test(x) && x !== '.' && x !== '..')) return null;
  if (wantDoc ? s.length % 2 : !(s.length % 2)) return null;
  return wantDoc ? { coll: s.slice(0, -1).join('/'), id: s[s.length - 1] } : { coll: p };
}

module.exports = { splitPath };
