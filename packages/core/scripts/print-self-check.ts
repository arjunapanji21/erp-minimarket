/**
 * Uji asap builder print: node scripts/print-self-check.ts
 * (Node >= 22 menjalankan TS langsung. Tanpa printer fisik.)
 */
import assert from "node:assert/strict"
import type { PrintJob } from "@starter/contracts"
import { buildEscPBytes, buildEscPosBytes, buildReceiptLayout } from "../src/index.ts"

const job: PrintJob = {
  kind: "receipt",
  documentNo: "TRX-0001",
  storeName: "Toko Uji",
  headerLines: ["Jl. Contoh No. 1", "Telp: 0812-0000"],
  metaLines: [
    { label: "No", value: "TRX-0001" },
    { label: "Kasir", value: "Dela" },
  ],
  lines: [
    { name: "Kopi Susu Gula Aren", qty: 2, unitPrice: 18000 },
    { name: "Roti Bakar Cokelat Keju Spesial", qty: 1, unitPrice: 25000, note: "SN UJI-1" },
  ],
  total: 61000,
  payments: [{ method: "Tunai", amount: 100000 }],
  change: 39000,
  footerLines: ["Terima kasih telah berbelanja."],
  paperWidthMm: 58,
}

const layout = buildReceiptLayout(job)
assert.equal(layout.widthChars, 32)
assert.ok(layout.body.includes("Kopi Susu Gula Aren"), "nama item tampil")
assert.ok(layout.body.includes("TOTAL"), "total tampil")
assert.ok(layout.body.split("\n").every((l) => l.length <= 32), "semua baris <= 32 kolom")

const escpos = buildEscPosBytes(layout)
assert.deepEqual([...escpos.slice(0, 2)], [0x1b, 0x40], "ESC/POS diawali init")
assert.ok(escpos.includes(0x1d) && escpos.includes(0x56), "ESC/POS berisi perintah potong")

const escp = buildEscPBytes(layout, { marginLeftChars: 2 })
assert.deepEqual([...escp.slice(0, 2)], [0x1b, 0x40], "ESC/P diawali init")
assert.equal(escp[escp.length - 1], 0x0c, "ESC/P diakhiri form feed")

const layout80 = buildReceiptLayout({ ...job, paperWidthMm: 80 })
assert.equal(layout80.widthChars, 42)

// Epson TM-U220/U330: ESC/POS 80mm tanpa perintah cut (GS V)
const tmU = buildEscPosBytes(layout80, { autoCut: false })
const hasGsV = [...tmU].some((b, i) => b === 0x1d && tmU[i + 1] === 0x56)
assert.equal(hasGsV, false, "TM-U tanpa GS V cut")

console.log("print-self-check: OK (layout 58/80mm, ESC/POS, ESC/P, TM-U no-cut)")
