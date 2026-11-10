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

# Cari exe langsung (bukan folder `bin` pertama — arsip EDB berisi banyak `bin`
# / path bert spasi seperti `pgAdmin 4`).
RESTORE_EXE="$(find "$TMP" -type f -name 'pg_restore.exe' | head -n 1 || true)"
if [[ -z "$RESTORE_EXE" || ! -f "$RESTORE_EXE" ]]; then
  echo "pg_restore.exe tidak ada di arsip" >&2
  exit 1
fi
BIN="$(dirname "$RESTORE_EXE")"

mkdir -p "$TARGET"
find "$TARGET" -type f ! -name LICENSE ! -name .gitkeep -delete
cp "$RESTORE_EXE" "$TARGET/pg_restore.exe"

# DLL di folder bin yang sama (quoting aman untuk path berisi spasi).
shopt -s nullglob
dlls=("$BIN"/*.dll)
shopt -u nullglob
if (( ${#dlls[@]} == 0 )); then
  echo "ERROR: tidak ada *.dll di $BIN" >&2
  exit 1
fi
cp "${dlls[@]}" "$TARGET/"

# Lisensi upstream: HANYA berkas (bukan direktori `licenses` dari pgAdmin/Python).
# Prioritas: COPYRIGHT / license di akar pgsql, bukan site-packages.
UPSTREAM="$(
  find "$TMP" -type f \( -iname 'COPYRIGHT' -o -iname 'license' -o -iname 'license.txt' -o -iname 'license.md' \) \
    ! -path '*/site-packages/*' ! -path '*/pgAdmin*' \
    | head -n 1 || true
)"
if [[ -n "$UPSTREAM" && -f "$UPSTREAM" ]]; then
  cp "$UPSTREAM" "$TARGET/LICENSE.upstream.txt"
fi

test -f "$TARGET/pg_restore.exe"
dll_count="$(find "$TARGET" -maxdepth 1 -type f -name '*.dll' | wc -l | tr -d ' ')"
test "$dll_count" -ge 1
echo "==> Siap: $TARGET/pg_restore.exe (+ ${dll_count} DLL). Path di-set lewat KIT_PG_RESTORE saat sidecar jalan."
