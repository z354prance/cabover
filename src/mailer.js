'use strict';
// A small SMTP client: implicit TLS (smtps://, port 465) or STARTTLS (smtp://, port 587), AUTH PLAIN.
// SMTP_URL examples:  smtps://user:pass@mail.example.com:465   smtp://user:pass@mail.example.com:587
// Add ?insecure=1 to allow a server without STARTTLS (only for a mail relay on your own machine).
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const os = require('node:os');

const clean = s => String(s || '').replace(/[\r\n]+/g, ' ').trim();
const addr = s => { const m = String(s).match(/<([^>]+)>/); return clean(m ? m[1] : s); };
const encWord = s => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;

/** Reads SMTP replies: a reply ends at a line whose 4th character is a space. */
function replyReader(sock) {
  let buf = '', lines = [], waiting = null;
  const onData = d => {
    buf += d.toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).replace(/\r$/, ''); buf = buf.slice(i + 1);
      lines.push(line);
      if (/^\d{3} /.test(line) || /^\d{3}$/.test(line)) {
        const reply = { code: Number(line.slice(0, 3)), lines }; lines = [];
        if (waiting) { const w = waiting; waiting = null; w.resolve(reply); }
      }
    }
  };
  sock.on('data', onData);
  return {
    next: () => new Promise((resolve, reject) => { waiting = { resolve, reject }; }),
    fail: e => { if (waiting) { const w = waiting; waiting = null; w.reject(e); } },
    detach: () => sock.off('data', onData),
  };
}

function createMailer({ url, from, timeoutMs = 20e3, log = console.log }) {
  if (!url) {
    // No server configured: print what would have been sent, so self-tests and dev setups still work.
    return { enabled: false, async send({ to, subject, text }) { log(`[mail not configured] To: ${to}\nSubject: ${subject}\n\n${text}\n`); } };
  }
  const u = new URL(url);
  const implicitTls = u.protocol === 'smtps:';
  if (!implicitTls && u.protocol !== 'smtp:') throw new Error('SMTP_URL must start with smtp:// or smtps://');
  const host = u.hostname, port = Number(u.port) || (implicitTls ? 465 : 587);
  const user = decodeURIComponent(u.username), pass = decodeURIComponent(u.password);
  const insecure = u.searchParams.get('insecure') === '1';
  const sender = from || `Cabover <${user || 'noreply@' + host}>`;

  async function send({ to, subject, text }) {
    to = clean(to);
    if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to)) throw new Error('bad recipient');
    let sock = implicitTls ? tls.connect({ host, port, servername: host }) : net.connect({ host, port });
    sock.setTimeout(timeoutMs, () => sock.destroy(new Error('SMTP timeout')));
    let rd = replyReader(sock);
    sock.on('error', e => rd.fail(e));
    const expect = async (codes, what) => {
      const r = await rd.next();
      if (!codes.includes(r.code)) throw new Error(`SMTP ${what} failed: ${r.lines.join(' | ')}`);
      return r;
    };
    const cmd = (line, codes, what) => { sock.write(line + '\r\n'); return expect(codes, what); };
    try {
      await expect([220], 'greeting');
      const helo = os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'cabover';
      let caps = await cmd(`EHLO ${helo}`, [250], 'EHLO');
      if (!implicitTls) {
        if (caps.lines.some(l => /STARTTLS/i.test(l))) {
          await cmd('STARTTLS', [220], 'STARTTLS');
          rd.detach();
          sock = tls.connect({ socket: sock, servername: host });
          rd = replyReader(sock);
          sock.on('error', e => rd.fail(e));
          await new Promise((res, rej) => { sock.once('secureConnect', res); sock.once('error', rej); });
          caps = await cmd(`EHLO ${helo}`, [250], 'EHLO');
        } else if (!insecure) throw new Error('The mail server does not offer STARTTLS; refusing to send the password in the clear.');
      }
      if (user) await cmd('AUTH PLAIN ' + Buffer.from(`\0${user}\0${pass}`).toString('base64'), [235], 'login');
      await cmd(`MAIL FROM:<${addr(sender)}>`, [250], 'MAIL FROM');
      await cmd(`RCPT TO:<${to}>`, [250, 251], 'RCPT TO');
      await cmd('DATA', [354], 'DATA');
      const domain = addr(sender).split('@')[1] || 'cabover';
      const msg = [
        `From: ${clean(sender)}`, `To: <${to}>`, `Subject: ${encWord(clean(subject))}`,
        `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@${domain}>`,
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
        Buffer.from(String(text).replace(/\r?\n/g, '\r\n')).toString('base64').replace(/.{76}/g, '$&\r\n'),
      ].join('\r\n');
      await cmd(msg + '\r\n.', [250], 'sending');
      sock.write('QUIT\r\n');
    } finally { sock.end(); }
  }
  return { enabled: true, send };
}

module.exports = { createMailer };
