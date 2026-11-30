/** Slice baris untuk `ResourceDataTable` manualPagination (client-side). */
export type TablePaginationState = {
  pageIndex: number
  pageSize: number
}

export function pageSlice<T>(
  rows: readonly T[],
  pagination: TablePaginationState,
): T[] {
  const size = Math.max(1, pagination.pageSize)
  const start = Math.max(0, pagination.pageIndex) * size
  return rows.slice(start, start + size)
}

/** Minimal sorting state shape (structurally equal to TanStack `SortingState`). */
export type TableSortEntry = { id: string; desc: boolean }

/** Minimal column shape needed to read a sortable value (TanStack column defs fit this). */
export type SortableColumnLike = {
  id?: string
  accessorKey?: string
  accessorFn?: (row: never, index: number) => unknown
  enableSorting?: boolean
}

function columnIdOf(col: SortableColumnLike): string | undefined {
  return col.id ?? col.accessorKey
}

function readPath(row: unknown, path: string): unknown {
  let cur: unknown = row
  for (const key of path.split(".")) {
    if (cur == null || typeof cur !== "object") return undefined
    cur = (cur as Record<string, unknown>)[key]
  }
  return cur
}

function toComparable(value: unknown): number | string | null {
  if (value == null || value === "") return null
  if (typeof value === "number") return Number.isFinite(value) ? value : null
  if (typeof value === "boolean") return value ? 1 : 0
  if (value instanceof Date) return value.getTime()
  return String(value)
}

const collator = new Intl.Collator("id", { numeric: true, sensitivity: "base" })

function compareValues(a: unknown, b: unknown): number {
  const x = toComparable(a)
  const y = toComparable(b)
  if (x === null && y === null) return 0
  if (x === null) return 1
  if (y === null) return -1
  if (typeof x === "number" && typeof y === "number") return x - y
  return collator.compare(String(x), String(y))
}

/**
 * Sort the FULL row list before pagination slices it (B2: sorting must not be page-local).
 * Values come from each column's `accessorFn`/`accessorKey`; empty values always sort last.
 * Stable: ties keep the incoming order.
 */
export function sortTableRows<T>(
  rows: readonly T[],
  sorting: readonly TableSortEntry[],
  columns: readonly SortableColumnLike[],
): T[] {
  if (sorting.length === 0) return rows as T[]
  const getters: Array<{ get: (row: T, index: number) => unknown; desc: boolean }> = []
  for (const entry of sorting) {
    const col = columns.find((c) => columnIdOf(c) === entry.id)
    if (!col) continue
    const fn = col.accessorFn as ((row: T, index: number) => unknown) | undefined
    const key = col.accessorKey
    if (fn) getters.push({ get: fn, desc: entry.desc })
    else if (key) getters.push({ get: (row) => readPath(row, key), desc: entry.desc })
  }
  if (getters.length === 0) return rows as T[]
  const decorated = rows.map((row, index) => ({ row, index, values: getters.map((g) => g.get(row, index)) }))
  decorated.sort((a, b) => {
    for (let i = 0; i < getters.length; i++) {
      const va = a.values[i]
      const vb = b.values[i]
      // Empty values stay last regardless of direction.
      const aEmpty = toComparable(va) === null
      const bEmpty = toComparable(vb) === null
      if (aEmpty !== bEmpty) return aEmpty ? 1 : -1
      const cmp = compareValues(va, vb)
      if (cmp !== 0) return getters[i]!.desc ? -cmp : cmp
    }
    return a.index - b.index
  })
  return decorated.map((d) => d.row)
}

/** Known column keys → Bahasa Indonesia label (column chooser fallback when no header title was rendered). */
const COLUMN_KEY_LABEL_ID: Record<string, string> = {
  name: "Nama", status: "Status", date: "Tanggal", total: "Total", customer: "Pelanggan",
  customerName: "Pelanggan", company: "Perusahaan", vendor: "Vendor", vendorName: "Vendor",
  supplier: "Pemasok", category: "Kategori", quantity: "Jumlah", qty: "Jumlah", price: "Harga",
  amount: "Nominal", type: "Tipe", phone: "Telepon", email: "Email", address: "Alamat",
  city: "Kota", notes: "Catatan", note: "Catatan", description: "Keterangan", number: "Nomor",
  docNumber: "Nomor dokumen", dueDate: "Jatuh tempo", createdAt: "Dibuat", updatedAt: "Diperbarui",
  owner: "Pemilik", sku: "SKU", barcode: "Barcode", stock: "Stok", unit: "Satuan", item: "Barang",
  itemName: "Barang", product: "Produk", payment: "Pembayaran", method: "Metode",
  reference: "Referensi", ref: "Referensi", refNumber: "Referensi", balance: "Saldo",
  runningBalance: "Saldo berjalan", debit: "Debit", credit: "Kredit", account: "Akun",
  accountCode: "Kode akun", accountName: "Nama akun", code: "Kode", location: "Lokasi",
  warehouse: "Gudang", cost: "Biaya", unitCost: "Biaya satuan", avgCost: "Biaya rata-rata",
  averageCost: "Biaya rata-rata", value: "Nilai", stockValue: "Nilai stok", margin: "Margin",
  sellPrice: "Harga jual", buyPrice: "Harga beli", threshold: "Ambang", lowStockThreshold: "Ambang stok",
  paid: "Dibayar", outstanding: "Sisa", remaining: "Sisa", dueAmount: "Tagihan", subtotal: "Subtotal",
  tax: "Pajak", discount: "Diskon", brand: "Merek", role: "Peran", department: "Departemen",
  position: "Jabatan", period: "Periode", actor: "Pelaku", entity: "Entitas", action: "Aksi",
  detail: "Detail", details: "Detail", source: "Sumber", progress: "Progres", priority: "Prioritas",
  stage: "Tahap", startDate: "Mulai", endDate: "Selesai", hours: "Jam",
  variance: "Selisih", difference: "Selisih", counted: "Dihitung", expected: "Seharusnya",
  received: "Diterima", ordered: "Dipesan", delivered: "Dikirim", batch: "Batch", expiry: "Kedaluwarsa",
  expiryDate: "Kedaluwarsa", in: "Masuk", out: "Keluar", delta: "Perubahan",
}

const WORD_LABEL_ID: Record<string, string> = {
  running: "berjalan", balance: "saldo", date: "tanggal", name: "nama", number: "nomor",
  total: "total", amount: "nominal", qty: "jumlah", quantity: "jumlah", price: "harga",
  cost: "biaya", value: "nilai", stock: "stok", item: "barang", code: "kode", type: "tipe",
  status: "status", created: "dibuat", updated: "diperbarui", due: "jatuh tempo",
  id: "ID", unit: "satuan", account: "akun", customer: "pelanggan", vendor: "vendor",
}

/** Split `runningBalance` / `running_balance` / `running-balance` into lowercase words. */
function splitKey(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_.-]+/)
    .map((w) => w.toLowerCase())
    .filter(Boolean)
}

/**
 * Human label for a column id. Never returns a raw camelCase/snake_case key:
 * known keys map to Indonesian; unknown keys become spaced, capitalised words.
 */
export function columnLabelFromId(id: string, lang: "id" | "en" = "id"): string {
  if (lang === "id" && COLUMN_KEY_LABEL_ID[id]) return COLUMN_KEY_LABEL_ID[id]!
  const words = splitKey(id)
  if (words.length === 0) return id
  // Single unknown word: translate when known. Multi-word keys keep their word order (Indonesian
  // order differs, so word-by-word translation would read wrong); they are still spaced, not raw.
  const single = lang === "id" && words.length === 1 ? WORD_LABEL_ID[words[0]!] : undefined
  const text = single || words.join(" ")
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Server-paged table: table column id → field name the master sorts by. */
export type ServerSortFields = Readonly<Record<string, string>>

/**
 * Server-paged tables: only the columns the master can sort by stay sortable (others would sort one
 * page). Returns new column defs; the rest are unchanged.
 */
export function limitSortableColumns<T extends SortableColumnLike>(columns: readonly T[], fields: ServerSortFields): T[] {
  return columns.map((col) => {
    const id = columnIdOf(col)
    return id && Object.hasOwn(fields, id) ? col : ({ ...col, enableSorting: false } as T)
  })
}

/** `sort=` query value for the master (`field` / `field:desc`), or undefined when unsorted. */
export function sortingToParam(sorting: readonly TableSortEntry[], fields: ServerSortFields): string | undefined {
  const first = sorting[0]
  const field = first && Object.hasOwn(fields, first.id) ? fields[first.id] : undefined
  if (!first || !field) return undefined
  return first.desc ? `${field}:desc` : field
}
