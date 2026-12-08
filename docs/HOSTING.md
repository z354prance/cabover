# Running the hosted service

This is how cabover.cc itself runs: one server, many customer workspaces, paid sign-ups through Stripe.

## 0. The quick way: one command on a fresh Debian 13 or Ubuntu 24.04 server

```
sudo apt-get install -y curl        # Debian may not have it yet
curl -fsSLO https://raw.githubusercontent.com/z354prance/cabover/main/deploy/setup-server.sh
sudo bash setup-server.sh
```

It turns on the firewall (SSH, HTTP, HTTPS only) and automatic security updates, checks that email can get out
(port 465 to Spacemail), installs Caddy with Cabover's config, creates a `cabover` user that runs Cabover as a
rootless Podman container, makes the master key (shown once: save it in your password manager), asks for the
mailbox password (typed on the server, never shown) and starts Cabover. It ends with the DNS records to add and
the next two commands (admin login, Stripe). Running it again skips what's done.

Day to day, one command from anywhere on the server:

```
sudo cabover update          # newest code, rebuild, restart (about 10 seconds)
sudo cabover settings        # edit the settings file, then restart
sudo cabover logs            # follow the log
sudo cabover admin-setup     # any Cabover command: list, backup-now, reset-link, stripe-setup…
```

Cabover's data is in `/home/cabover/cabover-data`.

The admin dashboard can run the update too: **Updates → Update Cabover**. It shows the commit that's running and
what's newer on GitHub. The button only leaves a request file in `cabover-data/update/`; a systemd path unit
(`cabover-update.path`, installed by setup and by `sudo cabover update`) notices it and runs the same
`deploy/update.sh` as root, writing how it went to `cabover-data/update/status.json` and `last.log`. Nothing in
the request is used, so the container can only ask for the normal update. To switch the button off:
`sudo systemctl disable --now cabover-update.path`.

The sections below explain each piece, for other setups.

## 1. DNS and Caddy

Point the domain at the VPS:

| Name | Type | Value |
|---|---|---|
| `cabover.cc` | A | your server's IP |
| `*.cabover.cc` | A | your server's IP |

Install [Caddy](https://caddyserver.com/docs/install) on the same VPS and start it with the base config in this repo,
which serves `cabover.cc`, `www.cabover.cc` and `admin.cabover.cc` and keeps its admin interface on localhost only:

```
caddy run --config deploy/caddy.json --resume
```

`--resume` makes Caddy reload the routes Cabover added after a restart. (With systemd, put the same flags in the
service's `ExecStart`.) Then tell Cabover where Caddy is:

```
CADDY_ADMIN_URL=http://127.0.0.1:2019
CADDY_UPSTREAM=127.0.0.1:8080        # where Cabover listens (default: 127.0.0.1:$PORT)
TRUST_PROXY=1                        # Caddy is the one proxy in front
```

When a customer finishes setting up, Cabover adds a route for `their-address.cabover.cc` through Caddy's admin API,
and Caddy gets its HTTPS certificate by itself. Closing a workspace removes the route. If routes are ever lost
(a new server, a Caddy config reset), **Re-add every route to Caddy** in the admin dashboard puts them all back
(or `node src/cli.js proxy-sync --all`).

Optional extra safety: Cabover answers `GET /api/tls-check?domain=…` with 200 only for real addresses, so you can add
Caddy's `on_demand_tls` with `"ask": "http://127.0.0.1:8080/api/tls-check"` if you ever switch to on-demand
certificates.

## 2. Stripe

One command sets up everything Cabover needs in a Stripe account: the product and $15/month price, the customer
portal (change card, see invoices, cancel at the end of the paid month), and the webhook. It prints the four lines
for the settings file. Run it against your sandbox key to test, then against your live key to go live: nothing to
click through either time. Running it again is safe; it reuses what it made before.

Easiest: open the admin dashboard → **Settings → Stripe**, paste the secret key and press **Connect Stripe**. Cabover
sets Stripe up, saves the settings (encrypted) and restarts to use them.

Or on the server:

```
sudo cabover stripe-setup     # asks for the key without showing it, sets Stripe up, saves it, offers to restart
```

(Anywhere else with Node 22 and this repository, `STRIPE_SECRET_KEY=sk_… PUBLIC_URL=https://cabover.cc node src/cli.js
stripe-setup` prints the four lines to put in `cabover.env` instead.)

Stripe only offers one thing in its dashboard: **Settings → Billing → Subscriptions and emails**. Turn on
trial-ending reminders (card networks expect one before a free trial becomes a charge), failed-payment emails
with Smart Retries, and receipts for successful payments. Do it in each account you use.

<details><summary>Doing it by hand instead</summary>

1. Product "Cabover hosted bookkeeping", category SaaS – business use, recurring $15.00/month → `STRIPE_PRICE_ID`.
2. Developers → API keys → secret key → `STRIPE_SECRET_KEY`.
3. Developers → Webhooks → endpoint `https://cabover.cc/api/stripe/webhook` with `checkout.session.completed`,
   `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` → signing secret →
   `STRIPE_WEBHOOK_SECRET`.
4. Settings → Billing → Customer portal: payment method updates, invoice history, cancel at period end.
   (`STRIPE_PORTAL_CONFIG` can stay unset; the default portal is used.)

</details>

The free trial length comes from `TRIAL_DAYS` (default 14). Stripe collects the card at sign-up and charges when the
trial ends.

**What each subscription status does:** `trialing`, `active` and `past_due` keep the workspace fully working.
`unpaid`, `canceled` and anything else make it **read-only**: the customer can still sign in, see and export
everything, but can't change anything. Paying again turns it back on. Nothing is ever deleted automatically.

**Testing locally:** the Stripe CLI can forward webhooks to your machine:
`stripe listen --forward-to localhost:8080/api/stripe/webhook` (use the `whsec_...` it prints).

## 3. Other reverse proxies

With Caddy set up as above, skip this. For another proxy, Cabover can run a command or call a webhook instead. Set one or both:

- `PROXY_HOOK_CMD=/path/to/script`: run (without a shell) as `script add|remove <slug> <host> <url>`, with the same
  values in `CABOVER_ACTION`, `CABOVER_SLUG`, `CABOVER_HOST` and `CABOVER_URL`. It must exit 0 on success.
- `PROXY_HOOK_URL=https://…` plus `PROXY_HOOK_SECRET`: receives `POST {"action","slug","host","url"}` with the header
  `X-Cabover-Signature: sha256=<HMAC-SHA256 of the body with the secret>`. Check the signature before acting.

Each step is tried three times. If it still fails, the workspace is created anyway, the log says so, and you can
re-run it with `node src/cli.js proxy-sync <slug>`. Closing a workspace (`status <slug> closed`) runs `remove`.

Example script for nginx (adjust paths; run Cabover as a user allowed to reload nginx):

```sh
#!/bin/sh
# add|remove <slug> <host> <url>
set -e
CONF="/etc/nginx/cabover.d/$2.conf"
case "$1" in
  add) cat > "$CONF" <<EOF
server { listen 443 ssl; server_name $3;
  ssl_certificate /etc/ssl/cabover/fullchain.pem; ssl_certificate_key /etc/ssl/cabover/privkey.pem;
  location / { proxy_pass http://127.0.0.1:8080; proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for; proxy_set_header X-Forwarded-Proto https;
    proxy_buffering off; } }
EOF
  ;;
  remove) rm -f "$CONF" ;;
esac
nginx -t && nginx -s reload
```


## 4. Email

Cabover sends: "your workspace is ready" (with a link to finish setup, valid 7 days), "you're all set"
(address and username, never the password), password reset links (valid one hour, once) and a notice when a
password changes. The owner's sign-up email is saved for resets; other users add theirs under **Your email**. It sends them through your own mail server:

```
SMTP_URL=smtps://notice%40cabover.cc:YOUR-MAIL-PASSWORD@mail.spacemail.com:465    # Spacemail, implicit TLS
MAIL_FROM=Cabover <notice@cabover.cc>
```

(Port 587 works too: `smtp://…@mail.spacemail.com:587` uses STARTTLS.)

Characters like `@` in the username or password must be URL-encoded (`%40`). Cabover refuses to log in to a mail
server that doesn't offer encryption. Set up SPF, DKIM and DMARC for the sending domain so the emails don't land in
spam. Without `SMTP_URL`, emails are written to the log instead.

## 5. The admin dashboard

`https://admin.cabover.cc` shows the server's health (disk, email, Stripe, Caddy), every workspace and sign-up,
recent events, and a **Needs attention** list with one-click fixes: re-route a workspace in Caddy, email a customer a
new setup link, email an owner a password reset, switch a workspace between active, read-only and closed, send a test
email, clear old unpaid sign-ups, or restart Cabover. Every action is logged with who did it. It never shows
customers' bookkeeping records.

Create the first admin account on the server (the code works for one hour):

```
node src/cli.js admin-setup        # in Docker: docker exec cabover node src/cli.js admin-setup
```

Open the dashboard, enter the code, choose a username and password, and add the key it shows to an authenticator
app (Google Authenticator, Authy, 1Password, Bitwarden). Signing in always needs the password **and** the current
6-digit code. Run `admin-setup` again to add another admin.

**Restart** only brings Cabover back if something restarts it: Podman's unit (`Restart=always`, see section 7),
Docker's `restart: unless-stopped` (in `docker-compose.yml`), or any other systemd `Restart=always`.

## 6. Backups

Set backups up in the admin dashboard under **Settings → Backups** (saved encrypted; they win over the settings file),
or with the lines below in `cabover.env`. Until there's somewhere to send them, the dashboard shows **Backups are off**.

- **On this server** (`BACKUP_LOCAL=on`): the newest `BACKUP_KEEP_LOCAL` (default 7) are kept in `DATA_DIR/backups`, and
  the dashboard has a **Download** button for each. A download is one `.tar` file, still encrypted; unpack it and
  restore with `backup-restore latest <new-dir> --from <unpacked folder>`. These go with the server if it's lost, so
  download one now and then, or also add a bucket.

- an S3-compatible bucket: `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`,
  `BACKUP_S3_SECRET_KEY` (optional `BACKUP_S3_PREFIX`, default `cabover/`). Backblaze B2, Cloudflare R2, Wasabi and
  AWS S3 all work. Give the key access to that one bucket only.
- `BACKUP_TO_DIR`: a folder that's really on another machine (a mounted NAS share, sshfs, an rclone mount).

Every `BACKUP_EVERY_HOURS` (default 24) Cabover sends:

- `snapshots/cabover-<time>.cbk`: every database (customers, billing, each workspace's records and logins). Small.
  The newest `BACKUP_KEEP_REMOTE` (default 30) are kept.
- `files/<workspace>/<file>`: receipt files, **each sent once**. Receipts never change, so a daily run only sends the
  day's new ones. A receipt deleted in Cabover stays offsite until no kept snapshot can need it, then it's removed.

Everything is encrypted before it leaves, so the bucket's owner can't read it. **The master key is never sent.**
Restoring needs the backups *and* the master key, so keep a copy of the key in your password manager. With
`BACKUP_PASSPHRASE` set, backups are locked with that phrase instead, and restoring needs both.

The dashboard shows the last backup, has **Back up now**, and warns when a backup fails or is overdue.

**Restore one company, or all of them,** from the admin dashboard's **Restore** section: pick a backup from
any place (this server, the bucket, the mounted folder), see the companies in it, and restore one (type its address
to confirm) or every one (type RESTORE ALL). A restored company's records and receipts go back to the backup's; what
it had is moved to `cabover-data/replaced/<address>-<time>/` and deleted after 30 days. A removed company comes back
at its old address, with its old billing record. Receipts it still has are copied, not downloaded again.

Each backup place also gets a `README.txt` explaining its layout: one snapshot file per backup, plus receipt files
sent once and shared by every snapshot (so later backups only send new receipts). It's all encrypted.

**Rebuild a whole server** (everything lost) into an empty folder, then start Cabover on it:

```
node src/cli.js backup-list
node src/cli.js backup-restore latest /srv/cabover-restored
node src/cli.js backup-restore latest /srv/cabover-restored --from /mnt/downloaded-bucket   # a downloaded copy
# then start Cabover with DATA_DIR=/srv/cabover-restored and the same master key
```

## 6b. What customers can take with them

Owners see a **Your data** card in Settings, which keeps working while their workspace is read-only:

- **Download a backup**: a zip with every record as readable JSON and the receipt photos as uploaded. **Restore**
  puts one back.
- **Download self-host package**: their own copy of Cabover, with only what one business needs (no sign-up,
  billing, routing, admin dashboard or other customers). It holds their records, receipts, logins and branding,
  re-encrypted under a brand-new master key, plus instructions for running it on a computer (`start.cmd` /
  `start.sh`, needs Node.js 22+) or with Docker. It doesn't link back to this repository; it's complete source by
  itself under the AGPL.
- **Desktop app** (subscribers only): appears only once the free trial is over and Stripe has reported a real
  payment (`invoice.paid` with an amount), while the subscription is active. It's hidden again if payment lapses,
  and the server refuses the download otherwise. Put each build in `DESKTOP_DIR/<windows|mac|linux>/`
  (default `DATA_DIR/desktop`); everything in that folder is shipped, with the customer's data in a `data` folder
  beside it. A system with no build isn't offered.

  **Getting the builds:** the *Desktop app* workflow (`.github/workflows/desktop.yml`) builds Windows, macOS
  (Apple silicon) and Linux versions as single-file programs and checks each one starts. It runs on version tags
  (`git tag v0.5.0 && git push --tags`), when the app changes, or from the Actions tab. Download the three
  artifacts from the run and copy each file to the server:

  ```
  DESKTOP_DIR/windows/Cabover.exe
  DESKTOP_DIR/mac/Cabover
  DESKTOP_DIR/linux/Cabover
  ```

  They aren't signed with a paid certificate, so Windows shows "Windows protected your PC" (More info → Run
  anyway) and macOS asks for right-click → Open the first time; the instructions in each download say so. An Apple
  Developer ID ($99/year) and a Windows code-signing certificate remove those warnings.

Each download is noted in the dashboard's events.

## 6c. The free self-host download

`cabover.cc/selfhost` is the self-hosting guide, and `cabover.cc/selfhost/cabover-selfhost.zip` the download: the
same single-business app, with no data, which asks for a setup code on first start. Both are served by Cabover on
this server, built from the running version, so they're always current. The sign-up site doesn't link to GitHub,
and the free download doesn't include the desktop app.

## 7. Podman (recommended on the server)

`deploy/podman/cabover.container` runs Cabover as a rootless container under systemd: no root daemon, starts on
boot, restarts on crash or from the dashboard. The steps are at the top of that file. In short:

```
podman build --format docker -t localhost/cabover:latest .
head -c 32 /dev/urandom | base64 | podman secret create cabover-master-key -   # and save it in your password manager
mkdir -p ~/.config/cabover ~/.config/containers/systemd ~/cabover-data
cp deploy/podman/cabover.env.example ~/.config/cabover/cabover.env && chmod 600 ~/.config/cabover/cabover.env
cp deploy/podman/cabover.container ~/.config/containers/systemd/
systemctl --user daemon-reload && systemctl --user start cabover
sudo loginctl enable-linger $USER
```

Caddy stays on the server itself (it needs ports 80 and 443). The container shares the server's network and Cabover
listens on 127.0.0.1 only (`HOST=127.0.0.1`), so Caddy reaches it and its admin API without either being public.

To update: `git pull`, `podman build --format docker -t localhost/cabover:latest .`, `systemctl --user restart cabover`.
Commands: `podman exec cabover node src/cli.js admin-setup`. Logs: `journalctl --user -u cabover -f`.

Docker works the same way (`docker-compose.yml`); self-hosted exports keep using Docker because more people have it.

## 8. Start it

```
CABOVER_MODE=hosted
BASE_DOMAIN=cabover.cc
PUBLIC_URL=https://cabover.cc
TRUST_PROXY=1
MASTER_KEY_FILE=/secrets/cabover-master.key     # keep it out of the data folder (Podman: a secret)
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_ID=price_...
SMTP_URL=smtps://notice%40cabover.cc:YOUR-MAIL-PASSWORD@mail.spacemail.com:465
MAIL_FROM=Cabover <notice@cabover.cc>
CADDY_ADMIN_URL=http://127.0.0.1:2019
HOST=127.0.0.1
# BACKUP_S3_... once there's a place for offsite backups (section 6)
```

## How a sign-up flows

1. On `cabover.cc/signup` the customer enters a business name and email.
2. Cabover creates a Stripe Checkout page (subscription, 14-day trial) and sends them there.
3. When they finish, Stripe calls the webhook. Cabover marks the sign-up paid and emails a "finish setting up" link
   (valid 7 days), in case they close the tab.
4. Stripe returns them to `cabover.cc/welcome`, which waits for step 3, then asks for their **workspace address**
   (checked live), username and password.
5. Cabover creates the workspace and its encryption key at that address, the owner account and the billing record,
   adds the address to Caddy, and emails "you're all set" (address and username, never the password).
6. A one-time pass (valid 10 minutes) signs them in at `their-address.cabover.cc`.
