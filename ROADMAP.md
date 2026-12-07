# Roadmap

Cabover is a fresh start that brings the previous app's features over in pieces, on a base built for many
workspaces, encryption and theming from day one.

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
- [x] Same record layout and math as the previous app; import a the previous app backup JSON
- [ ] Reports (P&L, trips, customers, fuel by state, expenses) with CSV and print, and the tax package
- [ ] Modules switch: Prime statements and students/training as optional modules
- [ ] Search
- [ ] Read receipt photos to fill in entries; fill the fuel stop from location

## 3. Accounts, the rest
- [ ] Users screen: invite, change role, disable, reset
- [ ] Authenticator-app codes and recovery codes
- [ ] Passkeys

## 4. Moving between hosted and self-hosted
- [ ] Export package: passphrase-locked workspace, start scripts, instructions
- [ ] Desktop executables (Windows, macOS, Linux) built per release
- [ ] Docker image tarball, compose file and Unraid template in the package
- [ ] Import a package into a hosted workspace
- [ ] Update check (can be turned off)

## 5. Hosted service
- [x] Landing page and sign-up with live address check
- [x] Stripe Checkout with a 14-day trial; webhook creates the workspace
- [x] Welcome page: customer chooses username and password, then is signed straight in
- [x] Welcome emails through your own SMTP server
- [x] Customer portal for billing; read-only when unpaid, back on when paid
- [x] Forgot-password emails (any user with an email on file), and a command-line reset link
- [ ] Wildcard DNS and certificates for `*.cabover.cc` (server setup, see docs/HOSTING.md)
- [ ] Encrypted offsite backups
- [ ] Terms of service and privacy policy

## Later
- Optional zero-knowledge mode (data key locked by user passwords)
- Custom domains for hosted workspaces
- More carrier statement readers
