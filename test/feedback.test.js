'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { start } = require('./helpers');
const { main: cli } = require('../src/cli');

const OWNER = { username: 'jerry', password: 'long enough password' };

test('feedback: customers send it, see replies, and only their own', async t => {
  const env = { CABOVER_MODE: 'hosted', BASE_DOMAIN: 'cabover.test' };
  const s = await start(env);
  t.after(s.stop);
  const codes = {};
  for (const slug of ['acme', 'bravo']) {
    const lines = [];
    cli(['create', slug], { ...env, DATA_DIR: s.dataDir }, l => lines.push(l));
    codes[slug] = lines.join('\n').match(/Setup code \(valid 7 days\): (\S+)/)[1];
  }
  const acme = s.client('acme.cabover.test'), bravo = s.client('bravo.cabover.test');
  await acme.post('/api/setup', { ...OWNER, code: codes.acme });
  await bravo.post('/api/setup', { ...OWNER, code: codes.bravo });
  assert.deepEqual((await acme.get('/api/session')).json.feedback, { unread: 0 });

  assert.equal((await acme.post('/api/feedback', { body: '   ' })).status, 400, 'an empty message is refused');
  let r = await acme.post('/api/feedback', { body: 'The fuel page is great. Can it show DEF separately?', page: 'fuel' });
  assert.equal(r.status, 200, r.text);
  const id = r.json.id;
  const c = s.app.control;
  assert.equal(c.feedbackUnreadForAdmin(), 1);
  const row = c.feedbackGet(id);
  assert.equal(row.page, 'fuel');
  assert.match(row.user_name, /\(acme\)$/);

  // The operators reply (what the dashboard's Send reply does): the customer sees a new reply.
  c.feedbackMsg(id, true, 'Cabover', 'Good idea, it’s on the list.');
  assert.equal(c.feedbackUnreadForAdmin(), 0);
  assert.deepEqual((await acme.get('/api/session')).json.feedback, { unread: 1 });
  r = await acme.get('/api/feedback');
  assert.equal(r.json.threads.length, 1);
  assert.deepEqual(r.json.threads[0].messages.map(m => [m.fromAdmin, m.body]), [[false, 'The fuel page is great. Can it show DEF separately?'], [true, 'Good idea, it’s on the list.']]);
  await acme.post('/api/feedback/read', { id });
  assert.deepEqual((await acme.get('/api/session')).json.feedback, { unread: 0 });

  // Another business can't see it or answer it.
  assert.equal((await bravo.get('/api/feedback')).json.threads.length, 0);
  assert.equal((await bravo.post('/api/feedback/reply', { id, body: 'hi' })).status, 404);
  // The customer answers back; it's new for the operators again and reopens if it was done.
  c.feedbackStatus(id, 'closed');
  assert.equal((await acme.post('/api/feedback/reply', { id, body: 'Thanks!' })).status, 200);
  assert.equal(c.feedbackGet(id).status, 'open');
  assert.equal(c.feedbackUnreadForAdmin(), 1);

  // Removing a workspace removes its feedback too.
  const ws = c.bySlug('acme');
  c.deleteWorkspaceRecord(ws.id);
  assert.equal(c.feedbackGet(id), null);
  assert.equal(c.db.prepare('SELECT COUNT(*) n FROM feedback_msgs').get().n, 0);
});

test('feedback is off in a self-hosted copy', async t => {
  const s = await start();
  t.after(s.stop);
  const web = s.client();
  await web.post('/api/setup', { ...OWNER, code: s.app.setupCodes.default });
  assert.equal((await web.get('/api/session')).json.feedback, null);
  assert.equal((await web.post('/api/feedback', { body: 'hello' })).status, 404);
});
