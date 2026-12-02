# Inventaris tabel untuk replika cloud (pilot)

Status: pilot, di belakang flag `KIT_REPLICA_LOG=true` (default **mati**). Rancangan: erp-lunakeras `docs/design-cloud-backup-token.md` §3–§5.
Kode: `backends/api/src/sync/replica-log.ts` (pencatat + umpan), `replica-mirror.ts` (penerapan acuan + ekspor `.db`), `replica-push.ts` (pengirim ke cloud), tes `scripts/replica-log-test.mts`, `scripts/replica-log-compat-test.mts`, `scripts/replica-push-test.mts`.

## Pengirim (PC master)
- Env: `KIT_REPLICA_LOG=true`, `KIT_REPLICA_PUSH_URL` (https), `KIT_REPLICA_PUSH_TOKEN` (`lkrp_…`), `KIT_REPLICA_PUSH_INTERVAL_MIN` (5–15, default 10, jitter ±2 menit). URL/token kosong = tidak mengirim.
- Alur: `GET state` (kursor penerima) → batch ≤ 1 MB dari log → `POST batches` → penerima commit lalu menjawab `ackSeq` → baru log master dipangkas sampai `ackSeq`.
- Gagal jaringan/5xx: coba lagi dengan backoff (1 menit, berlipat, maks 60 menit); `429` mengikuti `Retry-After`; token ditolak (`401`) = berhenti sampai token diganti dan app dimulai ulang.
- Log > 100 MB (keputusan pemilik): ditandai "perlu resinkron penuh" dan dicatat; delta tetap dikirim, tidak ada kirim ulang penuh otomatis. Epoch berubah, generasi beda di penerima, atau kursor terpangkas: ditandai dan pengiriman berhenti sampai operator menangani (`POST /system/replica-log/push/clear-resync`).
- Status pengirim ikut di `GET /system/replica-log/status` (`push`), disimpan di `replica-push-state.json` di folder backup.

## Tabel SQLite master

| Tabel | Ikut replika | Cara dicatat | Alasan |
|---|---|---|---|
| `entities` (semua koleksi, kecuali di bawah) | **Ya** | INSERT/UPDATE: dicatat `SqliteStore.putSync` (satu-satunya SQL penulis baris entitas, dijaga tes). DELETE: trigger | Data bisnis inti, termasuk koleksi `_` |
| `entities` koleksi `_user_sessions` | Tidak | Dikecualikan di trigger & `putSync` | Token sesi; setelah pemulihan semua login ulang. Sering berubah (beban tanpa manfaat) |
| `legacy_archive_docs` | **Ya** | Trigger I/U/D | Arsip sistem lama (SQL mentah impor) |
| `legacy_archive_lines` | **Ya** | Trigger I/U/D, kunci = `rowid` | Tanpa PK; `rowid` dipertahankan saat ekspor |
| `legacy_import_runs` | **Ya** | Trigger I/U/D | Riwayat impor (cegah impor ganda) |
| `legacy_archive_stage_lines` | Tidak | — | Tabel kerja impor; hasil akhirnya ada di `legacy_archive_lines`; impor bisa diulang dari berkas |
| `sync_log` | Tidak | — | Status sinkron slave; dipangkas; ekspor = kosong (slave hydrate ulang karena epoch naik) |
| `devices` | Tidak | — | Token perangkat slave; setelah pemulihan slave dipasangkan ulang |
| `store_meta` (`db_epoch`, `epoch_grace`) | Tidak (sebagai baris) | `epoch` dikirim di setiap batch | Status; ekspor menulis `db_epoch` = epoch master + 10, tanpa `epoch_grace` |
| `replica_log`, `replica_state` | Tidak | — | Pencatat itu sendiri |
| `sqlite_sequence`, tabel `TEMP` impor | Tidak | — | Internal SQLite / sementara |

## Koleksi berawalan `_` di `entities` (semua ikut, kecuali sesi)

| Koleksi | Ikut | Catatan |
|---|---|---|
| `_stock_ledger` | Ya | Buku besar stok, wajib untuk pemulihan; ditulis `db.put()` tanpa `sync_log` (tidak ada di `sync/pull` lama) |
| `_migrations` | Ya | Tanpa ini migrasi data berjalan ulang setelah pemulihan |
| `_license_enforcement` | Ya | Status trial/lisensi |
| `_device_meta`, `_browser_registers` | Ya | Kecil, jarang berubah; berguna untuk audit kode register. Baris perangkat (`devices`) tetap tidak ikut |
| `__public` | Ya | Konten situs publik |
| `_user_sessions` | **Tidak** | Lihat atas |

## Hash PIN/kata sandi
Keputusan pemilik: **ikut direplikasi** (`auth_accounts`, `pos_users`, `users`: `salt, hash, pinSalt, pinHash, password, passwordHash, pin`) agar master hasil pemulihan bisa langsung login.
- Umpan `/system/replica-log/*` **bukan API publik**: hanya dari PC master sendiri (loopback), sesi owner/superadmin/admin (bukan manager/kasir), dan diblokir dari tunnel (`DENY_PREFIXES`).
- Sisi cloud wajib: field di atas hanya terbaca peran admin; view baca biasa membuangnya.
- `sync/pull` lama tetap membuang field ini untuk slave (dites).

## Kelengkapan & batas
- Grup: semua baris satu transaksi SQLite berbagi `txn` (dinaikkan di `BEGIN`). `put()`/`exec()` tunggal dibungkus transaksi sendiri saat flag aktif (fsync sama dengan autocommit). Batch ≤ 1 MB selalu berakhir di batas transaksi; hanya satu transaksi > 1 MB yang dipecah (`partial`) dan ditahan di staging penerima sampai utuh.
- Isi baris disalin ke log saat tulis (bukan dibaca ulang saat kirim), sehingga batch untuk kursor yang sama selalu identik (idempoten).
- Backfill: saat pertama aktif atau epoch berubah (pulihkan/promosi/reset pabrik), log diisi referensi `S` per baris (dibaca saat kirim). Selama backfill berjalan replika ditandai belum lengkap; ekspor ditolak.
- Penulis lain di luar `SqliteStore` (koneksi lain) yang menyisipkan/mengubah `entities` **tidak** tercatat; tes penjaga gagal bila SQL semacam itu muncul di `src/`.
- `VACUUM` biasa (tidak dipakai app; hanya `VACUUM INTO`) bisa mengubah `rowid` `legacy_archive_lines` → wajib resnapshot.

## Beban di jalur kasir (diukur, bukan PC kasir)
`node scripts/replica-log-bench.mts 500` di Mac M-series, SQLite WAL + `synchronous=FULL`, 1 penjualan = 1 transaksi (penjualan ~3 KB, 3 baris stok ~1,5 KB, 3 `_stock_ledger`): **+0,15 ms per penjualan** (0,77 → 0,92 ms), log ±10 KB per penjualan sebelum dipangkas oleh ack.
Catatan: trigger INSERT/UPDATE pada `entities` (bahkan `WHEN 0`) terukur +1,2 ms per penjualan karena 13 indeks ekspresi JSON; karena itu baris entitas dicatat oleh store, bukan trigger. **Belum diukur di PC master kelas rendah/HDD** — jalankan skrip bench di sana sebelum rilis.

## Catatan cabang
Perubahan offsite "tanpa passphrase" (pekerjaan sebelumnya pada `system/offsite-*`, tes `offsite-*-test`, `offsite-backup-settings.tsx`, `runbook-operator.md`) **tidak** termasuk cabang ini. Perubahan itu disimpan terpisah sebagai patch `offsite-no-passphrase.patch` (di luar repo), bukan di cabang ini.
