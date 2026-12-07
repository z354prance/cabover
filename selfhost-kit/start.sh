#!/bin/sh
# Starts Cabover on this computer. Leave this window open while you use it.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js isn't installed. Get version 22 or newer (LTS) from https://nodejs.org, then run this again."; exit 1
fi
major=$(node -p 'process.versions.node.split(".")[0]')
if [ "$major" -lt 22 ]; then echo "Cabover needs Node.js 22 or newer; this computer has $(node -v). Update it from https://nodejs.org."; exit 1; fi
export DATA_DIR="${DATA_DIR:-$PWD/data}" NODE_NO_WARNINGS=1
echo "Cabover is starting. Open http://localhost:${PORT:-8080} in your browser."
ip=$( (hostname -I 2>/dev/null || ipconfig getifaddr en0 2>/dev/null) | awk '{print $1}')
[ -n "$ip" ] && echo "From a phone on the same Wi-Fi: http://$ip:${PORT:-8080}"
echo "Press Ctrl+C to stop."
exec node src/index.js
