#!/bin/bash
# Installs Claudia (the desktop pet) into ~/Applications and opens it.
#   curl -fsSL https://raw.githubusercontent.com/yinuochenone/claudia/main/install.sh | bash
set -euo pipefail

URL="https://github.com/yinuochenone/claudia/releases/latest/download/Claudia.zip"
DEST="${INSTALL_DIR:-$HOME/Applications}"
APP="$DEST/Claudia.app"
OLD="$DEST/Claude Usage.app"  # its name before 1.4.1

major=$(sw_vers -productVersion | cut -d. -f1)
if (( major < 13 )); then
  echo "Claudia needs macOS 13 or newer (you have $(sw_vers -productVersion))." >&2
  exit 1
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

echo "✦ Downloading Claudia…"
curl -fsSL "$URL" -o "$tmp/app.zip"
ditto -x -k "$tmp/app.zip" "$tmp"

pkill -x Claudia 2>/dev/null || true
pkill -x ClaudeUsage 2>/dev/null || true
mkdir -p "$DEST"
stamp=$(date +%Y%m%d-%H%M%S)
if [[ -e "$APP" ]]; then  # an older copy goes to the Trash, not deleted
  mv "$APP" "$HOME/.Trash/Claudia $stamp.app"
fi
if [[ -e "$OLD" ]]; then  # so does one from before the rename
  mv "$OLD" "$HOME/.Trash/Claude Usage $stamp.app"
fi
mv "$tmp/Claudia.app" "$APP"
xattr -dr com.apple.quarantine "$APP" 2>/dev/null || true

open "$APP"
echo "✦ Installed: $APP"
echo "  Look for ✦ in your menu bar. Claudia is asleep in its bed in a corner of your screen."
if [[ ! -d "$HOME/.claude" ]]; then
  echo "  Tip: install Claude Code and sign in (run: claude) so the pet can show your usage."
fi
