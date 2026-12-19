/**
 * R10 "Cek & Perbaiki Sistem" — inti orkestrasi (tanpa import browser, dites di
 * scripts/system-check-self-check.ts). Urutan: layanan/jaringan → BACKUP DULU →
 * cek server (database, backup, disk, jam, stok, shift, kerapian data) → antrean
 * kirim → ledger kasir → lisensi → laporan. Perbaikan otomatis hanya yang aman & bisa dibalik:
 * jalankan ulang layanan milik aplikasi, kirim ulang antrean, lengkapi kartu stok
 * di bawah ambang. Aksi berisiko (pulihkan database, rekonsiliasi besar) menunggu
 * konfirmasi PIN pemilik dari pengguna.
 */

import { describePosLedger, type PosLedgerReport } from "./pos-ledger-audit.ts"

export type StepStatus = "pending" | "running" | "ok" | "warn" | "error" | "skipped"

export type StepFix = { action: string; label: string; needsPin: boolean }

export type CheckStep = {
  id: string
  title: string
  status: StepStatus
  message: string
  fix?: StepFix | null
  autoFixed?: string
  data?: Record<string, unknown>
}

export type ServerCheckResult = {
  id: string
  title: string
  status: "ok" | "warn" | "error"
  message: string
  fix?: StepFix | null
  data?: Record<string, unknown>
}

export type ProbeResult = {
  ok: boolean
  latencyMs: number
  error?: string
  health?: { status?: string; db?: string; time?: string; lanAddresses?: string[]; version?: string } | null
}

export type LanFirewallStatus = { supported: boolean; ruleExists: boolean; publicNetworks: string[]; detail: string }

export type SystemCheckDeps = {
  role: "master" | "slave"
  isDesktop: boolean
  masterHost: string
  probe(): Promise<ProbeResult>
  sidecarHealthy?(): Promise<boolean>
  /** Master PC (Windows desktop): Windows network category + firewall rule for TCP 8787. */
  lanFirewall?(): Promise<LanFirewallStatus>
  restartSidecar?(): Promise<void>
  /** Pre-repair backup; the server may return a recent verified one (`reused`) instead of a new copy. */
  backup(): Promise<{ name: string; reused?: boolean }>
  serverChecks(clientTime: string): Promise<ServerCheckResult[]>
  reconcileApply(): Promise<{ applied: number }>
  outbox(): { pending: number; dead: number }
  flushOutbox(): Promise<number>
  /** Rekonsiliasi ledger kasir (opsional — dilewati bila tidak diisi). */
  posLedger?: () => Promise<PosLedgerReport>
  /** PC master: penerimaan barang yang dibatalkan tetapi jurnalnya belum dibalik (opsional). */
  grReversalCheck?: () => { count: number; numbers: string[] }
  licence(): { status: "ok" | "warn" | "error"; message: string }
  now(): Date
}

/** Satu backup cek per 30 menit di sesi aplikasi ini. Salinan lebih baru tetap lewat tombol "Backup sekarang". */
const CHECK_BACKUP_REUSE_MS = 30 * 60 * 1000
let recentCheckBackup: { at: number; name: string } | null = null

export function resetCheckBackupMemory(): void {
  recentCheckBackup = null
}

export const STEP_TITLES: Record<string, string> = {
  service: "Layanan PC master",
  lan: "Jaringan ke PC master",
  lan_access: "Akses LAN dari PC kasir",
  backup_now: "Backup sebelum perbaikan",
  db: "Database",
  backup: "Backup",
  disk: "Ruang disk",
  sync_log: "Riwayat sync",
  clock: "Jam komputer",
  stock: "Stok vs kartu stok",
  shifts: "Shift kasir",
  invariants: "Kerapian data",
  costing: "HPP & laba kotor",
  sync_batch: "Sync penerimaan barang",
  queue: "Antrean kirim ke master",
  pos_ledger: "Nota kasir vs master",
  gr_reversal: "Jurnal pembalik penerimaan barang (GRN)",
  licence: "Lisensi",
}

/** Kemungkinan penyebab master tak terjangkau — bahasa kasir, urut dari yang paling sering. */
export function lanCauses(masterHost: string): string[] {
  return [
    "PC master mati atau aplikasi di PC master belum dibuka",
    "Kabel LAN / Wi-Fi PC ini atau PC master terlepas",
    `Alamat IP PC master berubah (sekarang diisi: ${masterHost || "-"}). Lihat IP di PC master: Pengaturan → Peran LAN`,
    "Windows Firewall di PC master memblokir port 8787 (lihat panduan operator)",
  ]
}

/** Fixes the panel may run without asking: no PIN, not restore, not the manual-only sync batch repair. */
export function isSafeFix(fix: StepFix): boolean {
  // repair-sync-batch hanya diklik manual: jangan restart/antre ulang tiap cek.
  // fix-firewall membuka jendela izin Windows (UAC): hanya bila pemilik menekan tombolnya.
  // repair-gr-reversal memposting jurnal keuangan: hanya setelah pemilik mengonfirmasi.
  return (
    !fix.needsPin &&
    fix.action !== "restore" &&
    fix.action !== "repair-sync-batch" &&
    fix.action !== "fix-firewall" &&
    fix.action !== "repair-gr-reversal"
  )
}

/** Steps whose fix runs automatically after a check: only safe fixes on yellow/red steps. */
export function autoFixSteps<T extends Pick<CheckStep, "status" | "fix">>(steps: T[]): T[] {
  return steps.filter((s) => s.fix && (s.status === "warn" || s.status === "error") && isSafeFix(s.fix))
}

/** Ping still answers when port 8787 is blocked, so check the Windows side explicitly. */
export function describeLanAccess(access: LanFirewallStatus): Pick<CheckStep, "status" | "message" | "fix"> {
  const problems: string[] = []
  if (access.publicNetworks.length > 0) {
    problems.push(`jaringan Windows "${access.publicNetworks.join(", ")}" bertipe Public (PC kasir diblokir)`)
  }
  if (!access.ruleExists) problems.push("aturan firewall LUNAKERAS ERP untuk port 8787 tidak ada")
  if (problems.length === 0) {
    return { status: "ok", message: "Jaringan Private dan aturan firewall port 8787 aktif — PC kasir bisa terhubung.", fix: null }
  }
  return {
    status: "warn",
    message: `PC kasir bisa gagal terhubung walau ping berhasil: ${problems.join("; ")}. Tekan tombol perbaikan lalu setujui izin administrator Windows.`,
    fix: { action: "fix-firewall", label: "Perbaiki akses LAN (izin Windows)", needsPin: false },
  }
}

export function worstStatus(steps: Pick<CheckStep, "status">[]): "ok" | "warn" | "error" {
  if (steps.some((s) => s.status === "error")) return "error"
  if (steps.some((s) => s.status === "warn")) return "warn"
  return "ok"
}

export function summaryText(steps: Pick<CheckStep, "status">[]): string {
  const w = worstStatus(steps)
  if (w === "ok") return "Semua beres. Toko siap dipakai."
  if (w === "warn") return "Toko tetap bisa dipakai, tetapi ada hal yang perlu dibereskan (lihat tanda kuning)."
  return "Ada masalah serius (tanda merah). Ikuti saran di bawah; bila belum beres, ekspor paket support dan kirim ke teknisi."
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export async function runSystemCheck(deps: SystemCheckDeps, onUpdate: (steps: CheckStep[]) => void): Promise<CheckStep[]> {
  const steps: CheckStep[] = []
  const emit = () => onUpdate(steps.map((s) => ({ ...s })))
  const add = (id: string, init: Partial<CheckStep> = {}): CheckStep => {
    const step: CheckStep = { id, title: STEP_TITLES[id] ?? id, status: "running", message: "Memeriksa…", ...init }
    steps.push(step)
    emit()
    return step
  }
  const set = (step: CheckStep, patch: Partial<CheckStep>) => {
    Object.assign(step, patch)
    emit()
  }

  // 1) Layanan (PC master desktop) / jaringan (PC kasir).
  let probe = await deps.probe()
  if (deps.role === "master") {
    const step = add("service")
    let healthy = probe.ok
    if (deps.sidecarHealthy) healthy = healthy && (await deps.sidecarHealthy().catch(() => false))
    if (!healthy && deps.restartSidecar) {
      set(step, { message: "Layanan tidak menjawab — menjalankan ulang…" })
      try {
        await deps.restartSidecar()
        probe = await deps.probe()
        healthy = probe.ok
        if (healthy) step.autoFixed = "Layanan dijalankan ulang otomatis"
      } catch (error) {
        set(step, { status: "error", message: errText(error) })
      }
    }
    if (step.status === "running") {
      const ips = probe.health?.lanAddresses?.length ? probe.health.lanAddresses.join(", ") : "-"
      set(
        step,
        healthy
          ? { status: "ok", message: `Layanan berjalan (${probe.latencyMs} ms). IP PC master untuk diisi di PC kasir: ${ips} port 8787.` }
          : {
              status: "error",
              message: "Layanan PC master tidak menjawab. Tutup lalu buka ulang aplikasi; bila tetap gagal, restart Windows.",
              fix: deps.restartSidecar ? { action: "restart-service", label: "Jalankan ulang layanan", needsPin: false } : null,
            },
      )
    }
    if (deps.lanFirewall) {
      const access = await deps.lanFirewall().catch(() => null)
      if (access?.supported) set(add("lan_access"), describeLanAccess(access))
    }
  } else {
    const step = add("lan")
    set(
      step,
      probe.ok
        ? { status: probe.latencyMs > 800 ? "warn" : "ok", message: probe.latencyMs > 800 ? `PC master terhubung tetapi lambat (${probe.latencyMs} ms). Periksa kabel/Wi-Fi.` : `PC master terhubung (${probe.latencyMs} ms).` }
        : {
            status: "error",
            message: `PC master tidak terjangkau. Penjualan tetap disimpan di PC ini dan dikirim otomatis. Kemungkinan penyebab: ${lanCauses(deps.masterHost).join("; ")}.`,
          },
    )
  }

  const serverUp = probe.ok
  const dbHealthy = serverUp && (probe.health?.db ?? "ok") === "ok"

  // 2) Backup dulu, selalu (kecuali database rusak — backup sehat terakhir dipakai).
  const bstep = add("backup_now")
  if (!serverUp) set(bstep, { status: "skipped", message: "Dilewati — PC master tidak terjangkau." })
  else if (!dbHealthy) set(bstep, { status: "skipped", message: "Database rusak — backup baru tidak dibuat agar backup sehat terakhir tidak tertimpa." })
  else {
    try {
      const fresh = recentCheckBackup && deps.now().getTime() - recentCheckBackup.at < CHECK_BACKUP_REUSE_MS
      if (fresh && recentCheckBackup) {
        set(bstep, {
          status: "ok",
          message: `Backup terbaru masih baru (kurang dari 30 menit), dipakai lagi: ${recentCheckBackup.name}`,
        })
      } else {
        const b = await deps.backup()
        recentCheckBackup = { at: deps.now().getTime(), name: b.name }
        set(
          bstep,
          b.reused
            ? { status: "ok", message: `Backup terbaru masih baru (kurang dari 30 menit), dipakai lagi: ${b.name}` }
            : { status: "ok", message: `Backup dibuat & diverifikasi: ${b.name}` },
        )
      }
    } catch (error) {
      const msg = errText(error)
      const sessionLost = /sesi cek & perbaiki sistem berakhir/i.test(msg)
      set(
        bstep,
        sessionLost
          ? {
              status: "warn",
              message:
                "Sesi perbaikan terputus karena layanan sempat dijalankan ulang. Data toko tidak rusak — masukkan PIN lagi lalu tekan Cek ulang.",
            }
          : {
              status: "error",
              message: `Backup gagal: ${msg}. Jangan lanjut perbaikan sebelum backup berhasil.`,
            },
      )
    }
  }

  // 3) Cek di server.
  if (serverUp && bstep.status !== "error") {
    const holder = add("server", { title: "Pemeriksaan data di PC master" })
    try {
      const results = await deps.serverChecks(deps.now().toISOString())
      steps.splice(steps.indexOf(holder), 1)
      for (const r of results) {
        const step: CheckStep = { id: r.id, title: r.title || STEP_TITLES[r.id] || r.id, status: r.status, message: r.message, fix: r.fix ?? null, data: r.data }
        steps.push(step)
        if (r.id === "stock" && r.status === "warn" && r.fix?.action === "reconcile" && !r.fix.needsPin) {
          try {
            const res = await deps.reconcileApply()
            step.status = "ok"
            step.autoFixed = `Kartu stok ${res.applied} barang dilengkapi (qty barang tidak diubah)`
            step.fix = null
          } catch (error) {
            step.message += ` (perbaikan otomatis gagal: ${errText(error)})`
          }
        }
      }
      emit()
    } catch (error) {
      set(holder, { status: "error", message: `Pemeriksaan gagal: ${errText(error)}` })
    }
  }

  // 4) Antrean kirim (penjualan offline).
  const q = add("queue")
  let { pending, dead } = deps.outbox()
  if (pending > 0 && serverUp) {
    try {
      pending = await deps.flushOutbox()
      dead = deps.outbox().dead
      if (pending === 0) q.autoFixed = "Antrean dikirim ulang ke master"
    } catch {
      /* tetap tertunda */
    }
  }
  set(
    q,
    dead > 0
      ? { status: "warn", message: `${dead} transaksi ditolak master dan perlu dicek supervisor (Pengaturan → Peran LAN → Sync sekarang).${pending ? ` ${pending} masih menunggu dikirim.` : ""} Auto-sync juga akan mencoba lagi di latar belakang.`, fix: { action: "requeue", label: "Sync sekarang", needsPin: false } }
      : pending > 0
        ? { status: serverUp ? "warn" : "ok", message: `${pending} transaksi menunggu dikirim ke master — aman tersimpan di PC ini dan terkirim otomatis saat terhubung.` }
        : { status: "ok", message: "Tidak ada transaksi tertunda." },
  )

  // 4b) Nomor struk, antrean basi, selisih jumlah/nominal dengan master.
  if (deps.posLedger) {
    const ledger = add("pos_ledger")
    try {
      const view = describePosLedger(await deps.posLedger())
      set(ledger, { status: view.status, message: view.message, fix: view.fix })
    } catch (error) {
      set(ledger, { status: "warn", message: `Pemeriksaan nota kasir gagal: ${errText(error)}` })
    }
  }

  // 4c) Penerimaan barang dibatalkan tanpa jurnal pembalik (data lama).
  if (deps.grReversalCheck) {
    const gr = add("gr_reversal")
    try {
      const found = deps.grReversalCheck()
      set(
        gr,
        found.count > 0
          ? {
              status: "warn",
              message: `${found.count} penerimaan barang dibatalkan, tetapi jurnal Persediaan/Utang-nya belum dibalik (${found.numbers.slice(0, 5).join(", ")}${found.count > 5 ? ", …" : ""}). Neraca masih menghitung barang & utang itu.`,
              fix: { action: "repair-gr-reversal", label: "Posting jurnal pembalik", needsPin: true },
            }
          : { status: "ok", message: "Semua penerimaan barang yang dibatalkan sudah punya jurnal pembalik." },
      )
    } catch (error) {
      set(gr, { status: "warn", message: `Pemeriksaan jurnal pembalik gagal: ${errText(error)}` })
    }
  }

  // 5) Lisensi.
  const lic = deps.licence()
  add("licence", { status: lic.status, message: lic.message })

  return steps
}
