// Feedback: a dialog over whatever screen you're on, from the Feedback button under Settings (More on a phone).
// You describe what happened and can add one screenshot (take one of this page, attach, paste or drop it); it goes
// to the people who run Cabover with the screen's name and your browser. They reply; you write back until they
// mark it done. A new reply lights up the button, shows a notice on Home, and opens first. Hosted only.
import { h, toast, sheet, icon } from './ui.mjs';
import { api, post } from './api.mjs';

let unread = 0, lastCheck = Date.now();
const badges = new Set(), notes = new Set();
const paint = () => {
  for (const b of badges) { b.textContent = unread ? String(unread) : ''; b.hidden = !unread; }
  for (const n of notes) n.hidden = !unread, n.querySelector('.fbn-t').textContent = unread === 1 ? 'Read it and write back if you like.' : `${unread} conversations have new replies.`;
};
export function badge() { const b = h('span', { class: 'fb-badge', 'aria-label': 'new replies', hidden: true }); badges.add(b); paint(); return b; }
export function setUnread(n) { unread = n || 0; paint(); }
/** The notice at the top of Home while a reply is waiting. */
export function homeNote() {
  for (const n of notes) if (!n.isConnected) notes.delete(n);
  const n = h('button', { type: 'button', class: 'fb-note', hidden: true, onclick: () => mine() },
    icon('chat', 20), h('span', {}, h('b', {}, 'We replied to your feedback. '), h('span', { class: 'fbn-t' }, '')), h('span', { class: 'button small-btn' }, 'Read it'));
  notes.add(n); paint();
  return n;
}
/** Checks for replies when the tab comes back after a while (no constant polling). */
export function watch() {
  const check = () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastCheck < 5 * 60e3) return;
    lastCheck = Date.now();
    api('/api/feedback').then(r => setUnread(r.threads.filter(t => t.unread).length)).catch(() => {});
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
}

const when = ts => new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const pageName = () => (document.querySelector('#view .pagehead h1, #view h1')?.textContent || '').trim();
const MAX = 2.5 * 1024 * 1024;

/** The Feedback button: a waiting reply opens first; otherwise a new note. */
export function open() { return unread ? mine() : compose(); }

function compose() {
  const from = { name: pageName(), hash: location.hash || '#/' };
  let shot = null;
  sheet('Send feedback', close => {
    const text = h('textarea', { name: 'text', rows: 6, maxlength: 4000, required: true, placeholder: 'What you were doing, what you expected, and what happened instead' });
    const box = h('div', { class: 'fb-shot' });
    const err = h('p', { class: 'error', role: 'alert' });
    const file = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', hidden: true, onchange: () => take(file.files[0]) });
    const canGrab = !!(window.isSecureContext && navigator.mediaDevices?.getDisplayMedia);
    const drawShot = () => box.replaceChildren(...(shot
      ? [h('div', { class: 'fb-prev' }, h('img', { src: shot, alt: 'Your screenshot' }), h('button', { type: 'button', class: 'quiet small-btn', onclick: () => { shot = null; drawShot(); } }, icon('close', 16), 'Remove'))]
      : [canGrab ? h('button', { type: 'button', class: 'quiet small-btn', onclick: grab }, icon('camera', 16), 'Take a screenshot of this page') : null,
        h('button', { type: 'button', class: 'quiet small-btn', onclick: () => file.click() }, icon('doc', 16), 'Attach a screenshot'),
        h('small', { class: 'muted' }, 'or paste one here')].filter(Boolean)));
    // "Take a screenshot of this page": the browser asks first (share this tab?); the dialog steps aside for one frame.
    async function grab() {
      const dlg = box.closest('dialog'); let stream = null;
      dlg.style.visibility = 'hidden';
      try {
        stream = await navigator.mediaDevices.getDisplayMedia({ video: { displaySurface: 'browser' }, audio: false, preferCurrentTab: true, selfBrowserSurface: 'include' });
        const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.srcObject = stream; await v.play();
        await new Promise(r => setTimeout(r, 400));
        const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0);
        let out = c.toDataURL('image/png'); if (out.length * 0.75 > MAX) out = await shrink(out);
        shot = out;
      } catch (e) { if (e?.name !== 'NotAllowedError') toast('Couldn’t take the screenshot. Try Attach a screenshot instead.'); }
      finally { stream?.getTracks().forEach(t => t.stop()); dlg.style.visibility = ''; drawShot(); }
    }
    async function take(f) {
      if (!f || !/^image\/(png|jpeg|webp)$/.test(f.type)) return toast('Attach a PNG, JPG or WebP picture.');
      try {
        const src = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => no(new Error('Couldn’t read that picture.')); r.readAsDataURL(f); });
        shot = f.size > MAX ? await shrink(src) : src;
        if (shot.length * 0.75 > 3 * 1024 * 1024) { shot = null; toast('That screenshot is too big. Try a smaller one.'); }
      } catch (e) { toast(e.message); }
      drawShot();
    }
    const form = h('form', { class: 'fb-form', onsubmit: async e => {
      e.preventDefault(); err.textContent = '';
      if (!text.value.trim()) { err.textContent = 'Describe what happened first.'; text.focus(); return; }
      const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
      const dark = document.documentElement.dataset.mode === 'dark' || (!document.documentElement.dataset.mode && matchMedia('(prefers-color-scheme: dark)').matches);
      try {
        await post('/api/feedback', { body: text.value, shot, page: [from.name, from.hash].filter(Boolean).join(' · '), agent: `${navigator.userAgent} · ${innerWidth}x${innerHeight} · ${dark ? 'dark' : 'light'}` });
        close(); toast('Thanks! Your feedback was sent.');
      } catch (x) { err.textContent = x.message; btn.disabled = false; }
    } },
      h('p', { class: 'muted', style: 'margin:0' }, 'Tell us what went wrong or what would make Cabover better. The people who run Cabover read what you send, screenshot included, so leave out anything private.'),
      h('label', {}, 'What happened?', text),
      box, file,
      h('p', { class: 'muted small fb-from' }, icon('doc', 14), ' Sent with the screen you’re on: ', h('b', {}, from.name || from.hash)),
      err,
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' }, h('button', { type: 'submit' }, 'Send'), h('button', { type: 'button', class: 'quiet', onclick: close }, 'Cancel'),
        h('button', { type: 'button', class: 'linkish', style: 'margin-left:auto', onclick: () => { close(); mine(); } }, 'Your feedback and replies')));
    form.addEventListener('paste', e => { const it = [...(e.clipboardData?.items || [])].find(x => x.kind === 'file' && x.type.startsWith('image/')); if (it) { e.preventDefault(); take(it.getAsFile()); } });
    form.addEventListener('dragover', e => e.preventDefault());
    form.addEventListener('drop', e => { if (e.dataTransfer.files[0]) { e.preventDefault(); take(e.dataTransfer.files[0]); } });
    drawShot();
    setTimeout(() => text.focus(), 50);
    return form;
  });
}

function shrink(src) {
  return new Promise((ok, no) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 2400 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      ok(c.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => no(new Error('That file isn’t a picture Cabover can show.'));
    img.src = src;
  });
}

/** Your feedback and the replies to it; you write back until it's marked done. */
async function mine() {
  let r; try { r = await api('/api/feedback'); } catch (e) { toast(e.message); return; }
  const fresh = r.threads.filter(t => t.unread);
  sheet('Your feedback', close => {
    const one = t => {
      const [first, ...replies] = t.messages;
      const pill = t.status === 'closed' ? ['ok', 'Done'] : t.unread ? ['new', 'New reply'] : replies.length ? ['', 'Open'] : ['', 'Sent'];
      const reply = h('textarea', { rows: 3, maxlength: 4000, placeholder: 'Write back' });
      const err = h('p', { class: 'error', role: 'alert' });
      return h('section', { class: 'fb-mine' + (t.unread ? ' new' : '') },
        h('div', { class: 'fb-mhead' }, h('small', { class: 'muted' }, [when(t.created), (t.page || '').split(' · ')[0]].filter(Boolean).join(' · ')), h('span', { class: `fb-pill ${pill[0]}` }, pill[1])),
        h('p', { class: 'fb-text' }, first.body),
        t.shot ? h('small', { class: 'muted' }, 'Screenshot attached') : null,
        replies.map(m => h('div', { class: 'fb-rep' + (m.fromAdmin ? '' : ' me') }, h('small', {}, h('b', {}, m.fromAdmin ? 'Cabover' : 'You'), ` · ${when(m.ts)}`), h('p', {}, m.body))),
        replies.length && t.status !== 'closed' ? h('form', { class: 'fb-reply', onsubmit: async e => {
          e.preventDefault(); err.textContent = '';
          if (!reply.value.trim()) { err.textContent = 'Write a reply first.'; return; }
          try { await post('/api/feedback/reply', { id: t.id, body: reply.value }); toast('Reply sent.'); close(); mine(); } catch (x) { err.textContent = x.message; }
        } }, reply, err, h('button', { type: 'submit', class: 'quiet small-btn' }, 'Send reply'))
          : t.status === 'closed' && replies.length ? h('p', { class: 'muted small', style: 'margin:0' }, 'We marked this done. Send new feedback if there’s more.') : null);
    };
    return h('div', { class: 'fb-mines' },
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:baseline;gap:10px;flex-wrap:wrap' },
        h('p', { class: 'muted', style: 'margin:0;flex:1 1 240px' }, 'What you sent, and what we wrote back. Only you and the people who run Cabover see these.'),
        h('button', { type: 'button', class: 'linkish', onclick: () => { close(); compose(); } }, 'Send new feedback')),
      r.threads.length ? r.threads.map(one) : h('p', { class: 'muted' }, 'You haven’t sent any feedback yet.'));
  });
  let n = unread;
  for (const t of fresh) { try { n = (await post('/api/feedback/read', { id: t.id })).unread; } catch {} }
  setUnread(n);
}
