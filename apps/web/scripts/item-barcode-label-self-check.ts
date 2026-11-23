/**
 * Self-check #66: wiring cetak label barcode GRN / Master Item.
 * Jalankan: node scripts/item-barcode-label-self-check.ts
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const read = (rel: string) => readFileSync(join(root, rel), "utf8")

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  console.log("  ✓", name)
}

type Line = { copies: number }
function expandLabels(lines: Line[]): Line[] {
  const out: Line[] = []
  for (const line of lines) {
    const count = Math.max(0, Math.floor(line.copies))
    for (let i = 0; i < count; i += 1) out.push({ copies: 1 })
  }
  return out
}
function totalLabelCopies(lines: Line[]): number {
  return lines.reduce((sum, line) => sum + Math.max(0, Math.floor(line.copies)), 0)
}

ok("qty 10+2+1 → 13 stiker", () => {
  const lines = [{ copies: 10 }, { copies: 2 }, { copies: 1 }]
  assert.equal(totalLabelCopies(lines), 13)
  assert.equal(expandLabels(lines).length, 13)
})

ok("copies 0 dilewati", () => {
  assert.equal(expandLabels([{ copies: 0 }, { copies: 2 }]).length, 2)
})

ok("modul label + dialog + print root ada", () => {
  const lib = read("src/lib/item-barcode-label.ts")
  assert.match(lib, /LABEL_PRINT_SETTINGS_KEY/)
  assert.match(read("src/lib/label-layout.ts"), /33x15/)
  assert.match(lib, /buildLabelLinesFromGr/)
  assert.match(lib, /itemBarcodeLabelExtraCss/)
  assert.ok(read("src/components/item-barcode-labels/item-barcode-label-dialog.tsx").includes("ItemBarcodeLabelDialog"))
  assert.ok(
    read("src/components/item-barcode-labels/item-barcode-label-print-root.tsx").includes(
      "data-item-barcode-label-root",
    ),
  )
})

ok("dialog: form tata letak + desainer + pratinjau geser", () => {
  const dialog = read("src/components/item-barcode-labels/item-barcode-label-dialog.tsx")
  assert.match(dialog, /LabelLayoutForm/)
  assert.match(dialog, /LabelDesigner/)
  assert.match(dialog, /LabelPrintPreview/)
  assert.match(read("src/components/item-barcode-labels/item-barcode-label-print-root.tsx"), /labelPages/)
})

ok("GRN form/list + Master Item memanggil dialog", () => {
  const form = read("src/pages/goods-receipt-form-page.tsx")
  const list = read("src/pages/goods-receipt-page.tsx")
  const inv = read("src/pages/inventory-page.tsx")
  assert.match(form, /ItemBarcodeLabelDialog/)
  assert.match(form, /openLabelPrint/)
  assert.match(list, /ItemBarcodeLabelDialog/)
  assert.match(list, /Print labels|Cetak label/)
  assert.match(inv, /ItemBarcodeLabelDialog/)
  assert.match(inv, /openLabelPrint/)
})

ok("pengaturan label di PrintSettingsPanel", () => {
  const panel = read("src/components/print-settings-panel.tsx")
  assert.match(panel, /loadLabelPrintSettings/)
  assert.match(panel, /Label barcode barang/)
})

console.log(`item-barcode-label-self-check: ${n} ok`)
