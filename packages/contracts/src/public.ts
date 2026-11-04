/**
 * Proyeksi publik (ADR-007): satu-satunya bentuk data bisnis yang boleh
 * keluar ke cloud relay & website. Whitelist eksplisit — tanpa COGS,
 * margin, data supplier, atau angka stok persis.
 */

export type PublicStockStatus = "available" | "low" | "out"

export interface PublicProduct {
  id: string
  name: string
  category?: string
  price?: number
  imageUrl?: string
  stockStatus: PublicStockStatus
}

/**
 * Warna tema dari ERP (Settings → Appearance) untuk katalog publik.
 * Hex saja; landing memetakan ke `--store-accent` / `--store-accent-dark`.
 */
export interface PublicSiteTheme {
  /** Id preset ERP (`starter.theme-color`), mis. `blue`, `red`, `blue-teal`. */
  themeColorId: string
  /** Accent utama (tombol, harga, link) — biasanya `--primary` ERP. */
  accentColor: string
  /** Varian lebih gelap untuk hover / chrome. */
  accentColorDark: string
  /** Teks di atas accent (tombol). */
  accentForeground?: string
  /** Chrome gelap opsional (sidebar ERP). */
  chromeDark?: string
}

export interface PublicSiteConfig {
  storeName: string
  /** Template terkunci per klien (dipilih vendor, dirender server-side). */
  templateId: string
  tagline?: string
  logoUrl?: string
  phone?: string
  email?: string
  address?: string
  website?: string
  /** Tema warna dari ERP — di-publish ke GAS bersama snapshot. */
  theme?: PublicSiteTheme
}

/** Ringkasan penjualan yang ikut dipublish ke cloud (bukan data operasional mentah). */
export interface OwnerSalesMetrics {
  revenueToday: number
  transactionsToday: number
  voidCountToday: number
  refundCountToday: number
  /** Kode mata uang tampilan, mis. IDR. */
  currency: string
}

/** Jenis promo yang aman ditampilkan di katalog publik (whitelist). */
export type PublicPromoKind =
  | "percent"
  | "fixed"
  | "special-price"
  | "buy-x-get-y"
  | "multi-buy"
  | "bundle"
  | "redeem-cheap"
  | "free-gift"

export type PublicPromoScope = "all" | "category" | "item"

/**
 * Proyeksi promo untuk website publik.
 * Tanpa kuota terpakai, batas pemakaian, atau aturan pembayaran kasir.
 */
export interface PublicPromo {
  id: string
  name: string
  /** Kode voucher publik (kosong/undefined = promo otomatis). */
  code?: string
  kind: PublicPromoKind
  value: number
  scope: PublicPromoScope
  scopeValue?: string
  minSubtotal?: number
  maxDiscount?: number
  startsAt?: string
  endsAt?: string
  memberOnly?: boolean
  buyQty?: number
  getQty?: number
  groupQty?: number
  groupPrice?: number
  minQty?: number
  scheduleDays?: number[]
  scheduleStartTime?: string
  scheduleEndTime?: string
  /** active = sedang berjalan; scheduled = akan datang. */
  status: "active" | "scheduled"
  /** Label ringkas untuk UI, mis. "10%" / "Beli 2 Gratis 1". */
  headline: string
}

/** Item navigasi owner (read-only) — cermin modul ERP yang aktif saat publish. */
export interface PublicOwnerNavItem {
  id: string
  title: string
  /**
   * Path di bawah `/owner/…`.
   * Kosong = Ringkasan (`/owner`). Contoh: `finance/ap`, `pos`, `sales/shifts`.
   */
  slug: string
  /** Id ikon lucide-style untuk UI landing (string, bukan komponen). */
  icon?: string
}

export interface PublicOwnerNavGroup {
  id: string
  label: string
  items: PublicOwnerNavItem[]
}

export interface PublicSiteData {
  version: number
  /** ISO 8601 waktu snapshot ini dipublikasikan master. */
  publishedAt: string
  config: PublicSiteConfig
  products: PublicProduct[]
  /** Promo aktif / terjadwal dari ERP (proyeksi whitelist). */
  promos?: PublicPromo[]
  /** Nav modul ERP aktif untuk dashboard owner website (read-only). */
  ownerNav?: PublicOwnerNavGroup[]
  /**
   * Agregat kecil per modul untuk Ringkasan & halaman owner.
   * Tanpa baris kasir mentah, COGS, atau PII kasir/pelanggan.
   */
  ownerDashboard?: PublicOwnerDashboard
  /** Opsional: metrik owner yang dibaca dashboard `/owner`. */
  ownerMetrics?: OwnerSalesMetrics
}

/**
 * Titik deret harian (omzet + jumlah nota).
 * Publish mengirim hingga ~366 hari agar landing bisa rollup rentang (MTD/YTD/custom).
 */
export interface PublicOwnerDailyPoint {
  /** YYYY-MM-DD (hari bisnis lokal toko). */
  date: string
  revenue: number
  transactions: number
  voidCount?: number
  refundCount?: number
  itemsSold?: number
}

export interface PublicOwnerStockAttention {
  id: string
  name: string
  category?: string
  stockStatus: PublicStockStatus
  price?: number
}

export interface PublicOwnerRecentSale {
  /** Nomor nota (bukan UUID internal). */
  number: string
  /** ISO waktu selesai. */
  completedAt: string
  /** Total bersih nota. */
  total: number
  itemCount: number
}

export interface PublicOwnerShiftRow {
  /** Tanggal tutup shift (YYYY-MM-DD). */
  closedOn: string
  transactionCount: number
  cashSalesTotal: number
  /** Selisih kas (null = belum dihitung). */
  variance: number | null
}

export interface PublicOwnerDashboard {
  currency: string
  /** KPI hari ini (sama sumber ownerMetrics). */
  today: {
    revenue: number
    transactions: number
    voidCount: number
    refundCount: number
  }
  /** KPI bulan berjalan (MTD) — tanpa laba/COGS. */
  mtd: {
    revenue: number
    transactions: number
    avgTicket: number
    itemsSold: number
  }
  /**
   * Omzet harian untuk filter periode di landing (hingga ~366 titik).
   * Tanpa COGS / PII / baris kasir.
   */
  dailySeries: PublicOwnerDailyPoint[]
  inventory: {
    productCount: number
    availableCount: number
    lowCount: number
    outCount: number
    attention: PublicOwnerStockAttention[]
  }
  sales: {
    promoActiveCount: number
    promoScheduledCount: number
    customerCount: number
    recentSales: PublicOwnerRecentSale[]
  }
  shifts: {
    openShift: boolean
    closedLast7Days: number
    recent: PublicOwnerShiftRow[]
  }
  procurement: {
    poOpenCount: number
    poAwaitingReceiptCount: number
    grDraftCount: number
    grPostedThisMonthCount: number
    vendorCount: number
  }
  finance: {
    cashAccounts: number
    cashTotal: number
    bankTotal: number
    liquidityTotal: number
    apOpenCount: number
    apOutstanding: number
    arOpenCount: number
    arOutstanding: number
  }
}

export interface OwnerSummary {
  publishedAt: string | null
  productCount: number
  availableCount: number
  lowCount: number
  outCount: number
  promoCount?: number
  serverTime: string
  revenueToday?: number
  transactionsToday?: number
  voidCountToday?: number
  refundCountToday?: number
  currency?: string
}

/**
 * Verifier login owner cloud (PBKDF2) — JANGAN masuk ke `?action=site`.
 * Hanya role monitoring (bukan kasir). Plaintext password tidak pernah dipublish.
 */
export interface PublicOwnerAuthAccount {
  id: string
  username: string
  email: string
  name: string
  role: string
  /** Salt hex/string sama dengan ERP auth-accounts. */
  salt: string
  /** Hash PBKDF2-SHA256 100k iter (hex). */
  hash: string
}

export interface PublicOwnerAuthSnapshot {
  version: number
  publishedAt: string
  /** Algoritma hasher — landing harus cocok. */
  algo: "pbkdf2-sha256-100k"
  accounts: PublicOwnerAuthAccount[]
}
