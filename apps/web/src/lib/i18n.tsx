"use client"

/**
 * i18n UI ringan (tanpa dependensi eksternal): bahasa antarmuka "id"
 * (bawaan, untuk pengguna Indonesia) atau "en". Pilihan disimpan per
 * perangkat di localStorage dan disiarkan lewat event agar semua
 * komponen yang memakai useLanguage() langsung memperbarui tampilannya.
 *
 * Cakupan v1: kerangka aplikasi (sidebar/header), Dashboard, POS, dan
 * modul ritel pilot minimarket (Sales & CRM, Inventory, Procurement,
 * Settings). Halaman di luar cakupan memakai fallback bahasa Inggris
 * sampai diterjemahkan pada iterasi berikutnya.
 */
import * as React from "react"

export type UiLanguage = "id" | "en"

export const UI_LANGUAGE_KEY = "starter.ui-language"
export const UI_LANGUAGE_EVENT = "starter:ui-language-changed"

export function loadUiLanguage(): UiLanguage {
  try {
    return localStorage.getItem(UI_LANGUAGE_KEY) === "en" ? "en" : "id"
  } catch {
    return "id"
  }
}

export function saveUiLanguage(language: UiLanguage): void {
  try {
    localStorage.setItem(UI_LANGUAGE_KEY, language)
    window.dispatchEvent(new Event(UI_LANGUAGE_EVENT))
  } catch {
    // storage unavailable
  }
}

const NAV_MODULE_LABELS: Record<string, { id: string; en: string }> = {
  dashboard: { id: "Dasbor", en: "Dashboard" },
  messaging: { id: "Pesan", en: "Messaging" },
  finance: { id: "Keuangan & Akuntansi", en: "Finance & Accounting" },
  procurement: { id: "Pengadaan & Pembelian", en: "Procurement & Purchasing" },
  inventory: { id: "Persediaan & Gudang", en: "Inventory & Warehouse" },
  sales: { id: "Penjualan & CRM", en: "Sales & CRM" },
  manufacturing: { id: "Manufaktur & Produksi", en: "Manufacturing & Production" },
  projects: { id: "Manajemen Proyek", en: "Project Management" },
  hr: { id: "SDM & Penggajian", en: "Human Resources & Payroll" },
  settings: { id: "Pengaturan", en: "Settings" },
}

const NAV_ITEM_TITLES: Record<string, { id: string; en: string }> = {
  "executive-overview": { id: "Ringkasan", en: "Overview" },
  analytics: { id: "Analitik", en: "Analytics" },
  notifications: { id: "Notifikasi", en: "Notifications" },
  messages: { id: "Kotak masuk", en: "Inbox" },
  "cash-bank": { id: "Kas & Bank", en: "Cash & Bank" },
  ar: { id: "Piutang Usaha", en: "Accounts Receivable" },
  ap: { id: "Utang Usaha", en: "Accounts Payable" },
  gl: { id: "Buku Besar", en: "General Ledger" },
  "fixed-assets": { id: "Aset Tetap", en: "Fixed Assets" },
  statements: { id: "Laporan Keuangan", en: "Financial Statements" },
  pr: { id: "Permintaan Pembelian", en: "Purchase Requisitions" },
  rfq: { id: "Permintaan Penawaran", en: "Request for Quotation" },
  po: { id: "Pesanan Pembelian", en: "Purchase Orders" },
  "goods-receipt": { id: "Penerimaan Barang", en: "Goods Receipt" },
  vendors: { id: "Manajemen Vendor", en: "Vendor Management" },
  "purchase-reports": { id: "Laporan Pembelian", en: "Purchase Report" },
  "item-master": { id: "Master Item (SKU)", en: "Item Master (SKU)" },
  "price-labels": { id: "Cetak Label Harga", en: "Price Labels" },
  "stock-views": { id: "Kartu Stok, Batch & Saldo", en: "Stock Card, Batch & Balance" },
  "stock-movements": { id: "Pergerakan & Transfer Stok", en: "Movement & Transfers" },
  "stock-taking": { id: "Stok Opname", en: "Stock Taking" },
  valuation: { id: "Valuasi & Laporan", en: "Valuations & Reports" },
  pos: { id: "Kasir (POS)", en: "Point of Sale" },
  promotions: { id: "Promosi", en: "Promotions" },
  members: { id: "Member", en: "Members" },
  leads: { id: "Prospek & Pipeline", en: "Lead & Pipeline" },
  quotations: { id: "Penawaran Penjualan", en: "Sales Quotations" },
  "sales-orders": { id: "Pesanan Penjualan", en: "Sales Orders" },
  "delivery-orders": { id: "Pengiriman (Surat Jalan)", en: "Delivery Orders" },
  customers: { id: "Manajemen Pelanggan", en: "Customer Management" },
  "sales-reports": { id: "Laporan Penjualan", en: "Sales Report" },
  "legacy-archive": { id: "Laporan arsip aplikasi lama", en: "Legacy archive report" },
  bom: { id: "Bill of Materials", en: "Bill of Materials" },
  "work-orders": { id: "Produksi", en: "Productions" },
  "material-issuance": { id: "Pengeluaran Material", en: "Material Issuance" },
  "output-qc": { id: "Pemeriksaan Kualitas", en: "Quality Checks" },
  "project-master": { id: "Daftar Proyek", en: "Project Master List" },
  scheduling: { id: "Penjadwalan & Tugas", en: "Scheduling & Tasks" },
  timesheets: { id: "Lembar Waktu", en: "Timesheets" },
  budgeting: { id: "Anggaran & Biaya", en: "Budgeting & Expense" },
  files: { id: "Berkas & Dokumen", en: "Files & Documents" },
  employees: { id: "Direktori Karyawan", en: "Employee Directory" },
  attendance: { id: "Kehadiran & Cuti", en: "Attendance & Leaves" },
  payroll: { id: "Penggajian", en: "Payroll" },
  performance: { id: "Kinerja (KPI)", en: "Performance (KPI)" },
  "settings-home": { id: "Pengaturan", en: "Settings" },
}

export function navModuleLabel(moduleId: string, fallback: string, lang: UiLanguage): string {
  const entry = NAV_MODULE_LABELS[moduleId]
  return entry ? entry[lang] : fallback
}

export function navItemTitle(itemId: string, fallback: string, lang: UiLanguage): string {
  const entry = NAV_ITEM_TITLES[itemId]
  return entry ? entry[lang] : fallback
}

/** Terjemahkan label bebas yang dikenal (breadcrumb, judul tab Pengaturan). */
export function translateKnownLabel(label: string, lang: UiLanguage): string {
  if (label === "Home") return lang === "id" ? "Beranda" : "Home"
  if (label === "Page") return lang === "id" ? "Halaman" : "Page"
  // Alias lama (sebelum rebrand inventaris → persediaan).
  if (label === "Inventaris & Gudang" || label === "Inventaris") {
    return lang === "id" ? "Persediaan & Gudang" : "Inventory & Warehouse"
  }
  for (const entry of Object.values(NAV_MODULE_LABELS)) {
    if (entry.en === label || entry.id === label) return entry[lang]
  }
  for (const entry of Object.values(NAV_ITEM_TITLES)) {
    if (entry.en === label) return entry[lang]
  }
  const settingsKey = Object.keys(ID).find(
    (key) => key.startsWith("settings.tab.") && UI_STRINGS.en[key] === label,
  )
  if (settingsKey) return UI_STRINGS[lang][settingsKey] ?? label
  const shellMap: Record<string, string> = {
    Approval: "shell.approval",
    Settings: "shell.settings",
    "Get Help": "shell.getHelp",
    "User guide": "shell.getHelp",
    Search: "shell.search",
  }
  const shellKey = shellMap[label]
  if (shellKey) return UI_STRINGS[lang][shellKey] ?? label
  return label
}

type StringTable = Record<string, string>

const ID: StringTable = {
  // Umum
  "common.save": "Simpan",
  "common.cancel": "Batal",
  "common.delete": "Hapus",
  "common.edit": "Edit",
  "common.add": "Tambah",
  "common.create": "Buat",
  "common.search": "Cari",
  "common.actions": "Aksi",
  "common.status": "Status",
  "common.name": "Nama",
  "common.date": "Tanggal",
  "common.total": "Total",
  "common.notes": "Catatan",
  "common.active": "Aktif",
  "common.inactive": "Nonaktif",
  "common.all": "Semua",
  "common.back": "Kembali",
  "common.close": "Tutup",
  "common.apply": "Terapkan",
  "common.export": "Ekspor",
  "common.import": "Impor",
  "common.print": "Cetak",
  "common.quantity": "Jumlah",
  "common.price": "Harga",
  "common.category": "Kategori",
  "common.description": "Keterangan",
  "common.noData": "Belum ada data.",
  // Kerangka aplikasi
  "shell.settings": "Pengaturan",
  "shell.getHelp": "Petunjuk",
  "shell.search": "Cari",
  "shell.approval": "Persetujuan",
  "shell.profileAccount": "Profil & Akun",
  "shell.billing": "Lisensi",
  "shell.notifications": "Notifikasi",
  "shell.logout": "Keluar",
  "shell.toggleDark": "Mode gelap",
  "shell.home": "Beranda",
  "shell.language": "Bahasa Antarmuka",
  "shell.languageHint": "Bahasa tampilan aplikasi pada perangkat ini.",
  // Pengaturan (grup & tab)
  "settings.personal": "Pribadi",
  "settings.company": "Perusahaan",
  "settings.systemAccess": "Sistem & Akses",
  "settings.thisDevice": "Perangkat Ini",
  "settings.tab.profile": "Profil & Akun",
  "settings.tab.notifications": "Notifikasi",
  "settings.tab.appearance": "Tampilan",
  "settings.tab.company": "Profil",
  "settings.tab.outlets": "Outlet",
  "settings.tab.billing": "Tagihan & Lisensi",
  "settings.tab.license": "Lisensi",
  "settings.tab.tax-currency": "Pajak & Mata Uang",
  "settings.tab.units": "Satuan",
  "settings.tab.catalog": "Grup & Kategori",
  "settings.tab.modules": "Modul",
  "settings.tab.attendance-location": "Lokasi Absensi",
  "settings.tab.users": "Pengguna & Peran",
  "settings.tab.approvals": "Alur Persetujuan",
  "settings.tab.audit": "Log Audit",
  "settings.tab.store-policy": "Kebijakan & Keamanan Toko",
  "settings.tab.pos-security": "Keamanan POS",
  "settings.tab.pos-exceptions": "Pengecualian POS",
  "settings.tab.lan": "Peran LAN",
  "settings.tab.cloud": "Publikasi Cloud",
  "settings.tab.backup": "Backup & Pemulihan",
  "settings.tab.system-check": "Cek & Perbaiki Sistem",
  "settings.tab.updates": "Pembaruan aplikasi",
  "settings.tab.printing": "Pencetakan",
  // Dasbor
  "dashboard.title": "Dasbor",
  "dashboard.welcome": "Selamat datang kembali",
  "dashboard.todaySales": "Penjualan Hari Ini",
  "dashboard.transactions": "Transaksi",
  "dashboard.lowStock": "Stok Menipis",
  "dashboard.activeMembers": "Member Aktif",
  "dashboard.viewPos": "Buka Kasir",
  "dashboard.viewInventory": "Lihat Persediaan",
  // POS
  "pos.searchProducts": "Cari produk atau SKU…",
  "pos.categoryAll": "Semua",
  "pos.inStock": "stok tersedia",
  "pos.noProducts": "Produk tidak ditemukan",
  "pos.noProductsHint": "Coba kata kunci atau kategori lain.",
  "pos.cartTitle": "Keranjang",
  "pos.subtotal": "Subtotal",
  "pos.tax": "Pajak",
  "pos.charge": "Bayar",
  "pos.holdBill": "Simpan Nota",
  "pos.clearCart": "Kosongkan Keranjang",
  "pos.completeSale": "Selesaikan Penjualan",
  "pos.paymentMethod": "Metode pembayaran",
  "pos.amountTendered": "Uang diterima",
  "pos.amount": "Nominal",
  "pos.changeDue": "Kembalian",
  "pos.referenceNumber": "Nomor referensi",
  "pos.amountDue": "Total bayar",
  "pos.printReceipt": "Cetak struk",
  "pos.cash": "Tunai",
  "pos.card": "Kartu",
  "pos.qr": "QR / Dompet Digital",
  "pos.addItemsFirst": "Tambahkan minimal satu item sebelum membayar.",
  "pos.viewCart": "Lihat Keranjang",
  "pos.openCart": "Buka Keranjang",
  "pos.cartEmpty": "Keranjang kosong",
  "pos.tapProduct": "Ketuk produk untuk mulai menjual",
  "pos.openCartHint": "Buka keranjang untuk meninjau atau membayar",
  // Persediaan (barang dagangan untuk dijual)
  "inventory.title": "Master Item (SKU)",
  "inventory.subtitle": "Master item (SKU), stok, dan harga jual untuk POS.",
  "inventory.addItem": "Tambah Item",
  "inventory.editItem": "Edit Item",
  "inventory.searchPlaceholder": "Cari nama, SKU, atau kategori…",
  "inventory.quantity": "Stok",
  "inventory.unit": "Satuan",
  "inventory.baseUnit": "Satuan dasar",
  "inventory.unitConversions": "Konversi satuan",
  "inventory.sellPrice": "Harga jual (POS)",
  "inventory.sellPriceHint": "Harga jual di Point of Sale. Isi 0 agar item tidak dijual di POS.",
  "inventory.lowStockThreshold": "Batas stok menipis",
  "pos.chooseUnit": "Pilih satuan",
  "inventory.itemName": "Nama item",
  "inventory.sku": "SKU",
  "inventory.deleteConfirm": "Hapus item ini?",
  "inventory.totalItems": "Total Item",
  "inventory.lowStock": "Stok Menipis",
  "inventory.outOfStock": "Stok Habis",
  "inventory.stockValue": "Nilai Stok",
  "inventory.stockReport": "Laporan Persediaan",
  // Halaman ritel lain (judul)
  "page.stockMovements.title": "Pergerakan & Transfer Stok",
  "page.stockTaking.title": "Stok Opname",
  "page.valuations.title": "Valuasi & Laporan Persediaan",
  "page.customers.title": "Manajemen Pelanggan",
  "page.customers.subtitle": "Data induk pelanggan untuk penjualan dan CRM.",
  "page.customers.add": "Tambah Pelanggan",
  "page.leads.title": "Prospek & Pipeline",
  "page.quotations.title": "Penawaran Penjualan",
  "page.salesOrders.title": "Pesanan Penjualan",
  "page.salesOrders.subtitle": "Pesanan pelanggan terkonfirmasi, pemenuhan, dan pengiriman — offline di penyimpanan lokal.",
  "page.deliveryOrders.title": "Pengiriman (Surat Jalan)",
  "page.pr.title": "Permintaan Pembelian",
  "page.rfq.title": "Permintaan Penawaran ke Vendor",
  "page.po.title": "Pesanan Pembelian",
  "page.goodsReceipt.title": "Penerimaan Barang",
  "page.vendors.title": "Manajemen Vendor",
  "page.promotions.title": "Promosi",
  "page.members.title": "Member",
  "page.pos.title": "Kasir (Point of Sale)",
}

const EN: StringTable = {
  "common.save": "Save",
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.edit": "Edit",
  "common.add": "Add",
  "common.create": "Create",
  "common.search": "Search",
  "common.actions": "Actions",
  "common.status": "Status",
  "common.name": "Name",
  "common.date": "Date",
  "common.total": "Total",
  "common.notes": "Notes",
  "common.active": "Active",
  "common.inactive": "Inactive",
  "common.all": "All",
  "common.back": "Back",
  "common.close": "Close",
  "common.apply": "Apply",
  "common.export": "Export",
  "common.import": "Import",
  "common.print": "Print",
  "common.quantity": "Quantity",
  "common.price": "Price",
  "common.category": "Category",
  "common.description": "Description",
  "common.noData": "No data yet.",
  "shell.settings": "Settings",
  "shell.getHelp": "User guide",
  "shell.search": "Search",
  "shell.approval": "Approval",
  "shell.profileAccount": "Profile & Account",
  "shell.billing": "License",
  "shell.notifications": "Notifications",
  "shell.logout": "Log out",
  "shell.toggleDark": "Toggle dark mode",
  "shell.home": "Home",
  "shell.language": "Interface Language",
  "shell.languageHint": "Display language of this device's app.",
  "settings.personal": "Personal",
  "settings.company": "Company",
  "settings.systemAccess": "System & Access",
  "settings.thisDevice": "This Device",
  "settings.tab.profile": "Profile & Account",
  "settings.tab.notifications": "Notifications",
  "settings.tab.appearance": "Appearance",
  "settings.tab.company": "Profile",
  "settings.tab.outlets": "Outlets",
  "settings.tab.billing": "Billing & License",
  "settings.tab.license": "License",
  "settings.tab.tax-currency": "Tax & Currency",
  "settings.tab.units": "Units",
  "settings.tab.catalog": "Groups & Categories",
  "settings.tab.modules": "Modules",
  "settings.tab.attendance-location": "Attendance Location",
  "settings.tab.users": "Users & Roles",
  "settings.tab.approvals": "Approval Workflows",
  "settings.tab.audit": "Audit Logs",
  "settings.tab.store-policy": "Store Policy & Security",
  "settings.tab.pos-security": "POS Security",
  "settings.tab.pos-exceptions": "POS Exceptions",
  "settings.tab.lan": "LAN Role",
  "settings.tab.cloud": "Cloud Publish",
  "settings.tab.backup": "Backup & Restore",
  "settings.tab.system-check": "System Check & Repair",
  "settings.tab.updates": "App updates",
  "settings.tab.printing": "Printing",
  "dashboard.title": "Dashboard",
  "dashboard.welcome": "Welcome back",
  "dashboard.todaySales": "Today's Sales",
  "dashboard.transactions": "Transactions",
  "dashboard.lowStock": "Low Stock",
  "dashboard.activeMembers": "Active Members",
  "dashboard.viewPos": "Open POS",
  "dashboard.viewInventory": "View Inventory",
  "pos.searchProducts": "Search products or SKU…",
  "pos.categoryAll": "All",
  "pos.inStock": "in stock",
  "pos.noProducts": "No products found",
  "pos.noProductsHint": "Try another search or category filter.",
  "pos.cartTitle": "Cart",
  "pos.subtotal": "Subtotal",
  "pos.tax": "Tax",
  "pos.charge": "Charge",
  "pos.holdBill": "Hold Bill",
  "pos.clearCart": "Clear cart",
  "pos.completeSale": "Complete sale",
  "pos.paymentMethod": "Payment method",
  "pos.amountTendered": "Amount tendered",
  "pos.amount": "Amount",
  "pos.changeDue": "Change due",
  "pos.referenceNumber": "Reference number",
  "pos.amountDue": "Amount due",
  "pos.printReceipt": "Print receipt",
  "pos.cash": "Cash",
  "pos.card": "Card",
  "pos.qr": "QR / Wallet",
  "pos.addItemsFirst": "Add at least one item before charging.",
  "pos.viewCart": "View cart",
  "pos.openCart": "Open cart",
  "pos.cartEmpty": "Cart is empty",
  "pos.tapProduct": "Tap a product to start a sale",
  "pos.openCartHint": "Open cart to review or charge",
  "inventory.title": "Item Master (SKU)",
  "inventory.subtitle": "Item master (SKU), stock, and sell prices for POS.",
  "inventory.addItem": "Add Item",
  "inventory.editItem": "Edit Item",
  "inventory.searchPlaceholder": "Search name, SKU, or category…",
  "inventory.quantity": "Quantity",
  "inventory.unit": "Unit",
  "inventory.sellPrice": "Sell price (POS)",
  "inventory.sellPriceHint": "Selling price at Point of Sale. Set 0 to keep the item off POS.",
  "inventory.lowStockThreshold": "Low-stock threshold",
  "inventory.itemName": "Item name",
  "inventory.sku": "SKU",
  "inventory.deleteConfirm": "Delete this item?",
  "inventory.totalItems": "Total Items",
  "inventory.lowStock": "Low Stock",
  "inventory.outOfStock": "Out of Stock",
  "inventory.stockValue": "Stock Value",
  "inventory.stockReport": "Merchandise Stock Report",
  "page.stockMovements.title": "Movement & Transfers",
  "page.stockTaking.title": "Stock Taking",
  "page.valuations.title": "Valuations & Reports",
  "page.customers.title": "Customer Management",
  "page.customers.subtitle": "Customer master data for sales and CRM.",
  "page.customers.add": "Add Customer",
  "page.leads.title": "Lead & Pipeline",
  "page.quotations.title": "Sales Quotations",
  "page.salesOrders.title": "Sales Orders",
  "page.salesOrders.subtitle": "Confirmed customer orders, fulfillment, and delivery — offline in localStorage.",
  "page.deliveryOrders.title": "Delivery Orders",
  "page.pr.title": "Purchase Requisitions",
  "page.rfq.title": "Request for Quotation",
  "page.po.title": "Purchase Orders",
  "page.goodsReceipt.title": "Goods Receipt",
  "page.vendors.title": "Vendor Management",
  "page.promotions.title": "Promotions",
  "page.members.title": "Members",
  "page.pos.title": "Point of Sale",
}

export const UI_STRINGS: Record<UiLanguage, StringTable> = { id: ID, en: EN }

type LanguageContextValue = {
  lang: UiLanguage
  setLang: (language: UiLanguage) => void
  t: (key: string) => string
}

const LanguageContext = React.createContext<LanguageContextValue>({
  lang: "id",
  setLang: () => undefined,
  t: (key) => ID[key] ?? key,
})

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [lang, setLangState] = React.useState<UiLanguage>(() => loadUiLanguage())

  React.useEffect(() => {
    const sync = () => setLangState(loadUiLanguage())
    window.addEventListener(UI_LANGUAGE_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(UI_LANGUAGE_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const value = React.useMemo<LanguageContextValue>(
    () => ({
      lang,
      setLang: (language: UiLanguage) => {
        setLangState(language)
        saveUiLanguage(language)
      },
      t: (key: string) => UI_STRINGS[lang][key] ?? UI_STRINGS.en[key] ?? key,
    }),
    [lang],
  )

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
}

export function useLanguage(): LanguageContextValue {
  return React.useContext(LanguageContext)
}

/**
 * Helper terjemahan sebaris untuk halaman: tx("Save", "Simpan").
 * Dipakai halaman ritel agar pasangan EN/ID tetap dekat dengan tempat
 * pemakaiannya; string bersama tetap memakai kamus t() di atas.
 */
export function useTx(): (en: string, id: string) => string {
  const { lang } = useLanguage()
  return React.useCallback(
    (en: string, id: string) => (lang === "id" ? id : en),
    [lang],
  )
}
