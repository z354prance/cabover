#!/usr/bin/env bash
# Updates the hosted Cabover server to the newest code and restarts it (about 10 seconds of downtime).
#   sudo bash /home/cabover/cabover/deploy/update.sh            # pull, rebuild, restart
#   sudo bash /home/cabover/cabover/deploy/update.sh --restart  # just restart (after editing the settings file)
set -euo pipefail
cd /   # the cabover user can't enter the folder this was started from
APP_USER="${APP_USER:-cabover}"
[ "$(id -u)" -eq 0 ] || { echo "Run it with sudo."; exit 1; }
UID_N=$(id -u "$APP_USER"); HOME_DIR=$(getent passwd "$APP_USER" | cut -d: -f6); SRC="$HOME_DIR/cabover"
as_app() { (cd / && sudo -u "$APP_USER" -H XDG_RUNTIME_DIR="/run/user/$UID_N" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$UID_N/bus" "$@"); }

if [ "${1:-}" != "--restart" ]; then
  before=$(as_app git -C "$SRC" rev-parse --short HEAD)
  as_app git -C "$SRC" pull -q --ff-only
  after=$(as_app git -C "$SRC" rev-parse --short HEAD)
  echo "Code: $before → $after"
  as_app podman build -q --format docker -t localhost/cabover:latest "$SRC" >/dev/null  # docker format keeps the health check
  install -o "$APP_USER" -g "$APP_USER" -m 644 "$SRC/deploy/podman/cabover.container" "$HOME_DIR/.config/containers/systemd/cabover.container"
  install -m 755 "$SRC/deploy/cabover-cli.sh" /usr/local/bin/cabover
  as_app systemctl --user daemon-reload
fi
# The admin dashboard's "Update Cabover" button, and which code is running (shown on the dashboard).
bash "$SRC/deploy/install-update-helper.sh" || echo "Couldn't set up the dashboard's update button (the update itself is fine)."
as_app systemctl --user restart cabover
for i in $(seq 1 60); do curl -fs http://127.0.0.1:8080/api/health >/dev/null 2>&1 && { echo "Cabover is running."; as_app podman image prune -f >/dev/null 2>&1 || true; exit 0; }; sleep 1; done
echo "Cabover didn't come back. See its log: sudo cabover logs"; exit 1
