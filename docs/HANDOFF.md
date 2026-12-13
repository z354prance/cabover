# Cabover: handoff notes

Written December 8, 2026, to carry the project over to a new Claude account. It covers what Cabover is, how it's
built and run, the decisions made along the way, the rules to keep, and what's still open. Read this first, then
`docs/ARCHITECTURE.md` (how the code fits together) and `docs/HOSTING.md` (running the server).

## What Cabover is

Bookkeeping for owner-operator truck drivers: fuel, trips, expenses, receipts, settlements, taxes and reports.
It's a **website** used in any browser (phone, tablet, computer). Never describe or market it as a phone app or
something to install (adding it to the home screen is fine to mention).

- Hosted at **cabover.cc**, one subdomain per business (`<name>.cabover.cc`), admin dashboard at `admin.cabover.cc`,
  live demo at `demo.cabover.cc`.
- Hosted plan: $15/month after a 14-day free trial, card collected up front with Stripe Checkout. Unpaid workspaces
  go read-only (export still works) and are never deleted automatically.
- Self-hosting is free with every feature (AGPL-3.0). Only hosting is paid. The free self-host guide and download are
  served by the running server at `cabover.cc/selfhost`.
- First target: Prime Inc. leased operators. Landstar BCOs and any other carrier are supported too (see Carriers).

## How it's built

- **Server:** Node 22, **no npm dependencies**. `src/`. One encrypted SQLite file per workspace (node:sqlite) plus a
  control database (`control.db`) for workspaces, sign-ups, billing, feedback and server settings.
- **Encryption:** AES-256-GCM envelope encryption. A master key locks per-workspace data keys; receipt files are
  encrypted too. The master key is never in a backup.
- **Browser app:** vanilla ES modules in `public/js/` (no framework, no build step). `public/app.js` is the classic
  script for sign-in screens and account cards. `h()` builds elements.
- **Vendored libraries** in `public/vendor/`: pdf.js, Tesseract (on-device OCR), qrcode-generator, us-atlas.
- **Fonts:** OFL fonts in `public/fonts/` (licences in `LICENSES.txt`); Archivo for the marketing site in `public/site/`.
- **Modes:** `CABOVER_MODE=hosted` (many workspaces, sign-up, billing, admin dashboard) or self-hosted (one business).
- Roles: owner, admin, member, viewer. Per-business theming served as `/theme.css` (`src/theme.js`).

### Key files

| Area | Files |
| --- | --- |
| Server entry, routing | `src/index.js`, `src/boot.js`, `src/app.js` (workspace API), `src/http.js` |
| Control database | `src/control.js` (workspaces, sign-ups, billing, feedback, settings) |
| Admin dashboard | `src/admin.js` (server), `public/admin/admin.js` + `admin.css` (page) |
| Money (Stripe revenue, fees, running costs) | `src/money.js`, `src/stripe.js` |
| Backups and restore | `src/backup.js` |
| Updates from the dashboard | `src/update.js`, `deploy/update-from-app.sh`, `deploy/install-update-helper.sh` |
| Demo | `src/demo.js` (sample data), `public/js/demoshape.mjs` (reshapes it per carrier in the browser) |
| App shell, sidebar, routes | `public/js/main.mjs` |
| Screens | `public/js/screens.mjs`; entry forms `forms.mjs`; Home charts `dash.mjs`; tools `tools.mjs` |
| Settings that shape the app | `public/js/prefs.mjs` (carriers, features, Home blocks, menu, reports, break-even) |
| Calculations | `public/js/calc.mjs` |
| Reports and PDFs | `public/js/reports.mjs`, `public/js/pdf.mjs` |
| Settlement statements | `public/js/statements.mjs` (readers), `stmtview.mjs` (screen) |
| Load paperwork | `public/js/loads.mjs` (readers, no DOM), `loadview.mjs` (screen) |
| Feedback | `public/js/feedback.mjs` (dialog), admin side in `public/admin/admin.js` |
| Help guide | `public/js/help.mjs` |

## Running, testing, deploying

- Tests: `npm test` (node:test; 72 passing at handoff). Tests never use real customer files.
- Local run: `node src/index.js` (see README for settings). Hosted mode needs `CABOVER_MODE=hosted` and `BASE_DOMAIN`.
- Checking pages: the work so far was verified with Playwright screenshots at 1360 and 390 wide (admin at
  1440/960/720/420), sweeping every route for errors and overflow.
- **Production:** an OVHcloud VPS (Debian 13), rootless Podman as the `cabover` user, Caddy in front (routes added per
  workspace through Caddy's admin API). Data in `/home/cabover/cabover-data`; settings in
  `/home/cabover/.config/cabover/cabover.env`; master key as a Podman secret.
- **Deploy:** push to `main`, then on the server `sudo cabover update` (pulls, rebuilds with `--format docker` so the
  health check runs, restarts). The admin dashboard's **Updates → Update Cabover** does the same through a systemd
  path unit (`cabover-update.path`) that `sudo cabover update` installs.
- Day to day: `sudo cabover update | restart | logs | settings | <any cli command>`; `sudo cabover admin-setup` prints
  a code for a new admin account; `sudo cabover stripe-setup` connects Stripe.
- Email goes out through the operator's own SMTP server (Spacemail, notice@cabover.cc).

## Rules to keep (the user asked for these)

- **Never write the name of the previous app** anywhere: code, docs, commit messages, git history. Refer to it as
  "the old app" or "the previous app". (Its features were brought over; see below.)
- Don't paste API keys or secrets into chat; don't commit secrets. `stripe-setup` never prints the full key.
- The master key is never in a backup.
- Never generate or email passwords. People choose their own.
- **Entry forms never fill in guessed values**: no trip number copied from the last trip, no default expense
  category, no student picked for you, no % of line haul assumed, no miles driven copied from paperwork. Totals worked
  out from what's been typed (pay = line haul + surcharge + other; line haul = booked × %; fuel's third number) and a
  settlement week starting from the usual week are fine. Today's date is still the default.
- Cabover is a website, not a phone app.
- No email reminders or summaries; replies to feedback don't send email either.
- No per-person settings: the whole business shares one look and setup.
- Don't fake a PDF's Producer field (came up with the print shop's PDF/X check).
- Commits end with a `Co-Authored-By:` line for Claude, plus a `Claude-Session:` link when the session gives one.
- Don't put a real customer's files (statements, rate confirmations) in the repo; tests use made-up copies.
- Free workspaces don't count as sign-ups. The demo is never backed up.

## What's built (highlights, newest first)

- **Self-host download tracking**: the free download from the home page is counted anonymously (time, and the kind of computer and browser; crawlers and HEAD requests aren't counted); packages owners download inside Cabover (self-host, desktop app, data backup) are recorded with business and person. Admin dashboard → Self-host downloads. `downloads` table in `control.db`, removed with the workspace; in the privacy policy.
- **Two-step sign-in QR codes**: the admin dashboard's first-time setup and the app's Settings → Your sign-in both
  show a QR code (shared helper `qrSvg` in `ui.mjs`), with the tap link and typed key as fallbacks.
- **Feedback** (modelled on the user's CrewDesk app): a Feedback button under Settings (More on phones) opens a
  dialog: what happened, one optional screenshot (take one of the page, attach, paste or drop; checked by its
  bytes; max 3 MB), sent with the screen name, browser, window size and light/dark. Replies show first next time,
  with a badge and a notice on Home. Done conversations take no more replies. Admin dashboard: Feedback list
  (open/done), a side panel per conversation with reply, "Mark done after sending", Mark done and Delete with Undo
  (deletes kept 10 minutes). Hosted only (not the demo or self-hosted). Stored in `control.db`; removed with the
  workspace; listed in the privacy policy.
- **Reports fit narrower windows**: the report list becomes a menu when the area is under 1000px; tables tighten,
  words wrap, numbers/dates/trip numbers don't; what's still too wide scrolls with an edge shadow. Wide PDF tables
  shrink their type (down to 6 pt).
- **Backups skip the demo** (records, receipts, its control row).
- **Carriers** (Settings → How you run → Your carrier): Prime Inc., Landstar (BCO), or another carrier. Sets fee
  groups for settlement lines and the deductions an empty usual week can start from.
- **Share of line haul**: a business paid a % of line haul (Landstar BCO) sets it under 100; loads then have Line haul
  booked and Your % (typed per load), and your line haul and pay are worked out. Fuel surcharge and accessorials count
  at 100%. Trips also keep load #, agent, and an empty-move tick.
- **Read load paperwork** (+ Add): Landstar rate confirmations, Landstar BCO Load Detail sheets, and a general reader
  for other rate confirmations. Read in the browser. One PDF opens the trip filled in with only what's printed;
  several show a tick list (asks for your % once). Duplicates flagged. Checked against real Landstar papers.
- **Home blocks**: covering your fixed costs by month, who gets the load money, fuel surcharge against fuel.
- **Monthly summary report**.
- **Prime statements** also read petty cash reimbursements and the tire fund (excess mile/tire amount). Checked
  against a real Prime statement: totals matched.
- **Demo carrier switch** (demo bar): the same sample year as Prime, Landstar (freight bills with agent codes, 72%
  share) or another carrier; pay totals unchanged; a sample rate confirmation to try the reader.
- Earlier: restore from backups (whole server or one company, from the admin dashboard; current data set aside 30
  days), an Update button, Money (Stripe revenue and fees, running costs, profit), removing closed customers, admin
  dashboard at half width, break-even (worked out or set by hand), Costs & settlements page, 15 looks with fonts and
  layout options, report styling, Home/menu customisation, a full bug and polish pass, and the PDF/X-1a business card.

See `ROADMAP.md` for the full list by area.

## Open items and ideas

- The user still needs to run `sudo cabover update` after the latest pushes (last commit at handoff: see git log).
- A lawyer's review of the terms and privacy policy is still worthwhile. Add the backup provider (Backblaze B2) to the
  privacy policy's provider list once offsite backups are in steady use.
- Business card printing: the print shop's PDF/X checker kept flagging the file; options were paying their review,
  re-saving in Acrobat Pro, or asking their support.
- Not brought over from the old app: S corporation taxes (the user didn't pick them).
- Feedback isn't live: replies appear when the customer opens Cabover or returns to the tab after a few minutes; the
  dashboard updates on refresh. Possible later: live updates, an email on reply (only if the user wants it).
- Two reports (trip profitability, monthly summary) still scroll sideways in half-width windows; acceptable for now.
- Desktop app builds are unsigned.
- Open question for the accountant: whether the subscriber desktop download changes sales tax (Kansas doesn't tax SaaS).

## Working style that went well

- Start each request with a short line saying what's about to happen, then do it; ask only when a choice is costly
  and unclear (use multiple-choice questions).
- Verify in a real browser (Playwright) at desktop and phone widths, and look at screenshots before calling it done.
- Keep the user-facing wording plain: name things by what people understand, not how the system works.
- After shipping, tell the user to run `sudo cabover update`.
