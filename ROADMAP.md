# Roadmap

Cabover is built in pieces, on a base made for many workspaces, encryption and theming from day one.

## 1. Foundation (this commit)
- [x] Control plane and one encrypted SQLite file per workspace
- [x] Envelope encryption (AES-256-GCM): master key, per-workspace data keys
- [x] Accounts with roles, scrypt passwords, hashed session tokens, per-address and per-account guessing limits
- [x] Trusted-proxy setting for client addresses
- [x] First-run setup code
- [x] Theme tokens, validation, contrast checks, `/theme.css`, branding settings
- [x] Encrypted record API with live updates, scoped per workspace and by role
- [x] Self-hosted and hosted modes, workspace command-line tool
- [x] Logo, icons, Docker image

## 2. The ledger
- [x] New interface: phone tab bar with quick add, desktop sidebar (design: "Cabover app redesign" canvas)
- [x] Home: what you keep, per-mile figures, monthly chart, next tax payment, "needs a look", latest entries
- [x] Fuel, trips (profit per trip, break-even flags), expenses, truck & fixed costs with a usual-week template
- [x] Receipts: encrypted files, camera upload (shrunk to WebP), vault, attach to entries
- [x] Money & taxes: where each dollar went, per diem, self-employment tax, quarterly set-asides
- [x] Import records from a JSON backup (`years/<year>/<kind>/<id>` layout)
- [x] Reports shown on screen and downloaded as PDF: P&L, trips, customers, fuel by month and state, expenses, fixed costs, students,
      tax worksheet, and a tax package with every receipt printed inside
- [x] Feature switches (Prime, trainer & students, reefer, fuel by state, per diem), own expense categories, Home cards
- [x] Settlement statements: Prime read automatically and checked against its totals; any other carrier learned after the first week
- [x] Branding: six ready-made looks, readable accent colours, corners, logo on the app, sign-in, home-screen icon and reports
- [x] Scanned statements (read on the device; Prime totals still checked)
- [x] Search (and a Students screen)
- [x] Read receipt photos into fuel stops and expenses; the state from the phone's location (on the device)
- [x] Works without signal: the app opens offline, entries and receipt photos wait on the phone and are sent when it's back
- [x] "Is this load worth it?" load check from the business's own costs
- [x] Maintenance log counted down from the odometer, with a starter list; due items on Home
- [x] This week on Home, next to last week

## 3. Accounts, the rest
- [x] People screen: invite with a one-time link, change role, switch off, send a password link
- [x] Authenticator-app codes and recovery codes (admins can turn them off for someone; `codes-off` on the server)
- [x] Passkeys

## 4. Moving between hosted and self-hosted
- [x] Export package: start scripts and instructions (a passphrase-locked option is still open)
- [x] Desktop app: single-file programs for Windows, macOS and Linux, built and checked by a workflow (unsigned for now)
- [x] Compose file and Unraid steps (Compose Manager) in the package
- [x] Moving to hosted: back up your copy, start a trial, restore
- [x] Update check (once a day, version only, can be turned off)

## 5. Hosted service
- [x] Landing page and sign-up with live address check
- [x] Stripe Checkout with a 14-day trial; webhook creates the workspace
- [x] Welcome page: customer chooses username and password, then is signed straight in
- [x] Welcome emails through your own SMTP server
- [x] Customer portal for billing; read-only when unpaid, back on when paid
- [x] Forgot-password emails (any user with an email on file), and a command-line reset link
- [x] Caddy: a route per workspace through its admin API, certificates handled by Caddy
- [x] Admin dashboard: health, workspaces, sign-ups, problems with one-click fixes, authenticator sign-in
- [x] Encrypted, incremental offsite backups (S3-compatible bucket or a mounted folder), shown in the admin dashboard
- [x] Owners download a data backup (and restore it) or a single-business self-host package
- [x] Rootless Podman unit for the hosted server
- [x] Terms of service and privacy policy (filled in; a lawyer’s review is still worth doing)
- [x] Live demo, business card QR tracking
- [x] One-command server setup (`deploy/setup-server.sh`) and updates (`deploy/update.sh`)

## Later
- Optional zero-knowledge mode (data key locked by user passwords)
- Custom domains for hosted workspaces
- More carrier statement readers

## 6. Since launch (December 2026)
- [x] Carriers (Prime, Landstar, another carrier), share-of-line-haul pay, load #/agent/empty moves on trips
- [x] Read load paperwork: Landstar rate confirmations and BCO Load Detail, plus other rate confirmations
- [x] Home blocks: covering fixed costs, who gets the load money, fuel surcharge against fuel; Monthly summary report
- [x] Demo switches between carriers
- [x] Entry forms fill in nothing that's guessed
- [x] Feedback: dialog with screenshots, replies, admin Feedback panel
- [x] Reports fit half-width windows; backups skip the demo; free workspaces aren't sign-ups
- [x] QR code for authenticator setup on the admin dashboard
- [ ] Live feedback updates (optional)
- [ ] Lawyer's review of the terms and privacy policy
