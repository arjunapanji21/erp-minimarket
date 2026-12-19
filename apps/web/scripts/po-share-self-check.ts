// PO PDF + WhatsApp share. Jalankan: node --import ./scripts/register-alias.mjs scripts/po-share-self-check.ts
import assert from "node:assert/strict"

const mem = new Map<string, string>()
class StorageShim {
  getItem(k: string) { return mem.get(k) ?? null }
  setItem(k: string, v: string) { mem.set(k, String(v)) }
  removeItem(k: string) { mem.delete(k) }
  clear() { mem.clear() }
  key(i: number) { return [...mem.keys()][i] ?? null }
  get length() { return mem.size }
}
const g = globalThis as Record<string, unknown>
g.Storage = StorageShim
g.localStorage = new StorageShim()
g.window = { dispatchEvent: () => true, addEventListener: () => {}, removeEventListener: () => {}, localStorage: g.localStorage }
g.Event = class {}

let n = 0
const ok = (cond: boolean, label: string) => {
  assert.equal(cond, true, label)
  n += 1
}

const share = await import("../src/lib/po-share.ts")
const pdf = await import("../src/lib/po-pdf.ts")
const { PDFDocument } = await import("pdf-lib")

// ---- normalisasi nomor
const norm = (s: string) => share.normalizeWhatsappNumber(s)
const eq = (s: string, want: string) => {
  const r = norm(s)
  ok(r.ok && r.number === want, `normalize ${s} -> ${want}`)
}
eq("081234567890", "6281234567890")
eq("6281234567890", "6281234567890")
eq("+62 812-3456-7890", "6281234567890")
eq("+62 (812) 3456 7890", "6281234567890")
eq("0812 3456 7890", "6281234567890")
for (const bad of ["", "   ", "0812", "081234", "0812345678901234567", "abc", "0812-ABC-123"]) {
  const r = norm(bad)
  ok(!r.ok && r.error.length > 0, `invalid: "${bad}"`)
}
const tooShort = norm("08123")
ok(!tooShort.ok && /pendek/.test(tooShort.error), "pesan terlalu pendek")
const tooLong = norm("08123456789012345678")
ok(!tooLong.ok && /panjang/.test(tooLong.error), "pesan terlalu panjang")
ok(norm("0812345").ok === false, "8 digit (setelah normalisasi) ditolak")
ok(norm("08123456").ok === true, "9 digit (setelah normalisasi) diterima")
ok(norm("0812345678").ok === true, "10 digit diterima")

// ---- owner: field khusus, fallback telepon toko
const o1 = share.resolveOwnerWhatsapp({ ownerWhatsapp: "0811 222 333", phone: "0899 111 222 333" })
ok(o1.ok && o1.number === "62811222333", "owner explicit")
const o2 = share.resolveOwnerWhatsapp({ ownerWhatsapp: "", phone: "0899 111 222 333" })
ok(o2.ok && o2.number === "62899111222333", "fallback telepon toko")
const o3 = share.resolveOwnerWhatsapp({ ownerWhatsapp: "", phone: "" })
ok(!o3.ok, "tanpa nomor -> invalid")

// ---- PO contoh
const po = {
  id: "po_1",
  number: "PO-3001",
  vendor: "PT Sumber Rejeki & Co",
  date: "2026-12-19",
  status: "sent" as const,
  currency: "IDR" as const,
  notes: "Kirim pagi hari.\nHubungi Bu Sari – gudang \u201Cbelakang\u201D \u2022 jam 08.00",
  updatedAt: "2026-12-19T01:00:00.000Z",
  lines: [
    { id: "l1", description: "Beras Premium 5kg", quantity: 10, unit: "karung", unitPrice: 65000, sku: "BRS-5" },
    { id: "l2", description: "Minyak Goreng 2L", quantity: 24, unit: "pcs", unitPrice: 38500 },
  ],
}
const poStore = await import("../src/lib/po-store.ts")
const total = poStore.poTotal(po)
ok(total === 10 * 65000 + 24 * 38500, "total PO")

// ---- pesan & tautan
const msg = share.buildPoWhatsappMessage(po)
ok(msg.includes("PO-3001"), "pesan memuat nomor PO")
ok(msg.includes("PT Sumber Rejeki & Co"), "pesan memuat pemasok")
ok(msg.includes(poStore.formatPoMoney(total, "IDR")), "pesan memuat total")
ok(msg.includes("19 Des 2026") && msg.endsWith("Terlampir PDF."), "pesan memuat tanggal dan penutup")
const link = share.buildWaMeLink("6281234567890", msg)
ok(link.startsWith("https://wa.me/6281234567890?text="), "wa.me dengan nomor")
ok(!link.slice(link.indexOf("?text=") + 6).includes(" "), "teks ter-encode (tanpa spasi)")
ok(!link.includes("&Co") && link.includes("%26"), "ampersand ter-encode")
ok(decodeURIComponent(link.split("?text=")[1]) === msg, "decode kembali sama")
ok(share.buildWaMeLink(null, "halo").startsWith("https://wa.me/?text="), "wa.me tanpa nomor")

// ---- sanitasi karakter
ok(pdf.pdfSafeText("a\u2013b \u201Cx\u201D \u2022 \u0101 \u4E2D") === 'a-b "x" * a ', "pdfSafeText WinAnsi")
ok(pdf.poPdfFileName({ number: "PO/3001 A" }) === "PO-PO-3001-A.pdf", "nama berkas aman")

// ---- PDF
const company = {
  name: "Toko Maju Jaya",
  legalName: "",
  tradingName: "Toko Maju Jaya",
  logoUrl: "",
  address: "Jl. Merdeka No. 1, Bandung",
  phone: "022 123456",
  ownerWhatsapp: "",
  email: "toko@example.com",
  taxId: "",
  website: "",
}
const vendor = {
  id: "v1", code: "V-1", name: "PT Sumber Rejeki & Co", category: "", contactPerson: "Pak Budi",
  email: "", phone: "0811 222 333", city: "Bandung", address: "Jl. Pasar 5", taxId: "",
  paymentTerms: "COD", status: "active" as const, rating: 0, tags: [], updatedAt: "",
}
const bytes = await pdf.buildPurchaseOrderPdf(po, company, vendor)
ok(bytes instanceof Uint8Array && bytes.length > 800, "PDF menghasilkan byte")
ok(String.fromCharCode(...bytes.slice(0, 4)) === "%PDF", "diawali %PDF")
const loaded = await PDFDocument.load(bytes)
ok(loaded.getPageCount() === 1, "PO pendek muat satu halaman")
ok(loaded.getTitle() === "Purchase Order PO-3001", "judul dokumen")

// teks: konten halaman tidak terkompresi untuk drawText? Cek lewat stream yang di-inflate.
const { inflateSync } = await import("node:zlib")
function extractText(buf: Uint8Array): string {
  const raw = Buffer.from(buf).toString("latin1")
  let out = ""
  const re = /stream\r?\n([\s\S]*?)\r?\nendstream/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw))) {
    try {
      out += inflateSync(Buffer.from(m[1], "latin1")).toString("latin1")
    } catch {
      out += m[1]
    }
  }
  return out
}
const content = extractText(bytes)
// Helvetica WinAnsi ditulis sebagai hex string <...> oleh pdf-lib.
function hasText(s: string): boolean {
  const hex = Buffer.from(s, "latin1").toString("hex").toUpperCase()
  return content.toUpperCase().includes(`<${hex}>`)
}
ok(hasText("PURCHASE ORDER"), "judul tampil")
ok(hasText("PO-3001"), "nomor PO tampil")
ok(hasText("Toko Maju Jaya"), "nama toko tampil")
ok(hasText("19 Des 2026"), "tanggal tampil")
ok(hasText(poStore.formatPoMoney(total, "IDR").replace(/\u00A0/g, " ")), "total tampil")
ok(hasText("Dibuat oleh") && hasText("Disetujui oleh"), "baris tanda tangan")
ok(hasText("Beras Premium 5kg"), "nama barang tampil")

// banyak baris -> beberapa halaman, tetap valid
const many = { ...po, lines: Array.from({ length: 70 }, (_, i) => ({ id: `m${i}`, description: `Barang nomor ${i + 1} dengan nama yang cukup panjang untuk membungkus ke baris berikutnya di kolom`, quantity: i + 1, unit: "pcs", unitPrice: 1000 })) }
const manyBytes = await pdf.buildPurchaseOrderPdf(many, company, null)
const manyDoc = await PDFDocument.load(manyBytes)
ok(manyDoc.getPageCount() >= 2, "banyak baris -> >= 2 halaman")

// tanpa vendor tersimpan, karakter asing di nama, tanpa catatan
const odd = { ...po, vendor: "Toko \u4E2D\u6587 Ā", notes: undefined, lines: [{ id: "x", description: "Kopi \u2013 \u201CSpesial\u201D", quantity: 1.5, unit: "kg", unitPrice: 100000 }] }
const oddDoc = await PDFDocument.load(await pdf.buildPurchaseOrderPdf(odd, company, null))
ok(oddDoc.getPageCount() === 1, "karakter asing tidak merusak PDF")

console.log(`po-share-self-check: ${n} assertions passed`)
