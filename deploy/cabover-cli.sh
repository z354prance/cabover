#!/usr/bin/env bash
# "sudo cabover <command>": runs a Cabover command inside the running container as the cabover user,
# from anywhere. Installed to /usr/local/bin/cabover by setup-server.sh.
#   sudo cabover admin-setup        sudo cabover list        sudo cabover backup-now
#   sudo cabover update             (pull the newest code, rebuild, restart)
#   sudo cabover restart            (after editing the settings file)
#   sudo cabover logs               (follow Cabover's log)
#   sudo cabover settings           (edit the settings file, then restart)
set -euo pipefail
APP_USER="${APP_USER:-cabover}"
[ "$(id -u)" -eq 0 ] || exec sudo "$0" "$@"
cd /
UID_N=$(id -u "$APP_USER"); HOME_DIR=$(getent passwd "$APP_USER" | cut -d: -f6)
as_app() { sudo -u "$APP_USER" -H XDG_RUNTIME_DIR="/run/user/$UID_N" DBUS_SESSION_BUS_ADDRESS="unix:path=/run/user/$UID_N/bus" "$@"; }
case "${1:-help}" in
  update) exec bash "$HOME_DIR/cabover/deploy/update.sh" ;;
  restart) exec bash "$HOME_DIR/cabover/deploy/update.sh" --restart ;;
  logs) as_app journalctl --user -u cabover -f ;;
  settings) "${EDITOR:-nano}" "$HOME_DIR/.config/cabover/cabover.env"; chown "$APP_USER:$APP_USER" "$HOME_DIR/.config/cabover/cabover.env"; chmod 600 "$HOME_DIR/.config/cabover/cabover.env"
    read -r -p "Restart Cabover now so the changes take effect? [Y/n] " a; [ "${a,,}" = n ] || exec bash "$HOME_DIR/cabover/deploy/update.sh" --restart ;;
  help|-h|--help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//'; echo; as_app podman exec cabover node src/cli.js help 2>/dev/null || true ;;
  *) TTY=(); [ -t 0 ] && [ -t 1 ] && TTY=(-t); as_app podman exec -i "${TTY[@]}" cabover node src/cli.js "$@" ;;
esac
