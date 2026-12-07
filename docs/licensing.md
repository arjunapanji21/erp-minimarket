# Lisensi Offline-First (HWID + Ed25519 Signed Key)

Validasi lisensi **offline penuh**: tidak ada server aktivasi. Keamanan berasal dari
**tanda tangan asimetris Ed25519** — client hanya membawa *public key*, vendor memegang
*private key*. Skema lama "hash + salt" **ditolak** sebagai mekanisme utama: siapa pun yang
tahu salt (tertanam di client) bisa memalsukan key. Dengan signature, key palsu selalu
gagal verifikasi walau formatnya benar (dibuktikan di self-check skenario private-key-salah).

## Format key

```
LIC1.<base64url(payloadJSON)>.<base64url(signature)>
```

Payload: `{ v:1, product, hwid (SHA-256 hex), issuedAt, expiresAt (unix detik), features[], edition?, licensee? }`.
Yang ditandatangani adalah string ASCII `LIC1.<payloadSegment>` persis — tamper 1 karakter pun gagal.
Verifikasi selalu **signature dulu**, baru cek versi → product → HWID → expiry.

`features` memetakan modul ERP (`pos`, `inventory`, `finance`, `procurement`, `hr`, … sesuai `apps/web/src/lib/erp-modules.ts`).

Fitur khusus outlet: sertakan `multi-outlet` (atau edition `Pro` / `Multi` / `Enterprise`) agar UI menampilkan **Add outlet**. Tanpa itu (dan tanpa kunci) aplikasi hanya 1 outlet. Tanpa kunci, jendela diam 30 hari sejak first-run tetap full-access (teks "trial" tidak ditampilkan); setelah itu mode baca saja + banner aktivasi.

## Arsitektur

| Lapisan | Lokasi |
|---|---|
| Core crypto (verify-only, platform-agnostic) | `packages/license-core/src/` (`index.ts`) |
| Signing (vendor-only ⚠️ jangan bundle) | `packages/license-core/src/vendor.ts` → export `@starter/license-core/vendor` |
| Vendor CLI | `tools/license-generator/generate-keypair.mjs`, `generate-license.mjs` |
| HWID desktop (Rust) | `apps/web/src-tauri/src/machine_id.rs` → command `get_machine_id` / `get_hwid` (std-only, tanpa crate baru) |
| Adapter web/desktop | `apps/web/src/lib/licensing/` (`device.ts`, `storage.ts`, `use-license.ts`, `config.ts`) |
| UI web | `apps/web/src/components/licensing/` (`license-gate.tsx`, `license-status-badge.tsx`, `license-settings-panel.tsx`) |
| Adapter + UI Expo | `apps/mobile/src/licensing/` (`device.ts` expo-application, `storage.ts` expo-secure-store, `license-gate.tsx`) — tidak pernah masuk bundle web |

Algoritma & dependency: **Ed25519 via `@noble/curves` + SHA-256 via `@noble/hashes`**
(di `packages/license-core`). Alasan: WebCrypto tidak menyediakan Ed25519 di semua
runtime (Safari/Hermes), noble kecil, auditable, murni JS, jalan identik di browser,
Tauri WebView, Node, dan React Native. Hanya 2 dependency kecil di satu package bersama.

## Alur aktivasi

```mermaid
sequenceDiagram
  participant U as Pengguna
  participant A as App (Gate)
  participant V as Vendor
  A->>A: Baca raw machine id (Rust/expo-application, fallback DEV web)
  A->>A: HWID = SHA-256("starter-license-hwid:v1:" + PREFIX:RAW)
  U->>V: Kirim HWID (Salin di layar Aktivasi)
  V->>V: generate-license.mjs (private key dari env/file lokal)
  V-->>U: License key LIC1.…
  U->>A: Tempel key → Aktivasi
  A->>A: verifyLicense: signature → product → HWID → expiry (+ clock-rollback)
  A->>A: Simpan key (localStorage web / SecureStore mobile)
```

## Model aktivasi (TERKUNCI — ADR-008)

**Aplikasi klien tidak pernah terhubung ke sistem internal vendor.** Alur resminya manual:
aplikasi menampilkan HWID → user mengirimkannya ke tim Lunakeras → tim menerbitkan
license key dari License Center internal (kini: CLI di bawah; kelak: aplikasi internal
vendor yang terpisah) → user mengimpor key ke perangkat. License Center adalah register +
generator untuk tim internal, **bukan server aktivasi**. Lisensi terikat pada
master/instansi (HWID Tauri; Installation ID server pada mode full-online), bukan per
perangkat slave. Pencabutan offline tidak bisa instan — mitigasi resminya adalah masa
berlaku terbatas. Lihat `docs/architecture.md` §10 dan `docs/decisions.md` ADR-008.

### Slave mengikuti lisensi master (implementasi ADR-008)

- Kunci hanya diaktifkan di PC master. Saat boot/aktivasi, master menerbitkan
  `{ hwid master, kunci LIC1, awal masa diam }` ke koleksi `license_status`
  (hanya perangkat ber-peran master yang boleh menulis; lihat `backends/api/src/access`).
- Slave menarik status itu saat hydrate dan memverifikasi kunci dengan public key
  terhadap **HWID master**. Slave tidak memiliki trial 30 hari sendiri: mode baca-saja
  slave mengikuti masa diam / masa berlaku master. Sebelum pernah tersambung ke master
  (instal baru), slave memakai jendela lokal.
- Status tersimpan di cache lokal slave sehingga slave tetap beroperasi saat master
  sementara tidak terjangkau.

## Cara vendor membuat lisensi

```bash
# 1) Sekali saja — buat keypair. Private key masuk secret manager, BUKAN repo.
node tools/license-generator/generate-keypair.mjs --out .license-keys
# 2) Per pelanggan — HWID dari layar aktivasi pelanggan:
LICENSE_PRIVATE_KEY_FILE=.license-keys/private-key.txt \
node tools/license-generator/generate-license.mjs \
  --hwid <HWID_HEX> --expires 2027-12-31 --edition Pro \
  --features pos,inventory,finance --licensee "PT Pelanggan"
# Output satu baris LIC1.… → kirim ke pelanggan (copy-paste friendly)
```

Penyimpanan private key: file `.license-keys/` sudah di-`.gitignore` (mode 0600);
untuk produksi pindahkan ke secret manager / HSM, akses hanya mesin/personel vendor.
Public key **bukan rahasia** — aman di env client / bundle.

### Pemulihan tanpa kunjungan: kode permintaan `REQ1` (R10)

Untuk ganti PC, instal ulang, atau perpanjangan, pelanggan membuka **Pengaturan → Lisensi →
Salin kode permintaan lisensi** dan mengirim kode `REQ1.<payload base64url>.<checksum fnv1a>`.
Kode berisi HWID perangkat, alasan (`activation` / `hardware-change` / `reinstall` / `renewal`),
serta pemegang, edisi, fitur, dan kedaluwarsa dari lisensi lama yang tersimpan — **tanpa**
kunci lisensinya sendiri. Checksum menolak kode yang terpotong saat disalin (bukan tanda tangan).

```bash
LICENSE_PRIVATE_KEY_FILE=.license-keys/private-key.txt \
node tools/license-generator/generate-license.mjs --request 'REQ1.xxxx.yyyy' --expires 2027-12-31
# hwid, licensee, edition, features diambil dari kode; flag eksplisit tetap menang.
```

Vendor memeriksa baris `Permintaan: …` di stderr (alasan, pemegang, HWID) sebelum mengirim
kunci `LIC1.…`. Lihat juga `docs/runbook-operator.md` §9.

## Mengaktifkan enforcement penuh

Default workspace ini **tidak terkunci**: gate pass-through dengan `console.warn` bila
public key belum dikonfigurasi **atau** `VITE_LICENSE_REQUIRED` bukan `true`.

Web/Tauri (`apps/web/.env`, lihat `.env.example`):

```bash
VITE_LICENSE_PUBLIC_KEY_B64URL=<public key 43 char base64url>
VITE_LICENSE_REQUIRED=true
```

Mobile: `EXPO_PUBLIC_LICENSE_PUBLIC_KEY_B64URL` + `EXPO_PUBLIC_LICENSE_REQUIRED=true`
(`apps/mobile/src/licensing/config.ts`). Catatan Expo: perlu development build
(`npx expo run:android|ios` / EAS) setelah menambah `expo-application` &
`expo-secure-store` — tidak tersedia penuh di Expo Go.

Integrasi kode utama (sudah dilakukan di repo ini):

- Web: `App.tsx` membungkus `<Routes>` dengan `<LicenseGate>`; Settings mendapat tab
  **Lisensi** (`?tab=license`) dengan `LicenseSettingsPanel`.
- Tauri: `lib.rs` mendaftarkan `machine_id::get_machine_id` di `invoke_handler`.
  Command kustom Tauri v2 tidak butuh permission tambahan di `capabilities/default.json`.
- Expo: `App.tsx` membungkus konten dengan `<LicenseGate>` dari `src/licensing/`.

Untuk proyek Tauri/Expo **terpisah**: salin `packages/license-core`, folder
`apps/web/src/lib/licensing` + `components/licensing` (web), `apps/mobile/src/licensing`
(mobile), dan `machine_id.rs` (Rust) — antarmukanya hanya `LicenseStorage` +
`getDeviceHwid()`, tidak bergantung pada ERP starter ini.

## Matrix perilaku gagal

| Reason | Arti | Pesan/pemulihan |
|---|---|---|
| `malformed` | Key kosong/rusak/>4096 char/format salah | Salin ulang key lengkap |
| `bad-signature` | Key diubah / bukan dari vendor / private key lain | Minta key resmi vendor |
| `hwid-mismatch` | Key untuk perangkat lain | Kirim HWID perangkat ini, minta re-issue |
| `expired` | `now >= expiresAt` | Perpanjangan ke vendor |
| `product-mismatch` | Key untuk produk lain | Minta key produk yang benar |
| `unsupported-version` | `v != 1` | Perbarui app / minta key v1 |
| `clock-rollback` | Jam mundur > 5 menit dari `lastSeenAt` tersimpan | Betulkan jam sistem |
| `not-found` (UI) | Belum ada key tersimpan | Aktivasi pertama kali |

## Penjaga publikasi & lisensi lengket di slave (insiden 6 Des 2026)

- **Master (UI)** tidak mempublikasikan `license_status` bila HWID berasal dari ID cadangan
  (`get_machine_id` gagal/timeout di aplikasi desktop) atau kunci LIC1 tidak bertanda tangan sah
  untuk produk + HWID PC ini. Pembacaan `MachineGuid` dicoba 3× (4/8/12 detik) sebelum menyerah.
- **Sidecar** menolak tulis `license_status` (REST & `/sync/push`) yang kuncinya rusak, beda HWID,
  beda produk, atau salah tanda tangan; juga menolak baris tanpa kunci / hapus baris selama
  lisensi tersimpan masih berlaku. Baris lama tetap dipakai; log `license.publish_rejected` di
  `kit-api.jsonl` (tanpa kunci, hanya prefiks HWID).
- **Slave** menyimpan lisensi master terakhir yang terverifikasi (`starter.license.last-verified`).
  Setelah itu masa uji tidak berlaku lagi di slave; baris rusak/hilang atau master tak terjangkau
  tidak menjatuhkan kasir ke masa uji. Kunci tersimpan diverifikasi ulang tiap evaluasi (tanda
  tangan, produk, HWID, masa berlaku — termasuk lifetime). Pencabutan hanya lewat kunci bertanda
  tangan yang lebih baru (`issuedAt` ≥ yang tersimpan), mis. kunci kedaluwarsa.
- **Antrean POS**: HTTP 402 (master mode baca karena lisensi) menahan antrean, tidak lagi
  menjadikan nota "dead letter"; dead letter 402 lama dikirim ulang otomatis.

## Caveat per platform

- **Windows** MachineGuid berubah bila Windows diinstal ulang. **Linux** `/etc/machine-id`
  berubah bila image OS di-clone ulang/regenerasi. **macOS** IOPlatformUUID berubah bila
  logic board diganti. Semua itu = HWID baru → vendor re-issue (proses bisnis, bukan bug).
- **Android ID** berubah setelah factory reset & per app-signing-key. **iOS IDFV** berubah
  bila semua app vendor dihapus. Tablet bersama (shared device) = satu lisensi per perangkat.
- Fallback **web-dev** (`WEBDEV:starter-web-dev-device-v1`, sticky di localStorage) hanya
  untuk Vite browser dev, ditandai `isSecureSource=false` + badge DEV. Jangan pernah
  menerbitkan lisensi produksi untuk HWID sumber tidak aman.
- Manipulasi jam: mitigasi `lastSeenAt` monotonik (`checkClockRollback`, toleransi 5 menit)
  menahan rollback kasar, tapi pengguna dengan akses file lokal tetap bisa menghapus
  storage — ini *deterrent*, bukan DRM absolut.
- HWID adalah hash satu arah SHA-256 atas raw id ber-prefix platform — raw MachineGuid /
  Android ID tidak pernah dikirim ke vendor / disimpan di license payload.

## Produksi (installer .exe) — trial 30 hari → aktivasi kunci

Build Windows (`pnpm tauri:build` / workflow `build-windows.yml`) memakai
`apps/web/.env.production`:

- `VITE_LICENSE_PUBLIC_KEY_B64URL` — public key Ed25519 (aman di repo)
- `VITE_LICENSE_REQUIRED=true` — setelah 30 hari tanpa kunci → mode baca saja

Alur klien:

1. Install .exe → first-run mencatat `starter.trial.startedAt` (silent 30 hari, penuh).
2. Settings → Lisensi → **Salin HWID** → kirim ke admin Lunakeras.
3. Generator internal (private key di `.license-keys/production/`, **jangan commit**):

```bash
LICENSE_PRIVATE_KEY_FILE=.license-keys/production/private-key.txt \
node tools/license-generator/generate-license.mjs \
  --hwid <HWID_DARI_KLIEN> \
  --product offline-app-starter \
  --features pos,inventory,procurement,multi-outlet \
  --edition Pro --licensee "Nama Toko" --days 365
```

4. Tempel output `LIC1.…` di Settings → Lisensi → Aktivasi.
5. App memverifikasi signature + HWID + product → **trial diabaikan**; UI menampilkan
   edisi, expiry, fitur dari payload kunci.

## Lisensi DEV contoh

Keypair DEV dibuat lokal saat pengembangan (private key di `.license-keys/dev/`,
gitignored, **tidak** di repo). Lihat `apps/web/.env.example` untuk public key DEV,
license contoh untuk HWID `WEBDEV:` fallback, dan perintah regenerasinya. Keypair
produksi untuk .exe saat ini di `.license-keys/production/` (gitignored).

## Verifikasi

```bash
pnpm --filter @starter/license-core test   # 8 skenario: valid/HWID/expired/tamper/key-salah/product/malformed
pnpm --filter @starter/web build           # tsc + vite build
cargo check --manifest-path apps/web/src-tauri/Cargo.toml
```

## Roadmap hardening (singkat)

Obfuscation/minify bukan security — penyerang lokal selalu bisa mem-patch binary;
signature mencegah *pemalsuan key*, bukan *patching app*. Lanjutan bila perlu:
(1) simpan key desktop di file app-data-dir + OS keychain menggantikan localStorage
(adapter sudah disiapkan), (2) batas jumlah perangkat ditegakkan oleh master saat pairing
slave (lisensi terikat master, ADR-008) — **tanpa** server aktivasi yang terhubung ke
sistem internal vendor; bila kelak dibutuhkan, layanan aktivasi mini yang *terpisah*
(tanpa private key) dapat dipertimbangkan lewat ADR baru, (3) rotasi keypair per major
release dengan daftar public key terpercaya, (4) atestasi perangkat (Play Integrity /
App Attest) di mobile.
