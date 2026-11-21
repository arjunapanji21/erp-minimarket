#!/usr/bin/env bash
# Prebuild Nest + salin ke resources/api agar `pnpm dev:desktop` menemukan sidecar.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Prepare desktop: build Nest API + package sidecar"
pnpm package:sidecar

ENTRY="$ROOT/backends/api/dist/main.js"
if [[ ! -f "$ENTRY" ]]; then
  echo "ERROR: $ENTRY tidak ada setelah package:sidecar" >&2
  exit 1
fi

# Export untuk proses anak (tauri) bila belum di-set user.
export KIT_API_ENTRY="${KIT_API_ENTRY:-$ENTRY}"
# Dev: sidecar Nest hanya jalan bila peran master (lan-role.txt). PC dev belum punya
# peran → tanpa ini API tidak start. Override bila perlu: KIT_MODE=slave.
export KIT_MODE="${KIT_MODE:-master}"
WEB_DIST="$ROOT/apps/web/dist"
if [[ -f "$WEB_DIST/index.html" ]]; then
  export KIT_WEB_DIST="${KIT_WEB_DIST:-$WEB_DIST}"
  echo "KIT_WEB_DIST=$KIT_WEB_DIST"
else
  echo "WARN: $WEB_DIST/index.html belum ada — browser LAN tidak mendapat SPA"
fi
echo "KIT_API_ENTRY=$KIT_API_ENTRY"
echo "Done prepare-desktop-dev."
