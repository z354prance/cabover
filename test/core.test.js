'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const c = require('../src/crypto');
const { DEFAULT_THEME, validateTheme, themeCss, contrastWarnings } = require('../src/theme');
const { Control } = require('../src/control');
const { WorkspacePool } = require('../src/workspace');
const { clientIp, hashPassword, verifyPassword } = require('../src/auth');
const { loadConfig } = require('../src/config');

test('seal and open round-trip; wrong key or wrong place fails', () => {
  const k = c.newKey();
  const s = c.seal(k, 'hello', 'ws1:doc:a/b');
  assert.equal(c.open(k, s, 'ws1:doc:a/b').toString(), 'hello');
  assert.throws(() => c.open(c.newKey(), s, 'ws1:doc:a/b'));
  assert.throws(() => c.open(k, s, 'ws2:doc:a/b'), 'a value moved to another place must not open');
  const bad = Buffer.from(s); bad[bad.length - 1] ^= 1;
  assert.throws(() => c.open(k, bad, 'ws1:doc:a/b'), 'tampering is detected');
});

test('wrapped keys only unwrap for their owner', () => {
  const master = c.newKey(), data = c.newKey();
  const w = c.wrapKey(master, data, 'abc');
  assert.deepEqual(c.unwrapKey(master, w, 'abc'), data);
  assert.throws(() => c.unwrapKey(master, w, 'xyz'));
});

test('passwords hash and verify', () => {
  const h = hashPassword('correct horse battery');
  assert.ok(verifyPassword('correct horse battery', h));
  assert.ok(!verifyPassword('wrong password here', h));
});

test('default theme is valid and readable in both modes', () => {
  assert.deepEqual(validateTheme(DEFAULT_THEME).colors.bg, DEFAULT_THEME.colors.bg);
  assert.deepEqual(contrastWarnings(DEFAULT_THEME), []);
  const css = themeCss(DEFAULT_THEME);
  assert.match(css, /--c-accent-ink:light-dark\(#ffffff,#1a120c\);/);
});

test('themes reject anything that could escape CSS', () => {
  const evil = structuredClone(DEFAULT_THEME);
  evil.colors.bg = ['red;}body{display:none', '#000000'];
  assert.throws(() => validateTheme(evil));
  assert.throws(() => validateTheme({ font: 'Comic Sans' }));
  assert.throws(() => validateTheme({ radius: 99 }));
  const low = structuredClone(DEFAULT_THEME); low.colors.ink = ['#eeeeee', '#f5ead3'];
  assert.ok(contrastWarnings(low).some(w => w.text === 'ink' && w.mode === 'light'));
});

test('client address ignores X-Forwarded-For unless a proxy is trusted', () => {
  const req = { socket: { remoteAddress: '10.0.0.5' }, headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' } };
  assert.equal(clientIp(req, 0), '10.0.0.5');
  assert.equal(clientIp(req, 1), '203.0.113.9', 'one trusted proxy: the address it saw');
  assert.equal(clientIp(req, 2), '6.6.6.6');
  assert.equal(clientIp(req, 3), '10.0.0.5', 'a chain shorter than the proxies is not trusted');
});

test('config validates its settings', () => {
  assert.throws(() => loadConfig({ CABOVER_MODE: 'hosted' }), /BASE_DOMAIN/);
  assert.throws(() => loadConfig({ TRUST_PROXY: 'yes' }));
  assert.equal(loadConfig({ CABOVER_MODE: 'hosted', BASE_DOMAIN: '.Cabover.cc.' }).baseDomain, 'cabover.cc');
});

test('records are encrypted on disk and stay in their own workspace', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-ws-'));
  try {
    const control = new Control(dir, c.newKey());
    const pool = new WorkspacePool(control);
    const a = pool.get(control.create({ slug: 'alpha', name: 'Alpha Freight' }));
    const b = pool.get(control.create({ slug: 'bravo' }));
    a.putDoc('fuel/1', { vendor: 'PLAINTEXT-MARKER-XYZ', gallons: 120 });
    assert.deepEqual(a.getDoc('fuel/1'), { vendor: 'PLAINTEXT-MARKER-XYZ', gallons: 120 });
    assert.equal(b.getDoc('fuel/1'), undefined);
    assert.deepEqual(a.listDocs('fuel').map(d => d.id), ['1']);
    a.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const raw = fs.readFileSync(path.join(control.workspaceDir(a.id), 'workspace.db'));
    assert.ok(!raw.includes('PLAINTEXT-MARKER-XYZ'), 'the record must not be readable in the file');
    // A row copied into another workspace's file can't be opened there.
    const row = a.db.prepare('SELECT data FROM docs WHERE path=?').get('fuel/1');
    b.db.prepare('INSERT INTO docs(path,coll,id,data,updated) VALUES(?,?,?,?,?)').run('fuel/1', 'fuel', '1', row.data, Date.now());
    assert.throws(() => b.getDoc('fuel/1'));
    assert.throws(() => control.create({ slug: 'alpha' }), /taken/);
    assert.throws(() => control.create({ slug: 'www' }), /reserved/);
    assert.throws(() => control.create({ slug: 'Bad Slug!' }));
    pool.closeAll(); control.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('idle workspaces are closed and reopen on the next visit; live ones stay open', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { Control } = require('../src/control');
  const { WorkspacePool } = require('../src/workspace');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cabover-pool-'));
  const c = new Control(dir, require('node:crypto').randomBytes(32));
  const pool = new WorkspacePool(c, { idleMs: 1000 });
  const a = c.create({ slug: 'alpha', name: 'A' }), b = c.create({ slug: 'bravo', name: 'B' });
  pool.get(a).putDoc('trips/t1', { miles: 5 });
  const wb = pool.get(b); const off = wb.onChange(() => {});
  assert.equal(pool.sweep(Date.now() + 500), 0, 'not idle yet');
  assert.equal(pool.sweep(Date.now() + 5000), 1, 'alpha closed; bravo has someone watching');
  assert.ok(!pool.open.has(a.id) && pool.open.has(b.id));
  assert.equal(pool.get(a).getDoc('trips/t1').miles, 5, 'reopens with its data');
  off(); assert.equal(pool.sweep(Date.now() + 5000), 2);
  assert.equal(pool.peek(a, ws => ws.getDoc('trips/t1').miles), 5);
  assert.equal(pool.open.size, 0, 'peek leaves it closed');
  pool.closeAll(); c.close(); fs.rmSync(dir, { recursive: true, force: true });
});
