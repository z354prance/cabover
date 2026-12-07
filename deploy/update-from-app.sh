#!/usr/bin/env bash
# Runs the normal update when the admin dashboard asks for one.
# The dashboard (inside the container) can only leave a request file in the data folder; systemd notices it
# (cabover-update.path) and runs this as root. Whatever the file says is ignored: it always runs deploy/update.sh.
set -uo pipefail
APP_USER="${APP_USER:-cabover}"
HOME_DIR=$(getent passwd "$APP_USER" | cut -d: -f6)
DIR="$HOME_DIR/cabover-data/update"
[ -e "$DIR/request" ] || exit 0
rm -f "$DIR/request"
started=$(date +%s)
status() { # written as the app user, so Cabover can read it
  printf '%s\n' "$1" > "$DIR/status.json.tmp" && chown "$APP_USER:$APP_USER" "$DIR/status.json.tmp" && mv -f "$DIR/status.json.tmp" "$DIR/status.json"
}
status "{\"state\":\"running\",\"started\":$started}"
if bash "$HOME_DIR/cabover/deploy/update.sh" > "$DIR/last.log" 2>&1; then state=done; else state=failed; fi
chown "$APP_USER:$APP_USER" "$DIR/last.log" 2>/dev/null || true
status "{\"state\":\"$state\",\"started\":$started,\"finished\":$(date +%s)}"
