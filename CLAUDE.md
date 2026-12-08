# Notes for Claude

Start with `docs/HANDOFF.md`: what Cabover is, how it's built and deployed, the decisions so far, the rules to keep,
and what's open. Then `docs/ARCHITECTURE.md` and `docs/HOSTING.md`.

The rules that matter most:

- Never write the previous app's name anywhere (code, docs, commits). Call it "the old app".
- Cabover is a website, not a phone app.
- Entry forms never fill in guessed values (see the handoff notes for exactly what's allowed).
- No secrets in chat or commits; the master key is never in a backup; never generate or email passwords.
- No email reminders or summaries. No per-person settings.
- Server code has no npm dependencies; the browser code has no framework or build step.
- Run `npm test` and check pages in a real browser at desktop and phone widths before pushing.
- After pushing, the user deploys with `sudo cabover update` on the server.
