<p align="center"><img src="brand/cabover-logo.svg" alt="Cabover" width="540"></p>

**Cabover** is bookkeeping for owner-operators: fuel, trips, expenses, fixed costs, receipts and tax estimates.

- **Self-host it for free**, with every feature, on your own computer or server.
- **Or let us host it** at `yourname.cabover.cc`: $15/month after a 14-day free trial.
- **Move either way at any time.** Your data is never locked in.

> **Status: early.** Fuel, trips, expenses, fixed costs, receipts, tax planning and PDF reports (including a tax
> package with every receipt), settlement statements (Prime read automatically, other carriers learned), branding
> and a people screen work. A students screen and reading scanned statements are next.
> See [ROADMAP.md](ROADMAP.md).
>
> Have records in a JSON backup (paths like `years/2026/trips/<id>`)? Import them under
> **Settings → Import records**.

## Run it with Docker

```
docker compose up -d --build
docker logs cabover
```

The log shows a **setup code**. Open http://localhost:8080, enter the code, and create the owner account.
A new code is printed each time Cabover starts until the owner account exists.

Back up the whole data volume (`/data` in the container). It holds `master.key`, which unlocks everything
else: **without it, your data can't be read.**

## Run it without Docker

You need Node.js 22.13 or newer. Nothing to install from npm.

```
npm start            # http://localhost:8080, data in ./data
npm test
```

## Settings

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `DATA_DIR` | `./data` (`/data` in Docker) | Where the databases and `master.key` live |
| `WORKSPACE_NAME` | `Cabover` | Name shown before setup (self-hosted) |
| `TRUST_PROXY` | `0` | How many reverse proxies sit in front of Cabover. Leave at 0 unless you use one; it decides whether `X-Forwarded-For` is believed |
| `MASTER_KEY_FILE` | `DATA_DIR/master.key` | Keep the master key somewhere else, e.g. outside your backups |
| `MASTER_KEY` | (none) | The master key itself, base64, instead of a file |
| `CABOVER_MODE` | `selfhost` | `hosted` runs many workspaces by subdomain |
| `BASE_DOMAIN` | (none) | Hosted mode: workspaces live at `<slug>.BASE_DOMAIN` |
| `PUBLIC_URL` | `https://BASE_DOMAIN` (hosted) | Hosted: address of the sign-up site. Self-hosted: your Cabover address, e.g. `https://books.example.com`; with `SMTP_URL`, it turns on forgot-password emails |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID`, `STRIPE_PORTAL_CONFIG` | (none) | Hosted mode: turn on paid sign-ups. `node src/cli.js stripe-setup` makes all of them from the secret key. See [docs/HOSTING.md](docs/HOSTING.md) |
| `TRIAL_DAYS` | `14` | Free trial length for new sign-ups |
| `PRICE_LABEL` | `$15/month` | Price shown on the sign-up pages (Stripe's price is what's charged) |
| `SMTP_URL`, `MAIL_FROM` | (none) | Your mail server for sign-up emails, e.g. `smtps://user:pass@mail.example.com:465` |
| `CADDY_ADMIN_URL`, `CADDY_UPSTREAM`, `CADDY_SERVER` | (none) | Hosted mode: add each new workspace's address to Caddy through its admin API. See [docs/HOSTING.md](docs/HOSTING.md) |
| `PROXY_HOOK_CMD`, `PROXY_HOOK_URL`, `PROXY_HOOK_SECRET` | (none) | Hosted mode: tell your reverse proxy about each new workspace address. See [docs/HOSTING.md](docs/HOSTING.md) |
| `HOST` | all addresses | Address to listen on. `127.0.0.1` when only a reverse proxy on the same machine should reach it |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`, `BACKUP_S3_SECRET_KEY`, `BACKUP_S3_PREFIX` | (none) | Encrypted, incremental offsite backups to an S3-compatible bucket (B2, R2, Wasabi, AWS). Backups are off until this or `BACKUP_TO_DIR` is set |
| `BACKUP_TO_DIR` | (none) | Offsite backups to a mounted folder on another machine (NAS share, sshfs, rclone mount) |
| `BACKUP_EVERY_HOURS`, `BACKUP_KEEP_REMOTE` | `24`, `30` | How often to back up, and how many snapshots to keep offsite |
| `DESKTOP_DIR` | `DATA_DIR/desktop` | Hosted: subscriber desktop app builds, one folder per system (`windows`, `mac`, `linux`) |
| `DEMO` | `on` (hosted) | Hosted: the shared, look-only live demo at `demo.BASE_DOMAIN`, linked from the home page as "Try the live demo" (`/demo`). `off` removes the link and stops refreshing it |
| `BACKUP_PASSPHRASE` | (none) | Lock backups with a passphrase instead of the master key (restoring needs both) |
| `WORKSPACE_IDLE_MINUTES` | `15` | Close a workspace's database after this long unused (it reopens on the next visit) |
| `UPDATE_CHECK` | `1` | Self-hosted: check cabover.cc once a day for a newer version (`0` turns it off) |
| `PUID` / `PGID` | `1000` | Docker: user and group to run as (Unraid: 99 / 100) |

Use HTTPS (a reverse proxy, Tailscale or a Cloudflare Tunnel) before opening Cabover to the internet.

**Forgot your password?** With `PUBLIC_URL` and `SMTP_URL` set, the sign-in page can email a reset link to the
address saved under **Your email**. Without them, print a one-hour link from the server:
`node src/cli.js reset-link default YOUR-USERNAME` (in Docker: `docker exec cabover node src/cli.js reset-link default YOUR-USERNAME`).

## Hosted mode

`cabover.cc` itself serves the landing page and paid sign-up: Stripe Checkout first, then the customer picks
their workspace address, username and password, and the workspace is created and added to Caddy. The admin
dashboard at `admin.cabover.cc` watches it all and fixes common problems without SSH. Setup steps for Stripe, wildcard DNS and email
are in [docs/HOSTING.md](docs/HOSTING.md). You can also create workspaces by hand:

```
CABOVER_MODE=hosted BASE_DOMAIN=cabover.cc npm start
node src/cli.js create acme Acme Freight     # prints the setup code for https://acme.cabover.cc
node src/cli.js list
node src/cli.js status acme readonly         # active | readonly | closed
```

## How it's built

- Node 22, no npm dependencies: `node:sqlite`, `node:crypto`, `node:http`.
- Settlement statement PDFs are read in the browser with pdf.js (Mozilla, Apache 2.0, in `public/vendor/pdfjs`): nothing is uploaded to read them.
- Scanned statements and receipt photos are read in the browser with Tesseract (tesseract.js, Apache 2.0, in
  `public/vendor/tesseract`); the state for a fuel stop comes from the phone's location and us-atlas outlines (ISC),
  also on the device.
- One encrypted SQLite file per workspace, with a small control database listing the workspaces.
- AES-256-GCM envelope encryption, scrypt passwords, hashed session tokens, per-account guessing limits.
- Every colour comes from the workspace's theme (`/theme.css`): six ready-made looks, an accent colour kept readable in light and dark mode, and the business's logo, under **Branding**.

Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## License

[GNU AGPL v3](LICENSE). You can use, change and self-host Cabover freely. If you run a modified version
for other people over a network, you must offer them your source code.
