'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');

const OWNER = { username: 'jerry', password: 'long enough password', displayName: 'Jerry' };
const tokenOf = link => new URL(link).searchParams.get('t');

test('people: invite with a one-time link, roles, switch off, owners protected', async t => {
  const s = await start({ CABOVER_NO_SCHEDULE: '1' });
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });

  // Invite: no password anywhere; the link sets it once.
  let r = await web.post('/api/users', { username: 'Dana', displayName: 'Dana', role: 'admin', email: 'dana@example.test' });
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.user.invited, true);
  assert.equal(r.json.emailed, false, 'email is not set up in this test');
  assert.match(r.json.link, /\/reset\?t=[a-f0-9]{64}&w=1$/);
  assert.ok(!/password/i.test(JSON.stringify(r.json.user)));
  const dana = r.json.user;
  const list = (await web.get('/api/users')).json;
  assert.equal(list.users.find(u => u.id === dana.id).email, 'dana@example.test');
  const d = s.client();
  assert.equal((await d.post('/api/login', { username: 'dana', password: 'whatever you like' })).status, 401);
  assert.equal((await d.post('/api/password/reset', { token: tokenOf(r.json.link), password: 'dana chooses this one' })).status, 200);
  assert.equal((await d.post('/api/password/reset', { token: tokenOf(r.json.link), password: 'again and again!!' })).status, 400, 'once only');
  assert.equal((await d.post('/api/login', { username: 'dana', password: 'dana chooses this one' })).status, 200);
  assert.equal((await web.get('/api/users')).json.users.find(u => u.id === dana.id).invited, false);

  // Admins can't touch owners or make owners; nobody changes their own role or switches themselves off.
  const jerry = list.users.find(u => u.username === 'jerry');
  assert.equal((await d.raw(`/api/users/${jerry.id}`, { method: 'PATCH', body: Buffer.from(JSON.stringify({ role: 'member' })), headers: { 'Content-Type': 'application/json' } })).status, 403);
  assert.equal((await d.post('/api/users', { username: 'boss2', displayName: 'Boss', role: 'owner' })).status, 403);
  assert.equal((await d.raw(`/api/users/${jerry.id}/link`, { method: 'POST' })).status, 403);
  const patch = (c, id, body) => c.raw(`/api/users/${id}`, { method: 'PATCH', body: Buffer.from(JSON.stringify(body)), headers: { 'Content-Type': 'application/json' } });
  assert.equal((await patch(web, jerry.id, { role: 'admin' })).status, 409, 'not your own role');
  assert.equal((await patch(web, jerry.id, { disabled: true })).status, 409, 'not yourself');

  // An admin manages a member: role change, switch off (signs them out), password link refused while off.
  r = await d.post('/api/users', { username: 'sam', displayName: 'Sam', role: 'member' });
  const sam = r.json.user;
  const sc = s.client();
  await sc.post('/api/password/reset', { token: tokenOf(r.json.link), password: 'sam has a password' });
  await sc.post('/api/login', { username: 'sam', password: 'sam has a password' });
  assert.ok((await sc.get('/api/session')).json.user);
  assert.equal((await patch(d, sam.id, { role: 'viewer' })).json.user.role, 'viewer');
  assert.equal((await patch(d, sam.id, { disabled: true })).json.user.disabled, true);
  assert.equal((await sc.get('/api/session')).json.user, null, 'signed out when switched off');
  assert.equal((await sc.post('/api/login', { username: 'sam', password: 'sam has a password' })).status, 401);
  assert.equal((await d.raw(`/api/users/${sam.id}/link`, { method: 'POST' })).status, 409);
  await patch(d, sam.id, { disabled: false });
  r = await d.raw(`/api/users/${sam.id}/link`, { method: 'POST' });
  assert.equal(r.json.hours, 24);
  assert.doesNotMatch(r.json.link, /&w=1/);

  // Always one active owner: the only owner can't be demoted by another owner either.
  r = await web.post('/api/users', { username: 'kim', displayName: 'Kim', role: 'owner' });
  const kim = r.json.user;
  const kc = s.client();
  await kc.post('/api/password/reset', { token: tokenOf(r.json.link), password: 'kim the co-owner' });
  await kc.post('/api/login', { username: 'kim', password: 'kim the co-owner' });
  assert.equal((await patch(kc, jerry.id, { role: 'admin' })).status, 200, 'two owners: one can step down');
  assert.equal((await patch(web, kim.id, { disabled: true })).status, 403, 'jerry is an admin now');
  assert.equal((await patch(kc, jerry.id, { role: 'owner' })).status, 200);
  await patch(kc, jerry.id, { role: 'admin' });
  const err = await patch(web, kim.id, { role: 'member' });
  assert.equal(err.status, 403);
  // Only one owner left (kim): kim can't step down.
  assert.equal((await patch(kc, kim.id, { role: 'admin' })).status, 409);
  // Viewers and members can't see the list.
  await sc.post('/api/login', { username: 'sam', password: 'sam has a password' });
  assert.equal((await sc.get('/api/users')).status, 403);
});
