// R10: inti "Cek & Perbaiki Sistem" + selisih jam kasir. Jalankan: node scripts/system-check-self-check.ts
import assert from "node:assert/strict"
import { autoFixSteps, describeLanAccess, lanCauses, resetCheckBackupMemory, runSystemCheck, summaryText, worstStatus, type SystemCheckDeps } from "../src/lib/system-check-core.ts"
import { clockSkewMessage, computeClockSkew } from "../src/lib/clock-skew.ts"

let pass = 0
const ok = (cond: unknown, name: string) => {
  assert.ok(cond, name)
  pass++
}

function deps(over: Partial<SystemCheckDeps> = {}): SystemCheckDeps & { calls: string[] } {
  const calls: string[] = []
  const base: SystemCheckDeps = {
    role: "master",
    isDesktop: true,
    masterHost: "",
    probe: async () => ({ ok: true, latencyMs: 12, health: { db: "ok", lanAddresses: ["192.168.1.10"] } }),
    sidecarHealthy: async () => true,
    restartSidecar: async () => {
      calls.push("restart")
    },
    backup: async () => {
      calls.push("backup")
      return { name: "backup_pre-repair_x.db" }
    },
    serverChecks: async () => {
      calls.push("checks")
      return [
        { id: "db", title: "Database", status: "ok", message: "Database sehat." },
        { id: "stock", title: "Stok vs kartu stok", status: "warn", message: "2 barang", fix: { action: "reconcile", label: "Lengkapi", needsPin: false } },
      ]
    },
    reconcileApply: async () => {
      calls.push("reconcile")
      return { applied: 2 }
    },
    outbox: () => ({ pending: 0, dead: 0 }),
    flushOutbox: async () => 0,
    licence: () => ({ status: "ok", message: "Lisensi aktif" }),
    now: () => new Date("2026-10-29T08:00:00Z"),
  }
  return Object.assign({ ...base, ...over }, { calls })
}

// 1) Backup SELALU sebelum pemeriksaan/perbaikan; rekonsiliasi kecil diperbaiki otomatis.
{
  const d = deps()
  const steps = await runSystemCheck(d, () => {})
  ok(d.calls.indexOf("backup") >= 0 && d.calls.indexOf("backup") < d.calls.indexOf("checks"), "backup dibuat sebelum cek server")
  ok(d.calls.includes("reconcile"), "rekonsiliasi di bawah ambang diperbaiki otomatis")
  const stock = steps.find((s) => s.id === "stock")
  ok(stock?.status === "ok" && /Kartu stok 2 barang/.test(stock.autoFixed ?? ""), "langkah stok hijau + catatan perbaikan otomatis")
  ok(steps.find((s) => s.id === "service")?.message.includes("192.168.1.10"), "IP PC master ditampilkan untuk PC kasir")
  ok(worstStatus(steps) === "ok" && /Semua beres/.test(summaryText(steps)), "ringkasan hijau")
}

// 2) Rekonsiliasi besar (butuh PIN) TIDAK dijalankan otomatis.
{
  const d = deps({
    serverChecks: async () => [{ id: "stock", title: "Stok", status: "warn", message: "120 barang", fix: { action: "reconcile", label: "Lengkapi", needsPin: true } }],
  })
  const steps = await runSystemCheck(d, () => {})
  ok(!d.calls.includes("reconcile") && steps.find((s) => s.id === "stock")?.status === "warn", "selisih besar menunggu PIN pemilik")
}

// 3) Database rusak: backup baru TIDAK dibuat (backup sehat terakhir tidak tertimpa), pulihkan ditawarkan.
{
  const d = deps({
    probe: async () => ({ ok: true, latencyMs: 5, health: { status: "degraded", db: "corrupt" } }),
    serverChecks: async () => [{ id: "db", title: "Database", status: "error", message: "rusak", fix: { action: "restore", label: "Pulihkan", needsPin: true } }],
  })
  const steps = await runSystemCheck(d, () => {})
  ok(!d.calls.includes("backup") && steps.find((s) => s.id === "backup_now")?.status === "skipped", "DB rusak → backup dilewati")
  ok(steps.find((s) => s.id === "db")?.fix?.action === "restore" && worstStatus(steps) === "error", "DB rusak → merah + tombol pulihkan")
}

// 4) Layanan master mati → dijalankan ulang otomatis (aman).
{
  let up = false
  const d = deps({
    sidecarHealthy: async () => up,
    probe: async () => (up ? { ok: true, latencyMs: 9, health: { db: "ok" } } : { ok: false, latencyMs: 0, error: "refused" }),
    restartSidecar: async () => {
      up = true
    },
  })
  const steps = await runSystemCheck(d, () => {})
  const svc = steps.find((s) => s.id === "service")
  ok(svc?.status === "ok" && /dijalankan ulang/.test(svc.autoFixed ?? ""), "sidecar dijalankan ulang otomatis")
}

// 5) Kasir: master tak terjangkau → penyebab dalam bahasa kasir, antrean aman, tidak backup.
{
  const d = deps({
    role: "slave",
    isDesktop: false,
    masterHost: "192.168.1.10",
    sidecarHealthy: undefined,
    restartSidecar: undefined,
    probe: async () => ({ ok: false, latencyMs: 1500, error: "timeout" }),
    outbox: () => ({ pending: 3, dead: 0 }),
  })
  const updates: number[] = []
  const steps = await runSystemCheck(d, (s) => updates.push(s.length))
  const lan = steps.find((s) => s.id === "lan")
  ok(lan?.status === "error" && lan.message.includes("192.168.1.10") && /Firewall/.test(lan.message), "penyebab LAN: IP & firewall disebut")
  ok(steps.find((s) => s.id === "queue")?.message.includes("3 transaksi menunggu"), "antrean offline dilaporkan aman")
  ok(!d.calls.includes("backup") && !d.calls.includes("checks"), "tanpa master: tidak ada backup/cek server")
  ok(updates.length >= 4, "progres dikirim bertahap ke UI")
  ok(lanCauses("x").length === 4, "4 kemungkinan penyebab LAN")
}

// 6) Antrean: transaksi tertunda dikirim ulang otomatis; dead-letter → kuning + tombol.
{
  let pending = 2
  const d = deps({ outbox: () => ({ pending, dead: 1 }), flushOutbox: async () => (pending = 0) })
  const steps = await runSystemCheck(d, () => {})
  const q = steps.find((s) => s.id === "queue")
  ok(q?.autoFixed === "Antrean dikirim ulang ke master" && q.status === "warn" && q.fix?.action === "requeue", "antrean dikirim ulang; dead-letter perlu tombol")
}

// 6b) Ledger kasir: selisih jumlah vs master memunculkan langkah + tombol kirim ulang.
{
  const d = deps({
    posLedger: async () => ({
      duplicates: 0,
      gaps: 0,
      duplicateSample: "",
      gapSample: "",
      stalePending: 1,
      dead: 0,
      pending: 2,
      localCount: 4,
      localNominal: 40000,
      masterCount: 2,
      masterNominal: 20000,
      masterPartial: false,
    }),
  })
  const steps = await runSystemCheck(d, () => {})
  const ledger = steps.find((s) => s.id === "pos_ledger")
  ok(ledger?.status === "warn" && ledger.fix?.action === "replay-ledger" && /belum ke master/.test(ledger.message ?? ""), "cek sistem menampilkan nota yang belum ke master")
}

// 7) Backup kurang dari 30 menit tidak ditulis ulang. Tombol "Backup sekarang" tidak lewat jalur ini.
{
  resetCheckBackupMemory()
  const first = deps()
  const created = await runSystemCheck(first, () => {})
  ok(first.calls.includes("backup") && /Backup dibuat/.test(created.find((s) => s.id === "backup_now")?.message ?? ""), "cek pertama membuat backup")
  const second = deps()
  const reused = await runSystemCheck(second, () => {})
  ok(!second.calls.includes("backup") && /dipakai lagi: backup_pre-repair_x/.test(reused.find((s) => s.id === "backup_now")?.message ?? ""), "cek berikut dalam 30 menit tidak membuat salinan baru")
  resetCheckBackupMemory()
}

// 7b) Server reuses a recent verified backup (e.g. after an app restart): no second full copy.
{
  resetCheckBackupMemory()
  const d = deps({ backup: async () => ({ name: "backup_auto-daily_20261216.db", reused: true }) })
  const steps = await runSystemCheck(d, () => {})
  ok(/dipakai lagi: backup_auto-daily_20261216/.test(steps.find((s) => s.id === "backup_now")?.message ?? ""), "backup dari server yang dipakai lagi ditandai")
  resetCheckBackupMemory()
}

// 7c) Auto-fix only runs on yellow/red steps; a green backup step never triggers another backup.
{
  const fix = { action: "backup", label: "Backup sekarang", needsPin: false }
  const picked = autoFixSteps([
    { id: "backup", status: "ok" as const, fix },
    { id: "invariants", status: "warn" as const, fix: { action: "repair-orphan-shifts", label: "x", needsPin: false } },
    { id: "stock", status: "warn" as const, fix: { action: "reconcile", label: "x", needsPin: true } },
    { id: "db", status: "error" as const, fix: { action: "restore", label: "x", needsPin: true } },
    { id: "backup2", status: "error" as const, fix },
  ])
  ok(picked.map((s) => s.id).join() === "invariants,backup2", "auto-fix hanya langkah kuning/merah yang aman")
}

// 7d) Akses LAN (master Windows): Public network or missing firewall rule → warn + UAC fix, never auto-run.
{
  const okView = describeLanAccess({ supported: true, ruleExists: true, publicNetworks: [], detail: "" })
  ok(okView.status === "ok" && !okView.fix, "akses LAN beres → hijau tanpa tombol")
  const bad = describeLanAccess({ supported: true, ruleExists: false, publicNetworks: ["Network 2"], detail: "" })
  ok(bad.status === "warn" && bad.fix?.action === "fix-firewall" && /Public/.test(bad.message) && /8787/.test(bad.message), "jaringan Public + aturan hilang → kuning + tombol perbaikan")
  ok(autoFixSteps([{ id: "lan_access", status: "warn" as const, fix: bad.fix }]).length === 0, "perbaikan firewall (UAC) tidak dijalankan otomatis")
  const d = deps({ lanFirewall: async () => ({ supported: true, ruleExists: false, publicNetworks: [], detail: "" }) })
  const steps = await runSystemCheck(d, () => {})
  ok(steps.find((s) => s.id === "lan_access")?.status === "warn", "cek master menampilkan langkah Akses LAN")
  const unsupported = await runSystemCheck(deps({ lanFirewall: async () => ({ supported: false, ruleExists: false, publicNetworks: [], detail: "" }) }), () => {})
  ok(!unsupported.some((s) => s.id === "lan_access"), "bukan Windows → langkah dilewati")
}

// 7b) Penerimaan barang dibatalkan tanpa jurnal pembalik: tawarkan perbaikan, jangan otomatis.
{
  const withGr = await runSystemCheck(deps({ grReversalCheck: () => ({ count: 2, numbers: ["GRN-1", "GRN-2"] }) }), () => {})
  const gr = withGr.find((s) => s.id === "gr_reversal")
  ok(gr?.status === "warn" && gr.fix?.action === "repair-gr-reversal" && gr.fix.needsPin && /GRN-1, GRN-2/.test(gr.message), "GRN batal tanpa pembalik → kuning + tombol konfirmasi PIN")
  ok(autoFixSteps(withGr).every((s) => s.id !== "gr_reversal"), "posting jurnal pembalik tidak otomatis")
  ok(!autoFixSteps([{ id: "gr_reversal", status: "warn" as const, fix: { action: "repair-gr-reversal", label: "x", needsPin: false } }]).length, "aksi pembalik tidak pernah dianggap aman, bahkan tanpa PIN")
  const clean = await runSystemCheck(deps({ grReversalCheck: () => ({ count: 0, numbers: [] }) }), () => {})
  ok(clean.find((s) => s.id === "gr_reversal")?.status === "ok", "tidak ada yang perlu dibalik → hijau")
  const none = await runSystemCheck(deps(), () => {})
  ok(!none.some((s) => s.id === "gr_reversal"), "tanpa dependensi (PC kasir) langkah dilewati")
}

// 8) Selisih jam kasir vs master.
ok(computeClockSkew("2026-10-29T08:10:00.000Z", Date.parse("2026-10-29T08:00:00.000Z"), Date.parse("2026-10-29T08:00:00.200Z")) === 599_900, "skew dihitung dengan koreksi waktu tempuh")
ok(computeClockSkew("bukan", 0, 0) === null, "waktu server tidak valid → null")
ok(clockSkewMessage(60_000) === null, "selisih 1 menit → tidak diperingatkan")
ok(/12 menit lebih lambat dari PC master/.test(clockSkewMessage(12 * 60_000) ?? ""), "12 menit lambat → pesan kasir")
ok(/3 jam lebih cepat/.test(clockSkewMessage(-3 * 3_600_000) ?? ""), "3 jam cepat → pesan kasir")

console.log(`system-check self-check: ${pass} lulus`)
