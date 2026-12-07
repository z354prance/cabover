# Running the hosted service

This is how cabover.cc itself runs: one server, many customer workspaces, paid sign-ups through Stripe.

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

1. **Product and price:** in the Stripe dashboard, create a product "Cabover" with a recurring price of
   **$15.00 / month**. Copy the price ID (`price_...`) into `STRIPE_PRICE_ID`.
2. **API key:** Developers → API keys → copy the secret key (`sk_live_...`, or `sk_test_...` while testing) into
   `STRIPE_SECRET_KEY`. A restricted key works too, with write access to Checkout Sessions and Customer portal.
3. **Webhook:** Developers → Webhooks → Add endpoint:
   - URL: `https://cabover.cc/api/stripe/webhook`
   - Events: `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`
   - Copy the signing secret (`whsec_...`) into `STRIPE_WEBHOOK_SECRET`.
4. **Customer portal:** Settings → Billing → Customer portal. Turn on updating payment methods, viewing invoices and
   canceling. This is the page behind **Manage billing** in each workspace.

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

Cabover backs itself up every 24 hours (`BACKUP_EVERY_HOURS`, 0 turns it off): every workspace, its receipt files and
the list of customers, in one encrypted file (`cabover-<date>.cbk`). It keeps the newest 7 (`BACKUP_KEEP`) in
`DATA_DIR/backups` (`BACKUP_DIR`). The dashboard shows the last backup, has a **Back up now** button, and warns when a
backup fails, is overdue, or only exists on this server.

**The master key is never in a backup.** Restoring needs the backup file *and* the master key, so keep a copy of the
key in your password manager. With `BACKUP_PASSPHRASE` set, backups are locked with that phrase instead, and
restoring needs both.

**Offsite.** A copy on the same server won't survive losing the server. When there's a place for them, set either:

- an S3-compatible bucket: `BACKUP_S3_ENDPOINT`, `BACKUP_S3_REGION`, `BACKUP_S3_BUCKET`, `BACKUP_S3_ACCESS_KEY`,
  `BACKUP_S3_SECRET_KEY` (optional `BACKUP_S3_PREFIX`, default `cabover/`; `BACKUP_KEEP_REMOTE`, default 30).
  Backblaze B2, Cloudflare R2, Wasabi and AWS S3 all work. Give the key access to that one bucket only.
- `BACKUP_CMD`: a program run with the backup file's path, e.g. a script that calls `rsync` or `rclone`. It runs
  inside the container, so the tool must be there too; the bucket settings need nothing extra.

The files are encrypted before they leave, so the bucket's owner can't read them.

**Restore:**

```
node src/cli.js backup-list
node src/cli.js backup-restore data/backups/cabover-2026-12-06T08-00-00.cbk /srv/cabover-restored
# then start Cabover with DATA_DIR=/srv/cabover-restored and the same master key
```

## 7. Podman (recommended on the server)

`deploy/podman/cabover.container` runs Cabover as a rootless container under systemd: no root daemon, starts on
boot, restarts on crash or from the dashboard. The steps are at the top of that file. In short:

```
podman build -t localhost/cabover:latest .
head -c 32 /dev/urandom | base64 | podman secret create cabover-master-key -   # and save it in your password manager
mkdir -p ~/.config/cabover ~/.config/containers/systemd
cp deploy/podman/cabover.env.example ~/.config/cabover/cabover.env && chmod 600 ~/.config/cabover/cabover.env
cp deploy/podman/cabover.container ~/.config/containers/systemd/
systemctl --user daemon-reload && systemctl --user start cabover
sudo loginctl enable-linger $USER
```

Caddy stays on the server itself (it needs ports 80 and 443). The container shares the server's network and Cabover
listens on 127.0.0.1 only (`HOST=127.0.0.1`), so Caddy reaches it and its admin API without either being public.

To update: `git pull`, `podman build -t localhost/cabover:latest .`, `systemctl --user restart cabover`.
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
