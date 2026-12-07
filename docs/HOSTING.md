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

## 3. Email

Cabover sends: "your workspace is ready" (with a link to finish setup, valid 7 days), "you're all set"
(address and username, never the password), password reset links (valid one hour, once) and a notice when a
password changes. The owner's sign-up email is saved for resets; other users add theirs under **Your email**. It sends them through your own mail server:

```
SMTP_URL=smtps://hello%40cabover.cc:PASSWORD@mail.example.com:465    # implicit TLS
SMTP_URL=smtp://hello%40cabover.cc:PASSWORD@mail.example.com:587     # STARTTLS
MAIL_FROM=Cabover <hello@cabover.cc>
```

Characters like `@` in the username or password must be URL-encoded (`%40`). Cabover refuses to log in to a mail
server that doesn't offer encryption. Set up SPF, DKIM and DMARC for the sending domain so the emails don't land in
spam. Without `SMTP_URL`, emails are written to the log instead.

## 4. Start it

```
CABOVER_MODE=hosted
BASE_DOMAIN=cabover.cc
PUBLIC_URL=https://cabover.cc
TRUST_PROXY=1
MASTER_KEY_FILE=/secrets/cabover-master.key     # keep it out of the data backups
STRIPE_SECRET_KEY=sk_live_...
STRIPE_WEBHOOK_SECRET=whsec_...
STRIPE_PRICE_ID=price_...
SMTP_URL=smtps://...
MAIL_FROM=Cabover <hello@cabover.cc>
```

## How a sign-up flows

1. On `cabover.cc/signup` the customer picks an address, business name and email. The address is held for 65 minutes.
2. Cabover creates a Stripe Checkout page (subscription, 14-day trial) and sends them there.
3. When they finish, Stripe calls the webhook. Cabover creates the workspace and its encryption key, records the
   Stripe customer and subscription, and emails the "ready" message. This works even if they close the tab.
4. Stripe returns them to `cabover.cc/welcome`, which waits for step 3, then asks for a username and password.
5. Cabover creates the owner account and hands them a one-time pass (valid 10 minutes) that signs them in at
   `their-address.cabover.cc`.

The customer chooses their own password; it's never generated, shown or emailed.
