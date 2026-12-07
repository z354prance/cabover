{{#data}}# Cabover for {{BUSINESS}}

This is your own copy of Cabover, with all of your records, receipts, logins and branding as of {{DATE}}.
It runs by itself: no account with anyone, no monthly bill. Sign in with the same username and password you use now.

**Keep `data/master.key` safe.** It unlocks everything in the `data` folder. Without it your records can't be read,
and anyone who has both can read them. Put a copy in your password manager.
{{/data}}{{^data}}# Cabover, self-hosted

Bookkeeping for owner-operators, running on your own computer or server: one business, every feature, free.
No account with anyone and no monthly bill.

The first time it starts, Cabover creates `data/master.key`, which unlocks everything it stores. **Keep a copy of it
in your password manager.** Without it your records can't be read, and anyone who has both can read them.
{{/data}}
There are two ways to run it. Pick one.

## A. On a computer (simplest)

Cabover then runs while that computer is on. Your phone can use it on the same Wi-Fi.

1. Install **Node.js 22 or newer** from nodejs.org (the "LTS" download). Accept the defaults.
2. Unzip this folder somewhere it can stay, for example `Documents\Cabover`.
3. Start it:
   - **Windows:** double-click `start.cmd`.
   - **Mac or Linux:** open Terminal in this folder and run `./start.sh`.
4. Open **http://localhost:8080** and sign in.{{^data}} The first time, the start window shows a **setup code**: enter it,
   then choose your username and password.{{/data}}

Leave the window open while you use Cabover; closing it stops Cabover. To use it from your phone on the same
Wi-Fi, open `http://<this computer's address>:8080` (the start window prints it).

## B. On an always-on machine with Docker (works from anywhere)

For a home server, NAS, Unraid box or a small rented server, so your phone can reach it on the road.

1. Copy this whole folder to that machine.
2. In the folder, run: `docker compose up -d --build`
3. Open **http://<machine address>:8080** and sign in.{{^data}} The first time, get the **setup code** with
   `docker compose logs cabover`, enter it, then choose your username and password.{{/data}}

### Unraid

1. Install the **Docker Compose Manager** plugin (Apps tab, search “Compose Manager”).
2. Copy this folder to your server, for example to `/mnt/user/appdata/cabover`.
3. In `docker-compose.yml`, set `PUID: "99"` and `PGID: "100"`.
4. In **Docker → Compose**, add a new stack named `cabover`, point it at that folder (or paste in
   `docker-compose.yml`), then **Compose Up**. It builds Cabover the first time, which takes a minute.
5. Open **http://<server address>:8080**. Your data lives in the `data` folder inside it.

To reach it away from home, put it behind a reverse proxy with HTTPS (Caddy, Nginx Proxy Manager, Cloudflare Tunnel or
Tailscale all work), then set `TRUST_PROXY=1` and `PUBLIC_URL=https://your-address` in `docker-compose.yml`.
HTTPS also lets you add Cabover to your phone's home screen.

## Settings

Set these as environment variables (in `docker-compose.yml`, or before running `start.sh` / `start.cmd`):

| Setting | What it does |
|---|---|
| `PORT` | Port to listen on (default 8080) |
| `TRUST_PROXY` | `1` when a reverse proxy sits in front of Cabover |
| `PUBLIC_URL` | Your Cabover address, e.g. `https://books.example.com`. With `SMTP_URL`, turns on "forgot password" emails |
| `SMTP_URL`, `MAIL_FROM` | Your mail server, e.g. `smtps://user:password@mail.example.com:465` |
| `HOST` | `127.0.0.1` to allow only this machine (and a proxy on it) to connect |

{{^data}}## Moving from hosted Cabover?

Download a backup in hosted Cabover (**Settings, Your data**), then in your copy use **Settings, Restore from a backup**.

{{/data}}## Backups

The whole `data` folder is your data. Back it up (with `master.key` kept separately), or use
**Settings, Download a backup** in Cabover for a readable copy of your records and receipt photos.

## Moving to hosted Cabover

Want someone else to run it? Start a trial at **cabover.cc**. Then, in your own copy, use **Settings → Download a
backup**, and in the hosted one **Settings → Restore from a backup**. Everything comes across except logins: you
choose those at sign-up, and invite everyone else again under **Settings → People**.

## Updating and moving

Cabover checks once a day whether a newer version is out and says so under **Settings → Updates** (you can turn that
off there). To update, download the newest version from **cabover.cc/selfhost**, stop Cabover, replace everything
except the `data` folder, and start it again.

To move to another machine, stop Cabover, copy the folder (including `data`), and start it there.
If you forget your password and email isn't set up, run `node src/cli.js reset-link default <username>` in this
folder (Docker: `docker compose exec cabover node src/cli.js reset-link default <username>`) for a one-time reset link.

## License

Cabover is free software under the GNU Affero General Public License v3 (see `LICENSE`). This folder is its complete
source code: you may use, study, change and share it under that license.
