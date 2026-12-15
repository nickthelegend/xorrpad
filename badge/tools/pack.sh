#!/usr/bin/env zsh
# MIT · Copyright (c) 2026 Nivesh Gajengi
# Pack the badge app for Solana OS's /apps/submit: badge/dist/xorr-badge-app.zip holds app/ (app.json, main.lua,
# lib/, art/) at the top level of the zip. Checks the Lua first (luac -p) so a syntax error never reaches the badge.
set -euo pipefail
HERE="${0:A:h}/.."
cd "$HERE/app"
for f in main.lua lib/*.lua(N); do luac -p "$f"; done
mkdir -p "$HERE/dist"
OUT="$HERE/dist/xorr-badge-app.zip"
[ -f "$OUT" ] && mv "$OUT" "$OUT.prev"
zip -q -r -X "$OUT" . -x '.*' -x '*/.*'
[ -f "$OUT.prev" ] && mv "$OUT.prev" "$HERE/dist/.xorr-badge-app.prev.zip"
echo "$OUT ($(du -k "$OUT" | cut -f1) KB): $(unzip -Z1 "$OUT" | wc -l | tr -d ' ') files"
