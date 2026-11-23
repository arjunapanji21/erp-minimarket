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
  /**
   * @deprecated #253: owner-only. Publish it in {@link PublicOwnerDetailSnapshot}; public
   * `?action=site` / `GET /public/site` never return it.
   */
  ownerNav?: PublicOwnerNavGroup[]
  /**
   * Cuplikan read-only per modul untuk dashboard owner.
   * Katalog publik tetap tanpa kuantitas persis; detail modul ada di sini
   * (di belakang login owner), termasuk baris nota dan HPP laporan.
   */
  /** @deprecated #253: owner-only. Publish it as {@link PublicOwnerDetailSnapshot}. */
  ownerDashboard?: PublicOwnerDashboard
  /** Metrik owner untuk `owner-summary` ber-secret; disimpan di relay, tidak pernah ikut respons publik. */
  ownerMetrics?: OwnerSalesMetrics
}

/**
 * #253: owner dashboard + nav, published as the separate `ownerDetail` envelope field and only
 * readable through the secret-gated `owner-detail` endpoint (never part of the public site).
 */
export type PublicOwnerDetailSnapshot = PublicOwnerDashboard & {
  ownerNav?: PublicOwnerNavGroup[]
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

export interface PublicOwnerSaleLine {
  name: string
  qty: number
  total: number
}

export interface PublicOwnerRecentSale {
  /** Nomor nota (bukan UUID internal). */
  number: string
  /** ISO waktu selesai. */
  completedAt: string
  /** Total bersih nota. */
  total: number
  itemCount: number
  paymentMethod?: string
  lines?: PublicOwnerSaleLine[]
}

export interface PublicOwnerShiftRow {
  /** Tanggal tutup shift (YYYY-MM-DD). */
  closedOn: string
  /** Nama kasir (tampilan owner). */
  cashierName?: string
  transactionCount: number
  cashSalesTotal: number
  /** Selisih kas (null = belum dihitung). */
  variance: number | null
}

export interface PublicOwnerCashAccountRow {
  name: string
  type: "cash" | "bank"
  balance: number
  status: string
}

export interface PublicOwnerDocRow {
  number: string
  party: string
  issueDate: string
  dueDate: string
  outstanding: number
  status: string
}

export interface PublicOwnerPoRow {
  number: string
  vendor: string
  date: string
  status: string
  total: number
}

export interface PublicOwnerGrRow {
  number: string
  poNumber: string
  vendor: string
  date: string
  status: string
}

export interface PublicOwnerPartyRow {
  code: string
  name: string
  city?: string
  status: string
  phone?: string
}

export interface PublicOwnerItemRow {
  id: string
  name: string
  category?: string
  price?: number
  quantity: number
  stockStatus: PublicStockStatus
}

export interface PublicOwnerMovementRow {
  date: string
  type: string
  name: string
  quantity: number
  ref?: string
}

export interface PublicOwnerStatementLine {
  label: string
  amount: number
  role: "line" | "subtotal" | "total" | "section"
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
  /** KPI bulan berjalan (MTD). */
  mtd: {
    revenue: number
    transactions: number
    avgTicket: number
    itemsSold: number
    cogs?: number
    grossProfit?: number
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
    accounts?: PublicOwnerCashAccountRow[]
  }
  /** Dokumen piutang yang masih terbuka. */
  openAr?: PublicOwnerDocRow[]
  /** Dokumen utang yang masih terbuka. */
  openAp?: PublicOwnerDocRow[]
  orders?: PublicOwnerPoRow[]
  receipts?: PublicOwnerGrRow[]
  vendors?: PublicOwnerPartyRow[]
  /** Master item dengan kuantitas (bukan katalog publik). */
  items?: PublicOwnerItemRow[]
  movements?: PublicOwnerMovementRow[]
  statement?: {
    periodLabel: string
    lines: PublicOwnerStatementLine[]
  }
  valuation?: {
    totalValue: number
    totalUnits: number
    skuCount: number
  }
  members?: PublicOwnerPartyRow[]
  customers?: PublicOwnerPartyRow[]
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
