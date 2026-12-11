#!/bin/bash
# Builds "Claudia.app" into ~/Applications and (re)launches it.
# `./build.sh debug` adds the pet's test hooks (see the DEBUG section in src/Pet.swift).
set -euo pipefail
cd "$(dirname "$0")"

APP="$HOME/Applications/Claudia.app"
OLD="$HOME/Applications/Claude Usage.app"  # its name before 1.4.1
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"

FLAGS=(-O)
[[ "${1:-}" == debug ]] && FLAGS+=(-D DEBUG)
swiftc "${FLAGS[@]}" -o "$APP/Contents/MacOS/Claudia" src/*.swift
cp src/overlay.html src/pet.html "$APP/Contents/Resources/"
cp src/Info.plist "$APP/Contents/Info.plist"
codesign --force --sign - "$APP" >/dev/null 2>&1

pkill -x Claudia 2>/dev/null || true
pkill -x ClaudeUsage 2>/dev/null || true
if [[ -e "$OLD" ]]; then  # two pets would fight over the desk: the old copy goes to the Trash, not deleted
  mv "$OLD" "$HOME/.Trash/Claude Usage $(date +%Y%m%d-%H%M%S).app"
fi
sleep 0.3
open "$APP"
echo "✦ running: $APP"
