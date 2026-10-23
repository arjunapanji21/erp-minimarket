# Checklist Duplikasi Klien

| | |
|---|---|
| **Status** | 🔒 Bagian dari kunci arsitektur v1.0 — 21 Oktober 2026 |
| **Acuan** | [`architecture.md`](./architecture.md) · [`decisions.md`](./decisions.md) |

Checklist ini adalah prosedur resmi mengubah kit menjadi deployment untuk satu klien.
Prinsip yang dijaga: **yang berubah hanyalah konfigurasi, modul domain, template, dan
pilihan backend — tidak ada perubahan arsitektur.** Jika suatu langkah menuntut perubahan
di luar itu, berhenti dan eskalasi sebagai keputusan (ADR baru), bukan tambal sulam.

---

## 1. Profil proyek (diisi bersama klien)

- [ ] Jenis solusi / profil: `erp` / `blank` / profil lain yang tersedia
- [ ] Mode deployment: `lan` (offline-first; peran master/slave di app lewat IP) / `standalone` / `cloud`
- [ ] Backend: `gas` (Sheets/Drive) / `nest-sqlite` / `nest-postgres`
- [ ] Shell yang dipakai: Tauri (master/slave) / Expo / web ERP / Next.js publik
- [ ] Kebutuhan khusus yang **di luar** titik ekstensi resmi → catat sebagai calon modul
      domain baru atau fitur platform generik (bukan edit khusus)

## 2. Konfigurasi klien

> Perkakas resmi (Fase H) — jalankan dari root kit dengan `./new` (alias ke
> `scripts/duplicate-client.ts`):
>
> 1. **Wizard terminal** (disarankan):  
>    `./new` atau `./new --target <folder-klien>`  
>    (tanpa `--target`: path & seluruh info klien ditanya di terminal).  
>    Skrip menulis `client.config.json` di folder produk.
> 2. **File config**: salin `client.config.example.json` → `client.config.json`, isi, lalu  
>    `./new --config client.config.json --target <folder-klien> [--git]`.
>
> Keduanya memvalidasi konfigurasi (whitelist template, modul ⊆ profil, larangan
> LAN+GAS), menyalin kit secara bersih, menerapkan identitas pada titik jangkar,
> dan menulis `DEPLOYMENT.md`. Config tidak valid atau jangkar hilang = skrip
> berhenti; itu eskalasi ADR, bukan tambal sulam.

- [ ] Identitas: nama usaha, logo, warna/tema, domain website
- [ ] Profil perusahaan (untuk header cetak & website)
- [ ] Template publik: **satu** `templateId` ditetapkan vendor (terkunci, ADR-007)
- [ ] Modul domain yang termasuk profil & diaktifkan (di luar profil = tidak ikut build)
- [ ] Adapter dikonfigurasi: `DATA_BACKEND`, `DEPLOYMENT_MODE`, alamat backend
- [ ] Seed data awal klien disiapkan (bukan data dummy kit)

## 3. Perangkat & jaringan (mode LAN/offline-first)

- [ ] PC master ditetapkan (selalu menyala, anti-sleep, jaringan privat/firewall lolos)
- [ ] Aplikasi terpasang di master; mode **master** diaktifkan (digembok oleh lisensi)
- [ ] Perangkat slave terpasang (Tauri/Expo), pairing ke master selesai, token tercatat
- [ ] Printer dipetakan per perangkat (kasir → thermal, gudang → dot matrix) + test print
- [ ] Uji offline total: internet mati, operasional LAN tetap berjalan; slave menulis
      antrean dan tersinkron saat master/internet kembali

## 4. Cloud & website publik (bila diaktifkan)

- [ ] Cloud relay disiapkan (GAS di-deploy / NestJS cloud) + rahasia HMAC terpasang
      di master dan di server — tidak ada rahasia di kode/browser
- [ ] Next.js ter-deploy; domain klien menunjuk dengan benar; template tampil sesuai
      `templateId` terkunci; template switcher demo **tidak** hadir di produksi
- [ ] Dashboard owner `/owner` aktif: login owner dibuat, `noindex` terpasang
- [ ] Publish uji dari ERP: katalog & profil tampil di website; label kesegaran data benar
- [ ] Lead uji dari formulir website turun menjadi Lead di CRM ERP

## 5. Lisensi

- [ ] Aplikasi master menampilkan HWID/Installation ID; file/QR permintaan aktivasi
      diterima tim Lunakeras
- [ ] Record klien & perangkat dibuat di License Center internal vendor
- [ ] Paket ditetapkan: edisi, fitur, masa berlaku, batas perangkat
- [ ] `license.key` diterbitkan, dikirim, dan berhasil diimpor di perangkat master
- [ ] Status lisensi di aplikasi: aktif; tanggal kedaluwarsa tercatat untuk pengingat
      perpanjangan di sisi vendor

## 6. Serah terima

- [ ] Backup awal terverifikasi (snapshot master terunggah / terjadwal) + uji restore
      singkat terdokumentasi untuk klien ini
- [ ] Akun pengguna & peran klien dibuat; kata sandi demo/default sudah diganti
- [ ] Data dummy kit tidak tersisa di deployment klien
- [ ] Panduan operasional diserahkan (menyalakan master, test print, kirim HWID saat
      ganti perangkat, kontak support)
- [ ] Deployment dicatat di registry vendor: solusi, versi kit, backend, mode, template,
      modul aktif, tanggal go-live, masa lisensi

## 7. Tanda bahaya (hentikan duplikasi bila ditemukan)

- Kebutuhan mengharuskan master diekspos ke internet / port-forwarding.
- Kebutuhan mengharuskan template diganti sendiri oleh owner dari dashboard.
- Kebutuhan mengharuskan CRM/operasional dikelola dari Next.js.
- Kebutuhan mengharuskan mengedit kontrak/sync/platform khusus untuk klien ini.
- Kunci privat lisensi atau kode vendor-internal diminta masuk ke deployment klien.

Setiap tanda bahaya diselesaikan lewat keputusan tertulis (ADR baru) sebelum dilanjutkan.
