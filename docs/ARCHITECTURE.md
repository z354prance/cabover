# Cabover architecture

Cabover is a bookkeeping app for owner-operators. It runs two ways from the same code:

- **Self-hosted:** one workspace, on the owner's own computer or server. Free, with every module.
- **Hosted:** many workspaces on one server, each at its own subdomain (`name.cabover.cc`). Paid.

A workspace can move between the two at any time. That requirement shapes most of the design below.

## Processes and storage

```
DATA_DIR/
  master.key                  32-byte key that locks every workspace key (hosted: keep it outside backups)
  control.db                  the control plane: which workspaces exist, their status, their locked keys
  workspaces/<id>/
    workspace.db              everything that belongs to one workspace
    receipts/                 receipt files, encrypted (planned)
```

- **One SQLite file per workspace.** Isolation needs no `WHERE workspace_id = ?` discipline, because another
  workspace's data is in another file. Export is "package this folder"; import is "unpack it".
- **The control plane is small.** It holds the workspace list (id, slug, name, status) and each workspace's
  data key, locked with the master key. Billing state will live here too. It never holds ledger data.
- **Self-hosted mode** uses exactly the same layout with a single workspace called `default`.
- **Node 22, no npm dependencies.** `node:sqlite`, `node:crypto` and `node:http` cover everything so far.
  Fewer dependencies keep the desktop build small and the supply chain short.

## Encryption

Envelope encryption with AES-256-GCM (`src/crypto.js`):

1. Each workspace has its own random 32-byte **data key**.
2. The data key is stored in `control.db` **locked by the master key**.
3. Every record, setting and (later) receipt is encrypted with the data key. The ciphertext is bound to where
   it lives with additional authenticated data (`<workspace id>:doc:<path>`), so a row copied to another
   place or another workspace fails to decrypt instead of being silently accepted.

What this protects: a copied disk, a stolen backup or a leaked database file is unreadable without the
master key. What it does not protect against: someone with control of the running server, which has to
hold the keys to serve pages.

**Exports** (planned) re-lock the workspace's data key with a key derived from a passphrase the customer
chooses (scrypt), so the export file is safe to download or email.

**Optional zero-knowledge mode** (planned): the data key is locked by each user's password instead of the
master key, so not even the server can read data while nobody is signed in. A forgotten password plus a
lost recovery key then means lost data, so it stays opt-in.

Plaintext that remains, by design: usernames (needed to look accounts up), password hashes (scrypt, already
one-way), session token hashes, timestamps and record paths.

## Sign-in

- **Accounts per workspace**, stored in the workspace's own database, so they move with an export.
- **Roles:** `owner` (everything), `admin` (users and branding), `member` (enter and edit records),
  `viewer` (read only, for a tax preparer).
- **Passwords:** scrypt (N=2^15) with a per-user salt. Login runs the hash even for unknown usernames, so
  timing doesn't reveal which accounts exist.
- **Sessions:** a random 256-bit token in an HttpOnly, SameSite=Lax cookie (Secure over HTTPS). Only the
  SHA-256 of the token is stored, so a leaked database can't be used to sign in. 60-day rolling expiry.
- **Guessing limits:** per address and per account. The client address only comes from
  `X-Forwarded-For` when `TRUST_PROXY` says how many proxies sit in front; otherwise the header is ignored.
  This closes the bypass the old app had.
- **First run:** a new workspace prints a one-time **setup code** (self-hosted: in the logs; hosted: from
  the workspace-creation command). Creating the owner account needs it, so nobody who merely finds the page
  first can claim the workspace.
- **Cross-site requests:** any request that changes data must come from the same origin.
- Planned: authenticator-app codes with recovery codes, passkeys, an admin screen for users.

## Theming

Each workspace has a theme (`src/theme.js`): a name, a set of colour tokens with light and dark values,
a font stack and a corner radius. The server validates it strictly (colours must be `#rrggbb`) and renders
it to `/theme.css` as CSS custom properties using `light-dark()`. The app only ever uses the tokens, never
hard-coded colours. Contrast between text and its background is checked and reported to the admin.

## Modules

Business features are modules a workspace switches on: the core ledger (fuel, trips, expenses, fixed costs,
receipts, reports, tax estimates) plus optional ones such as **Prime settlement statements** and
**students / training pay**. Statement readers are plug-ins so other carriers can be added.

## Hosted service and billing

- Workspaces are found by subdomain of `BASE_DOMAIN`. The bare domain serves the landing and sign-up pages.
- Sign-up: the customer pays first (Stripe Checkout), then picks their address, username and password on the
  welcome page. Only then is the workspace created, and an optional proxy step (a command or a signed webhook)
  tells the reverse proxy about the new address. Full flow and setup: [HOSTING.md](HOSTING.md).
- The Stripe customer portal handles card changes and cancelation. Stripe's webhook sets the workspace status.
  Webhook events are recorded so a repeated delivery is handled once.
- A workspace that stops paying becomes **read-only with export still available**. Data is never held
  hostage.
- Self-hosted installs never load any billing code.

## Export package

"Take my data and self-host" produces one zip:

- `START HERE.html` (and PDF): instructions written for that customer.
- The app: a desktop executable for Windows, macOS or Linux (Node single-executable application), or a
  Docker image tarball with `docker-compose.yml` and an Unraid template.
- The workspace folder, encrypted with the customer's passphrase.
- Start scripts. First run asks for the passphrase, unlocks the data and opens the normal sign-in page.
- The source code, which also satisfies the AGPL for hosted users.

The package always contains the same app version the data came from, so nothing needs migrating on
first start. A small update check against cabover.cc can be turned off.
