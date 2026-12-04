#!/bin/bash
# Double-click this on your Mac to start the Home Cinema server (keep the window open while watching).
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1 || { [ ! -x server/bin/ffmpeg ] && ! command -v ffmpeg >/dev/null 2>&1; }; then
  echo "Node.js or ffmpeg is missing. Double-click “Set Up Home Cinema.command” first."
  read -r -p "Press Enter to close." _
  exit 1
fi
cd server || exit 1
# caffeinate keeps the Mac awake while the server runs, so streams don't stop when the screen sleeps.
exec caffeinate -i node index.js
