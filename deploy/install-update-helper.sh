#!/usr/bin/env bash
# Lets the admin dashboard's "Update Cabover" button work: installs a systemd path unit that runs
# update-from-app.sh when a request file appears in the data folder, and records which code is running.
# Run as root (update.sh and setup-server.sh call it).
set -euo pipefail
APP_USER="${APP_USER:-cabover}"
HOME_DIR=$(getent passwd "$APP_USER" | cut -d: -f6); SRC="$HOME_DIR/cabover"
DIR="$HOME_DIR/cabover-data/update"
sudo -u "$APP_USER" mkdir -p "$DIR"

install -m 755 "$SRC/deploy/update-from-app.sh" /usr/local/lib/cabover-update-from-app
cat > /etc/systemd/system/cabover-update.service <<EOF
[Unit]
Description=Update Cabover (asked for from the admin dashboard)

[Service]
Type=oneshot
ExecStart=/usr/local/lib/cabover-update-from-app
Environment=APP_USER=$APP_USER
EOF
cat > /etc/systemd/system/cabover-update.path <<EOF
[Unit]
Description=Watch for an update request from Cabover's admin dashboard

[Path]
PathExists=$DIR/request

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now cabover-update.path >/dev/null 2>&1

# Which code is running, for the dashboard: commit, its date and title, and where updates come from.
cd /
sha=$(sudo -u "$APP_USER" git -C "$SRC" rev-parse HEAD)
date=$(sudo -u "$APP_USER" git -C "$SRC" log -1 --format=%cI)
branch=$(sudo -u "$APP_USER" git -C "$SRC" rev-parse --abbrev-ref HEAD)
remote=$(sudo -u "$APP_USER" git -C "$SRC" remote get-url origin 2>/dev/null | sed "s|//[^@/]*@|//|" || true)
title=$(sudo -u "$APP_USER" git -C "$SRC" log -1 --format=%s | head -c 200 | sed 's/\\/\\\\/g; s/"/\\"/g')
sudo -u "$APP_USER" tee "$DIR/version.json" >/dev/null <<EOF
{"helper":true,"commit":"$sha","date":"$date","branch":"$branch","remote":"$remote","title":"$title"}
EOF
