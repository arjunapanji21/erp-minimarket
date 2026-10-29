import assert from "node:assert/strict"
import { validateOwner, validateStoreName } from "../src/lib/setup-validation.ts"

let pass = 0
assert.ok(validateStoreName("")); pass++
assert.ok(validateStoreName("  ")); pass++
assert.ok(validateStoreName("LUNAKERAS ERP - POS & Back Office"), "nama aplikasi ditolak (E03)"); pass++
assert.equal(validateStoreName("Toko Berkah Jaya"), null); pass++
assert.deepEqual(validateOwner({ ownerName: "Budi", ownerEmail: "budi@toko.id", password: "rahasia123", password2: "rahasia123" }), {}); pass++
assert.equal(validateOwner({ ownerName: "Budi", ownerEmail: "budi@toko.id", password: "rahasia123", password2: "x" }).password2, "Kata sandi tidak cocok."); pass++
assert.ok(validateOwner({ ownerName: "", ownerEmail: "a@b", password: "1", password2: "1" }).ownerEmail); pass++
console.log(`setup-validation self-check: ${pass} lulus`)
