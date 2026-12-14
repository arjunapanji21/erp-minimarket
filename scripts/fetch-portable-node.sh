#!/usr/bin/env bash
# Unduh Node.js LTS portable ke resources Tauri agar sidecar tidak bergantung PATH sistem.
# Windows x64 default; override: NODE_VERSION=22.14.0 NODE_PLATFORM=win-x64
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${NODE_VERSION:-22.14.0}"
PLATFORM="${NODE_PLATFORM:-win-x64}"
TARGET="$ROOT/apps/web/src-tauri/resources/node"
TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

BASE="https://nodejs.org/dist/v${VERSION}"
ARCHIVE="node-v${VERSION}-${PLATFORM}"

case "$PLATFORM" in
  win-x64|win-arm64)
    FILE="${ARCHIVE}.zip"
    URL="${BASE}/${FILE}"
    echo "==> Unduh $URL"
    curl -fsSL "$URL" -o "$TMP/$FILE"
    # Runner Windows (Git Bash) sering tanpa `unzip`: coba unzip, lalu tar (bsdtar Windows), lalu PowerShell.
    if command -v unzip >/dev/null 2>&1; then
      unzip -q "$TMP/$FILE" -d "$TMP"
    elif tar -xf "$TMP/$FILE" -C "$TMP" 2>/dev/null; then
      :
    else
      powershell.exe -NoProfile -Command "Expand-Archive -LiteralPath '$(cygpath -w "$TMP/$FILE")' -DestinationPath '$(cygpath -w "$TMP")' -Force"
    fi
    rm -rf "$TARGET"
    mkdir -p "$TARGET"
    # Struktur zip: node-v…/node.exe
    cp -R "$TMP/$ARCHIVE"/. "$TARGET/"
    test -f "$TARGET/node.exe"
    echo "==> Siap: $TARGET/node.exe"
    ;;
  darwin-x64|darwin-arm64|linux-x64|linux-arm64)
    FILE="${ARCHIVE}.tar.gz"
    URL="${BASE}/${FILE}"
    echo "==> Unduh $URL"
    curl -fsSL "$URL" -o "$TMP/$FILE"
    tar -xzf "$TMP/$FILE" -C "$TMP"
    rm -rf "$TARGET"
    mkdir -p "$TARGET"
    cp -R "$TMP/$ARCHIVE"/. "$TARGET/"
    test -x "$TARGET/bin/node"
    echo "==> Siap: $TARGET/bin/node"
    ;;
  *)
    echo "PLATFORM tidak didukung: $PLATFORM" >&2
    exit 1
    ;;
esac

echo "Tambahkan resources/node/** ke bundle (sudah di tauri.conf.json)."
echo "Sidecar akan memakai binary ini sebelum fallback ke 'node' di PATH."
