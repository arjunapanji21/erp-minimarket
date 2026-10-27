#!/usr/bin/env bash
# Siapkan Nest + runtime deps untuk sidecar Tauri (installer & dev).
# Hasil: apps/web/src-tauri/resources/api/main.js + node_modules produksi.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

echo "==> Build @starter/api"
pnpm --filter @starter/api build

API_DIST="$ROOT/backends/api/dist"
if [[ ! -f "$API_DIST/main.js" ]]; then
  echo "ERROR: $API_DIST/main.js tidak ditemukan" >&2
  exit 1
fi

TARGET="$ROOT/apps/web/src-tauri/resources/api"
rm -rf "$TARGET"
mkdir -p "$TARGET"
cp -R "$API_DIST/." "$TARGET/"

# Runtime Nest harus ada di samping main.js (PC toko tidak punya monorepo node_modules).
echo "==> Install production deps ke resources/api"
cat > "$TARGET/package.json" <<'EOF'
{
  "name": "lunakeras-api-sidecar",
  "private": true,
  "version": "0.1.0",
  "type": "commonjs",
  "dependencies": {
    "@nestjs/common": "^11.1.6",
    "@nestjs/core": "^11.1.6",
    "@nestjs/platform-express": "^11.1.6",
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

echo "==> Tersalin ke $TARGET (dist + node_modules)"
echo "    Dev: export KIT_API_ENTRY=$ROOT/backends/api/dist/main.js"
echo "    Atau pakai resources/api/main.js setelah package:sidecar"
echo "Done."
