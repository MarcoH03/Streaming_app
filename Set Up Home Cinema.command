#!/bin/bash
# One-time setup on a Mac, no Homebrew needed (works on macOS 11 Big Sur and later).
#  - checks that Node.js is installed (and opens the download page if not)
#  - downloads ffmpeg + ffprobe 6.1.1 into server/bin and checks their fingerprints
# Double-click it in Finder. The first time, macOS may say it's from an unidentified developer:
# right-click it → Open → Open.
cd "$(dirname "$0")" || exit 1
BIN="server/bin"
URL="https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1"
SHA_ffmpeg="929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106"
SHA_ffprobe="d4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186"
ok=1

finish() { echo; read -r -p "Press Enter to close this window." _; exit "$1"; }

echo "=== Home Cinema setup ==="
echo "macOS $(sw_vers -productVersion), $(uname -m)"
echo

# 1. Node.js
if command -v node >/dev/null 2>&1; then
  major=$(node -p 'process.versions.node.split(".")[0]')
  if [ "$major" -ge 20 ]; then echo "✓ Node.js $(node -v)"
  else echo "✗ Node.js $(node -v) is too old (20 or newer needed)."; ok=0; fi
else
  echo "✗ Node.js is not installed."; ok=0
fi
if [ $ok = 0 ]; then
  echo "  Opening the Node.js 22 download page: download the file ending in .pkg and install it,"
  echo "  then double-click this setup again."
  open "https://nodejs.org/dist/latest-v22.x/"
fi

# 2. Rosetta (Apple Silicon Macs only): these ffmpeg builds are Intel builds that also run on Big Sur.
if [ "$(uname -m)" = "arm64" ] && ! arch -x86_64 /usr/bin/true 2>/dev/null; then
  echo "Installing Rosetta (lets this Mac run Intel programs)…"
  softwareupdate --install-rosetta --agree-to-license || { echo "✗ Rosetta could not be installed."; finish 1; }
fi

# 3. ffmpeg + ffprobe
mkdir -p "$BIN"
for tool in ffmpeg ffprobe; do
  if [ -x "$BIN/$tool" ] && "$BIN/$tool" -version >/dev/null 2>&1; then
    echo "✓ $tool already installed"
    continue
  fi
  echo "Downloading $tool (about 25 MB)…"
  if ! curl -fL --progress-bar -o "$BIN/$tool.gz" "$URL/$tool-darwin-x64.gz"; then
    echo "✗ Download failed. Check the internet connection and try again."; finish 1
  fi
  want="SHA_$tool"
  got=$(shasum -a 256 "$BIN/$tool.gz" | cut -d' ' -f1)
  if [ "$got" != "${!want}" ]; then
    rm -f "$BIN/$tool.gz"
    echo "✗ $tool download doesn't match the expected fingerprint, so it was deleted."; finish 1
  fi
  gunzip -f "$BIN/$tool.gz"
  chmod +x "$BIN/$tool"
  xattr -d com.apple.quarantine "$BIN/$tool" 2>/dev/null
  if "$BIN/$tool" -version >/dev/null 2>&1; then
    echo "✓ $("$BIN/$tool" -version | head -1 | cut -d' ' -f1-3)"
  else
    echo "✗ $tool was downloaded but doesn't start on this Mac."; ok=0
  fi
done

echo
if [ $ok = 1 ]; then
  echo "All set! Now double-click “Start Home Cinema.command”."
  finish 0
else
  echo "Almost there: fix the ✗ items above, then run this setup again."
  finish 1
fi
