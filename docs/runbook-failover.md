# Failover: PC master mati → angkat slave (draft, #116)

> Status: **fase 1 selesai** (master menyajikan snapshot). Langkah promosi otomatis di aplikasi (fase 2) belum ada; prosedur di bawah adalah target dan **belum diuji di PC nyata**.

## Prasyarat
- Sedikitnya satu PC slave dengan replika DB terbaru (fase 2) dan kode register unik per perangkat.
- Master lama **benar-benar mati/terputus** dari LAN sebelum promosi. Jangan promosi saat master hanya "lambat".

## Prosedur (target)
1. Konfirmasi master lama mati: cabut kabel LAN/matikan PC, atau pastikan `GET /health` tidak menjawab dari slave.
2. Di slave terpilih: Pengaturan → Failover → **Jadikan master** (verifikasi SHA-256 + `integrity_check` replika, simpan DB lama jika ada, pasang replika, jalankan sidecar, naikkan `db-epoch`).
3. Slave lain: arahkan ke IP master baru (Pengaturan → Perangkat). Klien dengan epoch lama otomatis membuang snapshot basi dan memuat ulang.
4. Periksa Cek & Perbaiki Sistem, buka shift, uji satu transaksi.
5. **Master lama jangan dinyalakan sebagai master.** Sebelum dipakai lagi: arsipkan `kit-master.db`-nya, lalu jadikan slave.

## Kehilangan data yang mungkin
Data antara snapshot terakhir dan master mati; sebagian tertutup oleh outbox slave. Lihat "Risiko terbuka" ADR-012.
