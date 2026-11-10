# Arsitektur Kit — Dokumen Keputusan Terkunci

| | |
|---|---|
| **Status** | 🔒 **TERKUNCI (LOCKED) — v1.0** |
| **Tanggal kunci** | 21 Oktober 2026 |
| **Berlaku untuk** | Seluruh repo `offline-app-starter` (Tauri-Expo Kit) milik PT LUNAKERAS INTEGRA PRAKARSA |
| **Dokumen pendamping** | [`decisions.md`](./decisions.md) (ADR) · [`client-duplication-checklist.md`](./client-duplication-checklist.md) · [`licensing.md`](./licensing.md) |

> **Arti "terkunci":** keputusan di dokumen ini tidak diubah secara informal di tengah
> implementasi. Perubahan hanya sah melalui ADR baru di `decisions.md` yang secara eksplisit
> menggantikan (supersede) ADR lama. Kode yang bertentangan dengan dokumen ini dianggap
> menyimpang dan harus diluruskan — bukan dokumennya yang mengikuti kode.
>
> **Fokus saat ini:** menyelesaikan boilerplate/kit ini. Dokumen ini **tidak** memulai
> implementasi aplikasi internal vendor (Vendor Ops) — itu profil solusi masa depan yang
> terpisah (lihat §13).

---

## 1. Posisi produk (keputusan bisnis yang mengikat teknik)

1. Repo ini adalah **boilerplate / starter kit aplikasi bisnis yang dapat diduplikasi dan
   dikustomisasi per klien** — **bukan SaaS**.
2. Model yang pernah dicoba (SaaS multi-tenant terpusat) **ditinggalkan**: biaya
   infrastruktur tinggi dan kebutuhan tiap klien terlalu beragam untuk dipaksa ke satu
   sistem bersama.
3. Model bisnis yang dikunci: ***productized custom software*** — klien menerima deployment
   miliknya sendiri (data terisolasi, bisa offline penuh), dibangun dari kit yang sama.
   Yang berubah antar-klien adalah **konfigurasi, modul domain, template, dan pilihan
   backend** — bukan arsitektur.
4. Kit ini **tidak eksklusif ERP**. ERP adalah *solusi referensi pertama*. Solusi lain
   (sistem antrean, notulensi, aplikasi custom lain) memakai platform yang sama dan hanya
   mengganti modul domainnya (lihat §11).

---

## 2. Kondisi repo saat ini (baseline jujur per 21 Okt 2026)

Dokumen ini adalah **arsitektur target**. Kondisi kode hari ini:

| Aspek | Kondisi saat ini | Target |
|---|---|---|
| `apps/web` | UI ERP React+Vite lengkap (banyak modul "real"), data dari ±30 `*-store.ts` di `localStorage` per browser | Shell operasional (Tauri/browser) yang berbicara lewat `client-sdk` |
| `apps/web/src-tauri` | Tauri 2, baru berisi command HWID lisensi | Lapisan native tipis (HWID, print, sidecar) |
| `apps/mobile` | Expo, fondasi lisensi | Slave/pendamping mobile lewat API yang sama |
| `apps/landing` | Next.js, Template 1 (grocery storefront), dashboard owner `/login`→`/owner` | Website publik + CMS + dashboard owner, data dari cloud |
| `packages/ui`, `packages/license-core` | Sudah berupa package bersama | Tetap |
| `packages/shared` | Tipe demo + skema SQLite + stub ElectricSQL (`documents`) | Berevolusi menjadi `contracts` (lihat §6) |
| Backend GAS / NestJS | **Belum ada** | `backends/gas`, `backends/api` (lihat §7) |
| LAN master–slave, sync, CMS, print native | **Belum ada** | Dibangun mengikuti kontrak di dokumen ini |
| Data | Seluruhnya **dummy**; belum dipakai klien mana pun | Karena itu transisi dilakukan dengan *mengganti lapisan penyimpanan*, **tanpa migrasi data** |

Implikasi baseline: tidak ada utang kompatibilitas data. Key `starter.*` di `localStorage`
boleh ditinggalkan; data dummy di-seed ulang ke penyimpanan target.

---

## 3. Arsitektur target — gambaran besar

```text
┌──────────────────────── SISI KLIEN (deployment milik klien) ───────────────────────┐
│                                                                                    │
│  OPERASIONAL (LAN / offline-first)              PUBLIK & OWNER (online)            │
│  ┌──────────────────────────────┐               ┌──────────────────────────────┐   │
│  │ MASTER — Tauri Desktop       │   publish ▲   │ Next.js                      │   │
│  │  Rust tipis (HWID, print,    │   snapshot│   │  /            storefront     │   │
│  │  sidecar) + NestJS sidecar   ├───────────┘   │               (template      │   │
│  │  + SQLite = sumber kebenaran │               │               terkunci)      │   │
│  └──────┬───────────────▲───────┘   lead/       │  /owner       dashboard      │   │
│         │ LAN API       │ antrean   perintah    │               owner + CMS    │   │
│  ┌──────▼──────┐ ┌──────┴──────┐    turun       └──────┬───────────────▲───────┘   │
│  │ SLAVE Tauri │ │ SLAVE Expo  │                      │ baca proyeksi │ tulis CMS │   │
│  │ cache+outbox│ │ cache+outbox│                      ▼               │           │   │
│  └─────────────┘ └─────────────┘               ┌──────────────────────────────┐   │
│                                                │ CLOUD RELAY per klien:       │   │
│                                                │ GAS (Sheets/Drive)           │   │
│                                                │   ATAU NestJS cloud          │   │
│                                                └──────────────────────────────┘   │
└────────────────────────────────────────────────────────────────────────────────────┘

SISI VENDOR (PT Lunakeras) — TIDAK terhubung ke aplikasi klien:
  License Center internal menerbitkan license.key secara manual (lihat §10).
```

Prinsip penopang seluruh gambar:

- **Single-writer:** satu master adalah satu-satunya penulis data operasional final.
- **UI tidak pernah tahu backend apa di belakangnya** — selalu lewat kontrak (§6).
- **Cloud hanya menerima proyeksi publik + backup + antrean**, tidak pernah database mentah.
- **Website melayani dari snapshot terakhir** sehingga tetap hidup saat toko offline.

---

## 4. Shell aplikasi (siapa berjalan di mana)

| Shell | Lokasi saat ini | Peran terkunci |
|---|---|---|
| **Tauri Desktop** | `apps/web` (+ `src-tauri`) | Aplikasi operasional utama: mode **master** atau **slave**. UI React dibundel dalam installer. |
| **Expo Mobile** | `apps/mobile` | Pendamping/slave mobile. UI React Native ditulis terpisah; yang dibagi dengan desktop adalah *kontrak API & tipe*, bukan komponen UI. Modul mobile adalah subset prioritas (POS, stok, approval, dsb.). |
| **Next.js** | `apps/landing` | Wajah publik klien: storefront/website company profile, **CMS**, dan **dashboard owner**. Bukan aplikasi operasional; tidak pernah menjadi ERP kedua (lihat §8). |
| **Build web ERP (browser)** | build Vite dari `apps/web` | (1) Klien **full-online** ke backend cloud. (2) **Server-only LAN** (#67–#69): sidecar Nest menyajikan UI di `:8787`; pairing register tetap + satu sesi/perangkat (#68); tulis bisnis langsung ke master tanpa outbox lokal (#69). |

Satu aplikasi Tauri memuat **dua mode** (master / slave), ditentukan saat penyiapan pertama
dan digerbang lisensi — hanya instansi berlisensi master yang boleh menjalankan server LAN.
Ini mencegah dua PC sama-sama menjadi master (merusak prinsip single-writer).

---

## 5. Lapisan platform vs domain

Repo dipisahkan tegas menjadi dua golongan (target struktur, lihat §12):

- **Platform** (generik, tidak berubah per jenis aplikasi): shell, `packages/ui`, tema,
  auth & users/roles, audit, notifikasi, `license-core`, kontrak, client SDK + adapter,
  mesin sync + outbox, print service, pola deployment, CMS publik.
- **Domain** (spesifik solusi): modul bisnis ERP (Inventory, POS, Sales & CRM, Finance,
  Procurement, Manufacturing, Projects, HR) — atau modul solusi lain (Antrean, Notulensi, …).

Aturan impor: kode domain boleh memakai platform; **kode platform tidak boleh bergantung
pada domain tertentu**. Pelanggaran aturan ini adalah cacat arsitektur.

---

## 6. Kontrak & client SDK (jantung reusability)

1. Frontend (Tauri, Expo, Next) **hanya** berbicara melalui kontrak di package kontrak
   (evolusi `packages/shared` → `packages/contracts`):
   - DTO & skema validasi (Zod) per entitas,
   - interface repository per domain (mis. `InventoryRepository`, `SalesRepository`),
   - protokol sync (§9),
   - deklarasi kapabilitas backend (§7.4).
2. `packages/core` berisi **logika bisnis murni** (kalkulasi, transisi status, validasi) —
   tanpa UI, tanpa penyimpanan. Store `*-store.ts` saat ini (yang mencampur tipe + logika +
   `localStorage`) diarahkan ke pola ini modul demi modul.
3. `packages/client-sdk` menyediakan `ErpClient` dengan implementasi yang dapat ditukar:
   `LocalAdapter` (SQLite master/standalone), `HttpAdapter` (NestJS), `GasAdapter` (GAS),
   `MemoryAdapter` (dev/demo/test — pengganti pola dummy saat ini).
4. Pemilihan adapter adalah **konfigurasi deployment** (`DATA_BACKEND`, `DEPLOYMENT_MODE`),
   bukan percabangan kode di UI.
5. **Field standar wajib setiap entitas:**
   `id` (UUID), `createdAt`, `updatedAt`, `version`, `deletedAt` (tombstone),
   `originDeviceId`. Tanpa field ini, entitas tidak boleh ikut sync.
6. **Contract tests:** satu suite uji yang dijalankan ke *setiap* adapter adalah jaminan
   mekanis bahwa backend benar-benar dapat ditukar. Adapter yang belum lulus suite untuk
   suatu modul tidak boleh diklaim mendukung modul tersebut.

---

## 7. Backend per klien (satu aktif per deployment)

### 7.1 Opsi yang diakui kit

| Backend | Penyimpanan | Profil klien |
|---|---|---|
| **GAS** (Google Apps Script) | Google Sheets + Drive | Klien kecil tanpa server: backup + serving publik; subset modul |
| **NestJS** | SQLite | LAN offline-first (berjalan sebagai *sidecar* di PC master Tauri) |
| **NestJS** | PostgreSQL | Full-online / multi-cabang / volume & konkurensi tinggi |

### 7.2 Keputusan implementasi

- **NestJS (TypeScript) adalah implementasi server kanonis.** Satu bahasa dengan frontend;
  berjalan (a) sebagai sidecar yang dijalankan Tauri di PC master, atau (b) di VPS/cloud.
- **Rust/Tauri dibuat setipis mungkin:** jendela & lifecycle, HWID lisensi, print native,
  menjalankan sidecar, akses file. **Tidak ada logika bisnis di Rust** — agar tidak ada dua
  implementasi server (Rust vs NestJS) yang saling menyimpang.
- **GAS adalah adapter alternatif**, mengimplementasikan subset kontrak yang sama di atas
  Sheets/Drive (endpoint tulis ber-HMAC, endpoint baca publik, `LockService` untuk
  serialisasi tulis). Kontrak yang sama berarti GAS kelak dapat diganti NestJS tanpa
  mengubah master maupun website.
- SQLite ↔ PostgreSQL diisolasi di lapisan repository (ORM multi-dialek); dilarang memakai
  fitur SQL spesifik dialek di logika domain. Sheets diperlakukan sebagai implementasi
  repository tersendiri (tabel = sheet), bukan dipaksa terasa seperti SQL.

### 7.3 Peran cloud relay (GAS / NestJS cloud) pada mode offline-first

Hanya tiga peran: **(1) backup** snapshot master ke Drive/penyimpanan cloud,
**(2) serving publik** (proyeksi publik dibaca Next.js), **(3) kotak surat**: lead dari
website dan perintah owner disimpan sebagai antrean untuk ditarik master. Cloud tidak
pernah menulis langsung ke data operasional master.

### 7.4 Kapabilitas backend

Setiap backend mendeklarasikan kapabilitasnya (`transactions`, `realtime`,
`fullTextSearch`, …). Modul memeriksa *kapabilitas*, bukan menebak jenis backend.
Backend yang tidak mampu (mis. GAS tanpa transaksi lintas-entitas) menolak modul terkait
secara eksplisit — bukan gagal diam-diam.

---

## 8. Batas CMS vs CRM (terkunci)

Next.js memegang **CMS + dashboard owner**; ERP memegang **seluruh operasional termasuk
CRM**. Keduanya tidak saling menduplikasi.

| Data | Pemilik tunggal (satu-satunya editor) | Aliran |
|---|---|---|
| Produk, harga tampil, status stok, foto produk, flag tampil-web | ERP (Inventory) | Dipublikasikan naik ke cloud saat sync |
| Profil perusahaan, kontak, jam buka | ERP (Settings) | Dipublikasikan naik |
| Halaman, blog, banner, menu, testimoni, FAQ, SEO | **CMS di Next.js** (`/owner`) | Tersimpan di cloud; tidak turun ke master |
| Template publik | **Vendor** (terkunci per klien, §8.1) | CMS hanya mengisi blok sesuai skema template |
| Lead/order dari website | Lahir di cloud sebagai *Website Inbox* | Turun sebagai antrean → menjadi Lead di CRM ERP; sejak itu milik ERP |
| Ringkasan bisnis untuk owner | ERP mendorong ringkasannya | Dashboard owner **read-only** + label "terakhir diperbarui" |
| Pipeline, quotation, sales order, delivery, customer, POS | ERP | Tidak ada di Next.js, untuk mode apa pun |

Alasan pemisahan: konten editorial tidak pernah dibutuhkan operasional LAN dan mengeditnya
selalu membutuhkan internet, sehingga CMS di cloud tidak menimbulkan konflik; sebaliknya
data CRM melekat pada stok/harga versi master dan wajib bekerja offline.

### 8.1 Template publik terkunci

- Website 1 klien memakai **1 template** dari registry template Next.js.
- Template dipilih **di server** berdasarkan domain → data klien → `templateId` dari
  konfigurasi/lisensi. Bukan dari query parameter, cookie, `localStorage`, atau pemilih
  di sisi klien.
- *Template switcher yang saat ini ada di `apps/landing` adalah alat demo internal* dan
  tidak boleh hadir sebagai pemilih bebas pada deployment produksi klien.
- Mengganti template adalah tindakan vendor/admin internal (tercatat di audit), bukan hak
  owner klien dari dashboard.

---

## 9. Offline-first & LAN master–slave

1. Topologi: **1 master** (Tauri+NestJS sidecar+SQLite di PC yang selalu menyala) dan
   **N slave** (Tauri/Expo terpasang). Selain itu, browser di LAN boleh membuka UI yang
   disajikan master (`http://<ip>:8787/`) sebagai **klien server-only** — bukan slave
   sync/SQLite (addendum ADR-003/006, issue #67).
2. Slave membaca dari cache SQLite lokal dan menulis ke **outbox lokal**
   (store-and-forward) saat master tidak terjangkau; antrean mengalir saat master kembali.
3. Penemuan master via mDNS/Bonjour atau pairing QR (alamat + kode sekali pakai); setiap
   slave menerima token perangkat yang dapat dicabut dari master. Request tanpa token
   ditolak walau satu jaringan.
4. Protokol sync generik: *push* perubahan outbox + *pull* perubahan sejak cursor, memakai
   field standar §6.5. Idempoten (id perubahan unik), ada tombstone untuk penghapusan.
   **Penomoran dokumen lokal (mis. nomor struk POS) tidak boleh urutan global**:
   formatnya `TRX-<KodeRegister>-<YYYYMMDD>-<seq per register per hari>` dengan
   counter persisten per perangkat — setiap slave menerbitkan nomor unik tanpa
   menghubungi master (tetap sah saat offline), dan master memvalidasi keunikan
   `(registerCode, saleNo)` saat sync dengan `id` UUID sebagai kunci kanonis.
5. Kegagalan master total ditangani dengan **promosi manual** (restore backup / slave
   dengan replika terlengkap diangkat menjadi master). Pemilihan master otomatis
   (leader election) secara sadar **tidak** dibangun.
6. API LAN berversi (`/api/v1`); master wajib tetap menerima klien versi lama yang wajar
   karena slave adalah aplikasi terpasang yang tidak bisa dipaksa update serentak.
7. Sinkronisasi mobile mengikuti izin OS (foreground/berkala); tidak ada janji real-time
   dari perangkat terkunci.
8. **Promo & member POS** (Sales & CRM → Promotions / Members): satu promo terbaik per
   transaksi — kode voucher yang diterapkan menang atas promo otomatis, dan promo
   menggantikan diskon manual (tidak dapat digabung). Mesin promo bekerja per baris:
   persen, nominal, harga spesial per pcs, Beli X Gratis Y, multi-beli (grup seharga),
   dan paket bundel; dilengkapi minimum kuantitas, batas unit promo per transaksi,
   pengecualian item/kategori, serta penjadwalan tanggal + hari (pola JSM) dan jam
   (termasuk lintas tengah malam). Jenis lanjutan: tebus murah dan hadiah langsung
   (syarat dihitung di luar item imbalan; POS menawarkan item imbalan ke kasir),
   promo khusus metode pembayaran, dan batas pemakaian per member per hari yang
   ditegakkan dari ledger penjualan. Program voucher belanja berikutnya menerbitkan
   kode Promo sekali pakai pada struk (dibatalkan otomatis bila transaksi sumber
   di-refund/void sebelum voucher dipakai), dan halaman Promotions menyediakan
   laporan efektivitas (transaksi & total diskon per promo) dari ledger lokal.
   Member adalah program loyalitas
   ritel berbasis nomor telepon (terpisah dari Customer Management B2B): tier otomatis
   dari total belanja, poin diperoleh dari total akhir transaksi dan dapat ditukar
   (100 poin = 1 satuan uang). Efek poin & pemakaian promo dibalikkan saat refund/void;
   field promo/member/poin tercatat di ledger penjualan dan ikut tersinkron ke master
   karena master menyimpan row penjualan utuh.

---

## 10. Lisensi (manual, tanpa server aktivasi)

Mengacu penuh pada [`licensing.md`](./licensing.md); keputusan yang dikunci:

1. Format `LIC1.<payload>.<signature>` **Ed25519**; verifikasi lokal oleh kunci publik
   tertanam. Skema hash+salt ditolak.
2. **Aplikasi klien tidak pernah terhubung ke sistem internal vendor.** Alur resmi:
   aplikasi menampilkan HWID/Installation ID → user mengirimkannya ke tim Lunakeras →
   tim menerbitkan `license.key` dari License Center internal → user mengimpor kunci ke
   perangkat. Aplikasi internal vendor adalah register + generator untuk tim, **bukan**
   server aktivasi publik.
3. Lisensi terikat pada **master/instansi** (HWID Tauri; Installation ID server pada mode
   full-online), bukan per slave. Slave mengikuti master; batas jumlah perangkat
   (`maxDevices`/fitur sejenis) ditegakkan master.
4. Kunci privat penandatangan **hanya** berada di lingkungan vendor (kelak: aplikasi
   internal) dan tidak pernah masuk repo/deployment klien. Layanan aktivasi online mini
   (tanpa kunci privat) adalah opsi *masa depan yang terpisah*; bukan kebutuhan saat ini.
5. Pencabutan lisensi offline tidak bisa instan; mitigasi resminya adalah masa berlaku
   terbatas (perpanjangan berkala). Ini sifat lisensi offline dan dikomunikasikan apa
   adanya kepada klien.

---

## 11. Kit untuk solusi non-ERP

1. Duplikasi klien memilih **profil solusi** (mis. `erp`, `blank`, kelak `queue`, …).
2. Modul domain di luar profil **tidak ikut di-build** (registry modul dinaikkan dari
   sekadar tampil/sembunyi di UI menjadi ikut/tidak-ikut dibangun), agar installer klien
   non-ERP tidak membawa kode ERP.
3. Solusi baru (antrean, notulensi, custom) ditulis sebagai modul domain baru di atas
   platform tanpa mengubah kode platform. Jika sebuah solusi terpaksa mengubah platform,
   itu temuan cacat abstraksi dan harus diselesaikan sebagai perbaikan platform generik —
   bukan tambal sulam per klien.
4. Pembuktian generik dilakukan dengan satu modul non-ERP sederhana sebelum kit dinyatakan
   matang untuk solusi non-ERP (lihat roadmap §15).

---

## 12. Struktur repo target

```text
apps/
  web/            # UI ERP React — dibundel Tauri (desktop) atau disajikan web (full-online)
  mobile/         # Expo
  landing/        # Next.js — website publik + CMS + dashboard owner
packages/
  contracts/      # evolusi @starter/shared: DTO, skema, protokol sync, interface repository
  core/           # logika bisnis murni (hasil ekstraksi *-store.ts)
  client-sdk/     # ErpClient + Local/Http/Gas/Memory adapter + mesin sync
  ui/             # @starter/ui (sudah ada)
  license-core/   # (sudah ada)
backends/
  api/            # NestJS kanonis (SQLite / PostgreSQL; mode sidecar LAN & cloud)
  gas/            # Apps Script (Sheets/Drive) — subset kontrak
tools/
  license-generator/  # (sudah ada; kelak digantikan License Center internal vendor)
docs/             # dokumen ini + ADR + checklist duplikasi
```

Penamaan `apps/web` dipertahankan (tidak di-rename menjadi `apps/desktop`) agar tidak
menimbulkan churn; perannya diperjelas oleh dokumen ini.

---

## 13. Aplikasi internal vendor (Vendor Ops) — dinyatakan, BUKAN dikerjakan sekarang

- PT Lunakeras kelak membutuhkan aplikasi internal (lead & pipeline vendor, invoice
  pelanggan, License Center, registry deployment klien). Ia akan dibangun sebagai
  **profil solusi tersendiri di deployment terpisah** (rencana: full-online web ERP +
  NestJS + PostgreSQL), memakai platform kit yang sama (*dogfooding*).
- **Di luar cakupan pekerjaan saat ini.** Fokus repo ini adalah menyelesaikan boilerplate.
  Tidak ada modul Vendor Ops, skema datanya, atau UI-nya yang dibangun pada fase ini.
- Batas keras: tidak ada kode vendor-internal — terutama kunci privat lisensi — yang boleh
  masuk boilerplate yang diduplikasi ke klien.

---

## 14. Print service (thermal & dot matrix) — kapabilitas platform

1. Pencetakan senyap (*silent print*) adalah **kapabilitas platform**, bukan fitur modul:
   konsumennya lintas solusi (struk POS, faktur/surat jalan dot matrix, tiket antrean, …).
2. Alasannya teknis: silent print tidak mungkin dari browser; wajib lapisan native
   (thermal ≈ ESC/POS, dot matrix ≈ ESC/P raw / driver teks). Kontraknya berupa
   `PrintJob` (jenis dokumen + data + template) → PrintService; UI tidak tahu printer fisik.
3. Pemetaan printer bersifat **per perangkat** (kasir → thermal, gudang → dot matrix) dan
   dikonfigurasi di Settings perangkat ybs. Antrean cetak lokal dengan retry + audit
   reprint (cetakan ulang berpenanda) adalah bagian dari kontrak.
4. **Status: TERIMPLEMENTASI sebagai layanan platform (21 Okt 2026)** mengikuti audit
   kedua repo donor (thermal: `gas-next-app`; dot matrix: `erp-master/apps/pos`):
   - Kontrak `PrintJob`/`PrinterInfo`/`PrintSettings` di `packages/contracts`.
   - Layout teks + builder byte ESC/POS & ESC/P di `packages/core` (port pola layout
     donor thermal TS dan builder ESC/P donor Dart, dilebur generik), dengan uji
     `pnpm --filter @starter/core test`.
   - Transport senyap **satu jalur spooler sistem untuk semua OS**: Windows via Win32
     spooler RAW (`windows-sys`, terjemahan `windows_raw_printer.dart`), macOS/Linux
     via CUPS `lp -o raw`; daftar printer dari `EnumPrintersW` / `lpstat`. Command
     Tauri: `list_printers`, `print_raw` (`apps/web/src-tauri/src/print.rs`).
   - `PrintService` TypeScript (`apps/web/src/lib/print-service.ts`): pemilihan printer
     per peran, salinan berlabel COPY, retry, fallback unduh `.prn` di browser.
     Pengaturan per perangkat di Settings → **Printing** (termasuk Test Print).
   - Yang **belum** dilakukan (pekerjaan pilot, di luar penyelesaian boilerplate):
     menghubungkan PrintService ke checkout POS/dokumen bisnis, dan uji fisik pada
     printer thermal/dot matrix perangkat target.

---

## 15. Roadmap penyelesaian boilerplate (urutan terkunci)

Vendor Ops **tidak** termasuk roadmap ini.

| Fase | Isi | Gerbang selesai |
|---|---|---|
| **A. Kontrak** | `contracts` + `core` + `client-sdk` dengan `MemoryAdapter`; UI berjalan seperti sekarang (dummy) lewat lapisan yang benar | UI tidak lagi mengimpor `localStorage` untuk data bisnis pada modul percontohan |

> **Status Fase A (fondasi generik — 21 Okt 2026):** `packages/contracts` (generik;
> tipe khusus ERP sudah dikeluarkan), helper entitas di `packages/core`,
> `packages/client-sdk` (`ErpClient` + `MemoryAdapter` generik + resolusi konfigurasi
> `DATA_BACKEND`/`DEPLOYMENT_MODE`), dan *contract test suite* generik
> (`runRepositoryContractTests`) **sudah terbangun dan hijau melawan MemoryAdapter**.
> Yang belum termasuk Fase A: mengkonversi modul UI penuh ke SDK (pekerjaan
> Fase B) serta adapter Local/Http/Gas (Fase C–E). **Pilot Fase B (Okt 2026):**
> pintu UI `apps/web/src/lib/kit-data-client.ts` (`ErpClient` memory/http) +
> mirror Unit Master → koleksi `unit_master` (`unit-master-sdk.ts`); sumber
> kebenaran UI masih localStorage sampai konversi modul selesai.
>
> **Status Fase C (backend referensi — 21 Okt 2026):** `backends/api` (NestJS +
> SQLite via `node:sqlite`) terbangun dengan REST generik per koleksi, `/health`,
> dan `/capabilities`; `HttpRepository` di `client-sdk` menjadi adapter kedua, dan
> **contract suite yang sama hijau melawan MemoryAdapter dan server NestJS nyata**
> (`http-contract-self-check`). Berikutnya Fase D (sidecar LAN di Tauri).
>
> **Status Fase D (LAN master–slave — 21 Okt 2026):** fondasi terbangun dan teruji
> tersimulasi — registry perangkat + pairing kode→token (hash SHA-256, dapat dicabut)
> dan guard `x-device-token` di API; sync push/pull berbasis cursor dengan change log
> idempoten dan penolakan versi basi; `MemoryOutbox` + `SyncEngine` + `pairDevice` di
> client-sdk; Tauri menjalankan API sebagai sidecar Node saat `KIT_MODE=master`
> (dimatikan saat aplikasi keluar). Uji dua perangkat tersimulasi
> (`sync-self-check`: 401 tanpa token, outbox→push→pull, tanpa gema) hijau.
> Tertunda sebagai pekerjaan perangkat nyata: uji dua mesin fisik di LAN, discovery
> mDNS, dan pengemasan runtime Node ke installer produksi.
>
> **Status Fase E (cloud relay + publik — 21 Okt 2026):** kontrak `PublicSiteData`
> + builder whitelist `buildPublicProjection` terbangun; relay tersedia dua rasa
> dengan kontrak sama: `backends/gas` (Apps Script: publish/backup/lead/command
> ber-HMAC, baca publik) dan endpoint NestJS (`POST /public/publish` ber-secret,
> `GET /public/site`, `GET /public/owner-summary`). Next.js membaca proyeksi
> server-side (ISR 5 menit): template dipilih dari `templateId` proyeksi (terkunci,
> tanpa pemilih klien), `/produk` menampilkan katalog publik, `/owner` menampilkan
> ringkasan read-only (noindex). Terverifikasi end-to-end lokal: publish ditolak
> tanpa secret (401), diterima dengan secret, halaman publik & owner menampilkan
> data snapshot. Tertunda: login/otorisasi owner sungguhan, CMS editorial, dan
> deploy GAS ke akun Google nyata.
>
> **Status Fase F (dialek PostgreSQL — 21 Okt 2026):** lapisan penyimpanan API
> diabstraksi menjadi interface `DataStore` async (`backends/api/src/database.ts`)
> dengan dua implementasi pada skema yang sama persis: `SqliteStore`
> (`node:sqlite`, perilaku lama tanpa perubahan) dan `PostgresStore` (`pg`,
> dipilih lewat `DATABASE_KIND=postgres` + `DATABASE_URL`; default tetap SQLite).
> Seluruh service/controller/guard/common sudah di-await ulang mengikuti antarmuka
> async. Terverifikasi melawan **PostgreSQL 17 nyata** (instansi temp lokal):
> `http-contract-self-check` dan `sync-self-check` hijau di Postgres; regresi
> SQLite + MemoryAdapter + print tetap hijau. Gerbang Fase F terpenuhi.
>
> **Status Fase H (perkakas duplikasi — 21 Okt 2026):** terbangun dan teruji.
> Kontrak `ClientConfigFile` + whitelist template/registry modul di
> `packages/contracts`; validator murni di `packages/core`
> (`validateClientConfig`: slug, profil solusi, modul ⊆ profil, template ∈
> whitelist ADR-007, larangan LAN+GAS langsung) dengan
> `client-config-self-check` hijau. Alias `./new` memanggil
> `scripts/duplicate-client.ts`, yang menerima config dari file (`--config`)
> atau **wizard terminal** (tanpa `--config`: seluruh identitas/profil/modul
> ditanya interaktif), menyalin kit secara bersih (tanpa `.git`/`node_modules`/
> artefak build), menerapkan identitas dari `client.config.json` pada titik
> jangkar resmi (nama package, judul web, `productName`/`identifier` Tauri,
> fallback & `templateId` landing), menulis `client.config.json` +
> `DEPLOYMENT.md`, dan opsional menginisialisasi git baru; skrip **gagal keras**
> bila config tidak valid atau jangkar hilang. Duplikasi uji ("Kopi Jaya", template-1,
> nest-sqlite) terverifikasi: identitas teraplikasi, `pnpm install` 16 detik,
> seluruh self-check hijau di dalam salinan — **tanpa satu pun edit
> arsitektur**. Gerbang Fase H terpenuhi. Tersisa dari roadmap: Fase G (uji
> fisik print — menunggu perangkat), Fase I (pembuktian non-ERP), dan Fase B
> (konversi modul UI — pekerjaan pilot, ditunda atas arahan).
>
> **Status Fase I (pembuktian non-ERP — 21 Okt 2026):** modul domain antrean
> `@starter/module-queue` terbangun sebagai paket workspace baru — tipe
> `QueueTicket`/`QueueCounter` milik modul (bukan kontrak platform) dan
> `QueueService` di atas `Repository` generik dari `ErpClient.collection()`.
> Alur lengkap (ambil nomor per layanan/hari, panggil per loket, selesai,
> lewati, papan ringkasan, penolakan transisi tidak sah) hijau lewat
> `queue-self-check` di MemoryAdapter, typecheck bersih. **Gerbang terpenuhi
> secara harfiah: commit Fase I tidak menyentuh `contracts`/`core`/
> `client-sdk` sama sekali** — modul non-ERP tidak memaksa perubahan platform.
> UI antrean per shell adalah pekerjaan solusi saat profil non-ERP dipilih.
| **B. Konversi modul** | Store dipindah ke pola kontrak+core, modul demi modul, mulai dari Inventory | Modul terkonversi lulus uji perilaku yang sama |
| **C. Backend referensi** | NestJS + SQLite; contract tests untuk adapter Local/Http | Suite kontrak hijau di kedua adapter |
| **D. LAN master–slave** | Sidecar di Tauri, pairing perangkat, sync push/pull, mode master digerbang lisensi | Dua perangkat nyata sinkron offline→online |
| **E. Cloud relay + publik** | Adapter GAS (backup + proyeksi publik); Next.js membaca proyeksi, CMS & dashboard owner aktif, template terkunci | Website klien uji hidup dari snapshot master |
| **F. Dialek kedua** | PostgreSQL pada backend NestJS yang sama | Contract tests hijau di PostgreSQL |
| **G. Print service** | Spike dari repo donor → implementasi sesuai §14; konsumen pertama: struk POS + test print | Cetak senyap terbukti di thermal & dot matrix target |
| **H. Perkakas duplikasi** | Konfigurasi klien, seed profile, checklist (§ pendamping) dijalankan untuk satu duplikasi uji | Duplikasi uji berjalan tanpa edit arsitektur |
| **I. Pembuktian non-ERP** | Satu modul non-ERP sederhana di atas platform | Nol perubahan kode platform yang dipaksakan |

Fase boleh tumpang-tindih sebagian (mis. spike print setelah Fase A), tetapi gerbang
kontrak (Fase A) tidak boleh dilompati oleh pekerjaan backend.

---

## 16. Aturan kustomisasi per klien (agar duplikasi tidak menjadi fork liar)

- **Level konfigurasi (bebas per klien):** branding/tema, perusahaan, template publik,
  modul aktif, fitur lisensi, seed data, pilihan backend & mode deployment.
- **Bahasa antarmuka** adalah preferensi per perangkat (`starter.ui-language`,
  bawaan Bahasa Indonesia, dapat diganti ke English di Settings → Appearance)
  lewat lapisan i18n internal (`apps/web/src/lib/i18n.tsx`); cakupan v1 adalah
  kerangka aplikasi, Dashboard, POS, dan modul ritel (Sales & CRM, Inventory,
  Procurement, Settings) — halaman di luar cakupan tampil dalam bahasa Inggris
  sampai diterjemahkan bertahap.
- **Level ekstensi resmi:** field kustom (JSON) pada entitas, konfigurasi workflow/
  approval, template dokumen/laporan, blok CMS.
- **Dilarang per klien:** mengubah kontrak API/protokol sync, mengubah invarian di
  `core`, menaruh logika bisnis di Rust/Next.js, mengedit platform dengan tambal sulam
  khusus satu klien. Kebutuhan yang menuntut itu harus naik menjadi fitur platform
  generik atau modul domain baru.
- Perbaikan generik yang ditemukan saat mengerjakan klien mengalir **kembali ke kit**
  (upstream); kustomisasi khusus menetap di lapisan konfigurasi/ekstensi klien.

---

## 17. Keamanan (garis besar terkunci)

- LAN: token per perangkat + pairing sekali pakai; master tidak diekspos ke internet
  (tanpa port-forwarding). Akses owner jarak jauh hanya melalui dashboard Next.js yang
  membaca cloud relay — tidak pernah langsung ke LAN klien.
- Cloud relay: endpoint tulis wajib HMAC (rahasia hanya di master & properti server);
  endpoint baca publik hanya menyajikan data yang memang publik (DTO proyeksi whitelist —
  stok sebagai status kasar, tanpa COGS/margin/data pribadi).
- Dashboard owner & CMS: wajib login, peran, dan `noindex`. Next.js memanggil cloud relay
  dari server (rahasia server-to-server), tidak dari browser.
- Lisensi: lihat §10 dan `licensing.md`.

---

## 18. Yang secara eksplisit BUKAN tujuan (non-goals)

- SaaS multi-tenant terpusat yang menampung data operasional banyak klien.
- Pemilihan master otomatis / konsensus terdistribusi di LAN.
- Aktivasi lisensi online yang menghubungi sistem vendor.
- CMS di dalam aplikasi operasional (Tauri/Expo), atau CRM di Next.js.
- Menjadikan Next.js sebagai ERP kedua.
- Kompatibilitas mundur terhadap data dummy `localStorage` saat ini.

---

## 19. Perubahan dokumen ini

Perubahan keputusan = ADR baru di `decisions.md` (status *Supersedes ADR-xxx*), lalu
dokumen ini diperbarui pada rilis kunci berikutnya (v1.1, v2.0, …) dengan menaikkan nomor
versi dan tanggal di kepala dokumen. Selama implementasi menemukan pertentangan dengan
dokumen ini, pekerjaan berhenti pada titik itu dan pertentangannya diselesaikan sebagai
keputusan — bukan dengan diam-diam menyimpang.
