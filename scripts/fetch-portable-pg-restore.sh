#!/usr/bin/env bash
# Unduh pg_restore.exe + DLL pendamping (binari PostgreSQL Windows x64) ke resources Tauri.
# Dipakai installer NSIS. Dev macOS/Linux memakai `pg_restore` di PATH.
# Binary tidak di-commit. Lisensi PostgreSQL tetap di resources/pg/LICENSE.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${PG_BIN_VERSION:-16.10-1}"
TARGET="$ROOT/apps/web/src-tauri/resources/pg"
TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

if [[ -f "$TARGET/pg_restore.exe" ]]; then
  echo "==> Sudah ada: $TARGET/pg_restore.exe"
  exit 0
fi

FILE="postgresql-${VERSION}-windows-x64-binaries.zip"
URL="https://get.enterprisedb.com/postgresql/${FILE}"
echo "==> Unduh $URL"
curl -fL --retry 3 --retry-delay 2 "$URL" -o "$TMP/$FILE"
unzip -q "$TMP/$FILE" -d "$TMP"
BIN="$(find "$TMP" -type d -name bin | head -n 1)"
if [[ -z "$BIN" || ! -f "$BIN/pg_restore.exe" ]]; then
  echo "pg_restore.exe tidak ada di arsip" >&2
  exit 1
fi

mkdir -p "$TARGET"
find "$TARGET" -type f ! -name LICENSE ! -name .gitkeep -delete
cp "$BIN/pg_restore.exe" "$TARGET/"
cp "$BIN/"*.dll "$TARGET/"
# Lisensi upstream bila ada, tanpa menimpa berkas NOTICE yang sudah di-commit.
UPSTREAM="$(find "$TMP" -iname 'license*' -o -iname 'COPYRIGHT' | head -n 1 || true)"
if [[ -n "$UPSTREAM" ]]; then
  cp "$UPSTREAM" "$TARGET/LICENSE.upstream.txt"
fi
test -f "$TARGET/pg_restore.exe"
echo "==> Siap: $TARGET/pg_restore.exe (+ DLL). Path di-set lewat KIT_PG_RESTORE saat sidecar jalan."
