/**
 * Bagan akun standard minimarket/retail + akun sistem untuk posting operasional.
 *
 * Strategi (akuntansi + produk):
 * 1. COA standard disiapkan di setup (default ON) / tombol seed / auto bila kosong.
 * 2. Posting operasional hanya memakai akun sistem terpetakan (bukan invent akun bebas).
 * 3. ensureSystemGlAccount: bila akun sistem belum ada saat jurnal otomatis, buat dari template.
 */

import {
  type GlAccount,
  type GlAccountType,
  type GlStore,
  loadGlStore,
  persistGlStore,
} from "@/lib/gl-store"

export type SystemGlKey =
  | "cash"
  | "bank"
  | "ar"
  | "inventory"
  | "ap"
  | "equity"
  | "sales"
  | "sales_discount"
  | "cogs"
  | "cash_variance"
  | "other_income"
  | "other_expense"
  | "salary_expense"
  | "accrued"
  | "vat_in"
  | "vat_out"
  | "inventory_variance"

export type StandardCoaDef = {
  /** ID stabil supaya mapping sistem tidak goyah setelah rename nama. */
  id: string
  code: string
  name: string
  type: GlAccountType
  systemKey?: SystemGlKey
}

/** Bagan akun standard toko/minimarket (IDR, numbering 1xxx–5xxx). */
export const STANDARD_RETAIL_COA: StandardCoaDef[] = [
  { id: "gla_sys_cash", code: "1100", name: "Kas", type: "asset", systemKey: "cash" },
  { id: "gla_sys_bank", code: "1110", name: "Bank", type: "asset", systemKey: "bank" },
  { id: "gla_sys_ar", code: "1120", name: "Piutang Usaha", type: "asset", systemKey: "ar" },
  {
    id: "gla_sys_inventory",
    code: "1200",
    name: "Persediaan Barang Dagang",
    type: "asset",
    systemKey: "inventory",
  },
  {
    id: "gla_sys_vat_in",
    code: "1310",
    name: "PPN Masukan",
    type: "asset",
    systemKey: "vat_in",
  },
  { id: "gla_sys_equipment", code: "1500", name: "Peralatan Toko", type: "asset" },
  {
    id: "gla_sys_ap",
    code: "2100",
    name: "Utang Usaha",
    type: "liability",
    systemKey: "ap",
  },
  {
    id: "gla_sys_accrued",
    code: "2200",
    name: "Beban Masih Harus Dibayar",
    type: "liability",
    systemKey: "accrued",
  },
  {
    id: "gla_sys_vat_out",
    code: "2310",
    name: "PPN Keluaran",
    type: "liability",
    systemKey: "vat_out",
  },
  {
    id: "gla_sys_equity",
    code: "3100",
    name: "Modal Pemilik",
    type: "equity",
    systemKey: "equity",
  },
  { id: "gla_sys_retained", code: "3200", name: "Laba Ditahan", type: "equity" },
  {
    id: "gla_sys_sales",
    code: "4100",
    name: "Penjualan",
    type: "revenue",
    systemKey: "sales",
  },
  {
    id: "gla_sys_sales_discount",
    code: "4200",
    name: "Potongan Penjualan",
    type: "revenue",
    systemKey: "sales_discount",
  },
  {
    id: "gla_sys_other_income",
    code: "4300",
    name: "Pendapatan Lain-lain",
    type: "revenue",
    systemKey: "other_income",
  },
  {
    id: "gla_sys_cogs",
    code: "5100",
    name: "Harga Pokok Penjualan",
    type: "expense",
    systemKey: "cogs",
  },
  {
    id: "gla_sys_salary",
    code: "5200",
    name: "Beban Gaji",
    type: "expense",
    systemKey: "salary_expense",
  },
  { id: "gla_sys_rent", code: "5210", name: "Beban Sewa", type: "expense" },
  { id: "gla_sys_utilities", code: "5220", name: "Beban Utilitas", type: "expense" },
  {
    id: "gla_sys_cash_variance",
    code: "5230",
    name: "Beban Selisih Kas",
    type: "expense",
    systemKey: "cash_variance",
  },
  {
    id: "gla_sys_inventory_variance",
    code: "5240",
    name: "Selisih Persediaan",
    type: "expense",
    systemKey: "inventory_variance",
  },
  {
    id: "gla_sys_other_expense",
    code: "5900",
    name: "Beban Lain-lain",
    type: "expense",
    systemKey: "other_expense",
  },
]

const SYSTEM_BY_KEY = Object.fromEntries(
  STANDARD_RETAIL_COA.filter((a) => a.systemKey).map((a) => [a.systemKey!, a]),
) as Record<SystemGlKey, StandardCoaDef>

function toAccount(def: StandardCoaDef, createdAt = new Date().toISOString()): GlAccount {
  return {
    id: def.id,
    code: def.code,
    name: def.name,
    type: def.type,
    status: "active",
    createdAt,
  }
}

export function listStandardRetailCoaPreview(): Array<{
  code: string
  name: string
  type: GlAccountType
}> {
  return STANDARD_RETAIL_COA.map(({ code, name, type }) => ({ code, name, type }))
}

/** Nama Inggris lama (seed demo) → nama standard Indonesia. */
const LEGACY_SYSTEM_ACCOUNT_NAMES: Record<SystemGlKey, string[]> = {
  cash: ["cash", "kas"],
  bank: ["bank"],
  ar: ["accounts receivable", "piutang usaha", "piutang"],
  inventory: ["inventory", "persediaan barang dagang", "persediaan"],
  ap: ["accounts payable", "utang usaha", "utang"],
  equity: ["owner's equity", "owners equity", "modal pemilik", "modal"],
  sales: ["sales revenue", "sales", "penjualan"],
  sales_discount: ["sales discount", "potongan penjualan"],
  other_income: ["other income", "pendapatan lain-lain"],
  cogs: ["cost of goods sold", "cogs", "harga pokok penjualan", "hpp"],
  cash_variance: ["cash variance", "beban selisih kas", "selisih kas"],
  other_expense: ["other expense", "beban lain-lain"],
  salary_expense: ["salaries expense", "beban gaji"],
  accrued: ["accrued expenses", "beban masih harus dibayar"],
  vat_in: ["ppn masukan", "vat input", "input vat"],
  vat_out: ["ppn keluaran", "vat output", "output vat"],
  inventory_variance: ["selisih persediaan", "inventory variance", "beban selisih persediaan"],
}

/** Temukan akun sistem: id stabil → kode → nama longgar (ID + alias EN lama). */
export function findSystemGlAccount(
  store: GlStore,
  key: SystemGlKey,
): GlAccount | undefined {
  const def = SYSTEM_BY_KEY[key]
  if (!def) return undefined
  const aliases = new Set(
    [def.name, ...(LEGACY_SYSTEM_ACCOUNT_NAMES[key] ?? [])].map((n) =>
      n.trim().toLowerCase(),
    ),
  )
  return (
    store.accounts.find((a) => a.id === def.id) ??
    store.accounts.find((a) => a.code === def.code) ??
    store.accounts.find(
      (a) => a.type === def.type && aliases.has(a.name.trim().toLowerCase()),
    )
  )
}

/** Nama seed Inggris lama → label Indonesia (exact match saja, jangan timpa nama kustom). */
const LEGACY_ACCOUNT_LABEL_RENAMES: Record<string, string> = {
  cash: "Kas",
  "accounts receivable": "Piutang Usaha",
  inventory: "Persediaan Barang Dagang",
  equipment: "Peralatan Toko",
  "accounts payable": "Utang Usaha",
  "accrued expenses": "Beban Masih Harus Dibayar",
  "owner's equity": "Modal Pemilik",
  "owners equity": "Modal Pemilik",
  "retained earnings": "Laba Ditahan",
  "sales revenue": "Penjualan",
  sales: "Penjualan",
  "cost of goods sold": "Harga Pokok Penjualan",
  cogs: "Harga Pokok Penjualan",
  "rent expense": "Beban Sewa",
  "salaries expense": "Beban Gaji",
  "utilities expense": "Beban Utilitas",
  "sales discount": "Potongan Penjualan",
  "other income": "Pendapatan Lain-lain",
  "other expense": "Beban Lain-lain",
  "cash variance": "Beban Selisih Kas",
}

/**
 * Samakan nama akun seed Inggris lama ke label standard Indonesia
 * (tanpa mengubah kode/id — aman untuk jurnal yang sudah ada).
 * Dipakai seed/setup; `loadGlStore` punya salinan ringan yang sama.
 */
export function renameLegacyGlAccountLabels(store: GlStore): {
  store: GlStore
  renamed: number
} {
  let renamed = 0
  const accounts = store.accounts.map((account) => {
    const mapped = LEGACY_ACCOUNT_LABEL_RENAMES[account.name.trim().toLowerCase()]
    if (!mapped || mapped === account.name) return account
    renamed += 1
    return { ...account, name: mapped }
  })
  return { store: { ...store, accounts }, renamed }
}

/**
 * Pastikan satu akun sistem ada. Tidak menghapus/menimpa akun kustom dengan kode sama —
 * kalau kode sudah dipakai akun lain, pakai akun itu sebagai mapping operasional.
 */
export function ensureSystemGlAccount(
  store: GlStore,
  key: SystemGlKey,
): { store: GlStore; account: GlAccount } {
  const existing = findSystemGlAccount(store, key)
  if (existing) return { store, account: existing }

  const def = SYSTEM_BY_KEY[key]
  const byCode = store.accounts.find((a) => a.code === def.code)
  if (byCode) return { store, account: byCode }

  const account = toAccount(def)
  const next: GlStore = {
    ...store,
    accounts: [...store.accounts, account].sort((a, b) => a.code.localeCompare(b.code)),
  }
  return { store: next, account }
}

/** Pastikan semua akun sistem (subset operasional) tersedia. */
export function ensureOperationalGlAccounts(store: GlStore): GlStore {
  let next = store
  for (const key of Object.keys(SYSTEM_BY_KEY) as SystemGlKey[]) {
    next = ensureSystemGlAccount(next, key).store
  }
  return next
}

export type SeedStandardCoaResult = {
  store: GlStore
  added: number
  skipped: number
  mode: "if-empty" | "merge-missing"
}

/**
 * Seed bagan akun standard.
 * - if-empty: hanya jika belum ada akun sama sekali
 * - merge-missing: tambah kode standard yang belum ada (aman untuk instalasi lama)
 */
export function seedStandardChartOfAccounts(
  store: GlStore,
  mode: "if-empty" | "merge-missing" = "if-empty",
): SeedStandardCoaResult {
  if (mode === "if-empty" && store.accounts.length > 0) {
    return { store, added: 0, skipped: STANDARD_RETAIL_COA.length, mode }
  }

  const existingCodes = new Set(store.accounts.map((a) => a.code))
  const existingIds = new Set(store.accounts.map((a) => a.id))
  const toAdd: GlAccount[] = []
  let skipped = 0

  for (const def of STANDARD_RETAIL_COA) {
    if (existingCodes.has(def.code) || existingIds.has(def.id)) {
      skipped += 1
      continue
    }
    toAdd.push(toAccount(def))
    existingCodes.add(def.code)
    existingIds.add(def.id)
  }

  if (toAdd.length === 0) {
    return { store, added: 0, skipped, mode }
  }

  const next: GlStore = {
    ...store,
    accounts: [...store.accounts, ...toAdd].sort((a, b) => a.code.localeCompare(b.code)),
  }
  return { store: next, added: toAdd.length, skipped, mode }
}

/** Persist seed (dipakai setup / tombol UI). */
export function seedAndPersistStandardChartOfAccounts(
  mode: "if-empty" | "merge-missing" = "if-empty",
): SeedStandardCoaResult {
  const result = seedStandardChartOfAccounts(loadGlStore(), mode)
  if (result.added > 0) persistGlStore(result.store)
  return result
}

/** Auto-siapkan COA bila kosong (instalasi existing / pertama buka Buku Besar). */
export function ensureStandardCoaIfEmpty(): SeedStandardCoaResult {
  return seedAndPersistStandardChartOfAccounts("if-empty")
}
