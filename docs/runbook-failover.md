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

## Batasan yang diketahui
- Promosi manual (tanpa promosi otomatis) agar tidak terjadi dua master akibat jaringan terputus sesaat.
- Master "basi" ditolak hanya oleh perangkat yang sudah pernah melihat epoch lebih baru; PC yang belum pernah terhubung ke master baru tidak tahu.
- Salinan diunduh sebagai aliran ke disk (tidak dimuat ke memori), tetapi ukuran/waktu untuk DB toko besar (puluhan ribu SKU) perlu diukur di fase 3.
