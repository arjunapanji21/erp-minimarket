import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  type CurrencyCode,
  CURRENCY_OPTIONS,
  formatMoney,
  loadCurrencySettings,
  roundMoney,
} from "@/lib/currency-settings"
import { businessDate } from "@/lib/business-day"

export const FIXED_ASSETS_STORAGE_KEY = "starter.finance.fixed-assets"

export type FaAssetStatus = "active" | "disposed"

export type FaCategory = {
  id: string
  name: string
  /** Default useful life in months for new assets in this category. */
  defaultUsefulLifeMonths: number
}

export type FaAsset = {
  id: string
  code: string
  name: string
  categoryId: string
  acquisitionDate: string
  acquisitionCost: number
  usefulLifeMonths: number
  salvageValue: number
  accumDepreciation: number
  status: FaAssetStatus
  disposedAt?: string
  disposalProceeds?: number
  notes?: string
  createdAt: string
  updatedAt: string
}

export type FaDepreciationLine = {
  id: string
  assetId: string
  amount: number
}

export type FaDepreciationRun = {
  id: string
  /** YYYY-MM */
  period: string
  runDate: string
  totalAmount: number
  lines: FaDepreciationLine[]
  createdAt: string
}

export type FaStore = {
  categories: FaCategory[]
  assets: FaAsset[]
  depreciationRuns: FaDepreciationRun[]
}

export type FaAssetRow = FaAsset & {
  categoryName: string
  bookValue: number
  monthlyDepreciation: number
}

export type FaSummary = {
  totalCost: number
  accumDepreciation: number
  netBookValue: number
  assetCount: number
  activeCount: number
  disposedCount: number
  currency: CurrencyCode
}

export const FA_ASSET_STATUSES: {
  label: string
  value: FaAssetStatus
}[] = [
  { label: "Aktif", value: "active" },
  { label: "Dilepas", value: "disposed" },
]

export function assetStatusLabel(status: FaAssetStatus): string {
  return (
    FA_ASSET_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

export function formatFaMoney(
  amount: number,
  currency: CurrencyCode = loadCurrencySettings().code,
): string {
  const option =
    CURRENCY_OPTIONS.find((item) => item.code === currency) ??
    CURRENCY_OPTIONS[0]
  return formatMoney(amount, {
    code: currency,
    locale: option.defaultLocale,
  })
}

function createCategoryId(): string {
  return `fac_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createAssetId(): string {
  return `faa_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createRunId(): string {
  return `fdr_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function createLineId(): string {
  return `fdl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function today(): string {
  return businessDate(new Date())
}

function nowIso(): string {
  return new Date().toISOString()
}

function money(amount: number, currency: CurrencyCode): number {
  return roundMoney(amount, { code: currency, locale: "" })
}

function isAssetStatus(value: unknown): value is FaAssetStatus {
  return value === "active" || value === "disposed"
}

function currentPeriod(asOf = today()): string {
  return asOf.slice(0, 7)
}

/** End of calendar month for a YYYY-MM period (YYYY-MM-DD). */
export function periodEndDate(period: string): string {
  const [ys, ms] = period.split("-")
  const y = Number(ys)
  const m = Number(ms)
  if (!Number.isFinite(y) || !Number.isFinite(m) || m < 1 || m > 12) {
    return today()
  }
  const lastDay = new Date(y, m, 0).getDate()
  return `${ys}-${ms!.padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`
}

export function depreciableBase(
  asset: Pick<FaAsset, "acquisitionCost" | "salvageValue">,
  currency: CurrencyCode,
): number {
  return Math.max(
    0,
    money(asset.acquisitionCost - asset.salvageValue, currency),
  )
}

export function monthlyDepreciationAmount(
  asset: Pick<
    FaAsset,
    "acquisitionCost" | "salvageValue" | "usefulLifeMonths"
  >,
  currency: CurrencyCode = loadCurrencySettings().code,
): number {
  const life = Math.max(1, Math.floor(asset.usefulLifeMonths) || 1)
  const base = depreciableBase(asset, currency)
  return money(base / life, currency)
}

export function bookValue(
  asset: Pick<FaAsset, "acquisitionCost" | "accumDepreciation">,
  currency: CurrencyCode = loadCurrencySettings().code,
): number {
  return Math.max(
    0,
    money(asset.acquisitionCost - asset.accumDepreciation, currency),
  )
}

/** Straight-line amount for one month, capped so NBV does not fall below salvage. */
export function depreciationForPeriod(
  asset: FaAsset,
  period: string,
  currency: CurrencyCode = loadCurrencySettings().code,
): number {
  if (asset.status !== "active") return 0
  if (asset.acquisitionDate.slice(0, 10) > periodEndDate(period)) return 0
  // Depreciate starting the month of acquisition.
  if (asset.acquisitionDate.slice(0, 7) > period) return 0

  const nbv = bookValue(asset, currency)
  const remaining = Math.max(0, money(nbv - asset.salvageValue, currency))
  if (remaining <= 0) return 0

  const monthly = monthlyDepreciationAmount(asset, currency)
  return money(Math.min(monthly, remaining), currency)
}

export function createSeedFixedAssetsStore(): FaStore  {
  if (isSeedBlank()) return { categories: [], assets: [], depreciationRuns: [] }
  const categories: FaCategory[] = [
    {
      id: "fac_buildings",
      name: "Buildings",
      defaultUsefulLifeMonths: 240,
    },
    {
      id: "fac_vehicles",
      name: "Vehicles",
      defaultUsefulLifeMonths: 60,
    },
    {
      id: "fac_equipment",
      name: "Equipment",
      defaultUsefulLifeMonths: 48,
    },
    {
      id: "fac_furniture",
      name: "Furniture & Fixtures",
      defaultUsefulLifeMonths: 60,
    },
    {
      id: "fac_it",
      name: "IT Hardware",
      defaultUsefulLifeMonths: 36,
    },
  ]

  const assets: FaAsset[] = [
    {
      id: "faa_warehouse",
      code: "FA-1001",
      name: "Warehouse Unit A",
      categoryId: "fac_buildings",
      acquisitionDate: "2022-01-15",
      acquisitionCost: 450_000,
      usefulLifeMonths: 240,
      salvageValue: 50_000,
      accumDepreciation: 80_000,
      status: "active",
      notes: "Main distribution warehouse",
      createdAt: "2022-01-15T00:00:00.000Z",
      updatedAt: "2026-09-30",
    },
    {
      id: "faa_delivery_van",
      code: "FA-1002",
      name: "Delivery Van — Toyota HiAce",
      categoryId: "fac_vehicles",
      acquisitionDate: "2024-03-01",
      acquisitionCost: 28_500,
      usefulLifeMonths: 60,
      salvageValue: 3_000,
      accumDepreciation: 8_500,
      status: "active",
      createdAt: "2024-03-01T00:00:00.000Z",
      updatedAt: "2026-09-30",
    },
    {
      id: "faa_packaging_line",
      code: "FA-1003",
      name: "Packaging Line #2",
      categoryId: "fac_equipment",
      acquisitionDate: "2023-06-20",
      acquisitionCost: 62_000,
      usefulLifeMonths: 48,
      salvageValue: 4_000,
      accumDepreciation: 38_500,
      status: "active",
      notes: "Secondary packaging station",
      createdAt: "2023-06-20T00:00:00.000Z",
      updatedAt: "2026-09-30",
    },
    {
      id: "faa_office_desks",
      code: "FA-1004",
      name: "Office Desk Set (HQ)",
      categoryId: "fac_furniture",
      acquisitionDate: "2025-01-10",
      acquisitionCost: 8_400,
      usefulLifeMonths: 60,
      salvageValue: 400,
      accumDepreciation: 2_400,
      status: "active",
      createdAt: "2025-01-10T00:00:00.000Z",
      updatedAt: "2026-09-30",
    },
    {
      id: "faa_servers",
      code: "FA-1005",
      name: "Server Rack — Dell R750",
      categoryId: "fac_it",
      acquisitionDate: "2024-08-01",
      acquisitionCost: 18_200,
      usefulLifeMonths: 36,
      salvageValue: 1_200,
      accumDepreciation: 11_333,
      status: "active",
      createdAt: "2024-08-01T00:00:00.000Z",
      updatedAt: "2026-09-30",
    },
    {
      id: "faa_old_laptop",
      code: "FA-1006",
      name: "Laptop Fleet (2021)",
      categoryId: "fac_it",
      acquisitionDate: "2021-04-01",
      acquisitionCost: 12_000,
      usefulLifeMonths: 36,
      salvageValue: 0,
      accumDepreciation: 12_000,
      status: "disposed",
      disposedAt: "2025-11-15",
      disposalProceeds: 800,
      notes: "Sold to staff at end of life",
      createdAt: "2021-04-01T00:00:00.000Z",
      updatedAt: "2025-11-15",
    },
  ]

  const depreciationRuns: FaDepreciationRun[] = [
    {
      id: "fdr_seed_2026_09",
      period: "2026-09",
      runDate: "2026-09-30",
      totalAmount: 3_905.55,
      lines: [
        { id: "fdl_s09_1", assetId: "faa_warehouse", amount: 1_666.67 },
        { id: "fdl_s09_2", assetId: "faa_delivery_van", amount: 425 },
        { id: "fdl_s09_3", assetId: "faa_packaging_line", amount: 1_208.33 },
        { id: "fdl_s09_4", assetId: "faa_office_desks", amount: 133.33 },
        { id: "fdl_s09_5", assetId: "faa_servers", amount: 472.22 },
      ],
      createdAt: "2026-09-30T08:00:00.000Z",
    },
  ]

  // Align seed accum so September run is already reflected in asset balances
  // (seed assets already include that period in accumDepreciation).
  return { categories, assets, depreciationRuns }
}

function normalizeCategory(
  raw: Partial<FaCategory> & { id: string },
): FaCategory | null {
  if (!raw.id || !raw.name) return null
  const life = Math.max(1, Math.floor(Number(raw.defaultUsefulLifeMonths) || 60))
  return {
    id: raw.id,
    name: String(raw.name).trim(),
    defaultUsefulLifeMonths: life,
  }
}

function normalizeAsset(
  raw: Partial<FaAsset> & { id: string },
  currency: CurrencyCode,
): FaAsset | null {
  if (!raw.id || !raw.code || !raw.name || !raw.categoryId) return null
  const acquisitionCost = Math.max(
    0,
    money(Number(raw.acquisitionCost) || 0, currency),
  )
  const salvageValue = Math.max(
    0,
    money(Number(raw.salvageValue) || 0, currency),
  )
  const usefulLifeMonths = Math.max(
    1,
    Math.floor(Number(raw.usefulLifeMonths) || 1),
  )
  const accumDepreciation = Math.max(
    0,
    money(Number(raw.accumDepreciation) || 0, currency),
  )
  return {
    id: raw.id,
    code: String(raw.code).trim(),
    name: String(raw.name).trim(),
    categoryId: String(raw.categoryId),
    acquisitionDate: String(raw.acquisitionDate || today()).slice(0, 10),
    acquisitionCost,
    usefulLifeMonths,
    salvageValue: Math.min(salvageValue, acquisitionCost),
    accumDepreciation: Math.min(accumDepreciation, acquisitionCost),
    status: isAssetStatus(raw.status) ? raw.status : "active",
    disposedAt: raw.disposedAt
      ? String(raw.disposedAt).slice(0, 10)
      : undefined,
    disposalProceeds:
      raw.disposalProceeds !== undefined
        ? Math.max(0, money(Number(raw.disposalProceeds) || 0, currency))
        : undefined,
    notes: raw.notes ? String(raw.notes).trim() : undefined,
    createdAt: String(raw.createdAt || nowIso()),
    updatedAt: String(raw.updatedAt || today()).slice(0, 10),
  }
}

function normalizeRun(
  raw: Partial<FaDepreciationRun> & { id: string },
  currency: CurrencyCode,
): FaDepreciationRun | null {
  if (!raw.id || !raw.period) return null
  const lines = Array.isArray(raw.lines)
    ? raw.lines
        .map((line) => {
          const row = line as Partial<FaDepreciationLine>
          if (!row.assetId) return null
          return {
            id: String(row.id || createLineId()),
            assetId: String(row.assetId),
            amount: Math.max(0, money(Number(row.amount) || 0, currency)),
          } satisfies FaDepreciationLine
        })
        .filter((line): line is FaDepreciationLine => Boolean(line))
    : []
  const totalAmount =
    raw.totalAmount !== undefined
      ? money(Number(raw.totalAmount) || 0, currency)
      : money(
          lines.reduce((sum, line) => sum + line.amount, 0),
          currency,
        )
  return {
    id: raw.id,
    period: String(raw.period).slice(0, 7),
    runDate: String(raw.runDate || today()).slice(0, 10),
    totalAmount,
    lines,
    createdAt: String(raw.createdAt || nowIso()),
  }
}

export function persistFixedAssetsStore(store: FaStore) {
  localStorage.setItem(FIXED_ASSETS_STORAGE_KEY, JSON.stringify(store))
  syncStorageKeyToNest(FIXED_ASSETS_STORAGE_KEY, store)
}

export function loadFixedAssetsStore(): FaStore {
  const currency = loadCurrencySettings().code
  try {
    const raw = localStorage.getItem(FIXED_ASSETS_STORAGE_KEY)
    if (!raw) {
      if (isSeedBlank()) return { categories: [], assets: [], depreciationRuns: [] }
      const seed = createSeedFixedAssetsStore()
      persistFixedAssetsStore(seed)
      return seed
    }
    const parsed = JSON.parse(raw) as Partial<FaStore>
    const categories = Array.isArray(parsed.categories)
      ? parsed.categories
          .map((row) =>
            normalizeCategory(row as Partial<FaCategory> & { id: string }),
          )
          .filter((item): item is FaCategory => Boolean(item))
      : []
    const assets = Array.isArray(parsed.assets)
      ? parsed.assets
          .map((row) =>
            normalizeAsset(row as Partial<FaAsset> & { id: string }, currency),
          )
          .filter((item): item is FaAsset => Boolean(item))
      : []
    const depreciationRuns = Array.isArray(parsed.depreciationRuns)
      ? parsed.depreciationRuns
          .map((row) =>
            normalizeRun(
              row as Partial<FaDepreciationRun> & { id: string },
              currency,
            ),
          )
          .filter((item): item is FaDepreciationRun => Boolean(item))
      : []

    if (categories.length === 0 || assets.length === 0) {
      if (isSeedBlank()) return { categories: [], assets: [], depreciationRuns: [] }
      const seed = createSeedFixedAssetsStore()
      persistFixedAssetsStore(seed)
      return seed
    }

    return { categories, assets, depreciationRuns }
  } catch {
    if (isSeedBlank()) return { categories: [], assets: [], depreciationRuns: [] }
    const seed = createSeedFixedAssetsStore()
    persistFixedAssetsStore(seed)
    return seed
  }
}

export function nextAssetCode(assets: FaAsset[]): string {
  let max = 1000
  for (const asset of assets) {
    const match = /^FA-(\d+)$/i.exec(asset.code.trim())
    if (match) {
      const n = Number(match[1])
      if (Number.isFinite(n) && n > max) max = n
    }
  }
  return `FA-${max + 1}`
}

export function addFaCategory(
  store: FaStore,
  input: { name: string; defaultUsefulLifeMonths?: number },
): FaStore | { error: string } {
  const name = input.name.trim()
  if (!name) return { error: "Nama kategori wajib diisi" }
  if (
    store.categories.some(
      (category) => category.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return { error: "Kategori sudah ada" }
  }
  const category: FaCategory = {
    id: createCategoryId(),
    name,
    defaultUsefulLifeMonths: Math.max(
      1,
      Math.floor(input.defaultUsefulLifeMonths || 60),
    ),
  }
  return {
    ...store,
    categories: [...store.categories, category].sort((a, b) =>
      a.name.localeCompare(b.name),
    ),
  }
}

export function updateFaCategory(
  store: FaStore,
  id: string,
  patch: Partial<Pick<FaCategory, "name" | "defaultUsefulLifeMonths">>,
): FaStore | { error: string } {
  const existing = store.categories.find((item) => item.id === id)
  if (!existing) return { error: "Kategori tidak ditemukan" }
  const name = (patch.name?.trim() || existing.name).trim()
  if (
    store.categories.some(
      (category) =>
        category.id !== id && category.name.toLowerCase() === name.toLowerCase(),
    )
  ) {
    return { error: "Kategori sudah ada" }
  }
  return {
    ...store,
    categories: store.categories.map((item) =>
      item.id === id
        ? {
            ...item,
            name,
            defaultUsefulLifeMonths: Math.max(
              1,
              Math.floor(
                patch.defaultUsefulLifeMonths ?? item.defaultUsefulLifeMonths,
              ),
            ),
          }
        : item,
    ),
  }
}

export function deleteFaCategory(
  store: FaStore,
  id: string,
): FaStore | { error: string } {
  if (!store.categories.some((item) => item.id === id)) {
    return { error: "Kategori tidak ditemukan" }
  }
  if (store.assets.some((asset) => asset.categoryId === id)) {
    return { error: "Kategori dipakai oleh aset" }
  }
  return {
    ...store,
    categories: store.categories.filter((item) => item.id !== id),
  }
}

export function upsertFaAsset(
  store: FaStore,
  input: {
    id?: string
    code: string
    name: string
    categoryId: string
    acquisitionDate: string
    acquisitionCost: number
    usefulLifeMonths: number
    salvageValue: number
    notes?: string
  },
): FaStore | { error: string } {
  const currency = loadCurrencySettings().code
  const code = input.code.trim()
  const name = input.name.trim()
  if (!code) return { error: "Kode aset wajib diisi" }
  if (!name) return { error: "Nama aset wajib diisi" }
  if (!store.categories.some((category) => category.id === input.categoryId)) {
    return { error: "Pilih kategori yang valid" }
  }

  const acquisitionCost = Math.max(
    0,
    money(Number(input.acquisitionCost) || 0, currency),
  )
  if (acquisitionCost <= 0) return { error: "Harga perolehan harus positif" }

  const salvageValue = Math.max(
    0,
    money(Number(input.salvageValue) || 0, currency),
  )
  if (salvageValue > acquisitionCost) {
    return { error: "Nilai sisa tidak boleh melebihi harga perolehan" }
  }

  const usefulLifeMonths = Math.max(
    1,
    Math.floor(Number(input.usefulLifeMonths) || 0),
  )
  if (!Number.isFinite(usefulLifeMonths) || usefulLifeMonths < 1) {
    return { error: "Umur manfaat minimal 1 bulan" }
  }

  const acquisitionDate = input.acquisitionDate.slice(0, 10)
  if (!acquisitionDate) return { error: "Tanggal perolehan wajib diisi" }

  if (input.id) {
    const existing = store.assets.find((item) => item.id === input.id)
    if (!existing) return { error: "Aset tidak ditemukan" }
    if (existing.status === "disposed") {
      return { error: "Aset yang sudah dilepas tidak bisa diubah" }
    }
    if (
      store.assets.some(
        (asset) => asset.id !== input.id && asset.code === code,
      )
    ) {
      return { error: "Kode aset sudah ada" }
    }
    // Keep accum unless cost dropped below it.
    const accumDepreciation = Math.min(
      existing.accumDepreciation,
      acquisitionCost,
    )
    return {
      ...store,
      assets: store.assets.map((item) =>
        item.id === input.id
          ? {
              ...item,
              code,
              name,
              categoryId: input.categoryId,
              acquisitionDate,
              acquisitionCost,
              usefulLifeMonths,
              salvageValue,
              accumDepreciation,
              notes: input.notes?.trim() || undefined,
              updatedAt: today(),
            }
          : item,
      ),
    }
  }

  if (store.assets.some((asset) => asset.code === code)) {
    return { error: "Kode aset sudah ada" }
  }

  const asset: FaAsset = {
    id: createAssetId(),
    code,
    name,
    categoryId: input.categoryId,
    acquisitionDate,
    acquisitionCost,
    usefulLifeMonths,
    salvageValue,
    accumDepreciation: 0,
    status: "active",
    notes: input.notes?.trim() || undefined,
    createdAt: nowIso(),
    updatedAt: today(),
  }

  return {
    ...store,
    assets: [asset, ...store.assets],
  }
}

export function deleteFaAsset(
  store: FaStore,
  id: string,
): FaStore | { error: string } {
  const existing = store.assets.find((item) => item.id === id)
  if (!existing) return { error: "Aset tidak ditemukan" }
  const usedInRuns = store.depreciationRuns.some((run) =>
    run.lines.some((line) => line.assetId === id),
  )
  if (usedInRuns) {
    return { error: "Aset punya riwayat penyusutan — lepaskan saja" }
  }
  if (existing.accumDepreciation > 0) {
    return { error: "Aset punya akumulasi penyusutan — lepaskan saja" }
  }
  return {
    ...store,
    assets: store.assets.filter((item) => item.id !== id),
  }
}

export function disposeFaAsset(
  store: FaStore,
  input: {
    id: string
    disposedAt?: string
    disposalProceeds?: number
    notes?: string
  },
): FaStore | { error: string } {
  const currency = loadCurrencySettings().code
  const existing = store.assets.find((item) => item.id === input.id)
  if (!existing) return { error: "Aset tidak ditemukan" }
  if (existing.status === "disposed") {
    return { error: "Aset sudah dilepas" }
  }
  const disposedAt = (input.disposedAt || today()).slice(0, 10)
  const disposalProceeds = Math.max(
    0,
    money(Number(input.disposalProceeds) || 0, currency),
  )
  return {
    ...store,
    assets: store.assets.map((item) =>
      item.id === input.id
        ? {
            ...item,
            status: "disposed",
            disposedAt,
            disposalProceeds,
            notes: input.notes?.trim() || item.notes,
            updatedAt: today(),
          }
        : item,
    ),
  }
}

export function previewDepreciationRun(
  store: FaStore,
  period: string,
  currency: CurrencyCode = loadCurrencySettings().code,
): { lines: FaDepreciationLine[]; totalAmount: number } | { error: string } {
  const normalized = period.slice(0, 7)
  if (!/^\d{4}-\d{2}$/.test(normalized)) {
    return { error: "Periode harus berformat YYYY-MM" }
  }
  if (store.depreciationRuns.some((run) => run.period === normalized)) {
    return { error: `Penyusutan sudah dicatat untuk ${normalized}` }
  }

  const lines: FaDepreciationLine[] = []
  for (const asset of store.assets) {
    const amount = depreciationForPeriod(asset, normalized, currency)
    if (amount <= 0) continue
    lines.push({
      id: createLineId(),
      assetId: asset.id,
      amount,
    })
  }

  if (lines.length === 0) {
    return { error: "Tidak ada aset yang bisa disusutkan di periode ini" }
  }

  const totalAmount = money(
    lines.reduce((sum, line) => sum + line.amount, 0),
    currency,
  )
  return { lines, totalAmount }
}

export function runMonthlyDepreciation(
  store: FaStore,
  input: { period: string; runDate?: string },
): FaStore | { error: string } {
  const currency = loadCurrencySettings().code
  const preview = previewDepreciationRun(store, input.period, currency)
  if ("error" in preview) return preview

  const period = input.period.slice(0, 7)
  const run: FaDepreciationRun = {
    id: createRunId(),
    period,
    runDate: (input.runDate || periodEndDate(period)).slice(0, 10),
    totalAmount: preview.totalAmount,
    lines: preview.lines,
    createdAt: nowIso(),
  }

  const amountByAsset = new Map(
    preview.lines.map((line) => [line.assetId, line.amount]),
  )

  return {
    ...store,
    assets: store.assets.map((asset) => {
      const amount = amountByAsset.get(asset.id)
      if (!amount) return asset
      return {
        ...asset,
        accumDepreciation: money(asset.accumDepreciation + amount, currency),
        updatedAt: today(),
      }
    }),
    depreciationRuns: [run, ...store.depreciationRuns],
  }
}

export function deleteDepreciationRun(
  store: FaStore,
  id: string,
): FaStore | { error: string } {
  const currency = loadCurrencySettings().code
  const existing = store.depreciationRuns.find((run) => run.id === id)
  if (!existing) return { error: "Proses penyusutan tidak ditemukan" }

  // Only allow deleting the newest run for each asset impact (must be latest overall).
  const newest = sortRunsNewestFirst(store.depreciationRuns)[0]
  if (!newest || newest.id !== id) {
    return { error: "Hanya proses penyusutan terakhir yang bisa dibatalkan" }
  }

  const amountByAsset = new Map(
    existing.lines.map((line) => [line.assetId, line.amount]),
  )

  return {
    ...store,
    assets: store.assets.map((asset) => {
      const amount = amountByAsset.get(asset.id)
      if (!amount) return asset
      return {
        ...asset,
        accumDepreciation: Math.max(
          0,
          money(asset.accumDepreciation - amount, currency),
        ),
        updatedAt: today(),
      }
    }),
    depreciationRuns: store.depreciationRuns.filter((run) => run.id !== id),
  }
}

export function buildAssetRows(
  store: FaStore,
  currency: CurrencyCode = loadCurrencySettings().code,
): FaAssetRow[] {
  const categoryById = new Map(
    store.categories.map((category) => [category.id, category]),
  )
  return store.assets
    .map((asset) => ({
      ...asset,
      categoryName: categoryById.get(asset.categoryId)?.name ?? "—",
      bookValue: bookValue(asset, currency),
      monthlyDepreciation: monthlyDepreciationAmount(asset, currency),
    }))
    .sort((a, b) => a.code.localeCompare(b.code))
}

export function summarizeFixedAssets(
  store: FaStore,
  currency: CurrencyCode = loadCurrencySettings().code,
): FaSummary {
  let totalCost = 0
  let accumDepreciation = 0
  let activeCount = 0
  let disposedCount = 0

  for (const asset of store.assets) {
    if (asset.status === "active") {
      activeCount += 1
      totalCost += asset.acquisitionCost
      accumDepreciation += asset.accumDepreciation
    } else {
      disposedCount += 1
    }
  }

  totalCost = money(totalCost, currency)
  accumDepreciation = money(accumDepreciation, currency)

  return {
    totalCost,
    accumDepreciation,
    netBookValue: money(totalCost - accumDepreciation, currency),
    assetCount: store.assets.length,
    activeCount,
    disposedCount,
    currency,
  }
}

export function sortRunsNewestFirst(
  runs: FaDepreciationRun[],
): FaDepreciationRun[] {
  return [...runs].sort((a, b) => {
    if (a.period !== b.period) return b.period.localeCompare(a.period)
    return b.runDate.localeCompare(a.runDate)
  })
}

export function defaultDepreciationPeriod(
  runs: FaDepreciationRun[],
): string {
  const newest = sortRunsNewestFirst(runs)[0]
  if (!newest) return currentPeriod()
  const [ys, ms] = newest.period.split("-").map(Number)
  const y = ys ?? new Date().getFullYear()
  const m = ms ?? 1
  const next = new Date(y, m, 1) // month is 0-indexed; m is 1-12 so this is next month
  const ny = next.getFullYear()
  const nm = String(next.getMonth() + 1).padStart(2, "0")
  return `${ny}-${nm}`
}
