# QA Akses Online (reverse tunnel) — #85

Checklist validasi sebelum dan selama pilot 1 toko. Kolom **Otomatis** = sudah dibuktikan oleh tes/skrip di repo
(tanpa PC Windows/VPS). **Manual** = wajib dikerjakan di PC Windows nyata / VPS dan hasilnya dilampirkan
sebagai komentar di issue #85. Jangan menandai lulus tanpa bukti.

Alat bantu: `pnpm qa:tunnel https://<toko>.lnkrs.cloud [--samples 30] [--bruteforce] [--json]`
(`scripts/tunnel-e2e-check.mjs`). `--bruteforce` mengunci IP pemanggil sementara → jalankan terakhir, bukan dari IP kasir/owner.

## 1. Sudah terbukti otomatis

| Hal | Bukti |
|---|---|
| Rute lokal/darurat/admin/migrasi/pairing master/factory reset → 403 dari listener remote; XFF palsu tidak berpengaruh | `backends/api/scripts/remote-ingress-test.mts` (73 cek), `tunnel-e2e-check.mjs` |
| Restore **non-darurat** (`POST /system/restore`) boleh lewat tunnel (butuh sesi + PIN owner); restore darurat tetap 403 | idem |
| Rate limit/lockout per IP asli (429), IP lain tidak ikut terkunci | `remote-hardening-test.mts` (49 cek), `remote-ingress-test.mts` |
| frps + plugin + frpc **asli**: login sah → request sampai ke ERP; token/HWID salah ditolak; toko1 tidak bisa membajak subdomain toko2; proxy tcp tidak membuka port; halaman offline; `disable` memutus akses dan `enable` memulihkan tanpa restart frps | `infra/tunnel/test/integration.mjs` (10 cek) |
| Kode aktivasi sekali pakai + TTL; registry hanya hash; rotate/reset-hwid; rate limit `/activate` | `infra/tunnel/test/tunnel-auth.test.mjs` (14 tes) |
| frpc.toml tanpa rahasia, sintaks lolos `frpc verify`; rahasia DPAPI; parser status frpc dari respons API asli; keputusan aktif per peran | `cargo test --lib tunnel` (+ `KIT_FRPC_BIN=… cargo test --lib generated_config`) |
| Installer memuat `frp\frpc.exe` bersih DLL, versi == pin, SHA256 arsip terverifikasi | `.github/workflows/build-windows.yml` |
| Panel/indikator UI: format kode, status, visibilitas hanya desktop master | `apps/web/scripts/tunnel-self-check.ts` |

## 2. Wajib manual (PC Windows nyata + VPS) — lampirkan hasil di #85

Prasyarat: `erp-tunnel` sudah di-deploy mengikuti `docs/runbook-tunnel.md` (jendela 23:00–05:00 WIB, setelah persetujuan),
kode aktivasi dari `add <toko>`, EXE rilis kandidat.

- [ ] **Instal bersih & upgrade dari v1.0.56** di Windows 10 dan 11 (installer per-user, tanpa admin), Defender aktif. Catat deteksi AV (nama + versi definisi). Upgrade saat frpc berjalan **tidak** gagal "file in use".
- [ ] **Aktivasi**: Pengaturan → Akses Online → kode → status **Online ≤ 30 dtk**. Jalankan `pnpm qa:tunnel https://<toko>.lnkrs.cloud` dari jaringan lain (HP tethering): semua ✔.
- [ ] **HP 4G**: buka alamat toko → login owner (tanpa kode klaim) →  dashboard → transaksi tulis (mis. input pengeluaran) → muncul di master. Ulangi dengan akun **kasir** (harus bisa login), tutup tab lalu buka lagi (tetap login, tanpa idle timeout), lalu **Cabut** perangkat itu di master → HP kembali ke halaman login.
- [ ] **Restore non-darurat via tunnel**: dari HP owner `POST /system/restore` dengan token sesi + PIN → berhasil pada backup uji; `/system/emergency/restore` dan `/system/factory-reset` tetap 403. (Rute baru di #75 review — belum ada tombol UI; uji via API/skrip.)
- [ ] **Reboot PC** → autostart tray → Online tanpa interaksi.
- [ ] **Putus internet 5 menit** → alamat toko menampilkan halaman offline → pulih otomatis; **LAN/POS tetap normal** selama putus (uji transaksi kasir slave).
- [ ] **Update app saat tunnel aktif** → sukses, tunnel kembali Online setelah restart.
- [ ] **Toggle off** → Offline ≤ 10 dtk dan domain menampilkan halaman offline; toggle on → Online lagi.
- [ ] **Revoke**: `disable <id>` di VPS → terputus (≈ ≤ 40 dtk, heartbeat 30 dtk); `enable`; `rotate <id>` → status **Akses ditolak** di app → aktivasi ulang dengan kode baru berhasil.
- [ ] **Kill paksa** `LUNAKERAS ERP.exe` (Task Manager) → `frpc.exe` ikut mati (Job Object); buka lagi → tepat satu `frpc.exe`.
- [ ] **XFF/hop**: pastikan IP klien asli yang dipakai rate limit adalah IP penelepon (cek log audit `auth.remote_login` / 429 per IP). Jika bukan, sesuaikan `KIT_REMOTE_XFF_HOPS` (default 2 = Traefik→frps) dan catat.
- [ ] **Isolasi (2 toko uji atau token uji)**: token toko1 tidak bisa mendaftarkan subdomain toko2 / proxy tcp (sudah otomatis; ulangi dengan frpc produksi bila ada dua klien).
- [ ] **Performa**: `pnpm qa:tunnel … --samples 50` → catat p50/p95 `/health`; ukur waktu buka dashboard dari 4G dan ukuran transfer hydrate (DevTools → Network, tercentang "Disable cache" sekali, lalu normal).
- [ ] **Project Dokploy lain tidak berubah**: bandingkan `docker ps` dan daftar router sebelum/sesudah (runbook §5).
- [ ] **VirusTotal/AV toko**: unggah hash `frpc.exe` 0.72.0 (`5197c1b6…` arsip; hash `frpc.exe` sendiri di artefak CI) dan uji di PC pilot dengan AV yang terpasang. Bila terdeteksi → eskalasi ke keputusan code signing / build dari source (issue #76).

## 3. Kriteria lulus pilot

Semua kotak §2 tercentang dan lampiran hasil ada di #85; acceptance criteria epic #75 terpenuhi; tidak ada insiden di LAN/POS selama pilot ±1 minggu.

## 4. Rollout & rollback

Urutan rollout dan rollback: epic #75 §11 dan `docs/runbook-tunnel.md` §9. Ringkas rollback:
toggle off di app → `disable <id>` → stop/hapus project `erp-tunnel`. App versi baru aman tanpa tunnel.
