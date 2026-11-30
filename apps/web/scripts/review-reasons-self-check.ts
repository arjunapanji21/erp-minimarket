// #253: review reasons and POS exception types are shown as Indonesian labels, never raw codes.
// Jalankan: node --import ./scripts/register-alias.mjs scripts/review-reasons-self-check.ts
import assert from "node:assert/strict"
import {
  describeReviewReasons,
  parseReviewReason,
  posExceptionLabel,
  reviewReasonLabel,
} from "../src/lib/review-reasons.ts"

const raw = /^[a-z]+(-[a-z]+)+(:|$)/

for (const code of ["hpp-estimasi:item-1", "stok-kurang:item-1", "hpp-tidak-diketahui:item-1"]) {
  const label = reviewReasonLabel(code)
  assert.ok(!raw.test(label) && !label.includes("item-1"), `${code} → ${label}`)
}
assert.equal(reviewReasonLabel("hpp-estimasi:x"), "HPP perkiraan: stok tidak cukup, dihitung dengan harga beli terakhir")
assert.equal(reviewReasonLabel("stok-kurang:x"), "Stok sistem kurang saat dijual")
assert.equal(reviewReasonLabel("hpp-tidak-diketahui:x"), "HPP tidak diketahui: belum ada harga beli untuk barang ini")
assert.deepEqual(parseReviewReason("nomor-struk-ganda:S-1:2"), { code: "nomor-struk-ganda", detail: "S-1:2" })
// Unknown code: humanised, not raw.
assert.equal(reviewReasonLabel("kode-baru-lain:abc"), "Kode baru lain")

const lines = [{ productId: "item-1", name: "Teh Botol", sku: "TEH" }]
assert.deepEqual(
  describeReviewReasons(["stok-kurang:item-1", "hpp-estimasi:item-1", "hpp-estimasi:item-1", "nomor-struk-ganda:S-9", "jam-kasir-maju", "stok-kurang:gone"], lines),
  [
    "Stok sistem kurang saat dijual · Teh Botol",
    "HPP perkiraan: stok tidak cukup, dihitung dengan harga beli terakhir · Teh Botol",
    "Nomor struk ganda · S-9",
    "Jam kasir lebih cepat dari PC master",
    "Stok sistem kurang saat dijual",
  ],
)
assert.deepEqual(describeReviewReasons(undefined), [])

assert.equal(posExceptionLabel("stock-shortage"), "Stok kurang")
assert.equal(posExceptionLabel("price-below-master"), "Harga di bawah master")
assert.equal(posExceptionLabel("something-new"), "Something new")
console.log("review-reasons: ok")
