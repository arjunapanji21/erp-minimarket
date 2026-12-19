# Panduan Operator — LUNAKERAS ERP Minimarket (PC master + PC kasir)

Panduan singkat untuk pemilik/admin toko agar sebagian besar masalah bisa dibereskan
**tanpa teknisi datang**. Semua langkah memakai menu di aplikasi kecuali bagian firewall.

## 1. Cek harian (1 menit)

1. Nyalakan **PC master dulu**, buka aplikasi, baru nyalakan PC kasir.
2. Di PC kasir, tidak ada pita merah di atas layar. Bila ada tulisan
   *"x transaksi menunggu dikirim"* — tidak apa-apa, transaksi aman di PC kasir dan
   terkirim otomatis saat PC master terjangkau lagi.
3. Bila muncul pita merah **"Jam komputer ini … lebih lambat/cepat dari PC master"**:
   samakan jam & tanggal Windows (klik kanan jam → *Adjust date/time* → *Sync now*).
4. Seminggu sekali buka **Pengaturan → Cek & Perbaiki Sistem** dan tekan **Mulai Cek & Perbaiki**.
5. Bila ada pita pembaruan: pasang dulu di **PC master**, baru di PC kasir (bagian 10).

## 1b. Apa yang otomatis dari PC master vs wajib set per PC kasir

Setelah pairing + login kasir, **tidak perlu** mengisi ulang di setiap PC kasir:

- Pajak (PPN), mata uang, nama/alamat toko (profil perusahaan)
- Metode bayar POS (akun Kas & Bank aktif dari master)
- Katalog, harga, promo, member, satuan/kategori, kebijakan keamanan POS, lisensi

**Tetap per perangkat** (sengaja tidak disalin):

- Printer / lebar kertas / footer cetak
- Tema & bahasa tampilan, logo kustom (opsional)
- Alamat IP / pairing LAN, autorun Windows
- Kode register (otomatis saat pairing; jangan diganti sembarangan)

Ubah pajak/mata uang/profil/akun bayar **hanya di PC master** — PC kasir menampilkan nilai ikut master (form Settings terkunci).

## 2. Cek & Perbaiki Sistem

Lokasi: **Pengaturan → Perangkat Ini → Cek & Perbaiki Sistem** (hanya pemilik/admin).
Bila aplikasi tidak bisa masuk / layar error: klik **"Cek & Perbaiki Sistem"** di layar
masuk atau di layar error (alamat darurat `/?cek-sistem=1`).

1. Isi **nama pengguna + PIN pemilik/admin**, tekan **Mulai Cek & Perbaiki**.
2. Aplikasi otomatis:
   - memeriksa layanan PC master (dijalankan ulang otomatis bila macet) / jaringan ke master;
   - **membuat backup dulu** (selalu, sebelum perbaikan apa pun);
   - memeriksa database, umur backup, ruang disk, jam komputer, stok vs kartu stok,
     shift yang lupa ditutup, kerapian data, antrean kirim, lisensi.
3. Hasil berwarna: **hijau** = beres, **kuning** = toko tetap jalan tetapi perlu dibereskan,
   **merah** = masalah serius.
4. Perbaikan yang **otomatis** (aman & bisa dibalik): jalankan ulang layanan, kirim ulang
   antrean, melengkapi kartu stok untuk selisih kecil (qty barang tidak diubah).
5. Perbaikan yang **minta PIN lagi**: pulihkan database dari backup, rekonsiliasi kartu stok
   besar (> 10 barang atau selisih > 50).
6. Shift yang lupa ditutup **tidak** ditutup otomatis (menyangkut uang kas) — tutup lewat POS
   oleh kasir/supervisor dengan hitung kas.
7. Semua perbaikan tercatat di **log audit** (tidak bisa dihapus).

## 3. Database rusak → pulihkan

Gejala: layar error, data tidak muncul, atau Cek & Perbaiki menampilkan *Database* merah.

1. Buka Cek & Perbaiki Sistem **di PC master** (dari layar masuk/error bila perlu).
2. Pada langkah *Database* tekan **Pulihkan dari backup sehat**, pilih backup (yang teratas =
   terbaru & sudah diverifikasi), isi ulang PIN, lalu tekan **Lanjutkan**.
3. Sebelum memulihkan, aplikasi menyimpan salinan database saat ini (`pre_restore_…`) —
   tidak ada data yang dibuang.
4. Setelah selesai, tutup lalu buka ulang aplikasi; jalankan Cek & Perbaiki sekali lagi.
5. Transaksi setelah jam backup yang masih tersimpan di PC kasir akan terkirim ulang
   otomatis. Transaksi yang hanya ada di PC master setelah jam backup perlu dicatat ulang.

## 4. Backup

- Otomatis: harian (simpan 7) + mingguan (simpan 4), sebelum update aplikasi, sebelum
  perbaikan, dan sebelum pemulihan. Setiap backup diverifikasi (dibuka & dicek) setelah dibuat.
- Lokasi: `%APPDATA%\LUNAKERAS ERP\backups` di PC master.
- **Salinan kedua (disarankan):** di Cek & Perbaiki Sistem isi *Folder backup tambahan*
  dengan drive lain atau flashdisk (mis. `D:\` atau `E:\`). Aplikasi menyalin backup harian
  ke `…\LUNAKERAS-ERP-backup`. Bila flashdisk dicabut, backup utama tetap jalan dan
  Cek & Perbaiki menampilkan kuning.

## 4b. Pulihkan dari backup offsite (S3)

Backup S3 terenkripsi (`.db.gz.enc`). Butuh **passphrase** yang sama dengan saat backup dibuat.

**Aplikasi berjalan (cara biasa):** Pengaturan → Backup & Pemulihan → kartu *Backup offsite (S3)*. Pada PC baru, isi dulu konfigurasi S3 dan passphrase lalu simpan. Klik *Tampilkan backup di S3* (PIN pemilik) → *Unduh & siapkan*. File diverifikasi (`integrity_check`) dan muncul di daftar backup; lanjutkan dengan *Pulihkan* + PIN pemilik seperti biasa.

**Aplikasi tidak bisa jalan (manual):**
1. Unduh objek `erp-minimarket/<toko>/backup_YYYYMMDD-HHmm.db.gz.enc` dari bucket (klien S3 mana pun).
2. Di folder `backends/api` (setelah `pnpm build`): `OFFSITE_BACKUP_PASSPHRASE='…' node scripts/offsite-decrypt.mts <file.enc> <hasil.db>`.
3. Skrip memverifikasi hasilnya. Tutup aplikasi, salin `hasil.db` ke `%APPDATA%\LUNAKERAS ERP\kit-master.db` (simpan dulu salinan file lama), lalu buka aplikasi.

Passphrase hilang = backup tidak bisa dibuka. Simpan salinannya terpisah dari PC toko.

## 5. PC kasir tidak terhubung ke PC master

Penjualan **tetap bisa** di PC kasir; semua tersimpan dan dikirim otomatis nanti.
Periksa berurutan:

1. PC master menyala dan aplikasi sudah dibuka.
2. Kabel LAN / Wi-Fi kedua PC.
3. IP PC master berubah: lihat IP di PC master (Pengaturan → Peran LAN atau hasil Cek &
   Perbaiki langkah *Layanan PC master*), isi ulang di PC kasir.
4. Windows Firewall memblokir port 8787 (ping tetap berhasil). Installer sudah menambah aturan
   otomatis dan aturan itu tidak lagi dihapus saat update/pindah folder. Di PC master, **Cek &
   Perbaiki** langkah *Akses LAN dari PC kasir* memeriksa jaringan Public dan aturan ini; tombol
   *Perbaiki akses LAN (izin Windows)* memperbaikinya setelah izin administrator disetujui. Cara
   manual (Command Prompt **Run as administrator**):

   ```bat
   netsh advfirewall firewall add rule name="LUNAKERAS ERP API (LAN 8787)" dir=in action=allow protocol=TCP localport=8787 profile=private,domain
   ```

   Pastikan jaringan Windows bertipe **Private** (bukan Public).

## 6. PC master mati saat transaksi

Tidak perlu panik: transaksi di PC kasir disimpan di antrean lokal dan dikirim ulang
otomatis. Pengiriman ulang **tidak membuat transaksi ganda** dan stok tidak terpotong dua kali.
Setelah PC master menyala, tunggu pita "menunggu dikirim" hilang di PC kasir.

## 7. Jam komputer salah

- Bila jam PC kasir lebih cepat > 10 menit, penjualan tetap diterima tetapi ditandai
  **"Jam kasir salah"** di Inbox Persetujuan untuk ditinjau.
- Bila jam PC master mundur, Cek & Perbaiki menampilkan peringatan; setelah jam benar,
  tekan **Jam sudah benar** pada langkah *Jam komputer*.

## 8. Paket support untuk teknisi

Bila masalah belum beres: Cek & Perbaiki Sistem → **Ekspor paket support**. File
`paket-support-….zip` tersimpan di folder **Downloads**. Kirim file itu ke teknisi
(WhatsApp/email). Isinya: versi, hasil cek, ringkasan backup, log yang sudah disamarkan.
**Tidak** berisi database, PIN, kunci lisensi, token, email, atau nomor telepon.

## 8b. Akses ERP lewat browser (opsional, server-only)

Untuk HP/laptop admin atau tim SO di **Wi-Fi toko yang sama**, UI ERP bisa dibuka tanpa
instal EXE — asalkan **PC master** menyala dan aplikasi desktop-nya berjalan.

1. Di PC master: **Pengaturan → Peran LAN** → pastikan peran **Master** → **Cek koneksi**.
2. Salin URL `http://<ip-master>:8787/` atau pindai QR di kartu *Buka ERP di browser*.
3. **Tanpa pairing:** buka URL di HP/laptop lalu **login** seperti biasa — tidak ada kode
   klaim. Saat login pertama server membuat perangkat browser (register `B1`, `B2`, …) yang
   tetap dipakai browser itu di login berikutnya. Izin mengikuti peran akun. Perangkat
   terlihat di **Pengaturan → Peran LAN → Perangkat terpasang**; **Cabut** = browser itu
   langsung logout. Lewat alamat tunnel semua peran (termasuk kasir) boleh login; sesi
   tersimpan sampai keluar sendiri atau dicabut.
4. Firewall tetap hanya TCP **8787** di profil **Private/Domain** — **jangan** port-forward
   ke internet / WAN.
5. Printer: pasang di **perangkat yang mencetak**. Cetak thermal senyap (ESC/POS) hanya di
   aplikasi desktop; di browser memakai dialog print OS atau unduhan `.prn`.
6. Data bisnis di browser ditulis **langsung ke PC master** (tidak ada antrean lokal).
   Jika master offline, browser menolak perubahan — bukan menyimpan “cache palsu”.
7. PC kasir yang perlu jual **offline** tetap memakai aplikasi slave terpasang (bukan
   mode browser ini).
8. **Kamera barcode (SO / POS) di HP:** browser biasanya hanya mengizinkan kamera di
   *secure context* (HTTPS atau `localhost`). URL `http://192.168.x.x:8787` sering
   memblokir `getUserMedia`. Jalur lapangan yang selalu jalan: fokuskan kotak barcode
   lalu pakai scanner Bluetooth/HID, atau ketik/tempel kode + numpad. Opsi kamera:
   sertifikat HTTPS internal di LAN, atau (hanya untuk toko terkontrol) Chrome
   `unsafely-treat-insecure-origin-as-secure` untuk origin master — bukan untuk
   internet publik.
9. **Stok opname multi-HP:** satu sesi sebaiknya diklaim satu perangkat. Jika HP lain
   membuka sesi yang sama, aplikasi menolak timpa senyap dan meminta ambil alih klaim
   secara eksplisit.

### Cutover dari slave EXE ke browser

Sebelum menonaktifkan PC kasir EXE dan mengandalkan browser:

1. Di **setiap** PC slave: **Pengaturan → Peran LAN** → pastikan *Kesiapan cutover browser*
   hijau (antrean 0) atau tekan **Sync sekarang** sampai antrean/gagal kosong.
2. Cek & Perbaiki Sistem di slave: tidak ada nota menunggu dikirim.
3. Baru kemudian pakai HP/laptop browser untuk pekerjaan admin/SO. Jangan matikan slave
   yang masih punya outbox outstanding.

## 9. Ganti PC / instal ulang (lisensi)

1. Instal aplikasi di PC baru, buka **Pengaturan → Lisensi**.
2. Tekan **Salin kode permintaan lisensi** dan kirim kode `REQ1.…` ke vendor.
3. Vendor membalas dengan kunci aktivasi `LIC1.…` → tempel di layar aktivasi.
4. Data dipulihkan dari backup (salin file backup ke PC baru, lalu Cek & Perbaiki → Pulihkan).

## 10. Pembaruan aplikasi

Pembaruan dipasang dari dalam aplikasi (bukan dengan menghapus folder data).

1. **PC master dulu**, baru setiap **PC kasir**. Jangan dibalik.
2. Tutup shift kasir. Kirim nota yang masih menunggu (pita antrean harus hilang).
3. Masuk sebagai pemilik atau admin. Buka **Pengaturan → Pembaruan aplikasi**
   (atau ikuti pita di atas layar).
4. Tekan **Periksa pembaruan**, baca catatan perubahan, lalu **Pasang dan mulai ulang**.
   Konfirmasi bila diminta. Aplikasi tertutup sebentar lalu terbuka lagi.
5. Setelah PC master selesai dan bisa dipakai, ulangi di PC kasir.
6. Data toko di `%APPDATA%\LUNAKERAS ERP` (database, backup, pairing) **tetap ada**.
   Bila shift masih terbuka atau ada nota menunggu, pemasangan ditahan dan alasannya
   tertulis di layar.
