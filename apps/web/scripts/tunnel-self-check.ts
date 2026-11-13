/**
 * Self-check #84: helper murni Akses Online (format kode aktivasi, presentasi status,
 * kapan panel/indikator tampil, pesan galat tanpa rahasia).
 */
import assert from "node:assert/strict"
import {
  formatActivationInput,
  isCompleteActivationCode,
  isTunnelPanelVisible,
  presentStatus,
  shopHost,
  shouldShowHeaderIndicator,
  tunnelErrorMessage,
  type TunnelReport,
} from "../src/lib/tunnel-status.ts"

let n = 0
const ok = (name: string, fn: () => void) => {
  fn()
  n += 1
  void name
}

ok("format kode: huruf kecil, spasi, pemisah acak → XXXX-XXXX-XXXX-XXXX", () => {
  assert.equal(formatActivationInput("abcd efgh-2345 6723"), "ABCD-EFGH-2345-6723")
  assert.equal(formatActivationInput("abcd"), "ABCD")
  assert.equal(formatActivationInput("abcde"), "ABCD-E")
  assert.equal(formatActivationInput(""), "")
})

ok("format kode: karakter di luar alfabet base32 dibuang & dipotong 16", () => {
  assert.equal(formatActivationInput("A0B1C8D9"), "ABCD") // 0,1,8,9 bukan base32
  assert.equal(formatActivationInput("ABCDEFGH23456723ZZZZ"), "ABCD-EFGH-2345-6723")
})

ok("kode lengkap hanya bila 16 karakter valid", () => {
  assert.equal(isCompleteActivationCode("ABCD-EFGH-2345-6723"), true)
  assert.equal(isCompleteActivationCode("abcdefgh23456723"), true)
  assert.equal(isCompleteActivationCode("ABCD-EFGH-2345"), false)
  assert.equal(isCompleteActivationCode("ABCD-EFGH-2345-672!"), false)
})

ok("presentasi status: semua status punya label & nada", () => {
  for (const s of ["disabled", "connecting", "online", "auth_failed", "offline", "error"] as const) {
    const p = presentStatus(s)
    assert.ok(p.en && p.id && p.tone)
  }
  assert.equal(presentStatus("online").tone, "ok")
  assert.equal(presentStatus("auth_failed").tone, "bad")
  assert.equal(presentStatus(null).tone, "muted")
})

ok("panel hanya di desktop master", () => {
  assert.equal(isTunnelPanelVisible({ desktop: true, role: "master" }), true)
  assert.equal(isTunnelPanelVisible({ desktop: true, role: "slave" }), false)
  assert.equal(isTunnelPanelVisible({ desktop: false, role: "master" }), false)
  assert.equal(isTunnelPanelVisible({ desktop: true, role: "unset" }), false)
})

const base: TunnelReport = {
  status: "disabled", lastError: null, activated: false, enabled: false,
  subdomain: null, publicUrl: null, available: true, role: "master",
}
ok("indikator header hanya bila tersedia + sudah aktivasi", () => {
  assert.equal(shouldShowHeaderIndicator(null), false)
  assert.equal(shouldShowHeaderIndicator(base), false)
  assert.equal(shouldShowHeaderIndicator({ ...base, activated: true }), true)
  assert.equal(shouldShowHeaderIndicator({ ...base, activated: true, available: false }), false)
})

ok("shopHost membuang skema & slash", () => {
  assert.equal(shopHost("https://toko1.lnkrs.cloud/"), "toko1.lnkrs.cloud")
  assert.equal(shopHost(null), "")
})

ok("pesan galat dari string/Error/objek; fallback bila kosong", () => {
  assert.equal(tunnelErrorMessage("Kode tidak valid"), "Kode tidak valid")
  assert.equal(tunnelErrorMessage(new Error("gagal")), "gagal")
  assert.equal(tunnelErrorMessage({ message: "obj" }), "obj")
  assert.match(tunnelErrorMessage(undefined), /akses online/i)
})

console.log(`tunnel self-check: ${n} ok`)
