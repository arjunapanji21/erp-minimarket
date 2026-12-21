# Failover: PC master mati → angkat slave (#116)

> Status: **fase 2 selesai di kode** (unduh replika, promosi, jendela grace, penolakan master basi). **Belum diuji di PC nyata** (fase 3): jangan andalkan prosedur ini di toko sebelum latihan failover di PC uji lulus.

## Prasyarat (sekali, di master)
1. Pengaturan → Peran LAN → daftar perangkat → pada PC slave pilihan klik **Jadikan replika**. Hanya perangkat bertanda ini yang boleh mengambil salinan seluruh database (master menolak lainnya dengan 403, dan tunnel selalu 403).
2. Pastikan slave itu memunculkan kartu "Salinan database master untuk failover" dan **Sinkron salinan sekarang** berhasil. Salinan diperbarui otomatis ±20 menit; dua generasi terakhir disimpan di `%APPDATA%\LUNAKERAS ERP\replica\`.
3. Kegagalan unduh tidak pernah mengganggu kasir; hanya pesan di kartu itu.

## Prosedur failover
1. Konfirmasi master lama **benar-benar mati/terputus** (cabut LAN atau matikan PC). Jangan promosi saat master hanya lambat.
2. Di slave replika: Pengaturan → Peran LAN → **Jadikan PC ini master…** → ketik `FAILOVER` → Promosikan.
   - Sidecar memverifikasi SHA-256, membuka gzip, `integrity_check`, memindahkan DB lama (bila ada) menjadi `*.pre-promote-<waktu>` (tidak dihapus), memasang salinan, menaikkan epoch, dan membuka jendela grace 72 jam untuk epoch lama.
   - Bila promosi gagal, sidecar berhenti (tidak membuat database kosong) dan mengulang tiap boot sampai berhasil atau penanda dihapus.
3. Slave lain: arahkan ke IP master baru (Pengaturan → Peran LAN) dan pasangkan ulang dengan kode pairing master baru. Antrean transaksi/perubahan yang dibuat sebelum failover tetap diterima **sekali** selama jendela grace (idempoten per `changeId`/id nota).
4. Periksa Cek & Perbaiki Sistem, buka shift, uji satu transaksi.
5. **Master lama jangan dinyalakan sebagai master.** Bila menyala kembali, perangkat yang sudah melihat epoch baru menolaknya (`master-behind`). Arsipkan `kit-master.db`-nya lalu jadikan slave.

## Kehilangan data yang mungkin
Transaksi antara salinan terakhir dan matinya master yang tidak sempat sampai ke slave mana pun. Lihat "Risiko terbuka" ADR-012.

### Pemulihan delta setelah ADR-017
PC kasir slave dan browser tidak lagi menyimpan salinan data transaksi toko, jadi delta setelah salinan database terakhir dipulihkan dari **jurnal antrean perangkat** (lihat ADR-017):
- Transaksi yang belum sampai ke master tetap di jurnal `starter.pos.outbox.item.*` dan dikirim otomatis ke master baru (idempoten per id).
- Transaksi yang sudah diterima master lama tetapi belum ikut salinan database disimpan 7 hari di jurnal `starter.pos.outbox.sent.*`. Kirim ulang dengan tombol di bawah. Aman karena master idempoten per id (yang sudah ada diabaikan).
- Jangan menghapus data situs di browser/PC kasir sebelum antrean kosong.

### Tombol "Kirim ulang transaksi yang belum ada di master"
Dipakai **setelah promosi selesai** (langkah 2–4 prosedur di atas) dan slave/browser sudah terhubung ke master baru. Hanya ada di PC kasir slave dan browser, tidak di PC master.
1. Pengaturan → Peran LAN → tepat di bawah tombol "Perbarui data item & kirim antrean" → klik **Kirim ulang transaksi yang belum ada di master**.
2. Perangkat bertanya ke master (`POST /pos/records/missing`, hanya baca) id mana dari jurnal sent 7 hari terakhir yang belum ada. Hasilnya tampil: "Diperiksa N transaksi: M belum ada di master (…)". Belum ada yang diubah pada tahap ini. Master tidak terjangkau → muncul pesan, jurnal tidak disentuh.
3. Bila M > 0, klik **Kirim M transaksi sekarang**. Item dikembalikan ke antrean aktif (jurnal sent baru dilepas setelah entri antrean tersimpan) dan dikirim lewat jalur antrean biasa. Hasil: berapa yang diterima, masih antre, atau ditolak master (yang ditolak masuk antrean "ditolak", tidak dibuang).
4. Ulangi di **setiap** PC kasir slave dan browser yang aktif sebelum master mati; tiap perangkat hanya memiliki jurnalnya sendiri.
- Cakupan: nota, retur, kas masuk/keluar, buka shift; perubahan status nota dikirim ulang bila nota di master tidak ada atau masih "completed"; tutup shift bila shift tidak ada atau masih "open". Item sent lebih tua dari 7 hari tidak diperiksa (sudah dibuang oleh retensi).
- Transaksi hanya di master lama (belum sempat sampai ke perangkat mana pun) tetap tidak bisa dipulihkan: itu kehilangan data maksimum yang tercatat di ADR-012/ADR-017.

## Batasan yang diketahui
- Promosi manual (tanpa promosi otomatis) agar tidak terjadi dua master akibat jaringan terputus sesaat.
- Master "basi" ditolak hanya oleh perangkat yang sudah pernah melihat epoch lebih baru; PC yang belum pernah terhubung ke master baru tidak tahu.
- Salinan diunduh sebagai aliran ke disk (tidak dimuat ke memori), tetapi ukuran/waktu untuk DB toko besar (puluhan ribu SKU) perlu diukur di fase 3.
