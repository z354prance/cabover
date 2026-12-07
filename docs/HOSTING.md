# Running the hosted service

This is how cabover.cc itself runs: one server, many customer workspaces, paid sign-ups through Stripe.

## 1. DNS and HTTPS

Every workspace lives at its own subdomain, so you need two DNS records pointing at the server:

| Name | Type | Value |
|---|---|---|
| `cabover.cc` | A | your server's IP |
| `*.cabover.cc` | A | your server's IP |

You also need a **wildcard certificate** for `*.cabover.cc`. That takes a DNS challenge, so use a reverse proxy that
can do one (Caddy with a DNS plug-in, Traefik, or Cloudflare in front with its proxy turned on). Point the proxy at
Cabover's port and set `TRUST_PROXY=1`.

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

## 3. Reverse proxy step

When a customer finishes setting up, Cabover can tell your reverse proxy about their new address. Set one or both:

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

A per-customer rule isn't required: with a wildcard DNS record and a wildcard certificate, one proxy rule for
`*.cabover.cc` already reaches every workspace. Per-customer rules help when you want each workspace listed in the
proxy's dashboard or routed to a different server.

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

## 5. Start it

```
CABOVER_MODE=hosted
BASE_DOMAIN=cabover.cc
PUBLIC_URL=https://cabover.cc
TRUST_PROXY=1
MASTER_KEY_FILE=/secrets/cabover-master.key     # keep it out of the data backups
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_ID=price_...
SMTP_URL=smtps://notice%40cabover.cc:YOUR-MAIL-PASSWORD@mail.spacemail.com:465
MAIL_FROM=Cabover <notice@cabover.cc>
PROXY_HOOK_CMD=/opt/cabover/proxy-hook.sh       # optional, see step 3
```

## How a sign-up flows

1. On `cabover.cc/signup` the customer enters a business name and email.
2. Cabover creates a Stripe Checkout page (subscription, 14-day trial) and sends them there.
3. When they finish, Stripe calls the webhook. Cabover marks the sign-up paid and emails a "finish setting up" link
   (valid 7 days), in case they close the tab.
4. Stripe returns them to `cabover.cc/welcome`, which waits for step 3, then asks for their **workspace address**
   (checked live), username and password.
5. Cabover creates the workspace and its encryption key at that address, the owner account and the billing record,
   runs the reverse proxy step, and emails "you're all set" (address and username, never the password).
6. A one-time pass (valid 10 minutes) signs them in at `their-address.cabover.cc`.
