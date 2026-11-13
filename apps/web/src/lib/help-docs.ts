/**
 * Konten petunjuk pengguna (bahasa sederhana untuk non-teknis).
 * `moduleId` / `itemId` dipakai untuk menandai fitur yang sedang aktif di toko.
 */

import type { ErpModuleId } from "@/lib/erp-modules"

export type HelpDocSection = {
  id: string
  /** Modul ERP terkait; null = umum / lintas modul */
  moduleId: ErpModuleId | null
  /** Fitur spesifik; null = seluruh modul / topik umum */
  itemId?: string | null
  title: string
  summary: string
  steps: string[]
  tips?: string[]
}

export const HELP_ADMIN_CONTACT = {
  name: "Administrator sistem LUNAKERAS",
  email: "halo@lunakeras.com",
  website: "https://lunakeras.com",
  websiteLabel: "lunakeras.com",
  whatsapp: "+6281271310334",
  whatsappLink: "https://wa.me/6281271310334",
} as const

export const HELP_DOC_SECTIONS: HelpDocSection[] = [
  {
    id: "start-login",
    moduleId: null,
    title: "Mulai: login dan peran pengguna",
    summary:
      "Setiap karyawan masuk dengan username dan PIN/kata sandi yang dibuat pemilik di Pengaturan. Hak akses mengikuti peran (pemilik, kasir, gudang, dll.).",
    steps: [
      "Buka aplikasi di PC toko. Pastikan Anda memakai PC yang sudah dipasang LUNAKERAS ERP.",
      "Isi username dan PIN yang diberikan administrator toko, lalu masuk.",
      "Menu di sisi kiri hanya menampilkan fitur yang diizinkan untuk peran Anda.",
      "Selesai bekerja: gunakan menu keluar (logout) agar akun tidak dipakai orang lain.",
    ],
    tips: [
      "Jangan bagikan PIN ke orang lain. Minta admin mengganti PIN bila lupa.",
      "Kasir biasanya hanya melihat POS dan beberapa laporan; pemilik melihat hampir semua menu.",
    ],
  },
  {
    id: "start-online-access",
    moduleId: null,
    title: "Akses online: buka ERP toko dari HP di luar toko",
    summary:
      "PC master bisa membuka alamat toko (mis. toko1.lnkrs.cloud) lewat internet tanpa ubah router atau firewall. Hanya untuk pemilik/admin/manager.",
    steps: [
      "Di PC master: Pengaturan → Akses Online. Minta kode aktivasi sekali pakai ke vendor LUNAKERAS (berlaku 24 jam).",
      "Masukkan kode lalu tekan Aktifkan. Status berubah menjadi Online dalam sekitar setengah menit.",
      "Buat register browser di Pengaturan → Peran LAN, lalu pasangkan HP dengan kode klaim sekali pakai.",
      "Buka alamat toko di HP, login dengan akun owner/admin/manager.",
    ],
    tips: [
      "Pakai kata sandi yang kuat; alamat toko dapat dijangkau dari internet.",
      "Bila internet toko putus, kasir dan LAN tetap jalan; akses online tersambung lagi sendiri.",
      "Matikan sakelar Akses online bila tidak dipakai. Menu darurat dan factory reset tidak tersedia dari internet.",
    ],
  },
  {
    id: "start-master-slave",
    moduleId: null,
    title: "PC master dan PC kasir (LAN)",
    summary:
      "Satu PC master menyimpan data toko. PC kasir lain (slave) terhubung lewat jaringan lokal ke master — aplikasi tetap jalan tanpa internet.",
    steps: [
      "PC master: buka Pengaturan → Peran LAN. Biarkan IP master kosong (PC ini adalah pusat data).",
      "Catat kode pairing 8 digit dan alamat IP yang ditampilkan di PC master.",
      "PC kasir: Pengaturan → Peran LAN → pilih peran kasir/slave, isi IP master dan kode pairing.",
      "Login di kasir dengan akun yang sudah dibuat di master. Transaksi akan dikirim ke master saat jaringan LAN hidup.",
    ],
    tips: [
      "Stok yang berlaku selalu stok di PC master. Setelah jual, tunggu sinkron atau buka ulang POS.",
      "Bila kasir offline sementara, penjualan bisa mengantri dan terkirim saat LAN kembali.",
      "Pembaruan aplikasi: pasang di PC master terlebih dahulu, lalu di setiap PC kasir.",
    ],
  },
  {
    id: "settings-app-update",
    moduleId: null,
    title: "Pembaruan aplikasi",
    summary:
      "Pasang versi baru dari dalam aplikasi. Data toko di komputer tidak ikut terhapus. Selalu mulai dari PC master, baru PC kasir.",
    steps: [
      "Perbarui PC master lebih dulu. Jangan mulai dari PC kasir.",
      "Di PC yang akan diperbarui, tutup shift kasir dan pastikan tidak ada nota yang masih menunggu dikirim.",
      "Masuk sebagai pemilik atau admin. Bila ada pita pembaruan di atas, atau buka Pengaturan → Pembaruan aplikasi.",
      "Tekan Periksa pembaruan, baca catatan perubahan, lalu Pasang dan mulai ulang. Konfirmasi bila diminta.",
      "Tunggu aplikasi terbuka lagi. Setelah PC master selesai, ulangi langkah yang sama di setiap PC kasir.",
    ],
    tips: [
      "Database, backup, dan pairing di folder %APPDATA%\\LUNAKERAS ERP tetap ada setelah pembaruan.",
      "Bila shift masih terbuka atau ada nota menunggu, pemasangan ditahan dan alasannya ditampilkan.",
    ],
  },
  {
    id: "dashboard-overview",
    moduleId: "dashboard",
    itemId: "executive-overview",
    title: "Dasbor (Overview)",
    summary:
      "Ringkasan cepat kondisi toko: omzet, stok menipis, dan indikator penting hari ini.",
    steps: [
      "Buka menu Dasbor / Overview dari sidebar.",
      "Lihat angka ringkas (penjualan, peringatan stok, dll.) untuk memulai hari.",
      "Klik kartu atau tautan terkait bila ingin membuka modul detail (mis. stok menipis → Item Master).",
    ],
  },
  {
    id: "dashboard-analytics",
    moduleId: "dashboard",
    itemId: "analytics",
    title: "Analitik",
    summary: "Grafik dan ringkasan kinerja penjualan untuk melihat tren tanpa membuka laporan panjang.",
    steps: [
      "Buka Analitik dari sidebar.",
      "Pilih rentang tanggal bila tersedia.",
      "Gunakan grafik untuk membandingkan hari/minggu — cocok untuk rapat singkat pemilik.",
    ],
  },
  {
    id: "dashboard-notifications",
    moduleId: "dashboard",
    itemId: "notifications",
    title: "Notifikasi",
    summary: "Kotak masuk peringatan sistem di perangkat ini (bukan email online).",
    steps: [
      "Buka Notifikasi untuk melihat pesan sistem, impor selesai, atau peringatan.",
      "Tandai sudah dibaca setelah ditindaklanjuti agar daftar tetap rapi.",
    ],
  },
  {
    id: "messaging-inbox",
    moduleId: "messaging",
    itemId: "messages",
    title: "Pesan tim (Inbox)",
    summary:
      "Obrolan internal antar staf di jaringan toko. Tidak mengirim ke WhatsApp atau internet.",
    steps: [
      "Buka Inbox Messaging.",
      "Pilih percakapan atau mulai pesan ke rekan yang punya akun di sistem.",
      "Gunakan untuk koordinasi singkat (mis. minta buka shift, cek stok) tanpa meninggalkan aplikasi.",
    ],
  },
  {
    id: "sales-pos",
    moduleId: "sales",
    itemId: "pos",
    title: "Kasir (POS)",
    summary:
      "Layar penjualan harian: scan barcode, keranjang, bayar, cetak struk, dan kelola shift kasir.",
    steps: [
      "Buka POS. Mulai atau lanjutkan shift kasir bila diminta (isi modal kas awal).",
      "Scan barcode atau ketik nama/SKU di kolom cari, lalu tambahkan ke keranjang.",
      "Untuk barang multi-satuan (pcs/dus), pilih satuan yang benar sebelum masuk keranjang.",
      "Terapkan promo/voucher atau member bila ada, lalu pilih cara bayar (tunai/nontunai).",
      "Setelah bayar, struk dicetak sesuai pengaturan printer. Simpan uang di laci sesuai prosedur toko.",
      "Akhir shift: tutup shift, hitung kas fisik, dan catat selisih bila ada. Riwayat ada di Riwayat Shift.",
    ],
    tips: [
      "Stok minus atau barang tidak ditemukan: cek Item Master di master, atau minta bantuan supervisor.",
      "Retur/void mengikuti aturan toko — biasanya butuh PIN supervisor.",
    ],
  },
  {
    id: "sales-promotions",
    moduleId: "sales",
    itemId: "promotions",
    title: "Promosi & voucher",
    summary: "Atur diskon otomatis dan kode voucher yang bisa dipakai di kasir.",
    steps: [
      "Buka Promosi. Buat promo baru (diskon persen/nominal, syarat minimum, periode berlaku).",
      "Aktifkan promo agar berlaku di POS. Nonaktifkan bila periode habis.",
      "Untuk voucher: buat kode, bagikan ke pelanggan, kasir memasukkan kode saat bayar.",
    ],
  },
  {
    id: "sales-members",
    moduleId: "sales",
    itemId: "members",
    title: "Member loyalitas",
    summary: "Data member, tier, dan poin yang terhubung ke transaksi kasir.",
    steps: [
      "Buka Members. Tambah member (nama, nomor HP, dll.).",
      "Di POS, pilih/scan member sebelum bayar agar poin atau harga member diterapkan.",
      "Pantau poin dan tier sesuai kebijakan toko Anda.",
    ],
  },
  {
    id: "sales-customers",
    moduleId: "sales",
    itemId: "customers",
    title: "Pelanggan",
    summary: "Data induk pelanggan (nama, kontak, termin) untuk penjualan dan piutang.",
    steps: [
      "Buka Manajemen Pelanggan.",
      "Tambah atau sunting data kontak. Hindari duplikat nama/nomor yang sama.",
      "Pelanggan dipakai saat penjualan bertempo atau laporan pelanggan.",
    ],
  },
  {
    id: "sales-reports",
    moduleId: "sales",
    itemId: "sales-reports",
    title: "Laporan penjualan",
    summary: "Rekap omzet, item terlaris, dan ringkasan periode untuk pemilik/toko.",
    steps: [
      "Buka Laporan Penjualan.",
      "Pilih rentang tanggal (hari bisnis toko).",
      "Cetak atau ekspor bila tersedia untuk arsip/pembukuan.",
    ],
  },
  {
    id: "sales-shifts",
    moduleId: "sales",
    itemId: "shifts",
    title: "Riwayat shift kasir",
    summary:
      "Catatan buka/tutup shift, modal, setoran, dan selisih kas — termasuk dari beberapa PC kasir.",
    steps: [
      "Buka Riwayat Shift di menu Penjualan.",
      "Cari shift menurut tanggal atau nama kasir.",
      "Buka detail untuk melihat ringkasan penjualan dan selisih kas hitung vs sistem.",
    ],
  },
  {
    id: "sales-leads",
    moduleId: "sales",
    itemId: "leads",
    title: "Prospek (Lead & Pipeline)",
    summary: "Pelacakan calon pelanggan B2B/proyek (opsional). Tidak wajib untuk kasir ritel harian.",
    steps: [
      "Buka Lead & Pipeline.",
      "Tambah prospek, isi tahap (baru, ditindaklanjuti, menang/kalah).",
      "Ubah tahap seiring proses penjualan sebelum jadi pesanan.",
    ],
  },
  {
    id: "sales-quotations",
    moduleId: "sales",
    itemId: "quotations",
    title: "Penawaran penjualan",
    summary: "Buat dokumen penawaran harga ke pelanggan sebelum order.",
    steps: [
      "Buka Penawaran. Buat draf, isi pelanggan dan baris barang/harga.",
      "Kirim/cetak penawaran. Ubah status bila diterima atau ditolak.",
      "Bila diterima, lanjutkan ke pesanan penjualan (bila fitur aktif).",
    ],
  },
  {
    id: "sales-orders",
    moduleId: "sales",
    itemId: "sales-orders",
    title: "Pesanan penjualan",
    summary: "Pesanan terkonfirmasi dari pelanggan (bukan transaksi kasir walk-in).",
    steps: [
      "Buka Pesanan Penjualan. Buat dari penawaran atau manual.",
      "Pastikan qty dan harga benar, lalu konfirmasi.",
      "Lanjutkan ke pengiriman (Delivery Order) bila dipakai toko Anda.",
    ],
  },
  {
    id: "sales-delivery",
    moduleId: "sales",
    itemId: "delivery-orders",
    title: "Surat jalan (Delivery Order)",
    summary: "Dokumen pengiriman barang ke pelanggan dari pesanan penjualan.",
    steps: [
      "Buka Delivery Orders. Buat dari pesanan yang siap dikirim.",
      "Cetak surat jalan untuk kurir/gudang.",
      "Tandai selesai setelah barang sampai sesuai prosedur toko.",
    ],
  },
  {
    id: "inv-item-master",
    moduleId: "inventory",
    itemId: "item-master",
    title: "Master barang (SKU)",
    summary:
      "Daftar produk toko: nama, barcode, harga jual, stok, satuan, dan HPP (harga pokok).",
    steps: [
      "Buka Item Master. Tambah barang baru atau sunting yang sudah ada.",
      "Isi SKU unik, nama, kategori, satuan dasar, harga jual, dan barcode.",
      "Isi HPP bila diketahui (penting untuk nilai persediaan). Stok bisa diisi awal atau lewat penerimaan barang.",
      "Untuk multi-satuan (mis. dus = 40 pcs), isi konversi agar kasir bisa jual per dus maupun pcs.",
      "Impor massal: gunakan Impor CSV/XLSX, atau Impor dari aplikasi lama di Backup & pemulihan.",
    ],
    tips: [
      "Barcode bentrok antar SKU membuat scan kasir salah barang — cek sebelum go-live.",
      "Jangan mengandalkan Excel harga jual saja bila butuh HPP dan riwayat pembelian; gunakan pack migrasi.",
    ],
  },
  {
    id: "inv-price-labels",
    moduleId: "inventory",
    itemId: "price-labels",
    title: "Label harga rak",
    summary: "Cetak label harga untuk dipasang di gondola/rak.",
    steps: [
      "Buka Label Harga. Pilih barang yang ingin dicetak.",
      "Cetak lewat dialog printer (ukuran kertas sesuai template).",
      "Potong dan tempel di rak sesuai layout toko.",
    ],
  },
  {
    id: "inv-stock-views",
    moduleId: "inventory",
    itemId: "stock-views",
    title: "Kartu stok, batch & saldo",
    summary:
      "Lihat riwayat masuk-keluar per barang, sisa batch penerimaan, dan saldo.",
    steps: [
      "Buka Kartu Stok / Batch & Saldo.",
      "Filter per SKU atau cari nama barang.",
      "Gunakan tab batch untuk melihat sisa per penerimaan (berguna saat cek HPP/kadaluarsa).",
    ],
  },
  {
    id: "inv-stock-taking",
    moduleId: "inventory",
    itemId: "stock-taking",
    title: "Stok opname",
    summary: "Hitung fisik barang di rak, bandingkan dengan sistem, lalu sesuaikan selisih.",
    steps: [
      "Buka Stok Opname. Buat sesi hitung baru.",
      "Isi qty fisik hasil hitung. Sistem menampilkan selisih vs stok sistem.",
      "Setujui penyesuaian agar stok sistem mengikuti hasil opname (ikut prosedur otorisasi toko).",
    ],
    tips: ["Lakukan opname rutin (mingguan/bulanan) agar kasir tidak jual stok yang sudah kosong di rak."],
  },
  {
    id: "inv-valuation",
    moduleId: "inventory",
    itemId: "valuation",
    title: "Valuasi & laporan persediaan",
    summary: "Nilai stok (qty × HPP) dan laporan stok menipis untuk keputusan beli ulang.",
    steps: [
      "Buka Valuasi & Laporan.",
      "Periksa nilai persediaan dan daftar stok di bawah ambang.",
      "HPP diubah lewat Master Item (bukan bebas di layar valuasi) agar konsisten.",
    ],
  },
  {
    id: "proc-vendors",
    moduleId: "procurement",
    itemId: "vendors",
    title: "Pemasok",
    summary: "Data induk supplier: kontak, termin bayar, dan status.",
    steps: [
      "Buka Manajemen Pemasok. Tambah pemasok baru sebelum membuat PO.",
      "Isi nama, kontak, dan termin (COD / NET 30, dll.).",
      "Impor pemasok lewat Impor dari aplikasi lama (pack JSON) bila berkasnya tersedia.",
    ],
  },
  {
    id: "proc-po",
    moduleId: "procurement",
    itemId: "po",
    title: "Pesanan pembelian (PO)",
    summary: "Surat pesanan ke pemasok sebelum barang datang ke toko.",
    steps: [
      "Buka Purchase Orders. Buat PO baru, pilih pemasok, isi baris barang dan harga.",
      "Simpan dan kirim/tandai sesuai alur toko (draf → dikirim).",
      "Saat barang datang, lanjut ke Penerimaan Barang — jangan langsung ubah stok manual kecuali darurat.",
    ],
  },
  {
    id: "proc-gr",
    moduleId: "procurement",
    itemId: "goods-receipt",
    title: "Penerimaan barang (GR)",
    summary:
      "Catat barang yang benar-benar diterima. Ini yang menambah stok dan bisa memperbarui HPP.",
    steps: [
      "Buka Goods Receipt. Buat dari PO yang masih bisa diterima, atau penerimaan manual bila diizinkan.",
      "Isi qty diterima per baris, tautkan ke Item Master, isi harga modal bila perlu.",
      "Posting penerimaan: stok bertambah di sistem. Setelah itu cek kartu stok / kasir.",
    ],
    tips: ["Jangan posting dua kali untuk penerimaan yang sama — stok akan dobel."],
  },
  {
    id: "proc-pr",
    moduleId: "procurement",
    itemId: "pr",
    title: "Permintaan pembelian (PR)",
    summary: "Usulan belanja internal sebelum dibuat menjadi PO (opsional).",
    steps: [
      "Buka Purchase Requisitions. Buat permintaan dari gudang/toko.",
      "Ajukan untuk disetujui. Setelah disetujui, lanjut buat PO.",
    ],
  },
  {
    id: "proc-rfq",
    moduleId: "procurement",
    itemId: "rfq",
    title: "Permintaan penawaran (RFQ)",
    summary: "Undang pemasok memberi harga sebelum memilih pemenang dan membuat PO.",
    steps: [
      "Buka RFQ. Buat undangan, pilih pemasok, isi item yang diminta.",
      "Catat penawaran masuk, pilih pemenang, lalu buat PO.",
    ],
  },
  {
    id: "proc-reports",
    moduleId: "procurement",
    itemId: "purchase-reports",
    title: "Laporan pembelian",
    summary: "Rekap PO dan penerimaan untuk kontrol belanja.",
    steps: [
      "Buka Laporan Pembelian.",
      "Filter tanggal dan tinjau total belanja / status PO.",
      "Cetak bila perlu untuk arsip atau audit internal.",
    ],
  },
  {
    id: "fin-cash",
    moduleId: "finance",
    itemId: "cash-bank",
    title: "Kas & bank",
    summary: "Buku kas/rekening, mutasi, dan rekonsiliasi sederhana.",
    steps: [
      "Buka Kas & Bank. Pastikan rekening kas toko dan bank sudah terdaftar.",
      "Catat pemasukan/pengeluaran non-POS sesuai bukti.",
      "Samakan dengan fisik/rekening koran secara berkala.",
    ],
  },
  {
    id: "fin-ar",
    moduleId: "finance",
    itemId: "ar",
    title: "Piutang usaha (AR)",
    summary: "Tagihan ke pelanggan yang belum lunas.",
    steps: [
      "Buka Accounts Receivable.",
      "Pantau invoice jatuh tempo. Catat pembayaran saat pelanggan bayar.",
      "Hubungkan dengan data pelanggan agar laporan jelas.",
    ],
  },
  {
    id: "fin-ap",
    moduleId: "finance",
    itemId: "ap",
    title: "Utang usaha (AP)",
    summary: "Tagihan dari pemasok yang belum dibayar.",
    steps: [
      "Buka Accounts Payable.",
      "Setelah penerimaan bertempo, pantau utang dan jatuh tempo.",
      "Catat pembayaran ke pemasok agar sisa utang akurat.",
    ],
  },
  {
    id: "fin-gl",
    moduleId: "finance",
    itemId: "gl",
    title: "Buku besar (GL)",
    summary: "Akun dan jurnal akuntansi. Biasanya dikelola admin/keuangan, bukan kasir.",
    steps: [
      "Buka General Ledger untuk melihat bagan akun dan jurnal.",
      "Jangan mengubah jurnal sembarangan — minta panduan akuntan toko.",
      "Beberapa jurnal bisa terisi otomatis dari penjualan/penerimaan (tergantung pengaturan).",
    ],
  },
  {
    id: "fin-assets",
    moduleId: "finance",
    itemId: "fixed-assets",
    title: "Aset tetap",
    summary: "Daftar aset (peralatan, kendaraan) dan penyusutan.",
    steps: [
      "Buka Fixed Assets. Daftarkan aset baru dengan nilai perolehan dan tanggal.",
      "Ikuti jadwal penyusutan sesuai kebijakan akuntansi toko.",
    ],
  },
  {
    id: "fin-statements",
    moduleId: "finance",
    itemId: "statements",
    title: "Laporan keuangan",
    summary: "Laba rugi, neraca, dan arus kas ringkas dari data di sistem.",
    steps: [
      "Buka Financial Statements.",
      "Pilih periode. Gunakan untuk evaluasi pemilik bersama pembukuan.",
      "Pastikan transaksi kasir dan pembelian periode itu sudah masuk sebelum membaca laporan.",
    ],
  },
  {
    id: "settings-home",
    moduleId: "settings",
    itemId: "settings-home",
    title: "Pengaturan toko",
    summary:
      "Profil usaha, modul aktif, printer, LAN, lisensi, backup, pembaruan, dan preferensi aplikasi.",
    steps: [
      "Buka Pengaturan dari menu bawah/sidebar.",
      "Isi profil toko (nama outlet, alamat) agar tampil di struk/laporan.",
      "Aktifkan hanya modul yang dipakai (keuangan, messaging, dll.) agar menu tidak ramai.",
      "Atur printer struk, peran LAN, lisensi, dan pembaruan aplikasi di tab masing-masing.",
    ],
  },
  {
    id: "settings-users",
    moduleId: "settings",
    itemId: "user-management",
    title: "Pengguna & peran",
    summary: "Akun login staf dan hak akses menu. Berbeda dari data karyawan HR.",
    steps: [
      "Buka Pengaturan → tab Pengguna / Users & Roles.",
      "Buat akun baru, pilih peran (kasir, pemilik, …).",
      "Nonaktifkan akun karyawan yang sudah tidak bekerja.",
    ],
  },
  {
    id: "settings-backup",
    moduleId: null,
    title: "Backup & pemulihan database",
    summary:
      "Salinan file database toko di PC master. Sangat penting sebelum update atau migrasi.",
    steps: [
      "Di PC master buka Pengaturan → Backup & pemulihan.",
      "Tekan Backup sekarang. File tersimpan di folder backups (sering di drive instalasi aplikasi).",
      "Untuk memulihkan: pilih file backup, isi PIN pemilik, lalu Pulihkan.",
      "Impor database dari USB: tempel path file .db → Siapkan file → Pulihkan.",
      "Impor dari aplikasi lama: pilih Software Minimarket (.sql), iPOS5 (.i5bu), atau pack LUNAKERAS (.json). Pratinjau dulu, lalu terapkan dengan PIN pemilik. Riwayat nota masuk Laporan arsip, bukan ke kasir.",
    ],
    tips: [
      "Simpan salinan backup di flashdisk/drive lain secara berkala.",
      "Cloud Publish (bila ada) hanya snapshot omzet — bukan pengganti backup database.",
    ],
  },
  {
    id: "settings-print",
    moduleId: null,
    title: "Pencetakan struk",
    summary: "Atur printer kasir agar struk keluar stabil di Windows.",
    steps: [
      "Pengaturan → Pencetakan: pilih printer (mis. Epson), lebar kertas (58/80 mm).",
      "Matikan potong otomatis bila printer sering macet; potong manual sesuai kebiasaan.",
      "Gunakan Tes Cetak. Pastikan driver printer sudah terpasang di Windows.",
    ],
  },
  {
    id: "settings-license",
    moduleId: null,
    title: "Lisensi aplikasi",
    summary: "Aktivasi perangkat agar modul tidak terkunci baca-saja setelah masa uji.",
    steps: [
      "Pengaturan → Lisensi: salin ID perangkat (HWID).",
      "Kirim HWID ke administrator LUNAKERAS untuk mendapat kunci.",
      "Tempel kunci aktivasi. Tanpa lisensi aktif, setelah uji coba fitur bisa menjadi baca-saja.",
    ],
  },
  {
    id: "settings-system-check",
    moduleId: null,
    title: "Cek & perbaiki sistem",
    summary: "Diagnostik kesehatan database, jam, backup, dan antrean sinkron di PC master.",
    steps: [
      "Di Backup & pemulihan / Cek sistem: jalankan pemeriksaan.",
      "Ikuti saran perbaikan yang muncul (backup, restore, rekonsiliasi stok, dll.).",
      "Bila diminta teknisi: ekspor paket support (tanpa PIN/rahasia) dan kirim lewat kontak admin.",
    ],
  },
]
