# Rilis installer Windows

## Otomatis dari `main` (disarankan)

Workflow `.github/workflows/release-on-main.yml` jalan setiap **push ke `main`**:

1. Naikkan versi (`--bump auto`): `1.0.0-rc.1` → `rc.2` → …; bila sudah stabil `1.0.0` → `1.0.1`
2. Commit `chore(release): v… [skip release]` + tag anotasi `v…` lalu push
3. Memanggil `.github/workflows/build-windows.yml` (verify → installer NSIS → GitHub Release)

Manual dari Actions → **Release on main** → pilih bump `auto` | `rc` | `patch` | `minor` | `major`.

Commit yang memuat `[skip release]` (termasuk commit bump versi) **tidak** memicu rilis lagi.

Bila **branch protection** di `main` menolak push bot: buat secret repo
`RELEASE_PAT` (fine-grained PAT / classic dengan izin contents write + bypass
protection bila perlu). Workflow memakai `RELEASE_PAT` bila ada, selain itu
`GITHUB_TOKEN`.

## Manual (tag sendiri)

1. Set versi lalu commit (lewat PR ke `main`):
   `node scripts/check-release-version.mjs --set 1.0.0-rc.2`
2. Setelah merge, buat tag dan push:
   `git tag -a v1.0.0-rc.2 -m "LUNAKERAS ERP 1.0.0-rc.2" && git push origin v1.0.0-rc.2`
3. Workflow `build-windows.yml` (trigger tag `v*`): cek versi = tag → tes/lint/build →
   installer + uji sidecar → Release berisi `LUNAKERAS-ERP-Setup-<versi>-x64.exe`,
   `SHA256SUMS.txt`, dan panduan operator.
   Tag yang mengandung `-` (mis. `-rc.1`) menjadi **prerelease**.
4. Versi tidak cocok dengan tag → workflow gagal di awal (tidak ada Release).

## Pembaruan otomatis

Build Windows menandatangani installer dengan secret `TAURI_SIGNING_PRIVATE_KEY`
(`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` kosong — jangan dicetak). CI membangun
frontend **tanpa** secret penanda, lalu baru menjalankan `tauri build` dengan
kunci. `apps/web/vite.config.ts` memakai `envPrefix: ['VITE_', 'TAURI_ENV_']`
agar `TAURI_SIGNING_*` tidak masuk `import.meta.env`. Lalu CI menulis
`latest.json` (versi, catatan singkat, tanggal, URL + tanda tangan `windows-x86_64`)
dan menerbitkan `.exe`, `.sig`, dan `latest.json` ke repo publik
`arjunapanji21/erp-minimarket-releases` memakai `RELEASES_REPO_PAT`
(`gh release create --repo`).

Bila keypair updater pernah terpapar (mis. `envPrefix: TAURI_` lama), rotasi
keypair, terbitkan pubkey baru di `tauri.conf.json`, dan tandatangani satu rilis
transisi dengan kunci lama agar klien yang sudah terpasang masih bisa update.

Aplikasi membaca
`https://github.com/arjunapanji21/erp-minimarket-releases/releases/latest/download/latest.json`.
Pemasang NSIS berjalan mode **passive**. Rilis privat di repo ini tetap dibuat.
Catatan rilis publik hanya ringkasan singkat, tanpa riwayat commit.
Pasang dulu di PC master, lalu di PC kasir. Folder `%APPDATA%\LUNAKERAS ERP` tidak dihapus.

## Catatan

- Installer **belum ditandatangani** → SmartScreen *Windows protected your PC* →
  **More info → Run anyway**.
- MSI tidak dibuat (WiX gagal karena `&` pada nama produk); installer resmi = NSIS.
- Helper lokal: `node scripts/check-release-version.mjs --bump auto` (hanya file lokal;
  jangan lupa commit + tag bila tidak lewat CI).
