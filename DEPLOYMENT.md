# Deployment — LUNAKERAS ERP - POS & Back Office

Dihasilkan dari Tauri-Expo Kit. Konfigurasi klien yang mengikat ada di
`client.config.json` (satu-satunya sumber identitas).

| Aspek | Nilai |
|---|---|
| Slug / identifier | `erp-minimarket` / `id.lunakeras.erpminimarket` |
| Profil solusi | erp |
| Mode deployment | **lan** (offline-first master–slave) |
| Backend operasional | **nest-sqlite** (NestJS sidecar + file SQLite di PC master) |
| Cloud relay | **GAS** (backup Drive + proyeksi publik + antrean) — bukan DB operasional |
| Website / owner | Next.js (`apps/landing`) di **Vercel** |
| Template publik | template-1 — terkunci vendor (ADR-007) |
| Seed | blank |
| Modul aktif | dashboard, settings, files, help, inventory, pos, sales-crm, procurement |
| Printer struk | Epson TM-U220 / TM-U330 **80mm** (ESC/POS impact, auto-cut off) |

## Mengapa SQLite (bukan PostgreSQL)

Toko offline LAN: satu PC master Windows menulis data final. SQLite = satu file
lokal, tanpa layanan DB terpisah, cocok single-writer, mudah di-backup ke Drive.
PostgreSQL disimpan untuk skenario full-online / multi-cabang nanti.

## Mode LAN

Satu build untuk master dan slave. Peran diatur **di aplikasi** (Settings → Peran LAN):

- **IP master kosong** → perangkat ini master (menjalankan sidecar Nest + SQLite).
- **IP master diisi** (mis. `192.168.1.10`) → perangkat ini slave (sync ke alamat itu).

Env sidecar (master):

| Env | Default | Keterangan |
|---|---|---|
| `KIT_API_ENTRY` | (wajib diisi path ke entry Nest) | Entry point `backends/api` |
| `KIT_API_PORT` | `8787` | Port LAN API |
| `KIT_API_DB` | `%APPDATA%/LUNAKERAS ERP/kit-master.db` (Windows) | File SQLite — SoT data bisnis (inventory, pelanggan, vendor, PO, dll.). Tauri memetakan ke `DATABASE_FILE` untuk sidecar. Backup = salin file ini. |
| `DATABASE_KIND` | `sqlite` | Jangan set `postgres` di toko offline |
| `KIT_PAIRING_CODE` | (wajib di produksi) | Kode pairing slave. Bila kosong, Tauri desktop membuat & menyimpan di `%APPDATA%/LUNAKERAS ERP/pairing-code.txt`. Nest menolak pair bila `REQUIRE_DEVICE_TOKEN=true` dan kode kosong. |
| `KIT_MODE` | kosong = master | `slave` menonaktifkan sidecar |

## Cloud relay (GAS)

1. Buat project **Apps Script** dulu ([script.google.com](https://script.google.com)
   atau New → More → Google Apps Script di folder Drive `LUNAKERAS ERP Cloud`).
   Tempel `backends/gas/Code.gs` — **jangan** buat Spreadsheet manual dulu.
2. Jalankan fungsi **`setupInitial`** di editor (Run). Otomatis membuat Spreadsheet
   data + folder Drive **`LUNAKERAS Backups`** di lokasi yang sama dengan script,
   serta mengisi `PUBLISH_SECRET` (lihat View → Logs).
3. Deploy → Web app (*Execute as: Me*, *Anyone*). Salin URL Web App.
4. Di master (Settings → Relay Cloud): tempel URL + `PUBLISH_SECRET` yang sama.
   **Publikasi & Backup** menyimpan file ke folder Drive tersebut (disaster recovery).
5. Website Vercel cukup 2 env (server-only, bukan `NEXT_PUBLIC_`):
   - `PUBLIC_GAS_URL` = URL Web App (`…/exec`) — action `site` / `owner-summary` /
     `owner-auth` diturunkan otomatis di logic landing
   - `PUBLIC_PUBLISH_SECRET` = `PUBLISH_SECRET` yang sama dengan GAS / ERP
   Login `/owner` memakai akun ERP yang ikut terpublish (tidak perlu kredensial
   akun di env Vercel maupun Script Properties).

## Vercel (`apps/landing`)

```bash
cd apps/landing
# Link project Vercel, lalu set env server di dashboard:
# PUBLIC_GAS_URL, PUBLIC_PUBLISH_SECRET
vercel --prod
```

CTA publik (Masuk / Dashboard) mengarah ke **`/login`** di website yang sama,
bukan ke localhost ERP. Setelah login, owner membuka **`/owner`**.

Domain klien (`alfarizqimart.com`) diarahkan ke deployment Vercel. Template
dipilih dari proyeksi (`templateId`), bukan dari query/cookie.

## Onboarding hari-1 (blank seed)

1. Nyalakan **PC master** (sidecar Nest + `/health` OK).
2. Setup wizard: perusahaan, **1 outlet**, akun owner (PBKDF2).
3. Tim: buat kasir + set **PIN POS** (otomatis sync ke Nest).
4. Item Master: impor CSV / entri manual SKU + harga + qty (wajib sebelum POS).
5. Settings → Printing: preset Epson TM-U 80mm + Test Print.
6. Settings → Cloud Publish: URL GAS + secret (owner/admin saja).
7. Settings → Cloud: **Backup SQLite sekarang** (`backup_{outlet}_{yyyymmdd}_{hhiiss}.db`).
8. Pair setiap slave (kode 8 digit) → login akun yang sama → uji jual 1 SKU.

## Uji lapangan LAN (2 mesin)

- [ ] Master + 1 slave di Wi‑Fi/LAN privat yang sama; firewall port 8787
- [ ] Pairing sekali → token tersimpan; restart slave tetap terpasang
- [ ] Jual di slave → qty Item Master di master turun setelah sync
- [ ] Cabut LAN slave → jual offline → sambung lagi → outbox flush
- [ ] Ganti PIN di master → slave verifikasi PIN baru (Nest) setelah sync user

## Go-live: 1 outlet, multi-kasir (1 Master → N Slave)

| Perangkat | Peran | Sidecar Nest | Data |
|---|---|---|---|
| PC back-office / kasir utama | **Master** (IP master kosong) | Ya — SQLite SoT | Akun, Item Master, penjualan final |
| PC/laptop kasir tambahan | **Slave** (isi IP master) | Tidak | Login + POS via API master; outbox offline |

Alur singkat:

1. Nyalakan **master** dulu; pastikan `/health` OK (`http://127.0.0.1:8787/health`).
2. Setup wizard: buat owner + outlet tunggal; isi Item Master.
3. Settings → Peran LAN → salin kode pairing 8 digit.
4. Di setiap slave: isi IP master → Simpan → masukkan kode → Pasangkan → login akun master.
5. Uji jual SKU yang sama di 2 kasir; qty Item Master harus konsisten setelah sync.

## Backup & restore (SQLite master)

- **File SoT:** `%APPDATA%/LUNAKERAS ERP/kit-master.db` (Windows) — salin saat aplikasi master ditutup atau setelah Cloud Backup.
- **Cloud:** Settings → Cloud Publish → Publish & Backup (GAS + Drive) — proyeksi owner, bukan pengganti salinan file DB.
- **Restore:** tutup app → ganti `kit-master.db` dengan salinan → buka master → slave pair ulang bila token device hilang.
- **pairing-code.txt** di folder yang sama — jangan hilangkan; slave memakai kode yang sama.

## Sidecar Nest di installer Tauri

1. `pnpm package:sidecar` — build Nest **+ node_modules produksi** → `resources/api/`, serta build Vite → `resources/web/` (UI server-only browser di `:8787`, #67).
2. `pnpm package:node` — unduh Node LTS portable → `resources/node/` (Windows x64 default; `NODE_PLATFORM=darwin-arm64` dll.).
3. Sidecar memakai `resources/node/node.exe` (atau `bin/node`) **sebelum** fallback PATH; override: `KIT_NODE_BIN`.
4. `tauri.conf.json` memuat `resources/api/`, `resources/web/`, dan `resources/node/`.
5. **Dev desktop:** `pnpm prepare:desktop` lalu `pnpm dev:desktop` (prebuild Nest + `KIT_API_ENTRY`; opsional `KIT_WEB_DIST=apps/web/dist` setelah `pnpm --filter @starter/web build`). Banner UI muncul jika `/health` gagal.
6. Settings → Peran LAN → **Cek /health** + status outbox sync; Backup SQLite: `backups/backup_{outlet}_{yyyymmdd}_{hhiiss}.db`.
7. CI Windows: `package:sidecar` + `package:node` **wajib sukses** (bukan best-effort); `pnpm assert:go-live`.

## Lisensi produksi

`apps/web/.env.production` sudah menanam public key + `VITE_LICENSE_REQUIRED=true`
(trial 30 hari tanpa kunci → readonly; aktivasi `LIC1.…` menghapus trial).

Private key generator: `.license-keys/production/private-key.txt` (gitignored) — simpan
di secret manager internal. Product id: `offline-app-starter`.

Build Windows: workflow **Build Windows (.exe)** (`workflow_dispatch` atau tag `v*`),
atau lokal: `pnpm --filter @starter/web tauri:build` di mesin Windows.

## Printer (Epson TM-U220 / U330)

1. Pasang driver Windows; pastikan printer muncul di antrean sistem.
2. Settings → Printing: pilih printer struk, **80 mm**, **Auto-cut OFF**,
   atau pakai preset **Epson TM-U 80mm**.
3. Test Print. Uji fisik: karakter jelas, lebar 80mm, tanpa error cut.

## Checklist perangkat (go-live)

- [ ] PC master: anti-sleep, firewall mengizinkan port LAN (8787) di jaringan privat saja
- [ ] Master: sidecar Nest jalan (`pnpm prepare:desktop` / installer dengan `resources/api` + Node); IP kosong; `/health` OK
- [ ] HWID master dikirim ke Lunakeras → tempel kunci `LIC1.…` di Settings → Lisensi
- [ ] Cloud publish: set `PUBLISH_SECRET` di sidecar + UI/Vercel (wajib di produksi)
- [ ] Vercel: `PUBLIC_GAS_URL` + `PUBLIC_PUBLISH_SECRET`; publish ERP agar akun owner masuk GAS
- [ ] Master: Settings → Peran LAN → salin **kode pairing** (8 digit)
- [ ] Slave kasir: isi IP master → Simpan → masukkan kode pairing → **Pasangkan ke master**
- [ ] Slave: login dengan akun yang dibuat di master (auth sync `auth_accounts`)
- [ ] Uji 2 kasir: jual SKU yang sama → qty Item Master di master konsisten (SoT Nest)
- [ ] Settings → Printing: preset **Epson TM-U 80mm** + Test Struk OK
- [ ] Uji offline: cabut internet → POS tetap jalan; slave outbox tersinkron saat master kembali
- [ ] Settings → Cloud Publish: URL GAS + secret → Publish & Backup OK
- [ ] Vercel `/owner` menampilkan omzet/transaksi + label waktu snapshot
- [ ] Kata sandi demo diganti; hapus data dummy (`localStorage` / profil Windows baru) — `seedProfile: blank`
- [ ] Backup awal terverifikasi (file Drive / salin `%APPDATA%/LUNAKERAS ERP/kit-master.db`)

## Langkah berikutnya (docs/client-duplication-checklist.md)

1. `pnpm install` lalu verifikasi `pnpm dev:desktop` / build Windows.
2. Deploy GAS + Vercel seperti di atas.
3. Lisensi master + pairing slave.
4. Serah terima: panduan nyalakan master, test print, kirim HWID saat ganti PC.
