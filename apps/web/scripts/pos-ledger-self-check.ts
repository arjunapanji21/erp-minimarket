// Ledger kasir: shadow SQLite, nomor struk, gerbang tutup shift, teks Cek & Perbaiki.
// Jalankan: node scripts/pos-ledger-self-check.ts
import assert from "node:assert/strict"
import {
  auditSaleNumbers,
  describePosLedger,
  ledgerShadowPlan,
  ledgerTotals,
  shiftCloseBlockedByOutbox,
  staleOutboxCount,
  type PosLedgerReport,
} from "../src/lib/pos-ledger-audit.ts"

let n = 0
function ok(cond: boolean, label: string) {
  assert.equal(cond, true, label)
  n += 1
}

{
  const disk = new Map([["starter.pos.sales", "[]"]])
  const shadow = new Map([["starter.pos.sales", "[{\"id\":\"s1\"}]"], ["starter.pos.master-outbox", "[]"]])
  const plan = ledgerShadowPlan(disk, shadow)
  ok(plan.write.length === 2 && plan.drop.length === 2, "shadow yang beda ditulis ke SQLite lalu dihapus")
  const same = ledgerShadowPlan(new Map([["starter.pos.sales", "[]"]]), new Map([["starter.pos.sales", "[]"]]))
  ok(same.write.length === 0 && same.drop.length === 1, "shadow yang sama hanya dihapus")
  ok(ledgerShadowPlan(disk, new Map()).write.length === 0, "tanpa shadow tidak menimpa disk")
}

{
  const sales = [
    { saleNo: "TRX-K2-20261106-0001", registerCode: "K2" },
    { saleNo: "TRX-K2-20261106-0001", registerCode: "K2" },
    { saleNo: "TRX-K2-20261106-0003", registerCode: "K2" },
    { saleNo: "TRX-K1-20261106-0001", registerCode: "K1" },
  ]
  const audit = auditSaleNumbers(sales)
  ok(audit.duplicates.length === 1 && audit.duplicates[0]?.count === 2, "duplikat saleNo per register")
  ok(audit.gaps.length === 1 && audit.gaps[0]?.missing.join(",") === "2", "celah nomor 0002 terdeteksi")
  ok(auditSaleNumbers([{ saleNo: "TRX-K1-20261106-0001", registerCode: "K1" }]).gaps.length === 0, "satu nota bukan celah")
}

{
  const totals = ledgerTotals(
    [
      { status: "completed", total: 10000, registerCode: "K2" },
      { status: "voided", total: 5000, registerCode: "K2" },
      { status: "completed", total: 2500, returnedAmount: 500, registerCode: "K2" },
      { status: "completed", total: 999, registerCode: "K1" },
    ],
    "K2",
  )
  ok(totals.count === 2 && totals.nominal === 12000, "nominal non-void per register, retur dikurangi")
}

ok(staleOutboxCount(["2026-11-06T00:00:00.000Z"], Date.parse("2026-11-06T00:03:00.000Z")) === 1, "antrean lebih dari 2 menit basi")
ok(staleOutboxCount(["2026-11-06T00:02:30.000Z"], Date.parse("2026-11-06T00:03:00.000Z")) === 0, "antrean baru tidak basi")
ok(shiftCloseBlockedByOutbox(1, 0) && shiftCloseBlockedByOutbox(0, 1) && !shiftCloseBlockedByOutbox(0, 0), "tutup shift diblokir bila ada antrean atau gagal")

function report(over: Partial<PosLedgerReport> = {}): PosLedgerReport {
  return {
    duplicates: 0,
    gaps: 0,
    duplicateSample: "",
    gapSample: "",
    stalePending: 0,
    dead: 0,
    pending: 0,
    localCount: 2,
    localNominal: 10000,
    masterCount: 2,
    masterNominal: 10000,
    masterPartial: false,
    ...over,
  }
}

{
  const okView = describePosLedger(report())
  ok(okView.status === "ok" && okView.fix == null, "ledger selaras tidak minta perbaikan")
  const short = describePosLedger(report({ localCount: 3, masterCount: 1, pending: 2 }))
  ok(short.status === "warn" && short.fix?.action === "replay-ledger" && /belum ke master/.test(short.message), "selisih master punya tombol kirim ulang")
  const gaps = describePosLedger(report({ gaps: 1, gapSample: "K2 20261106 kurang 1" }))
  ok(gaps.status === "warn" && gaps.fix == null && /celah/.test(gaps.message), "celah nomor dilaporkan tanpa SQL")
}

console.log(`pos-ledger self-check: ${n} lulus`)
