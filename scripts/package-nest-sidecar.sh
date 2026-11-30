#!/usr/bin/env bash
# Siapkan Nest + runtime deps + UI web untuk sidecar Tauri (installer & dev).
# Hasil:
#   apps/web/src-tauri/resources/api/main.js + node_modules produksi
#   apps/web/src-tauri/resources/web/  (build Vite — disajikan di :8787, #67)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Build @starter/api"
pnpm --filter @starter/api build

echo "==> Build @starter/web (UI untuk server-only browser)"
pnpm --filter @starter/web build

API_DIST="$ROOT/backends/api/dist"
if [[ ! -f "$API_DIST/main.js" ]]; then
  echo "ERROR: $API_DIST/main.js tidak ditemukan" >&2
  exit 1
fi

WEB_DIST="$ROOT/apps/web/dist"
if [[ ! -f "$WEB_DIST/index.html" ]]; then
  echo "ERROR: $WEB_DIST/index.html tidak ditemukan" >&2
  exit 1
fi

TARGET="$ROOT/apps/web/src-tauri/resources/api"
rm -rf "$TARGET"
mkdir -p "$TARGET"
cp -R "$API_DIST/." "$TARGET/"

WEB_TARGET="$ROOT/apps/web/src-tauri/resources/web"
rm -rf "$WEB_TARGET"
mkdir -p "$WEB_TARGET"
cp -R "$WEB_DIST/." "$WEB_TARGET/"

# Runtime Nest harus ada di samping main.js (PC toko tidak punya monorepo node_modules).
echo "==> Install production deps ke resources/api"
cat > "$TARGET/package.json" <<'EOF'
{
  "name": "lunakeras-api-sidecar",
  "private": true,
  "version": "0.1.0",
  "type": "commonjs",
  "dependencies": {
    "@aws-sdk/client-s3": "^3.1168.0",
    "@aws-sdk/lib-storage": "^3.1168.0",
    "@nestjs/common": "^11.1.6",
    "@nestjs/core": "^11.1.6",
    "@nestjs/platform-express": "^11.1.6",
    "@noble/curves": "^1.9.7",
    "compression": "^1.8.1",
    "pg": "^8.16.3",
    "reflect-metadata": "^0.2.2",
    "rxjs": "^7.8.2"
  }
}
EOF

(
  cd "$TARGET"
  # npm agar tidak bergantung workspace pnpm di folder resource.
  npm install --omit=dev --no-fund --no-audit --no-package-lock
)

if [[ ! -f "$TARGET/main.js" ]]; then
  echo "ERROR: $TARGET/main.js hilang setelah packaging" >&2
  exit 1
fi
if [[ ! -d "$TARGET/node_modules/@nestjs/core" ]]; then
  echo "ERROR: node_modules Nest tidak terpasang di $TARGET" >&2
  exit 1
fi
# P1 lisensi: ed25519 — tanpa ini Nest crash di PC toko (CI monorepo sempat menutupi).
if [[ ! -d "$TARGET/node_modules/@noble/curves" ]]; then
  echo "ERROR: @noble/curves tidak terpasang di $TARGET (lisensi sidecar)" >&2
  exit 1
fi
# Pastikan resolve tidak mengandalkan node_modules monorepo di atas folder resource.
node -e "require('module').createRequire(require('path').join(process.argv[1],'main.js'))('@noble/curves/ed25519')" "$TARGET" \
  || { echo "ERROR: require @noble/curves/ed25519 gagal dari $TARGET" >&2; exit 1; }

# #78: kompresi akses online — tanpa ini main.js gagal require di PC toko.
node -e "require('module').createRequire(require('path').join(process.argv[1],'main.js'))('compression')" "$TARGET" \
  || { echo "ERROR: require compression gagal dari $TARGET (sidecar)" >&2; exit 1; }

echo "==> Tersalin ke $TARGET (dist + node_modules)"
echo "==> UI tersalin ke $WEB_TARGET"
echo "    Dev: export KIT_API_ENTRY=$ROOT/backends/api/dist/main.js"
echo "         export KIT_WEB_DIST=$ROOT/apps/web/dist"
echo "    Atau pakai resources/api + resources/web setelah package:sidecar"
echo "Done."
