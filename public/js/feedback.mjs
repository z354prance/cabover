// Feedback: send a note to the people who run Cabover, and read their replies. Hosted only (not the demo, not a
// self-hosted copy). Each message starts a conversation; replies arrive here and light up the feedback button.
import { h, toast } from './ui.mjs';
import { api, post } from './api.mjs';

let unread = 0, lastCheck = Date.now();
const badges = new Set();
const paintBadges = () => { for (const b of badges) { b.textContent = unread ? String(unread) : ''; b.hidden = !unread; } };

/** A small count of unread replies, kept up to date. */
export function badge() { const b = h('span', { class: 'fb-badge', 'aria-label': 'unread replies', hidden: true }); badges.add(b); paintBadges(); return b; }
export function setUnread(n) { unread = n || 0; paintBadges(); }
/** Checks for replies when the tab comes back after a while (no constant polling). */
export function watch() {
  const check = () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 10 * 60e3) return;
    lastCheck = Date.now();
    api('/api/feedback').then(r => setUnread(r.threads.filter(t => t.unread).length)).catch(() => {});
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
}
/** Remembers where you were, so the operators know which screen the feedback is about. */
export const from = () => { try { sessionStorage.setItem('cabover-fb-from', location.hash.replace(/^#\/?/, '').split('?')[0] || 'home'); } catch {} };

const when = ts => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export function view(ctx, title) {
  const root = h('div', { class: 'fbk' });
  let page = ''; try { page = sessionStorage.getItem('cabover-fb-from') || ''; } catch {}
  const text = h('textarea', { rows: 5, maxlength: 4000, placeholder: 'Something that didn’t work, an idea, a question…', 'aria-label': 'Your feedback' });
  const err = h('p', { class: 'error', role: 'alert' });
  const send = h('button', { type: 'submit' }, 'Send feedback');
  const list = h('div', { class: 'fbk-list' }, h('p', { class: 'muted' }, 'Loading…'));
  const load = () => api('/api/feedback').then(r => {
    const threads = r.threads;
    setUnread(0);
    for (const t of threads.filter(x => x.unread)) post('/api/feedback/read', { id: t.id }).catch(() => {});
    list.replaceChildren(...(threads.length ? [h('h2', {}, 'Your conversations'), ...threads.map(t => conv(t))] : []));
  }).catch(x => list.replaceChildren(h('p', { class: 'error' }, x.message)));
  const conv = t => {
    const reply = h('textarea', { rows: 2, maxlength: 4000, placeholder: 'Reply…', 'aria-label': 'Reply' });
    const e2 = h('p', { class: 'error', role: 'alert' });
    return h('section', { class: 'card fbk-t' + (t.unread ? ' new' : '') },
      h('div', { class: 'fbk-head' }, h('b', {}, when(t.created)), t.unread ? h('span', { class: 'fbk-new' }, 'New reply') : null,
        h('small', { class: 'muted' }, t.status === 'closed' ? 'Done' : t.messages[t.messages.length - 1].fromAdmin ? 'Replied' : 'Waiting for a reply')),
      h('div', { class: 'fbk-msgs' }, t.messages.map(m => h('div', { class: 'fbk-m' + (m.fromAdmin ? ' them' : '') },
        h('small', {}, `${m.fromAdmin ? 'Cabover' : 'You'} · ${when(m.ts)}`), h('p', {}, m.body)))),
      h('form', { class: 'fbk-reply', onsubmit: async e => {
        e.preventDefault(); e2.textContent = '';
        if (!reply.value.trim()) { e2.textContent = 'Write a reply first.'; return; }
        const b = e.target.querySelector('button'); b.disabled = true;
        try { await post('/api/feedback/reply', { id: t.id, body: reply.value }); toast('Sent.'); load(); }
        catch (x) { e2.textContent = x.message; b.disabled = false; }
      } }, reply, e2, h('button', { type: 'submit', class: 'quiet' }, 'Reply')));
  };
  root.append(
    title('Feedback', 'Ideas, problems, questions. It goes to the people who make Cabover, and replies show up here.'),
    h('form', { class: 'card fbk-new-form', onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      if (!text.value.trim()) { err.textContent = 'Write a message first.'; text.focus(); return; }
      send.disabled = true;
      try { await post('/api/feedback', { body: text.value, page }); text.value = ''; toast('Thanks. Your feedback was sent.'); load(); }
      catch (x) { err.textContent = x.message; }
      send.disabled = false;
    } }, text, page ? h('small', { class: 'muted' }, `Sent with the screen you were on (${page}), so it’s easier to find. Nothing from your books is sent.`) : h('small', { class: 'muted' }, 'Nothing from your books is sent, only what you write.'), err, h('div', { class: 'row' }, send)),
    list);
  load();
  return root;
}
