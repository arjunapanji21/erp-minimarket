#!/usr/bin/env bash
# Unduh frpc.exe (frp resmi, Windows x64) ke resources Tauri untuk fitur Akses Online (#75/#82).
# Versi dan SHA256 arsip DIPIN di bawah: build gagal bila hash tidak cocok.
# Binary tidak di-commit. Lisensi Apache-2.0 tetap di resources/frp/LICENSE.
# Dev macOS/Linux: set KIT_FRPC_BIN ke frpc lokal; script ini boleh dilewati (exit 0 bila bukan Windows/CI).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
FRP_VERSION="${FRP_VERSION:-0.72.0}"
# SHA256 arsip frp_${FRP_VERSION}_windows_amd64.zip (frp_sha256_checksums.txt rilis resmi).
# Ganti versi => ganti hash ini di commit yang sama (jangan override hash lewat env).
case "$FRP_VERSION" in
  0.72.0) FRP_ZIP_SHA256="5197c1b69564089cdc229fc1260a0e25db1e722b1b7db45fe1542c3c43edf9ae" ;;
  *) echo "ERROR: FRP_VERSION=$FRP_VERSION belum punya SHA256 terpin di script ini" >&2; exit 1 ;;
esac
TARGET="$ROOT/apps/web/src-tauri/resources/frp"
source "$(dirname "$0")/lib/extract-zip.sh"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

mkdir -p "$TARGET"
if [[ -f "$TARGET/frpc.exe" && -f "$TARGET/.version" && "$(cat "$TARGET/.version")" == "$FRP_VERSION:$FRP_ZIP_SHA256" ]]; then
  echo "==> Sudah ada: $TARGET/frpc.exe (frp $FRP_VERSION)"
  exit 0
fi

FILE="frp_${FRP_VERSION}_windows_amd64.zip"
URL="https://github.com/fatedier/frp/releases/download/v${FRP_VERSION}/${FILE}"
echo "==> Unduh $URL"
curl -fL --retry 3 --retry-delay 2 "$URL" -o "$TMP/$FILE"
ACTUAL="$(sha256_of "$TMP/$FILE")"
if [[ "$ACTUAL" != "$FRP_ZIP_SHA256" ]]; then
  echo "ERROR: SHA256 $FILE tidak cocok (harap $FRP_ZIP_SHA256, dapat $ACTUAL)" >&2
  exit 1
fi
extract_zip "$TMP/$FILE" "$TMP"
SRC="$TMP/frp_${FRP_VERSION}_windows_amd64"
test -f "$SRC/frpc.exe"

find "$TARGET" -type f ! -name LICENSE ! -name .gitkeep -delete
cp "$SRC/frpc.exe" "$TARGET/frpc.exe"
# Hanya frpc.exe: frps.exe dan frpc.toml contoh sengaja tidak dibundel.
[[ -f "$SRC/LICENSE" ]] && cp "$SRC/LICENSE" "$TARGET/LICENSE"
echo "$FRP_VERSION:$FRP_ZIP_SHA256" > "$TARGET/.version"
test -f "$TARGET/frpc.exe"
echo "==> Siap: $TARGET/frpc.exe (frp $FRP_VERSION, SHA256 arsip terverifikasi)"
