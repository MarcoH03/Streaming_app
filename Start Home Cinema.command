#!/bin/bash
# Double-click this on your Mac to start the Home Cinema server (keep the window open while watching).
cd "$(dirname "$0")/server" || exit 1
if ! command -v node >/dev/null; then echo "Node.js is missing. Install it with:  brew install node"; read -r; exit 1; fi
if ! command -v ffmpeg >/dev/null; then echo "ffmpeg is missing. Install it with:  brew install ffmpeg"; read -r; exit 1; fi
# caffeinate keeps the Mac awake while the server runs, so streams don't stop when the screen sleeps.
exec caffeinate -i node index.js
