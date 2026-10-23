/**
 * Uji POS master: dua slave (K2/K3) + master (K1) — PIN, approval sekali
 * pakai, shift unik per register, dan nomor TRX anti-bentrok di server.
 *   API_BASE_URL=http://127.0.0.1:8799 node scripts/pos-api-self-check.ts
 */
import { PosApiClient } from "../src/pos-client.ts"

const baseUrl = process.env.API_BASE_URL ?? "http://127.0.0.1:8787"
const pos = new PosApiClient({ baseUrl })
const run = Date.now().toString(36)

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`pos-api-self-check gagal: ${message}`)
}

async function expectFail(fn: () => Promise<unknown>, message: string) {
  let failed = false
  try {
    await fn()
  } catch {
    failed = true
  }
  assert(failed, message)
}

// User master: kasir + manager penyetuju.
await pos.registerUser({ username: `kasir-${run}`, name: "Kasir Uji", role: "cashier", pin: "444444" })
await pos.registerUser({ username: `manager-${run}`, name: "Manager Uji", role: "manager", pin: "333333" })

assert(await pos.verifyPin(`kasir-${run}`, "444444"), "PIN benar diterima master")
assert(!(await pos.verifyPin(`kasir-${run}`, "000000")), "PIN salah ditolak master")

// Approval: PIN manager benar → approval terbit; konsumsi dua kali → konflik.
const approval = await pos.verifyApproval({
  action: "close-shift",
  targetId: "shift-uji",
  approverUsername: `manager-${run}`,
  pin: "333333",
  requestedByUsername: `kasir-${run}`,
  reason: "Selisih kas",
})
assert(Boolean(approval.approvalId), "approval diterbitkan master")
await expectFail(
  () =>
    pos.verifyApproval({
      action: "close-shift",
      targetId: "shift-uji",
      approverUsername: `kasir-${run}`,
      pin: "444444",
      requestedByUsername: `kasir-${run}`,
    }),
  "kasir tidak boleh menyetujui aksinya sendiri di master",
)

// Shift: satu shift terbuka per register.
const regA = `K2-${run}`
const regB = `K3-${run}`
const shiftA = (await pos.openShift({
  registerCode: regA,
  cashierUsername: `kasir-${run}`,
  cashierName: "Kasir Uji",
  openingCash: 100,
})) as { id: string }
await expectFail(
  () => pos.openShift({ registerCode: regA, cashierUsername: `kasir-${run}`, cashierName: "Kasir Uji", openingCash: 50 }),
  "shift kedua pada register yang sama ditolak",
)
await pos.openShift({ registerCode: regB, cashierUsername: `kasir-${run}`, cashierName: "Kasir Uji", openingCash: 100 })

// Penjualan: nomor TRX sama dari register berbeda = sah; register sama = konflik.
const saleBase = {
  shiftId: shiftA.id,
  cashierUsername: `kasir-${run}`,
  total: 25,
  paymentMethod: "cash",
}
await pos.submitSale({ ...saleBase, id: `sale-a1-${run}`, saleNo: `TRX-${regA}-20261022-0001`, registerCode: regA })
await pos.submitSale({ ...saleBase, id: `sale-b1-${run}`, saleNo: `TRX-${regB}-20261022-0001`, registerCode: regB })
await expectFail(
  () => pos.submitSale({ ...saleBase, id: `sale-a2-${run}`, saleNo: `TRX-${regA}-20261022-0001`, registerCode: regA }),
  "nomor TRX duplikat pada register yang sama ditolak master",
)
// Retry idempoten dengan id yang sama tidak dianggap konflik.
await pos.submitSale({ ...saleBase, id: `sale-a1-${run}`, saleNo: `TRX-${regA}-20261022-0001`, registerCode: regA })

const salesA = await pos.listSales(regA)
assert(salesA.length === 1, "master mencatat 1 penjualan register A")

await pos.updateSaleStatus(`sale-a1-${run}`, "refunded")
const afterRefund = await pos.listSales(regA)
assert(afterRefund[0]?.status === "refunded", "status refund tersinkron di master")

const closeApproval = await pos.verifyApproval({
  action: "close-shift",
  targetId: shiftA.id,
  approverUsername: `manager-${run}`,
  pin: "333333",
  requestedByUsername: `kasir-${run}`,
  reason: "Tutup shift",
})
await pos.closeShift(shiftA.id, { countedCash: 125, expectedCash: 125, variance: 0, approvalId: closeApproval.approvalId })
await expectFail(
  () => pos.closeShift(shiftA.id, { countedCash: 125, expectedCash: 125, variance: 0, approvalId: closeApproval.approvalId }),
  "approval sekali pakai tidak dapat digunakan dua kali / shift sudah tertutup",
)
const openShifts = await pos.listShifts({ status: "open", registerCode: regA })
assert(openShifts.length === 0, "shift A tertutup di master")

console.log("pos-api-self-check: OK (PIN master, approval, shift unik, TRX anti-bentrok lintas slave)")
