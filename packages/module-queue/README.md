# @starter/module-queue — modul domain non-ERP (antrean)

Pembuktian **Fase I** roadmap (`docs/architecture.md` §15): kit ini bukan
khusus ERP. Modul antrean (untuk klinik, pelayanan publik, bengkel, dsb.)
dibangun **hanya** di atas API publik platform:

- entitas memperluas `BaseEntity` dari `@starter/contracts`,
- penyimpanan lewat `Repository` generik dari `ErpClient.collection()`
  (`@starter/client-sdk`) — Memory hari ini, Http/Local/Gas tanpa ubah modul,
- **nol perubahan** pada `packages/contracts`, `packages/core`, dan
  `packages/client-sdk` (dapat diverifikasi dari riwayat commit Fase I).

Isi: `QueueService` (ambil nomor per layanan/hari, panggil berikutnya per
loket, selesai, lewati, papan ringkasan) + tipe `QueueTicket`/`QueueCounter`.

Uji: `pnpm --filter @starter/module-queue test` — alur lengkap hijau di atas
MemoryAdapter. UI modul (halaman antrean per shell) adalah pekerjaan solusi
saat profil non-ERP dipilih klien; modul domain ini fondasi datanya.
