/**
 * Self-check #65: quick-add Item Master dari PO/GRN.
 * Jalankan: node scripts/inventory-quick-add-self-check.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  buildPoLineFromInventoryItem,
  buildQuickAddPrefill,
  generateUniqueSku,
  inventoryCodeConflictMessage,
  looksLikeProductCode,
  persistQuickAddInventoryItem,
  resolveQuickAddCodes,
  unauthorizedQuickAddMessage,
  validateInventoryCodesUnique,
} from "../src/lib/inventory-quick-add-core.ts"
import type { InventoryItem } from "../src/lib/inventory-store.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

function item(partial: Partial<InventoryItem> & Pick<InventoryItem, "id" | "sku">): InventoryItem {
  return {
    id: partial.id,
    name: partial.name ?? partial.sku,
    sku: partial.sku,
    category: partial.category ?? "supplies",
    quantity: partial.quantity ?? 0,
    sellPrice: partial.sellPrice ?? 0,
    unit: partial.unit ?? "pcs",
    conversions: partial.conversions ?? [],
    lowStockThreshold: partial.lowStockThreshold ?? 0,
    status: partial.status ?? "in_stock",
    updatedAt: partial.updatedAt ?? "2026-01-01",
    imageUrl: partial.imageUrl ?? "",
    images: partial.images ?? [],
    showOnPublic: partial.showOnPublic ?? false,
    barcode: partial.barcode ?? "",
    extraBarcodes: partial.extraBarcodes,
    brand: partial.brand ?? "",
    description: partial.description ?? "",
  }
}

const catalog: InventoryItem[] = [
  item({
    id: "a",
    sku: "SKU-A",
    name: "Item A",
    barcode: "8991001",
    extraBarcodes: ["EXTRA-A"],
    conversions: [{ unit: "dus", factorToBase: 12, barcode: "CONV-A" }],
  }),
  item({
    id: "b",
    sku: "SKU-B",
    name: "Item B",
    barcode: "8991002",
  }),
]

ok("duplicate SKU ditolak", () => {
  const result = validateInventoryCodesUnique(catalog, {
    sku: "sku-a",
    barcode: "UNIQUE-1",
  })
  assert.equal(result.ok, false)
  if (result.ok) throw new Error("expected fail")
  assert.equal(result.conflict?.item.id, "a")
  assert.match(result.message, /SKU/i)
})

ok("barcode bentrok dengan SKU item lain ditolak", () => {
  const result = validateInventoryCodesUnique(catalog, {
    sku: "SKU-NEW",
    barcode: "SKU-B",
  })
  assert.equal(result.ok, false)
  if (result.ok) throw new Error("expected fail")
  assert.equal(result.conflict?.item.id, "b")
})

ok("barcode bentrok dengan barcode dasar ditolak", () => {
  const result = validateInventoryCodesUnique(catalog, {
    sku: "SKU-NEW",
    barcode: "8991001",
  })
  assert.equal(result.ok, false)
  if (result.ok) throw new Error("expected fail")
  assert.equal(result.conflict?.item.id, "a")
})

ok("barcode bentrok dengan extraBarcodes ditolak", () => {
  const result = validateInventoryCodesUnique(catalog, {
    sku: "SKU-NEW",
    barcode: "extra-a",
  })
  assert.equal(result.ok, false)
  if (result.ok) throw new Error("expected fail")
  assert.equal(result.conflict?.item.id, "a")
})

ok("barcode bentrok dengan barcode konversi ditolak", () => {
  const result = validateInventoryCodesUnique(catalog, {
    sku: "SKU-NEW",
    barcode: "CONV-A",
  })
  assert.equal(result.ok, false)
  if (result.ok) throw new Error("expected fail")
  assert.equal(result.conflict?.item.id, "a")
  assert.match(inventoryCodeConflictMessage(result.conflict!), /Barcode/)
})

ok("update item sendiri tidak bentrok dengan kodenya sendiri", () => {
  const result = validateInventoryCodesUnique(
    catalog,
    { sku: "SKU-A", barcode: "8991001", extraBarcodes: ["EXTRA-A"] },
    "a",
  )
  assert.equal(result.ok, true)
})

ok("SKU/barcode auto-generate unik", () => {
  const date = new Date(2026, 10, 10) // local 10 Nov 2026
  const filled = [
    ...catalog,
    item({ id: "c", sku: "ITM-20261110-0001", barcode: "ITM-20261110-0001" }),
  ]
  const sku = generateUniqueSku(filled, { date, random: () => 0 })
  assert.equal(sku, "ITM-20261110-0002")
  const codes = resolveQuickAddCodes(filled, {}, { date, random: () => 0 })
  assert.equal(codes.sku, "ITM-20261110-0002")
  assert.equal(codes.barcode, codes.sku)
  assert.equal(
    validateInventoryCodesUnique(filled, codes).ok,
    true,
  )
})

ok("prefill: kode → sku/barcode; nama → nama", () => {
  assert.equal(looksLikeProductCode("8991234567890"), true)
  assert.equal(looksLikeProductCode("Teh Botol"), false)
  assert.deepEqual(buildQuickAddPrefill("8991234567890", "auto"), {
    name: "",
    sku: "8991234567890",
    barcode: "8991234567890",
  })
  assert.deepEqual(buildQuickAddPrefill("Teh Botol", "auto"), {
    name: "Teh Botol",
    sku: "",
    barcode: "",
  })
  assert.deepEqual(buildQuickAddPrefill("Teh Botol", "sku"), {
    name: "",
    sku: "TEH BOTOL",
    barcode: "Teh Botol",
  })
})

ok("PoLine dari item mengisi itemId + sku", () => {
  const line = buildPoLineFromInventoryItem(catalog[0]!, {
    quantity: 3,
    unitPrice: 1500,
  })
  assert.equal(line.itemId, "a")
  assert.equal(line.sku, "SKU-A")
  assert.equal(line.description, "Item A")
  assert.equal(line.quantity, 3)
  assert.equal(line.unitPrice, 1500)
})

ok("persist quick-add: qty 0, sellPrice, HPP, tanpa izin ditolak", () => {
  let saved: InventoryItem[] | null = null
  let valuation: Record<string, number> | null = null
  let audited = false

  const baseDeps = {
    loadItems: () => catalog,
    persistItems: () => true,
    persistValuation: () => true,
    audit: () => {},
    ensureCategory: (raw: string) => raw,
    createItem: (input: {
      name: string
      sku: string
      category: string
      quantity: number
      sellPrice?: number
      unit: string
      barcode?: string
      lowStockThreshold: number
    }) =>
      item({
        id: "new-1",
        sku: input.sku,
        name: input.name,
        category: input.category,
        quantity: input.quantity,
        sellPrice: input.sellPrice ?? 0,
        unit: input.unit,
        barcode: input.barcode ?? "",
        lowStockThreshold: input.lowStockThreshold,
      }),
    hasCreatePermission: () => false,
  }

  const denied = persistQuickAddInventoryItem(
    {
      name: "X",
      unit: "pcs",
      sellPrice: 2000,
      buyPrice: 1000,
      category: "food",
      sku: "SKU-NEW-1",
      barcode: "BC-NEW-1",
    },
    baseDeps,
  )
  assert.equal(denied.ok, false)
  if (denied.ok) throw new Error("expected deny")
  assert.equal(denied.error, unauthorizedQuickAddMessage())

  const created = persistQuickAddInventoryItem(
    {
      name: "Teh Baru",
      unit: "pcs",
      sellPrice: 5000,
      buyPrice: 3500,
      category: "beverages",
      sku: "SKU-NEW-1",
      barcode: "BC-NEW-1",
    },
    {
      ...baseDeps,
      hasCreatePermission: () => true,
      persistItems: (items) => {
        saved = items
        return true
      },
      persistValuation: (patch) => {
        valuation = patch
        return true
      },
      audit: () => {
        audited = true
      },
    },
  )
  assert.equal(created.ok, true)
  if (!created.ok) throw new Error("expected ok")
  assert.equal(created.item.quantity, 0)
  assert.equal(created.item.sellPrice, 5000)
  assert.equal(valuation?.["new-1"], 3500)
  assert.equal(audited, true)
  assert.equal(saved?.[0]?.id, "new-1")
  assert.equal(saved?.[0]?.quantity, 0)
})

ok("tidak ada nama klien/toko hardcode di file baru", () => {
  const here = dirname(fileURLToPath(import.meta.url))
  const root = join(here, "..", "src")
  const files = [
    join(root, "lib", "inventory-quick-add-core.ts"),
    join(root, "lib", "inventory-quick-add.ts"),
    join(root, "components", "inventory-quick-add-dialog.tsx"),
  ]
  const banned =
    /lunakeras|toko\s*sejahtera|minimarket\s*jaya|client\.config|acme\s*mart/i
  for (const file of files) {
    const text = readFileSync(file, "utf8")
    assert.equal(banned.test(text), false, file)
  }
})

console.log(`inventory-quick-add-self-check: ${n} OK`)
