# Architecture Decision Records (ADR)

| | |
|---|---|
| **Status koleksi** | 🔒 Terkunci bersama `architecture.md` v1.0 — 21 Oktober 2026 |
| **Aturan** | ADR berstatus *Accepted* tidak diedit isinya. Perubahan keputusan dibuat sebagai ADR baru yang menuliskan *Supersedes ADR-xxx*, lalu ADR lama ditandai *Superseded*. |

Indeks:

| ADR | Keputusan | Status |
|---|---|---|
| [ADR-001](#adr-001--boilerplate-reusable-bukan-saas) | Boilerplate reusable, bukan SaaS | Accepted |
| [ADR-002](#adr-002--platform-vs-domain--profil-solusi) | Platform vs domain + profil solusi | Accepted |
| [ADR-003](#adr-003--shell-aplikasi-tauri--expo--nextjs) | Shell aplikasi: Tauri / Expo / Next.js | Accepted |
| [ADR-004](#adr-004--kontrak--client-sdk-sebagai-satu-satunya-jalur-data-ui) | Kontrak + client SDK sebagai satu-satunya jalur data UI | Accepted |
| [ADR-005](#adr-005--backend-per-klien-gas--nestjs-sqlite--nestjs-postgresql) | Backend per klien: GAS / NestJS-SQLite / NestJS-PostgreSQL | Accepted |
| [ADR-006](#adr-006--offline-first-lan-master-slave-single-writer) | Offline-first LAN master–slave, single-writer | Accepted |
| [ADR-007](#adr-007--cms-di-nextjs-crm-di-erp-template-terkunci) | CMS di Next.js, CRM di ERP, template terkunci | Accepted |
| [ADR-008](#adr-008--lisensi-manual-hwid-tanpa-koneksi-ke-vendor) | Lisensi manual HWID, tanpa koneksi ke vendor | Accepted |
| [ADR-009](#adr-009--print-service-sebagai-kapabilitas-platform) | Print service sebagai kapabilitas platform | Accepted |
| [ADR-010](#adr-010--vendor-ops-ditunda-dan-terpisah) | Vendor Ops ditunda dan terpisah | Accepted |
| [ADR-013](#adr-013--master-pc-dan-browser-menulis-transaksi-pos-langsung-ke-api) | Master PC & browser menulis transaksi POS langsung ke API | Superseded (browser) oleh ADR-017 |
| [ADR-017](#adr-017--klien-jarak-jauh-baca-langsung-dari-master-transaksi-write-ahead-cache-hanya-master-item) | Klien jarak jauh: baca langsung dari master, transaksi write-ahead, cache hanya master item | Accepted |

---

## ADR-001 — Boilerplate reusable, bukan SaaS

**Konteks.** Pengalaman SaaS terpusat: biaya infrastruktur mahal, dan kebutuhan antar-klien terlalu berbeda sehingga kustomisasi di dalam satu sistem bersama menjadi sulit.

**Keputusan.** Repo ini adalah starter kit yang **diduplikasi per klien** menjadi deployment milik klien sendiri (data terisolasi, dapat offline penuh). Model bisnis: *productized custom software* — lisensi kit + jasa kustomisasi + maintenance. Yang berbeda antar-klien hanyalah konfigurasi, modul domain, template, dan pilihan backend — **arsitektur tidak berubah antar-klien**.

**Konsekuensi.** Tidak ada multi-tenancy operasional; tidak ada kewajiban uptime terpusat untuk data operasional klien. Sebagai gantinya, kedisiplinan konfigurasi dan kontrak menjadi kritis, karena kualitas kit menentukan biaya setiap proyek klien berikutnya.

**Alternatif yang ditolak.** SaaS multi-tenant (biaya & kekakuan kustomisasi); fork bebas per klien tanpa kit (perombakan berulang, tidak terawat).

---

## ADR-002 — Platform vs domain + profil solusi

**Konteks.** Kit harus melayani ERP maupun aplikasi non-ERP (antrean, notulensi, custom) tanpa perombakan.

**Keputusan.** Kode dipisah menjadi **platform** (shell, UI kit, auth/roles, audit, notifikasi, lisensi, kontrak, SDK, sync, print, CMS) dan **domain** (modul bisnis per solusi). Platform tidak boleh bergantung pada domain tertentu. Saat duplikasi dipilih **profil solusi**; modul domain di luar profil **tidak ikut di-build** (bukan sekadar disembunyikan). Kustomisasi per klien terjadi di level konfigurasi dan titik ekstensi resmi (field kustom JSON, workflow, template dokumen, blok CMS) — tidak dengan mengedit kontrak atau platform secara khusus untuk satu klien.

**Konsekuensi.** ERP adalah solusi referensi pertama, bukan identitas kit. Membuktikan sifat generik wajib dilakukan lewat satu modul non-ERP sederhana (gerbang Fase I).

**Alternatif yang ditolak.** Boilerplate khusus ERP saja; "app builder" universal serba-konfigurasi (terlalu luas, berisiko tidak selesai).

---

## ADR-003 — Shell aplikasi: Tauri / Expo / Next.js

**Konteks.** Kebutuhan perangkat klien: desktop operasional, mobile pendamping, dan wajah publik online. Klien offline-first tidak memakai aplikasi lewat browser.

**Keputusan.**

- **Tauri Desktop** (`apps/web` dibundel Tauri): aplikasi operasional utama, dua mode (master/slave) dalam satu installer, mode ditentukan saat penyiapan dan digerbang lisensi.
- **Expo** (`apps/mobile`): slave/pendamping mobile dengan UI terpisah, berbagi kontrak API dan tipe, bukan komponen UI; cakupan modul adalah subset prioritas.
- **Next.js** (`apps/landing`): website publik + CMS + dashboard owner; bukan aplikasi operasional.
- **Build web ERP** (Vite) hanya untuk klien full-online sebagai shell operasional via browser.

**Konsekuensi.** UI operasional React dipakai lintas Tauri/browser; UI mobile ditulis terpisah secara sadar. Kedisiplinan versi API LAN menjadi penting karena slave berupa aplikasi terpasang.

**Alternatif yang ditolak.** Slave berupa browser yang membuka URL master (rapuh untuk pemakaian klien; master tidak menyajikan UI operasional lewat LAN). Satu UI DOM untuk mobile (tidak didukung React Native).

### Addendum ADR-003 — Server-only browser ke master LAN (#67)

**Konteks.** Tim SO / admin cadangan perlu UI ERP tanpa instal EXE. Penolakan ADR-003 yang lama menolak *slave-as-browser* (SQLite/outbox peer).

**Keputusan.** Browser di LAN toko **boleh** membuka UI ERP yang **disajikan oleh sidecar Nest di PC master** (build Vite yang sama, port 8787). Peran ini adalah **klien server-only** (bicara ke API master; **bukan** slave SQLite / peer outbox). Kasir offline-capable tetap memakai aplikasi Tauri/Expo terpasang.

**Batasan.** Master tidak diekspos ke WAN; firewall hanya profil privat + TCP 8787; cetak di browser = dialog OS / unduhan `.prn` (bukan silent ESC/POS). Pairing register & jalur data browser menyusul di sub-issue terpisah.

**Menyempitkan.** Kalimat “master tidak menyajikan UI operasional lewat LAN” diganti dengan pengecualian sempit ini — bukan mengizinkan slave browser.

---

## ADR-004 — Kontrak + client SDK sebagai satu-satunya jalur data UI

**Konteks.** Saat ini ±30 `*-store.ts` mencampur tipe, logika bisnis, dan `localStorage`. Pola itu membuat backend tidak dapat ditukar dan logika tersebar. Data masih dummy sehingga tidak ada biaya migrasi data.

**Keputusan.**

- Semua UI berbicara lewat package **contracts** (DTO + skema Zod, interface repository, protokol sync, deklarasi kapabilitas) dan **`client-sdk`** (`ErpClient` dengan adapter `Local` / `Http` / `Gas` / `Memory`).
- Logika bisnis murni tinggal di **`core`**; store menjadi lapisan UI/state.
- Setiap entitas wajib berfield standar: `id` (UUID), `createdAt`, `updatedAt`, `version`, `deletedAt`, `originDeviceId`.
- Adapter dipilih lewat konfigurasi deployment, dan pertukarannya dijamin oleh **contract tests** yang sama untuk semua adapter.
- Data dummy lama tidak dimigrasikan; di-seed ulang.

**Konsekuensi.** Ada pekerjaan fondasi (Fase A–B roadmap) sebelum backend pertama; setelah itu pertukaran backend adalah konfigurasi. `localStorage` hanya tersisa untuk hal lokal non-bisnis (preferensi UI, sesi, antrean slave).

**Alternatif yang ditolak.** Tetap pola store-per-modul langsung ke penyimpanan; menulis akses data terpisah per shell.

---

## ADR-005 — Backend per klien: GAS / NestJS-SQLite / NestJS-PostgreSQL

**Konteks.** Profil klien berbeda jauh: tanpa server, LAN offline, sampai full-online multi-cabang.

**Keputusan.**

- Tiga opsi resmi, **satu aktif per deployment**: (1) **GAS** di atas Sheets/Drive untuk klien kecil (backup + serving publik, subset modul); (2) **NestJS + SQLite** untuk LAN offline-first; (3) **NestJS + PostgreSQL** untuk full-online.
- **NestJS adalah implementasi server kanonis** (satu bahasa TypeScript): berjalan sebagai *sidecar* yang dijalankan Tauri di PC master, atau di VPS/cloud. **Rust/Tauri tidak memuat logika bisnis** (hanya native tipis: jendela, HWID, print, menjalankan sidecar, file).
- GAS mengimplementasikan **subset kontrak yang sama**; setiap backend mendeklarasikan **kapabilitas** dan modul memeriksa kapabilitas, bukan jenis backend.
- SQLite/PostgreSQL diisolasi di lapisan repository multi-dialek; Sheets adalah implementasi repository tersendiri.
- Pada mode offline-first, cloud (GAS/Nest cloud) hanya berperan sebagai **backup + serving publik + kotak surat antrean** — tidak pernah menulis langsung ke data master.

**Konsekuensi.** Tidak ada implementasi logika bisnis ganda (Rust vs TypeScript). Keterbatasan GAS (kuota, tanpa transaksi lintas-entitas) ditangani dengan pengakuan kapabilitas secara eksplisit.

**Alternatif yang ditolak.** Server ditulis di Rust; GAS sebagai database operasional penuh; satu backend dipaksakan untuk semua klien.

---

## ADR-006 — Offline-first LAN master–slave, single-writer

**Konteks.** Operasional klien harus tetap berjalan tanpa internet dan tanpa konflik sinkronisasi yang kompleks.

**Keputusan.**

- Topologi **1 master** (Tauri + NestJS sidecar + SQLite, PC selalu menyala) dan **N slave terpasang** (Tauri/Expo) yang berkomunikasi lewat API LAN berversi (`/api/v1`).
- **Satu build/installer** untuk master dan slave (`deploymentMode: "lan"`). Peran perangkat ditentukan di aplikasi: **IP master kosong = master**, **IP master diisi = slave** (bukan dua artefak build).
- Hanya master yang menulis data final (**single-writer**). Slave memakai cache SQLite lokal + **outbox** store-and-forward saat master tak terjangkau.
- Discovery via mDNS/Bonjour atau pairing QR sekali pakai; tiap slave bertoken perangkat yang dapat dicabut; master **tidak diekspos ke internet**.
- Pemulihan master rusak melalui **promosi manual** (restore backup / angkat slave); leader election otomatis secara sadar tidak dibangun.
- Sync generik push/pull berbasis cursor + tombstone, memakai field standar ADR-004.

**Konsekuensi.** Konsistensi kuat tanpa mesin konflik; ketersediaan bergantung pada satu PC master sehingga panduan deployment (anti-sleep, firewall jaringan privat) menjadi bagian dari produk.

**Alternatif yang ditolak.** Peer-to-peer antar-perangkat; multi-master; akses LAN dari internet via port-forwarding.

### Addendum ADR-006 — Klien browser server-only (#67)

**Keputusan.** Di samping N slave terpasang, master boleh menyajikan UI web yang sama di LAN untuk klien **server-only** (bukan node sync). Single-writer tetap di master; browser tidak menulis SQLite lokal dan tidak menjadi peer outbox. Discovery untuk klien ini: URL/QR `http://<ip-master>:8787/` di Pengaturan → Peran LAN (terpisah dari kode pairing slave).

---

## ADR-007 — CMS di Next.js, CRM di ERP, template terkunci

**Konteks.** Klien offline-first tetap ingin landing page/storefront dan owner ingin memantau dari jauh. Timbul pertanyaan di mana CMS dan CRM tinggal.

**Keputusan.**

- **CMS berada di Next.js** (portal `/owner` bersama dashboard owner): halaman, blog, banner, menu, testimoni, FAQ, SEO. Konten editorial tidak dibutuhkan operasional LAN dan penyuntingannya selalu butuh internet, jadi tidak ada konflik dengan master.
- **Seluruh CRM dan operasional tetap di ERP** (Lead & Pipeline, Quotations, Sales Orders, Delivery, Customer Management, POS) untuk semua mode — pada klien full-online pun diakses lewat build web ERP, bukan Next.js. Next.js tidak menjadi ERP kedua.
- Titik temu hanya dua arah antrean: **naik** = proyeksi publik & ringkasan (katalog, profil, status stok kasar); **turun** = lead website (Website Inbox → Lead CRM) dan perintah owner. Dashboard owner bersifat read-only + perintah berantrean, menampilkan label kesegaran data.
- **Satu klien = satu template publik**, dipilih di server (domain → `templateId` konfigurasi/lisensi) dari registry whitelist. Dilarang menentukan template dari query/cookie/`localStorage`; template switcher yang ada saat ini berstatus alat demo internal. Pergantian template adalah tindakan vendor tercatat audit.

**Konsekuensi.** CMS dibangun satu kali di Next.js untuk semua mode klien; ERP kehilangan kebutuhan modul CMS (cukup panel publikasi). Website dapat memperbarui konten editorial seketika (ISR) sementara katalog mengikuti ritme sync master.

**Alternatif yang ditolak.** CMS di aplikasi operasional; CRM dipindah ke Next.js; template dapat diganti owner dari dashboard.

---

## ADR-008 — Lisensi manual HWID, tanpa koneksi ke vendor

**Konteks.** Produk berbentuk deployment per klien (termasuk offline penuh); dibutuhkan pengendalian lisensi tanpa membebani vendor dengan server aktivasi publik.

**Keputusan.** Sesuai `licensing.md`:

- Format `LIC1.<payload>.<signature>` **Ed25519**, verifikasi **lokal** dengan kunci publik tertanam; hash+salt ditolak.
- **Aplikasi klien tidak pernah terhubung ke sistem internal vendor.** Alur: aplikasi menampilkan HWID/Installation ID (plus file/QR permintaan aktivasi) → user mengirim ke tim Lunakeras → tim menerbitkan `license.key` dari License Center internal → user mengimpor kunci ke perangkat.
- Lisensi terikat pada **master/instansi** (HWID Tauri; Installation ID server untuk full-online), bukan per slave; slave mengikuti master dan batas perangkat ditegakkan master.
- Kunci privat hanya di lingkungan vendor; aplikasi internal vendor adalah register + generator untuk tim, **bukan** server aktivasi. Layanan aktivasi online mini terpisah (tanpa kunci privat) adalah opsi masa depan, bukan kebutuhan kini.
- Keterbatasan yang diterima: pencabutan offline tidak instan; mitigasi = masa berlaku terbatas.

**Konsekuensi.** Nol kewajiban uptime aktivasi; kontrol komersial penuh (lisensi terbit setelah pembayaran); permukaan serangan sistem internal vendor tetap tertutup.

**Alternatif yang ditolak.** Aktivasi online wajib ke aplikasi internal vendor; lisensi per perangkat slave; skema hash+salt.

---

## ADR-009 — Print service sebagai kapabilitas platform

**Konteks.** Kebutuhan cetak senyap printer thermal (struk/tiket) dan dot matrix (faktur/DO) tersedia dari repo lain. Silent print mustahil dari browser dan lintas solusi pemakaiannya.

**Keputusan.**

- Print adalah **kapabilitas platform** dengan kontrak `PrintJob` → PrintService (rendering ESC/POS & ESC/P raw di lapisan native; PDF/sistem hanya untuk dokumen A4). UI tidak mengetahui printer fisik.
- Pemetaan printer **per perangkat** (kasir → thermal, gudang → dot matrix) diatur di Settings perangkat; antrean cetak lokal + retry + audit reprint berpenanda termasuk kontrak.
- **Implementasi dilakukan setelah penguncian dokumen ini**, dibuka dengan audit mekanisme repo donor dan *spike* terisolasi di perangkat/OS target. Kode donor tidak ditempel langsung ke modul mana pun.

**Konsekuensi.** Fitur print menjadi bukti awal layanan platform; konsumen pertamanya struk POS + test print, modul lain menyusul tanpa pekerjaan native baru.

**Alternatif yang ditolak.** Print ditanam langsung di halaman POS dengan `window.print()`; menyalin kode donor apa adanya sebelum kontrak ditetapkan.

---

## ADR-010 — Vendor Ops ditunda dan terpisah

**Konteks.** PT Lunakeras membutuhkan aplikasi internal (lead & pipeline vendor, invoice pelanggan, License Center, registry deployment klien). Muncul godaan mengerjakannya sekarang.

**Keputusan.**

- Vendor Ops diakui sebagai **profil solusi masa depan** di atas platform yang sama (rencana: full-online web ERP + NestJS + PostgreSQL) — *dogfooding* yang diinginkan, tetapi **di luar cakupan saat ini**.
- Fokus repo ini adalah **menyelesaikan boilerplate**. Tidak ada modul, skema, atau UI Vendor Ops yang dibangun pada fase ini.
- Ketika kelak dibangun, Vendor Ops hidup di **deployment terpisah** dari kit klien; kode vendor-internal (terutama kunci privat lisensi) tidak pernah masuk boilerplate klien. Klien tidak diberi akun ke sistem internal vendor (menghindari SaaS lewat pintu belakang).

**Konsekuensi.** Urutan kerja tidak terpecah; pembuktian reusability oleh Vendor Ops terjadi setelah fondasi platform siap menjadi tuan rumahnya.

**Alternatif yang ditolak.** Membangun Vendor Ops sekarang sebelum fondasi; menjadikan aplikasi internal sebagai SaaS yang juga diakses klien.

## ADR-011 — Akses online lewat reverse tunnel: listener remote terpisah

**Status:** Diterima (#75, #77)

**Konteks.** Akses online master memakai frp: frpc di PC master meneruskan trafik internet ke API Nest di `127.0.0.1`. Banyak keputusan keamanan (menu darurat, admin lokal, migrasi, pairing master, detail `/health`) mempercayai loopback, sehingga trafik tunnel akan terbaca sebagai "PC master".

**Keputusan.**
- Listener kedua `127.0.0.1:${KIT_REMOTE_PORT:-8790}` hanya aktif bila `KIT_REMOTE_INGRESS=1`; frpc hanya diarahkan ke port ini. Listener LAN `:8787` tidak berubah.
- Middleware paling awal (`src/net/request-origin.ts`) menandai request di port tunnel sebagai **remote**: `loopback` selalu `false`; IP klien diambil dari `X-Forwarded-For` (entri ke-`KIT_REMOTE_XFF_HOPS` dari kanan, default 2 = Traefik + frps). Di listener LAN `X-Forwarded-For` diabaikan.
- Request remote ditolak `403` untuk `/admin/*`, `/system/emergency/*`, `/system/migration/*`, `/migration/*`, `/system/factory-reset`, `/system/restore`, `/public/publish`, dan `POST /devices/pair` (path dinormalisasi: case, `//`, `..`, percent-encoding). `/health` remote tanpa IP LAN/versi.
- Keputusan "PC master" memakai `isLocalMasterRequest(req)`; throttle memakai IP klien asli.
- Kode pairing master (`pairing.rs`) dibuat dari CSPRNG OS.

**Konsekuensi.** Tanpa `KIT_REMOTE_INGRESS` perilaku identik dengan sebelumnya. Nilai `KIT_REMOTE_XFF_HOPS` harus diverifikasi terhadap rantai Traefik → frps nyata (#76) sebelum produksi.

### Addendum ADR-011 — Hardening akses online (#78)
- Hanya untuk request lewat listener tunnel; LAN tidak berubah.
- Rate limit per IP klien asli: global `KIT_REMOTE_RATE_GLOBAL_PER_MIN` (600) dan endpoint kredensial (`/auth/verify`, `/devices/pair-browser`, `/pos/pins/verify`, `/pos/approvals/verify`, `/system/auth`) `KIT_REMOTE_RATE_AUTH_PER_MIN` (10) → 429 + `Retry-After`.
- Lockout login remote per (login, IP) dengan backoff 1/5/15 menit; LAN tetap per login. Kegagalan dari internet tidak mengunci owner di LAN maupun dari IP lain. Audit `auth.remote_login*`.
- Keputusan user: login & akses data lewat tunnel hanya untuk owner/superadmin/admin/manager (403 untuk peran lain dan untuk token perangkat tanpa sesi manager; pengecualian `/auth/verify`, `/auth/logout`, `/devices/me`).
- Sesi: yang terbit lewat tunnel punya `expiresAt` (umur `KIT_REMOTE_SESSION_MAX_AGE_MS`, default 7 hari); setiap sesi yang dipakai lewat tunnel juga dibatasi umur + idle (`KIT_REMOTE_SESSION_IDLE_MS`, default 12 jam). Sesi LAN tetap tanpa kedaluwarsa (B4 hanya untuk jalur internet).
- Security headers (HSTS, CSP UI, XFO DENY, nosniff, Referrer-Policy, Permissions-Policy, COOP) dan kompresi gzip/brotli (`compression`) hanya untuk respons tunnel.


---

## ADR-012 — Replikasi DB master ke slave untuk failover tanpa internet (#116)

**Konteks.** ADR-006 menetapkan single-writer dan promosi manual. Backup S3 (offsite) butuh internet dan waktu. Kehilangan PC master saat jam operasional harus bisa dipulihkan dari PC slave tanpa internet, dengan kehilangan data dibatasi interval snapshot + outbox.

**Keputusan.**

- **Snapshot berkala lewat LAN, tanpa delta baru.** Master menyajikan `GET /system/replica/snapshot` (gzip dari `VACUUM INTO`, header `x-db-epoch`, `x-sync-cursor`, `x-snapshot-sha256`, `x-snapshot-at`) dan `GET /system/replica/manifest`. Wajib token perangkat; **ditolak dari tunnel** (`DENY_PREFIXES`). Snapshot dibuat satu kali per 5 menit walau diminta banyak slave (cegah blokir I/O master).
- **Delta di antara snapshot = mekanisme yang sudah ada.** Slave sudah menarik `GET /sync/pull?sinceCursor` ke cache-nya; setelah promosi, data setelah snapshot terakhir dipulihkan dari **outbox** slave (penjualan kasir) dan dari cache pull slave. Tidak dibuat protokol delta kedua.
- **Promosi tetap manual dan sengaja** (tanpa leader election). Prosedur di `docs/runbook-failover.md`: konfirmasi master lama mati → slave memasang replika sebagai `kit-master.db` → peran jadi master → `bumpDbEpoch` agar semua klien membuang snapshot lokal yang basi. Epoch mencegah split-brain di sisi klien: klien yang masih menunjuk master lama dengan epoch lama ditolak (`stale-epoch`).
- **Nomor nota tidak bentrok**: nomor nota sudah `TRX-<KodeRegister>-<YYYYMMDD>-<seq>` per register (`pos-sales-store.ts`); asalkan kode register unik per perangkat, tidak perlu rentang tambahan. Master lama yang kembali **tidak boleh** dinyalakan sebagai master (lihat runbook).
- **Slave tidak menjalankan Nest (B09)**; replika disimpan sebagai berkas di folder data slave dan baru dijalankan saat promosi.

**Fase.** (1) Endpoint snapshot + tes — **selesai**. (2) Unduh berkala di Tauri slave (Rust, verifikasi SHA-256, tulis atomik, simpan 2 generasi) + perintah promosi + UI. (3) Uji failover di PC nyata.

**Risiko terbuka (harus diputuskan sebelum fase 2 dirilis).**
1. **Outbox lintas epoch.** `bumpDbEpoch` membuat push klien dengan epoch lama ditolak `stale-epoch`; penjualan slave yang belum terkirim saat master mati bisa tertolak. Perlu jalur "promosi": master baru menerima outbox ber-epoch lama **sekali** secara idempoten (kunci `saleId`/`changeId`) dalam jendela pasca-promosi, tanpa membuka jalur replay umum.
2. **Snapshot berisi seluruh database** (termasuk hash PIN). Hanya perangkat terpasang yang sudah dipercaya yang boleh mengunduhnya; pertimbangkan opt-in per perangkat (mis. hanya slave bertanda "replika").
3. **Master lama kembali hidup** dengan DB lebih lama → harus ditolak/di-reset (runbook: hapus/arsipkan DB lama sebelum dinyalakan).

**Konsekuensi.** Kehilangan data maksimum = interval snapshot (default 30 menit) dikurangi yang tertutup outbox/pull; RTO beberapa menit tanpa internet.


---

## ADR-014 — Browser tanpa pairing: cukup login (tunnel semua peran)

**Supersedes.** Register/kode klaim browser (#68, #79) dan bagian "login & data lewat tunnel hanya owner/admin/manager" dari Addendum ADR-011 (#78). Batas sesi remote 7 hari/idle 12 jam di addendum yang sama juga dicabut (lihat Sesi).

**Konteks.** HP/laptop klien membuka `http://<ip-master>:8787/` di Wi-Fi atau alamat tunnel (`https://<toko>.lnkrs.cloud`). Kode klaim dari PC master + halaman pairing membuat klien berhenti di langkah awal, dan di Safari penanda perangkat hilang saat penyimpanan dibersihkan. Prinsip produk: andal dan mudah dipakai, tidak terlalu ketat; database ada di toko klien dan halaman login sudah cukup sebagai pagar.

**Keputusan.**
- Klien browser mengirim penanda tetap `x-device-token: browser` (bukan rahasia) plus `x-user-session` hasil login. Identitas perangkat diturunkan dari sesi.
- `POST /auth/verify` menerima `browserId` (UUID acak per profil browser) dan `deviceLabel`. Server membuat **satu perangkat browser per `browserId`** (peran slave, `clientKind: "browser"`, register `B<n>` bebas pertama). Login ulang memakai perangkat yang sama. Perangkat browser lama (hasil kode klaim) **diadopsi** bila `browserId` sama dengan id perangkat lamanya, jadi register dan shift terbuka tetap. Respons login memuat `device: { id, registerCode, clientKind }`.
- Panggilan data wajib sesi yang valid dan milik perangkat browser aktif; sesi milik perangkat EXE ditolak di jalur ini. Tanpa sesi: halaman login dan `/devices/me` boleh; pembacaan GET level kasir hanya dari **LAN**; selain itu `401 LOGIN_REQUIRED` (klien membersihkan sesi lokal dan membuka `/login`). Lewat tunnel, semua data wajib sesi (peran apa pun); token EXE tanpa sesi tetap `403`.
- Lewat tunnel **semua peran boleh login**. Tidak berubah: rute lokal/admin/darurat (`DENY_PREFIXES`, `POST /devices/pair`) tetap `403`; endpoint manager tetap `assertManagerUser`; rate limit kredensial per IP (`/auth/verify`, PIN) dan lockout per (login, IP) tetap.
- Kuota `MAX_PAIRED_DEVICES` hanya untuk slave EXE; perangkat browser tidak dihitung. Mencabut perangkat browser di PC master = paksa logout; login lagi membuat perangkat baru.
- **Sesi.** Sesi tunnel tersimpan tanpa umur maksimum dan tanpa idle timeout. Sesi hanya berakhir bila logout, perangkat dicabut di PC master, atau barisnya dihapus dari database.
- Dihapus: endpoint `/devices/browser-registers*`, `/devices/pair-browser`, `/devices/browser-session`, cookie perangkat browser, halaman `/pair-browser` (kini redirect ke `/login`), kartu kode klaim di Pengaturan → Peran LAN.

**Konsekuensi.** Siapa pun yang tahu alamat toko dan punya akun bisa masuk dari perangkat baru tanpa persetujuan master; pagar = login + rate limit + lockout, dan pemilik bisa mencabut perangkat kapan saja. Menghapus data situs di browser membuat perangkat `B<n>` baru pada login berikutnya (perangkat lama bisa dicabut). Data `_browser_registers` lama dibiarkan di database (tidak dipakai).

## ADR-015 — Pembalik dan revisi penerimaan barang (GRN)

**Status.** Accepted (bagian GRN; bagian kas keluar transfer ditambahkan oleh PR lain).

**Konteks.** Pembatalan GRN hanya membalik stok; jurnal Persediaan/Utang tidak dibalik bila tagihan tidak ditemukan, GRN dengan DP tidak bisa dibatalkan, tagihan dihapus, dan dokumen hasil pembalikan bisa dihapus (jejak jurnal putus). Klien juga harus membatalkan lalu mengetik ulang seluruh GRN hanya untuk memperbaiki satu angka.

**Keputusan.**

- **Pembalik, bukan hapus.** `reverseGoodsReceiptFully` (`gr-reversal.ts`) menjalankan langkah berurutan yang masing-masing idempoten (tag jurnal / `reversalOf` mutasi): jurnal Persediaan/Utang `[GRN-AP-REV n]` selalu bila `[GRN-AP n]` ada (cermin jurnal asal, termasuk PPN Masukan), `[GRN-NB-REV n]` + mutasi Kas & Bank balik, `[GRN-PAID-REV n]` + mutasi Kas & Bank balik untuk DP/bayar saat terima, tagihan AP menjadi `void` (tetap tercatat, tidak dihapus), stok + HPP rata-rata. Status GRN menjadi `reversed` (bukan `cancelled`) dengan `reversedAt/By/Reason`, dan tidak bisa dihapus. Bila proses berhenti di tengah, menjalankannya lagi melanjutkan tanpa dobel.
- **Pembayaran AP terpisah** (lewat Utang Usaha setelah penerimaan) tetap harus dibatalkan lebih dulu; DP yang dibayar saat terima ikut dibalik.
- **Mutasi stok pembalik** diberi `reversalOf` (id mutasi masuk yang dibalik) dan catatan "Pembalik GRN-xxx".
- **Revisi ("Ubah GRN")** untuk GRN `posted` tanpa retur dan tanpa pembayaran AP setelah penerimaan, oleh owner/admin/manager, alasan wajib: pembalik penuh revisi lama + posting isi baru sebagai revisi n+1. Dokumen tetap satu (id/nomor sama); `revision` naik dan `revisions[]` menyimpan ringkasan versi lama. Tag jurnal: revisi 1 memakai `[GRN-AP n]`, revisi k ≥ 2 memakai `[GRN-AP n#rk]` (juga `-REV`, `-NB`, `-PAID`); tagihan revisi k ≥ 2 bermemo "· revisi k"; mutasi masuk revisi k ≥ 2 bertanda `grRevision`. Vendor boleh diganti hanya bila belum ada DP/bayar.
- **DP pada revisi dibalik lalu diposting ulang** (pasangan `[GRN-PAID-REV]` / `[GRN-PAID …#rk]` di GL dan Kas & Bank) — netto nol di kas bila DP sama. Melewati kedua jurnal itu ditolak: tag revisi berikutnya tidak akan punya pasangan kas untuk dibalik bila GRN dibatalkan kemudian.
- **Ditolak: jurnal selisih saja.** Lebih kecil, tetapi lapisan FIFO per baris dan PPN per baris menjadi sulit benar.
- **Data lama.** Cek & Perbaiki (master, perlu konfirmasi PIN pemilik) memposting jurnal pembalik untuk GRN `cancelled` yang masih punya `[GRN-AP n]` tanpa `[GRN-AP-REV n]` (sisi uang saja; stok GRN itu sudah dibalik oleh alur lama) lalu menandainya `reversed`.
- **Form GRN.** Input "Nilai invoice" dihapus: total = nilai GRN dari baris (`resolveGrInvoiceAmount`). Pengguna memilih Cara bayar (Tempo / Lunas saat terima / Tanpa tagihan) dan mengisi DP; status turunan: DP 0 → `unpaid`, 0 < DP < total → `partial`, DP ≥ total → `paid`; sisa = total − DP (read-only); DP > total ditolak. "Dibayar dari" = Kas atau Bank (`paidFromKind`). GRN lama dengan `invoiceAmount` tetap dihormati.

**Konsekuensi.** Pembatalan/revisi tidak atomik antar penyimpanan klien (stok, GL, AP, Kas & Bank); keandalan datang dari langkah idempoten + guard di muka, bukan dari transaksi. Pindah ke penulisan server tetap menjadi jalan jangka panjang.

## ADR-016 — Kas keluar POS dengan tujuan setor/transfer ke rekening pemilik

**Status.** Accepted.

**Konteks.** Kasir menarik tunai dari laci, mencatat kas keluar, lalu pemilik mencatat kas masuk di Kas & Bank. Semua kas keluar POS dibukukan sebagai beban (Dr Beban lain-lain, Cr Kas), jadi setoran ke rekening pemilik membuat laba rugi salah dan kerja ganda.

**Keputusan.**

- `PosCashMovement` / `pos_cash_movements` punya `destination` opsional `{ kind: "bank", accountId, accountLabel }`. `kind` tetap `cash-out`: ekspektasi kas tutup shift, batas laci, dan ambang PIN supervisor memakai aturan kas keluar yang sama (tanpa aturan baru).
- Rekening tujuan hanya dari `cashOutTransferAccounts` (pengaturan POS, `PUT /pos/settings`, owner/admin di PC master). Server menolak 400 bila `accountId` tidak ada di daftar; label yang tersimpan diambil dari daftar pemilik, bukan dari kiriman kasir. Dedup per id tetap (id sama + tujuan berbeda → 409).
- Pembukuan (master): transfer laci → bank di Kas & Bank (`allowOverdraft`) dan jurnal `[POS-CASH-TRF id]` Dr Bank, Cr Kas — bukan beban. Kas & Bank dan GL dicek terpisah sehingga percobaan ulang hanya melengkapi yang kurang. Rekening tujuan hilang/ditutup → gagal dengan pesan jelas, tidak jatuh ke beban.
- Laporan: Z-report, riwayat shift, dan ringkasan server menampilkan "Transfer ke <rekening>" sebagai rincian dari total kas keluar.

**Data lama.** Tidak ada konversi otomatis (pasangan kas keluar lama dan kas masuk pemilik tidak bisa dipastikan). Setelah fitur aktif, pemilik berhenti mencatat kas masuk manual di Kas & Bank untuk setoran kasir; teks bantuan ada di dialog setoran Kas & Bank dan Pengaturan → Kebijakan & Keamanan Toko. Laporan "Kemungkinan dobel" (kas keluar beralasan setor vs kas masuk bank sama nominal pada hari yang sama) belum dibuat — lanjutan.

## ADR-013 — Master PC dan browser menulis transaksi POS langsung ke API

**Status.** Superseded untuk browser oleh ADR-017. Tetap berlaku untuk PC master.

> Entri ini dilengkapi belakangan: ADR-013 dirujuk dari kode (`lib/pos-master-sync.ts`, `scripts/pos-direct-write-self-check.ts`) tetapi belum pernah ditulis di berkas ini.

**Konteks.** Antrean kirim (outbox) di PC master dan browser membuat transaksi bisa "tersimpan" di perangkat tetapi belum ada di database master. Kasir melihat struk selesai sementara master belum menerimanya, dan nota yang tertahan sulit ditelusuri.

**Keputusan.**

- PC master dan klien browser menulis transaksi POS (nota, status, retur, kas, buka/tutup shift) **langsung ke API** (`commitPosAction`) dan baru menganggapnya selesai bila server menjawab OK (batas 10 dtk). Gagal = tidak ada yang tersimpan, keranjang tetap, tidak ada efek lokal.
- Server idempoten per id (nota, kas, retur, buka shift), sehingga mengulang setelah timeout aman.
- PC kasir slave (EXE) tetap memakai outbox (ADR-006/012).

**Konsekuensi.** Browser tidak bisa menjual saat master putus. Itu yang diubah ADR-017.

## ADR-017 — Klien jarak jauh: baca langsung dari master, transaksi write-ahead, cache hanya master item

**Status.** Accepted.

**Supersedes.** ADR-013 untuk klien browser (browser kini memakai jalur yang sama dengan PC kasir slave). **Mempersempit** ADR-006: slave tidak lagi menjadi read-replica seluruh toko; yang disalin hanya paket data kasir. **Mengubah** ADR-012: delta failover = outbox + jurnal "sent" 7 hari (bukan salinan data transaksi di slave). Keamanan remote ADR-011/ADR-014 **tidak berubah**.

**Konteks.** Pemilik menginginkan browser dan PC kasir slave membaca/menulis ke database master secara realtime. Cache lokal hanya boleh untuk (a) master item agar kasir tetap bisa jualan saat master putus, dan (b) antrean input yang belum sampai ke master, agar tidak hilang bila koneksi putus di tengah jalan. Sebelumnya semua halaman membaca salinan lokal yang diisi sekali per sesi, dan kegagalan unduh diam-diam jatuh ke salinan lama.

"Klien jarak jauh" = `isLanSlaveDevice()` (PC kasir slave dan browser). PC master tidak berubah.

**Keputusan.**

1. **Baca langsung.** Dasbor, laporan penjualan/analitik, riwayat shift, laporan valuasi, dan halaman back-office membaca dari master setiap kali dibuka (laporan lewat `GET /pos/sales` berhalaman dan `GET /pos/sales/report-breakdown`; dasbor lewat digest). Master tidak terjangkau → "Master tidak terhubung" + Coba lagi; tidak ada fallback ke salinan lama dan tombol "Lanjut dengan cache" dihapus. Hasil unduhan dipakai ulang hanya selama kursor master tidak berubah.
2. **Transaksi write-ahead.** Nota, status, retur, kas, buka/tutup shift ditulis dulu ke **jurnal antrean per item** di perangkat (satu kunci per item: `starter.pos.outbox.item.*`, `…dead.*`, `…sent.*`), dibaca ulang untuk verifikasi, lalu dikirim segera dengan batas tunggu 5 dtk. Hasil: terkirim, atau "antre" (aman di perangkat, dikirim otomatis dan berurutan). Penyimpanan penuh → transaksi ditolak dengan pesan jelas (bukan hilang diam-diam). Ditolak permanen oleh server (4xx) → error, keranjang tetap. Sesi login habis (`LOGIN_REQUIRED`) → antrean ditahan, perangkat tidak dicabut.
3. **Id idempoten dari klien.** `id` wajib pada `POST /pos/sales`, `/pos/shifts/open`, `/pos/shifts/:id/cash-movements`, `/pos/sales/:id/returns` (400 bila kosong). Format UUID (`sale-<uuid>`, `CASH-<uuid>`, `RET-<uuid>`, `SHF-<tanggal>-<register>-<uuid8>`).
4. **Efek nota di server.** Poin member dan voucher terbit diterapkan master dari payload nota klien jarak jauh, sekali per nota, dan dibalik saat void/refund/retur. Klien jarak jauh tidak lagi menulis koleksi member/promo setelah transaksi. Pemakaian kuota promo sudah dihitung master dari nota. PC master mengurus efek notanya lewat UI-nya sendiri (tidak dihitung dua kali).
5. **Yang boleh di-cache klien jarak jauh:** paket data kasir (`CASHIER_LIVE_COLLECTIONS`: master item, satuan, kategori, promo, voucher, member, pajak, mata uang, akun bayar, kebijakan POS, profil/branding) + konfigurasi shell (`roles`, `erp_modules`, `license_status`, `outlets`, `approvals`). Salinan lama koleksi lain dibersihkan saat boot (hanya bila tidak ada baris yang belum terkonfirmasi); nota/kas/shift lokal dipangkas ke working set register dan hanya yang sudah dikonfirmasi master.
6. **Input back-office yang belum terkonfirmasi.** Ledger sinkron koleksi menyimpan isi baris (bukan hanya id) dan menumpangkannya kembali setelah data diunduh ulang. Dokumen back-office tidak dibuat saat master putus (halaman diganti "Master tidak terhubung").
7. **Durabilitas browser.** `navigator.storage.persist()` diminta saat item pertama masuk antrean; banner menampilkan "N transaksi menunggu dikirim — jangan hapus data browser"; keluar akun dengan antrean tidak kosong diberi peringatan dan antrean tidak dihapus.

**Konsekuensi.**
- Browser dan PC kasir slave bisa menjual saat master putus; tidak ada transaksi yang hilang selama data situs/penyimpanan perangkat tidak dihapus.
- Beban baca ke master naik (halaman memuat dari master); dibatasi kursor perubahan dan agregasi di server.
- Jurnal dan saldo Kas & Bank masih diposting oleh UI PC master (bukan server) — di luar cakupan, dicatat sebagai lanjutan.
- Failover (ADR-012): kehilangan data maksimum = interval snapshot dikurangi yang tertutup outbox dan jurnal "sent" 7 hari di slave.

**Alternatif yang ditolak.** Tetap memakai salinan lokal dengan banner usang (bertentangan dengan keputusan "master = satu-satunya sumber"); outbox satu array (rawan saling menimpa antar tab, dan kuota penuh menelan nota); mengunduh katalog penuh di browser.
