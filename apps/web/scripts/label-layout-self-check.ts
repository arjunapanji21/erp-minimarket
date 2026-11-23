/**
 * Self-check: barcode label layout math (columns, roll vs sheet, offset, total, validation)
 * and designer template helpers.
 * Jalankan: node scripts/label-layout-self-check.ts
 */
import assert from "node:assert/strict"
import {
  applyLabelPreset,
  applySheetPreset,
  contentWidthMm,
  DEFAULT_LABEL_LAYOUT,
  labelCell,
  labelPages,
  labelPrintCss,
  labelsPerPage,
  layoutWarnings,
  mmToPx,
  normalizeLabelLayout,
  nudgeOffset,
  pageCount,
  pageSize,
  parseNumberInput,
  pxToMm,
  totalLabelCount,
  type LabelLayout,
} from "../src/lib/label-layout.ts"
import {
  clampElementToLabel,
  createElement,
  normalizeTemplate,
  resolveElementText,
  standardElements,
  upsertTemplate,
  visibleElements,
} from "../src/lib/label-template.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

const L = (patch: Partial<LabelLayout>): LabelLayout => ({ ...DEFAULT_LABEL_LAYOUT, ...patch })

ok("default = 33×15 mm, 1 kolom, roll, offset 0", () => {
  const d = normalizeLabelLayout(undefined)
  assert.equal(d.widthMm, 33)
  assert.equal(d.heightMm, 15)
  assert.equal(d.columns, 1)
  assert.equal(d.paperMode, "roll")
  assert.equal(d.offsetXMm, 0)
})

ok("pengaturan lama (columns 2, preset custom) tetap terbaca", () => {
  const old = normalizeLabelLayout({ preset: "custom", widthMm: 40, heightMm: 25, columns: 2, showBarcodeText: true })
  assert.equal(old.columns, 2)
  assert.equal(old.widthMm, 40)
  assert.equal(old.heightMm, 25)
  assert.equal(normalizeLabelLayout({ columns: 11 }).columns, 1, "di luar 1–10 → default")
  assert.equal(normalizeLabelLayout({ columns: 2.5 }).columns, 1, "bukan bulat → default")
})

ok("preset mengisi lebar/tinggi; kertas A4/F4", () => {
  const p = applyLabelPreset(L({}), "40x30")
  assert.deepEqual([p.widthMm, p.heightMm, p.preset], [40, 30, "40x30"])
  const f4 = applySheetPreset(L({}), "f4")
  assert.deepEqual([f4.sheetWidthMm, f4.sheetHeightMm], [215, 330])
})

ok("validasi angka: kosong, teks, di luar rentang, desimal koma", () => {
  const cols = { min: 1, max: 10, integer: true }
  assert.equal(parseNumberInput("", cols).ok, false)
  assert.equal(parseNumberInput("abc", cols).ok, false)
  assert.equal(parseNumberInput("0", cols).ok, false)
  assert.equal(parseNumberInput("11", cols).ok, false)
  assert.equal(parseNumberInput("2.5", cols).ok, false)
  assert.deepEqual(parseNumberInput(" 4 ", cols), { ok: true, value: 4 })
  assert.deepEqual(parseNumberInput("33,5", { min: 5, max: 300 }), { ok: true, value: 33.5 })
  assert.equal(parseNumberInput("-1", { min: 0, max: 50 }).ok, false)
  assert.deepEqual(parseNumberInput("-1.5", { min: -20, max: 20 }), { ok: true, value: -1.5 })
})

ok("grid N kolom: posisi x/y dengan margin + jarak", () => {
  const layout = L({ columns: 3, gapXMm: 2, gapYMm: 1, marginLeftMm: 1.5, marginTopMm: 0.5 })
  assert.deepEqual(
    [0, 1, 2].map((i) => labelCell(layout, i).xMm),
    [1.5, 1.5 + 35, 1.5 + 70],
  )
  const c3 = labelCell(layout, 3)
  assert.equal(c3.page, 1, "roll: 1 baris per halaman → label ke-4 di halaman 2")
  assert.equal(c3.col, 0)
  assert.equal(c3.yMm, 0.5)
})

ok("roll: lebar otomatis = margin + kolom + jarak; tinggi = label + jarak vertikal + margin", () => {
  const layout = L({ columns: 2, gapXMm: 2, gapYMm: 3, marginLeftMm: 1, marginRightMm: 1, marginTopMm: 0.5, marginBottomMm: 0.5 })
  assert.equal(contentWidthMm(layout), 1 + 33 * 2 + 2 + 1)
  assert.deepEqual(pageSize(layout), { widthMm: 70, heightMm: 19, rowsPerPage: 1 })
  assert.equal(pageSize({ ...layout, rollWidthMm: 80 }).widthMm, 80)
  assert.equal(labelsPerPage(layout), 2)
  assert.equal(pageCount(layout, 5), 3)
})

ok("lembar A4: jumlah baris per halaman & total halaman", () => {
  const layout = L({ paperMode: "sheet", columns: 5, gapXMm: 2, gapYMm: 2, marginTopMm: 10, marginBottomMm: 10, marginLeftMm: 10, marginRightMm: 10 })
  // (297 - 20 + 2) / (15 + 2) = 16.4 → 16 baris
  assert.equal(pageSize(layout).rowsPerPage, 16)
  assert.equal(labelsPerPage(layout), 80)
  assert.equal(pageCount(layout, 80), 1)
  assert.equal(pageCount(layout, 81), 2)
  const c = labelCell(layout, 7)
  assert.deepEqual([c.page, c.row, c.col, c.xMm, c.yMm], [0, 1, 2, 10 + 2 * 35, 10 + 17])
  assert.equal(labelPages(layout, 81).length, 2)
  assert.equal(labelPages(layout, 81)[1]!.length, 1)
})

ok("roll vs lembar: jumlah halaman berbeda untuk label yang sama", () => {
  assert.equal(pageCount(L({ columns: 2 }), 10), 5)
  assert.equal(pageCount(L({ columns: 2, paperMode: "sheet" }), 10), 1)
  assert.equal(pageCount(L({}), 0), 0)
})

ok("offset diterapkan ke semua label + dibatasi ±20 mm", () => {
  const base = L({ columns: 2, gapXMm: 2 })
  const moved = { ...base, ...nudgeOffset(base, 0.5, -1) }
  assert.deepEqual([moved.offsetXMm, moved.offsetYMm], [0.5, -1])
  assert.equal(labelCell(moved, 1).xMm, labelCell(base, 1).xMm + 0.5)
  assert.equal(labelCell(moved, 1).yMm, labelCell(base, 1).yMm - 1)
  assert.equal(nudgeOffset(L({ offsetXMm: 19.8 }), 1, 0).offsetXMm, 20)
  assert.equal(normalizeLabelLayout({ offsetXMm: 99 }).offsetXMm, 0)
})

ok("total label = Σ qty per item (qty 0/negatif dilewati)", () => {
  assert.equal(totalLabelCount([10, 2, 1]), 13)
  assert.equal(totalLabelCount([0, -3, 2.7]), 2)
  assert.equal(totalLabelCount([]), 0)
})

ok("CSS @page mengikuti ukuran roll/lembar", () => {
  assert.match(labelPrintCss(L({ columns: 2 })), /@page \{ size: 66mm 15mm; margin: 0; \}/)
  assert.match(labelPrintCss(L({ paperMode: "sheet", sheetPreset: "a4" })), /size: 210mm 297mm/)
})

ok("peringatan bila kolom melebihi lebar roll", () => {
  assert.equal(layoutWarnings(L({ columns: 3, rollWidthMm: 60 })).length, 1)
  assert.equal(layoutWarnings(L({ columns: 1 })).length, 0)
})

ok("mm ↔ px bolak-balik pada zoom", () => {
  assert.ok(Math.abs(pxToMm(mmToPx(33, 4), 4) - 33) < 1e-9)
  assert.ok(Math.abs(mmToPx(25.4) - 96) < 1e-9)
})

ok("template standar: nama/harga/barcode; nama toko ikut toggle", () => {
  const off = standardElements(33, 15, false).map((e) => e.kind)
  assert.deepEqual(off, ["name", "price", "barcode"])
  const on = standardElements(33, 15, true)
  assert.equal(on[0]!.kind, "store")
  assert.equal(visibleElements(on, false).some((e) => e.kind === "store"), false)
  for (const el of on) assert.ok(el.yMm + el.hMm <= 15 + 1e-9, `${el.kind} di dalam label`)
})

ok("teks field: harga + satuan, tanggal, teks bebas", () => {
  const data = { name: "Teh", sku: "S1", barcode: "899", unit: "pcs", sellPrice: 5000 }
  const ctx = { storeName: "Toko A", date: new Date(2026, 0, 5), formatPrice: (v: number) => `Rp ${v}` }
  const label = { widthMm: 33, heightMm: 15 }
  assert.equal(resolveElementText(createElement("price", label), data, ctx), "Rp 5000/pcs")
  assert.equal(resolveElementText(createElement("price", label, { showUnit: false }), data, ctx), "Rp 5000")
  assert.equal(resolveElementText(createElement("date", label), data, ctx), "05/01/2026")
  assert.equal(resolveElementText(createElement("text", label, { text: "Promo" }), data, ctx), "Promo")
  assert.equal(resolveElementText(createElement("store", label), data, ctx), "Toko A")
})

ok("drag/resize dibatasi di dalam label; template rusak dinormalisasi", () => {
  const el = clampElementToLabel(createElement("name", { widthMm: 33, heightMm: 15 }, { xMm: 40, yMm: -3, wMm: 50 }), { widthMm: 33, heightMm: 15 })
  assert.deepEqual([el.xMm, el.yMm, el.wMm], [0, 0, 33])
  assert.equal(normalizeTemplate({ id: "standard", elements: [] }), null)
  const t = normalizeTemplate({ id: "t1", name: " ", elements: [{ kind: "nope" }, { kind: "sku", fontPt: 999 }] })
  assert.equal(t!.name, "Template")
  assert.equal(t!.elements.length, 1)
  assert.equal(t!.elements[0]!.fontPt, 72)
  const list = upsertTemplate(upsertTemplate([], t!), { ...t!, name: "B" })
  assert.equal(list.length, 1)
  assert.equal(list[0]!.name, "B")
})

console.log(`label-layout-self-check: ${n} ok`)
