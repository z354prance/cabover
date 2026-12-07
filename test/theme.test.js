'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const { PRESETS, buildTheme, contrastWarnings, validateTheme, themeCss } = require('../src/theme');
const { start } = require('./helpers');

test('every ready-made look is readable in light and dark mode', () => {
  for (const id of Object.keys(PRESETS)) assert.deepEqual(contrastWarnings(buildTheme({ preset: id })), [], id);
});

test('any accent colour is made readable, in every look', () => {
  const accents = ['#ffeb3b', '#000000', '#ffffff', '#ff00ff', '#00ff00', '#1f5fa8', '#808080', '#8a6a00', '#40e0d0'];
  for (const id of Object.keys(PRESETS)) for (const a of accents) {
    const t = buildTheme({ preset: id, accent: a });
    assert.deepEqual(contrastWarnings(t), [], `${id} + ${a}`);
    assert.equal(t.look.accent, a);
  }
  assert.throws(() => buildTheme({ preset: 'nope' }), /Unknown look/);
  assert.throws(() => buildTheme({ accent: 'red' }), /#1a2b3c/);
  assert.throws(() => buildTheme({ corners: 'wavy' }), /corner/);
  // The chosen look survives validation; garbage in it is dropped.
  assert.deepEqual(validateTheme(buildTheme({ preset: 'plum', corners: 'round' })).look, { preset: 'plum', accent: null, corners: 'round' });
  assert.equal(validateTheme({ ...buildTheme(), look: { preset: '<script>' } }).look, undefined);
  assert.match(themeCss(buildTheme({ preset: 'highway', corners: 'square' })), /--radius:2px;.*--c-accent:light-dark\(#1f5fa8,#6aa8ec\)/);
});

function png(w, h) {
  const crc = b => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); } return ~c >>> 0; };
  const chunk = (t, d) => { const len = Buffer.alloc(4); len.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x7f); for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

test('branding: save a look, upload a logo, icons and manifest follow', async t => {
  const s = await start({ CABOVER_NO_SCHEDULE: '1' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { username: 'jerry', password: 'long enough password', displayName: 'Jerry', code: s.app.setupCodes.default });
  const b = (await web.get('/api/branding')).json;
  assert.equal(b.presets.length, 6); assert.equal(b.logo, null);
  const pv = await web.post('/api/branding/preview', { look: { preset: 'evergreen', accent: '#1f5fa8' } });
  assert.equal(pv.json.theme.colors.accent[0], '#1f5fa8');
  let r = await web.put('/api/branding', { name: 'Acme Freight', shortName: 'Acme', look: { preset: 'evergreen', accent: '#1f5fa8', corners: 'round', font: 'slab' } });
  assert.equal(r.status, 200, r.text);
  assert.match((await web.get('/theme.css')).text, /--radius:22px/);
  assert.equal((await web.get('/api/branding')).json.theme.look.preset, 'evergreen');

  // No logo yet: Cabover's icons.
  assert.equal((await web.get('/brand-logo')).status, 404);
  assert.equal((await web.get('/icon-192.png')).status, 200);
  const logo = png(40, 20).toString('base64'), i192 = png(192, 192).toString('base64'), i512 = png(512, 512).toString('base64');
  assert.equal((await web.put('/api/branding/logo', { logo: Buffer.from('<svg onload=alert(1)>').toString('base64'), icon192: i192, icon512: i512 })).status, 400, 'no SVG or junk');
  r = await web.put('/api/branding/logo', { logo, icon192: i192, icon512: i512 });
  assert.equal(r.status, 200, r.text);
  const got = await web.get('/brand-logo');
  assert.equal(got.headers['content-type'], 'image/png');
  assert.match(got.headers['content-security-policy'], /sandbox/);
  const anon = s.client();
  assert.equal((await anon.get('/brand-logo')).status, 200, 'the sign-in page can show it');
  assert.equal((await anon.get('/api/session')).json.logo, r.json.logo);
  const man = (await anon.get('/manifest.webmanifest')).json;
  assert.equal(man.short_name, 'Acme');
  assert.match(man.icons[0].src, /^\/icon-192\.png\?v=\d+$/);
  // Members can't change branding.
  await web.post('/api/users', { username: 'sam', displayName: 'Sam', role: 'member', password: 'sam has a password' });
  const sam = s.client(); await sam.post('/api/login', { username: 'sam', password: 'sam has a password' });
  assert.equal((await sam.put('/api/branding/logo', { logo, icon192: i192, icon512: i512 })).status, 403);
  assert.equal((await sam.put('/api/branding', { name: 'x', look: { preset: 'plum' } })).status, 403);
  assert.equal((await web.del('/api/branding/logo')).status, 200);
  assert.equal((await web.get('/brand-logo')).status, 404);
});
