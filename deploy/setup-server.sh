#!/usr/bin/env bash
# Sets up a fresh Debian 13 or Ubuntu 24.04 server to run the hosted Cabover service, in one go:
#   firewall, automatic security updates, Caddy (HTTPS), Podman, a "cabover" user that runs Cabover as a rootless
#   container under systemd, the master key, the settings file, and a check that email can get out.
#
# Run it as a user with sudo (OVH's "debian" or "ubuntu" user is fine):
#   sudo apt-get install -y curl      # if curl isn't there yet
#   curl -fsSLO https://raw.githubusercontent.com/z354prance/cabover/main/deploy/setup-server.sh
#   sudo bash setup-server.sh
#
# Safe to run again: steps that are already done are skipped. It never prints your mail password.
set -euo pipefail
cd /   # the cabover user can't enter the folder this was started from

DOMAIN="${DOMAIN:-cabover.cc}"
REPO="${REPO:-https://github.com/z354prance/cabover.git}"
APP_USER="${APP_USER:-cabover}"
MAIL_HOST="${MAIL_HOST:-mail.spacemail.com}"
MAIL_USER="${MAIL_USER:-notice@cabover.cc}"

say()  { printf '\n\033[1;33m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '    \033[31m!\033[0m %s\n' "$*"; }
die()  { printf '\n\033[1;31mStopped:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "run it with sudo: sudo bash $0"
. /etc/os-release
case "${ID:-}:${VERSION_ID%%.*}" in
  debian:1[3-9]|ubuntu:2[4-9]) ;;
  *) die "this script is for Debian 13 or Ubuntu 24.04 and newer (found ${PRETTY_NAME:-unknown})." ;;
esac

as_app() { (cd / && sudo -u "$APP_USER" -H XDG_RUNTIME_DIR="/run/user/$(id -u "$APP_USER")" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$(id -u "$APP_USER")/bus" "$@"); }

say "1/8  System updates and basic tools"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get upgrade -y -qq
# uidmap and dbus-user-session let the cabover user run its own containers and systemd services (rootless).
apt-get install -y -qq podman uidmap dbus-user-session passt git ufw unattended-upgrades curl openssl ca-certificates gnupg python3 >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true
PV=$(podman --version | awk '{print $3}')
[ "$(printf '%s\n4.4\n' "$PV" | sort -V | head -1)" = 4.4 ] || die "Podman $PV is too old (Cabover needs 4.4 or newer)."
ok "${PRETTY_NAME}, Podman $PV, automatic security updates on"

say "2/8  Firewall: only SSH, HTTP and HTTPS in"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
ok "firewall on (22, 80, 443)"

say "3/8  Can this server send email? (${MAIL_HOST}:465)"
mail_ok() { timeout 15 openssl s_client "$@" -connect "${MAIL_HOST}:465" -quiet </dev/null 2>&1 | grep -m1 -q '^220'; }
if mail_ok -4 || mail_ok; then
  ok "yes, the mail server answered"
  MAIL_OK=1
else
  warn "NO. The connection to ${MAIL_HOST}:465 was blocked or timed out."
  warn "Ask OVH support to allow outgoing connections to ${MAIL_HOST} on port 465 (authenticated email, not a mail server)."
  warn "Setup continues; Cabover writes emails to its log until this works."
  MAIL_OK=0
fi

say "4/8  Caddy (HTTPS certificates and routing)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi
ok "$(caddy version | awk '{print "Caddy "$1}')"

say "5/8  The ${APP_USER} user and the code"
if ! id "$APP_USER" >/dev/null 2>&1; then
  useradd --create-home --shell /bin/bash "$APP_USER"
  ok "created user ${APP_USER}"
fi
loginctl enable-linger "$APP_USER"
for i in $(seq 1 20); do [ -S "/run/user/$(id -u "$APP_USER")/bus" ] && break; sleep 0.5; done
HOME_DIR=$(getent passwd "$APP_USER" | cut -d: -f6)
SRC="$HOME_DIR/cabover"
if [ -d "$SRC/.git" ]; then as_app git -C "$SRC" pull -q --ff-only; else as_app git clone -q "$REPO" "$SRC"; fi
ok "code in $SRC ($(as_app git -C "$SRC" log -1 --format=%h))"

# Caddy: Cabover's base config, with --resume so the customer routes Cabover adds survive restarts.
install -m 644 "$SRC/deploy/caddy.json" /etc/caddy/caddy.json
sed -i "s/cabover\.cc/${DOMAIN}/g" /etc/caddy/caddy.json
mkdir -p /etc/systemd/system/caddy.service.d
cat > /etc/systemd/system/caddy.service.d/cabover.conf <<'EOF'
[Service]
ExecStart=
ExecStart=/usr/bin/caddy run --environ --config /etc/caddy/caddy.json --resume
# No "reload": it would swap in the base file and drop the customer routes Cabover added. Restart instead
# (it resumes the saved routes). If routes are ever lost: admin dashboard → Re-add every route to Caddy.
ExecReload=
EOF
# Installing Caddy starts it with its own default (plain web pages) and saves that. --resume would keep loading
# that saved default, so drop it unless it's already Cabover's.
AUTOSAVE=/var/lib/caddy/.config/caddy/autosave.json
if [ -f "$AUTOSAVE" ] && ! grep -q cabover-site "$AUTOSAVE"; then rm -f "$AUTOSAVE"; fi
systemctl daemon-reload
systemctl enable --now caddy >/dev/null 2>&1
systemctl restart caddy
for i in $(seq 1 20); do ss -tln | grep -q ':443 ' && break; sleep 0.5; done
ss -tln | grep -q ':443 ' || warn "Caddy isn't listening for HTTPS (port 443). See: sudo journalctl -u caddy -n 30"
ok "Caddy serves ${DOMAIN}, www.${DOMAIN} and admin.${DOMAIN}; its admin API stays on 127.0.0.1"

install -m 755 "$SRC/deploy/cabover-cli.sh" /usr/local/bin/cabover
ok "added the command: sudo cabover <command> (try: sudo cabover help)"

say "6/8  Building Cabover (a few minutes the first time)"
as_app podman system migrate >/dev/null 2>&1 || true   # clears a half-started state from an earlier failed run
as_app podman build -q --format docker -t localhost/cabover:latest "$SRC" >/dev/null  # docker format keeps the health check
ok "image built"

say "7/8  Master key and settings"
NEW_KEY=""
if ! as_app podman secret exists cabover-master-key 2>/dev/null; then
  NEW_KEY=$(head -c 32 /dev/urandom | base64)
  printf '%s' "$NEW_KEY" | as_app podman secret create cabover-master-key - >/dev/null
  ok "new master key stored as a Podman secret"
else
  ok "master key already there (kept)"
fi
ENV_DIR="$HOME_DIR/.config/cabover"; ENV_FILE="$ENV_DIR/cabover.env"
as_app mkdir -p "$ENV_DIR" "$HOME_DIR/.config/containers/systemd" "$HOME_DIR/cabover-data"
if [ ! -f "$ENV_FILE" ]; then
  echo
  echo "    Cabover sends sign-up and password emails from ${MAIL_USER}."
  read -r -s -p "    Type that mailbox's password (nothing shows as you type; Enter to skip for now): " MAILPW; echo
  SMTP_LINE="# SMTP_URL=smtps://...   (add later; until then emails go to the log)"
  if [ -n "$MAILPW" ]; then
    ENC_USER=$(python3 -c 'import sys,urllib.parse;print(urllib.parse.quote(sys.argv[1],safe=""))' "$MAIL_USER")
    ENC_PW=$(MAILPW="$MAILPW" python3 -c 'import os,urllib.parse;print(urllib.parse.quote(os.environ["MAILPW"],safe=""))')
    SMTP_LINE="SMTP_URL=smtps://${ENC_USER}:${ENC_PW}@${MAIL_HOST}:465"
  fi
  unset MAILPW
  umask 077
  cat > "$ENV_FILE" <<EOF
# Cabover's settings. Private: it holds passwords. Edit with: sudo cabover settings
CABOVER_MODE=hosted
BASE_DOMAIN=${DOMAIN}
PUBLIC_URL=https://${DOMAIN}
TRUST_PROXY=1
CADDY_ADMIN_URL=http://127.0.0.1:2019

${SMTP_LINE}
MAIL_FROM=Cabover <${MAIL_USER}>

# Stripe: fill these in from the stripe-setup command (sign-ups stay closed until then).
# STRIPE_SECRET_KEY=
# STRIPE_PRICE_ID=
# STRIPE_WEBHOOK_SECRET=
# STRIPE_PORTAL_CONFIG=

# Offsite backups, once there's a bucket (see docs/HOSTING.md section 6):
# BACKUP_PASSPHRASE=
# BACKUP_S3_ENDPOINT=
# BACKUP_S3_REGION=
# BACKUP_S3_BUCKET=
# BACKUP_S3_ACCESS_KEY=
# BACKUP_S3_SECRET_KEY=
EOF
  chown "$APP_USER:$APP_USER" "$ENV_FILE"; chmod 600 "$ENV_FILE"
  ok "settings written to $ENV_FILE"
else
  ok "settings already there (kept): $ENV_FILE"
fi

say "8/8  Starting Cabover"
install -o "$APP_USER" -g "$APP_USER" -m 644 "$SRC/deploy/podman/cabover.container" "$HOME_DIR/.config/containers/systemd/cabover.container"
as_app systemctl --user daemon-reload
bash "$SRC/deploy/install-update-helper.sh" || warn "Couldn't set up the dashboard's update button; sudo cabover update sets it up later."
as_app systemctl --user restart cabover
for i in $(seq 1 60); do curl -fs http://127.0.0.1:8080/api/health >/dev/null 2>&1 && break; sleep 1; done
if curl -fs http://127.0.0.1:8080/api/health >/dev/null 2>&1; then ok "Cabover is running"; else
  warn "Cabover didn't answer yet. See its log: sudo cabover logs"; fi

IP=$(curl -fs4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
cat <<EOF

────────────────────────────────────────────────────────────────────────
 Done.
EOF
if [ -n "$NEW_KEY" ]; then cat <<EOF

 YOUR MASTER KEY. Save it in your password manager NOW; it is shown only once.
 Without it, backups can never be opened:

     $NEW_KEY

EOF
fi
cat <<EOF
 Next:
  1. DNS at your domain registrar (both A records → ${IP}; keep the existing MX and TXT records for email):
       ${DOMAIN}        A   ${IP}
       *.${DOMAIN}      A   ${IP}
     Caddy gets the HTTPS certificates by itself once these point here.
  2. Make your admin login:
       sudo cabover admin-setup
     then open https://admin.${DOMAIN}
  3. Stripe (once with the sandbox key to test, then the live key):
       see "Stripe" in ${SRC}/docs/HOSTING.md
EOF
[ "$MAIL_OK" = 1 ] || echo "  !  Email is blocked from this server: ask OVH to allow port 465 to ${MAIL_HOST}."
echo "────────────────────────────────────────────────────────────────────────"
