#!/usr/bin/env bash
# Unduh pg_restore.exe + DLL pendamping (binari PostgreSQL Windows x64) ke resources Tauri.
# Dipakai installer NSIS. Dev macOS/Linux memakai `pg_restore` di PATH.
# Binary tidak di-commit. Lisensi PostgreSQL tetap di resources/pg/LICENSE.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="${PG_BIN_VERSION:-16.10-1}"
TARGET="$ROOT/apps/web/src-tauri/resources/pg"
source "$(dirname "$0")/lib/extract-zip.sh"
TMP="$(mktemp -d)"
cleanup() { rm -rf "$TMP"; }
trap cleanup EXIT

# VC++ runtime (vcruntime140.dll dkk.) — binari EDB dibangun MSVC dan TIDAK membawa
# runtime ini; PC toko tanpa "VC++ Redistributable" → pg_restore gagal 0xC0000135
# (kode 3221225781). Salin app-local dari folder Redist Visual Studio (redistributable
# resmi Microsoft). Override: VC_REDIST_DIR=<folder berisi vcruntime140.dll>.
find_vc_redist() {
  if [[ -n "${VC_REDIST_DIR:-}" && -f "${VC_REDIST_DIR}/vcruntime140.dll" ]]; then
    echo "$VC_REDIST_DIR"; return 0
  fi
  local vswhere="/c/Program Files (x86)/Microsoft Visual Studio/Installer/vswhere.exe"
  [[ -x "$vswhere" ]] || return 1
  local inst
  while IFS= read -r inst; do
    inst="${inst%$'\r'}"
    [[ -n "$inst" ]] || continue
    command -v cygpath >/dev/null 2>&1 && inst="$(cygpath -u "$inst")"
    local crt
    crt="$(find "$inst/VC/Redist/MSVC" -type f -ipath '*/x64/Microsoft.VC14*.CRT/vcruntime140.dll' \
      ! -ipath '*onecore*' ! -ipath '*debug*' 2>/dev/null | sort | tail -n 1 || true)"
    if [[ -n "$crt" ]]; then dirname "$crt"; return 0; fi
  done < <("$vswhere" -all -products '*' -property installationPath 2>/dev/null)
  return 1
}

bundle_vc_runtime() {
  local crt
  if crt="$(find_vc_redist)"; then
    shopt -s nullglob
    local files=("$crt"/*.dll)
    shopt -u nullglob
    cp "${files[@]}" "$TARGET/"
    echo "==> VC++ runtime app-local dari $crt (${#files[@]} DLL)"
    return 0
  fi
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*)
      echo "ERROR: folder VC Redist (vcruntime140.dll) tidak ditemukan — set VC_REDIST_DIR" >&2
      return 1 ;;
    *)
      echo "WARN: VC++ runtime tidak dibundel (bukan Windows; set VC_REDIST_DIR untuk build EXE)" >&2
      return 0 ;;
  esac
}

verify_deps() {
  # Gagal bila ada DLL non-sistem (mis. vcruntime140.dll) yang tidak ikut dibundel.
  node "$ROOT/scripts/pe-deps.mjs" "$TARGET" pg_restore.exe
}

if [[ -f "$TARGET/pg_restore.exe" ]]; then
  if [[ ! -f "$TARGET/vcruntime140.dll" ]]; then
    bundle_vc_runtime
  fi
  if verify_deps; then
    echo "==> Sudah ada: $TARGET/pg_restore.exe"
    exit 0
  fi
  case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) echo "==> Bundle lama tidak lengkap — unduh ulang" >&2 ;;
    *) echo "WARN: bundle pg belum lengkap (dev non-Windows; CI Windows yang membundel lengkap)" >&2; exit 0 ;;
  esac
fi

FILE="postgresql-${VERSION}-windows-x64-binaries.zip"
URL="https://get.enterprisedb.com/postgresql/${FILE}"
echo "==> Unduh $URL"
curl -fL --retry 3 --retry-delay 2 "$URL" -o "$TMP/$FILE"
extract_zip "$TMP/$FILE" "$TMP"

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

bundle_vc_runtime

test -f "$TARGET/pg_restore.exe"
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) verify_deps ;;
  *) verify_deps || echo "WARN: dependensi DLL belum lengkap (build EXE wajib di Windows/CI)" >&2 ;;
esac
dll_count="$(find "$TARGET" -maxdepth 1 -type f -name '*.dll' | wc -l | tr -d ' ')"
test "$dll_count" -ge 1
echo "==> Siap: $TARGET/pg_restore.exe (+ ${dll_count} DLL). Path di-set lewat KIT_PG_RESTORE saat sidecar jalan."
