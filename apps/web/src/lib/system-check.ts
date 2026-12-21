/**
 * R10: klien API "Cek & Perbaiki Sistem" + perakitan dependensi browser/desktop.
 * PC master → jalur darurat loopback `/system/emergency/*` (tetap jalan walau database
 * rusak / belum login). PC kasir → `/system/*` dengan token perangkat.
 */
import {
  ensureLanDeviceToken,
  loadLanDeviceToken,
  loadLanMasterHost,
  resolveLanApiBaseUrl,
  resolveLanDeviceRole,
} from "@/lib/lan-role-store"
import { lanDiagnostics } from "@/lib/lan-status"
import { lanUserSessionHeaders } from "@/lib/lan-user-session"
import { posOutboxDeadCount, posOutboxPendingCount, flushPosOutbox, requeuePosDeadLetters, fetchSalesDigest, posOutboxTiming } from "@/lib/pos-master-sync"
import { auditSaleNumbers, ledgerTotals, staleOutboxCount, type PosLedgerReport } from "@/lib/pos-ledger-audit"
import {
  loadOutboxFailureLog,
  outboxFailureReportText,
  outboxFailureSupportView,
  summarizeOutboxFailures,
} from "@/lib/pos-outbox-failure-log"
import { getRegisterCode, loadPosSales } from "@/lib/pos-sales-store"
import { listGrsMissingReversal } from "@/lib/gr-reversal"
import type { CheckStep, LanFirewallStatus, ProbeResult, ServerCheckResult, SystemCheckDeps } from "@/lib/system-check-core"

export { isDesktopRuntime, saveBlob } from "@/lib/save-blob"
import { isDesktopRuntime } from "@/lib/save-blob"

export class SystemApiError extends Error {
  readonly status: number
  readonly body: unknown
  constructor(message: string, status: number, body: unknown) {
    super(message)
    this.status = status
    this.body = body
  }
}

export type BackupFile = { name: string; kind: string; bytes: number; modifiedAt: string }

/** Opsi snapshot data keuangan pada paket support (tanggal YYYY-MM-DD; kosong = 90 hari terakhir). */
export type SupportBundleOptions = { includeFinanceSnapshot?: boolean; dateFrom?: string; dateTo?: string }

export class SystemApi {
  readonly base: string
  readonly emergency: boolean
  token: string | null = null

  constructor(base: string, emergency: boolean) {
    this.base = base.replace(/\/$/, "")
    this.emergency = emergency
  }

  static forThisDevice(): SystemApi | null {
    const base = resolveLanApiBaseUrl()
    if (!base) return null
    return new SystemApi(base, resolveLanDeviceRole() === "master")
  }

  private prefix(): string {
    return this.emergency ? "/system/emergency" : "/system"
  }

  private async headers(): Promise<Record<string, string>> {
    const h: Record<string, string> = { "content-type": "application/json" }
    if (!this.emergency) {
      const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
      if (token) h["x-device-token"] = token
      Object.assign(h, lanUserSessionHeaders())
    }
    if (this.token) h["x-system-token"] = this.token
    return h
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const res = await fetch(`${this.base}${this.prefix()}${path}`, {
      method,
      headers: await this.headers(),
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = text
    }
    if (!res.ok) {
      const msg = (parsed as { message?: unknown })?.message
      let message =
        typeof msg === "string"
          ? msg
          : typeof (msg as { message?: unknown })?.message === "string"
            ? String((msg as { message: string }).message)
            : `HTTP ${res.status}`
      // Express 404 default ("Cannot POST /…") biasanya berarti sidecar Nest
      // masih menjalankan build lama — restart app memuat dist terbaru.
      if (res.status === 404) {
        message = `Endpoint API tidak ditemukan (${this.prefix()}${path}). Tutup lalu buka ulang aplikasi desktop agar sidecar Nest memuat build terbaru.`
      }
      throw new SystemApiError(message, res.status, parsed)
    }
    return parsed as T
  }

  async auth(username: string, pin: string): Promise<{ username: string; role: string; expiresAt: string }> {
    const out = await this.request<{ token: string; username: string; role: string; expiresAt: string }>("POST", "/auth", { ownerUsername: username, ownerPin: pin })
    this.token = out.token
    return out
  }

  /** `reuseRecent`: the server returns a verified backup younger than 30 minutes instead of copying again. */
  backup(opts: { reuseRecent?: boolean } = {}) {
    return this.request<{ name: string; syncLogPruned?: number; reused?: boolean }>("POST", "/backup", {
      reason: "sebelum perbaikan",
      reuseRecent: opts.reuseRecent === true,
    })
  }
  async checks(clientTime: string) {
    return (await this.request<{ results: ServerCheckResult[] }>("POST", "/check", { clientTime })).results
  }
  backups() {
    return this.request<{ files: BackupFile[] }>("GET", "/backups")
  }

  /** Impor file besar lewat sidecar (bukan isi file di WebView). Selalu pakai token perangkat. */
  async migration<T>(method: string, path: string, body?: unknown): Promise<T> {
    const token = (await ensureLanDeviceToken().catch(() => null)) ?? loadLanDeviceToken()
    const headers: Record<string, string> = {}
    if (token) headers["x-device-token"] = token
    if (body !== undefined) headers["content-type"] = "application/json"
    const res = await fetch(`${this.base}/system/migration${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let parsed: unknown = null
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      parsed = text
    }
    if (!res.ok) {
      const msg = (parsed as { message?: unknown })?.message
      const message = typeof msg === "string" ? msg : `HTTP ${res.status}`
      throw new SystemApiError(message, res.status, parsed)
    }
    return parsed as T
  }
  diagnostics(clientTime?: string) {
    const q = clientTime ? `?clientTime=${encodeURIComponent(clientTime)}` : ""
    return this.request<{
      counts?: Record<string, number | null>
      db?: { bytes?: number | null; walBytes?: number | null; kind?: string }
    }>("GET", `/diagnostics${q}`)
  }
  pruneSyncLog(keepRows = 100_000) {
    return this.request<{
      deleted: number
      keepMinSeq: number
      latest: number
      keepRows: number
    }>("POST", "/prune-sync-log", { keepRows })
  }
  reconcile(apply: boolean, ownerPin?: string) {
    return this.request<{ applied?: number; lines?: unknown[]; needsPin?: boolean }>("POST", "/reconcile", { apply, ...(ownerPin ? { ownerPin } : {}) })
  }
  restore(name: string, ownerPin: string) {
    return this.request<{
      ok: boolean
      error?: string
      restoredFrom: string
      preRestore: string
      epoch?: number | null
      manifest?: { ok: boolean; mismatches?: string[]; restored?: { entities?: number } } | null
    }>("POST", "/restore", { name, ownerPin })
  }
  factoryReset(ownerUsername: string, ownerPin: string, confirmPhrase: string) {
    return this.request<{
      ok: boolean
      preReset: string
      epoch?: number | null
      message?: string
    }>("POST", "/factory-reset", { ownerUsername, ownerPin, confirmPhrase })
  }
  clockAck() {
    return this.request<{ ok: boolean }>("POST", "/clock/ack", {})
  }
  repairOrphanShifts() {
    return this.request<{ shiftsCreated: number; salesLinked: number }>("POST", "/repair-orphan-shifts", {})
  }
  repairCosting() {
    return this.request<{
      hppFilled: number
      saleLinesFilled: number
      salesTouched: number
      shiftsFixed: string[]
    }>("POST", "/repair-costing", {})
  }
  repairReturnDrawer() {
    return this.request<{
      linked: number
      toOpenShift: number
      adjustments: number
      unresolved: number
      unresolvedReported: number
      shiftsAffected: string[]
      returnDatesLinked?: number
    }>("POST", "/repair-return-drawer", {})
  }
  settings() {
    return this.request<{ extraBackupDir: string | null }>("GET", "/settings")
  }
  updateSettings(extraBackupDir: string | null) {
    return this.request<{ extraBackupDir: string | null }>("PUT", "/settings", { extraBackupDir })
  }
  report(steps: CheckStep[]) {
    return this.request<{ ok: boolean }>("POST", "/report", {
      report: { at: new Date().toISOString(), role: resolveLanDeviceRole(), steps: steps.map(({ id, title, status, message, autoFixed }) => ({ id, title, status, message, autoFixed })) },
    })
  }

  /**
   * Paket support (.zip) — tanpa rahasia; disaring lagi di server. `options.includeFinanceSnapshot`
   * menambah snapshot data keuangan (data pribadi diredaksi di server); default tidak disertakan.
   */
  async supportBundle(
    client: Record<string, unknown>,
    options?: SupportBundleOptions,
  ): Promise<{ blob: Blob; fileName: string; entries: string[] }> {
    const res = await fetch(`${this.base}${this.prefix()}/support-bundle`, {
      method: "POST",
      headers: await this.headers(),
      body: JSON.stringify(
        options?.includeFinanceSnapshot
          ? { client, includeFinanceSnapshot: true, dateFrom: options.dateFrom, dateTo: options.dateTo }
          : { client },
      ),
    })
    if (!res.ok) {
      const text = await res.text().catch(() => "")
      let message = `Gagal membuat paket support (HTTP ${res.status})`
      try {
        const parsed = text ? (JSON.parse(text) as { message?: unknown }) : null
        const raw = parsed?.message
        const detail =
          typeof raw === "string"
            ? raw
            : raw && typeof raw === "object" && typeof (raw as { message?: unknown }).message === "string"
              ? String((raw as { message: string }).message)
              : ""
        if (detail) message = detail
      } catch {
        if (text.trim()) message = text.trim().slice(0, 240)
      }
      throw new SystemApiError(message, res.status, text)
    }
    const disposition = res.headers.get("content-disposition") ?? ""
    const fileName = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "paket-support.zip"
    const entries = (res.headers.get("x-bundle-entries") ?? "").split(",").filter(Boolean)
    return { blob: await res.blob(), fileName, entries }
  }
}

export async function probeWithHealth(base: string | null, timeoutMs = 2500): Promise<ProbeResult> {
  if (!base) return { ok: false, latencyMs: 0, error: "Alamat PC master belum diatur" }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = performance.now()
  try {
    const res = await fetch(`${base}/health`, { signal: controller.signal, cache: "no-store" })
    const health = (await res.json().catch(() => null)) as ProbeResult["health"]
    return { ok: res.ok, latencyMs: Math.round(performance.now() - started), health }
  } catch (error) {
    return { ok: false, latencyMs: Math.round(performance.now() - started), error: error instanceof Error ? error.message : String(error) }
  } finally {
    clearTimeout(timer)
  }
}

/** Which PC produced the support bundle (server parts of a cashier bundle come from the master). */
export function supportSource(): "master" | "kasir" {
  return resolveLanDeviceRole() === "master" ? "master" : "kasir"
}

export function clientInfo(extra: Record<string, unknown> = {}): Record<string, unknown> {
  const role = resolveLanDeviceRole()
  return {
    source: supportSource(),
    role,
    appVersion: typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "",
    registerCode: getRegisterCode(),
    // Saved master address on a cashier PC (not secret; needed to diagnose "master offline").
    masterHost: role === "master" ? null : loadLanMasterHost() || null,
    // Local LAN status history + recent /health probes (works while the master is unreachable).
    lan: lanDiagnostics(),
    desktop: isDesktopRuntime(),
    userAgent: typeof navigator !== "undefined" ? navigator.userAgent : "",
    clientTime: new Date().toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    outbox: { pending: posOutboxPendingCount(), dead: posOutboxDeadCount() },
    // Why the queue does not drain (reasons, first blocking item, recent failures) — no payloads.
    outboxFailures: outboxFailureSupportView(loadOutboxFailureLog()),
    screen: typeof window !== "undefined" ? `${window.innerWidth}x${window.innerHeight}` : "",
    ...extra,
  }
}

/**
 * Support file built on this PC only (no master needed): used when a cashier PC cannot reach
 * the master, so the technician still gets this PC's version, saved master IP, LAN history and
 * outbox state. No sales data, tokens or PINs.
 */
export function localSupportFile(extra: Record<string, unknown> = {}): { blob: Blob; fileName: string } {
  const now = new Date()
  const wib = new Date(now.getTime() + 7 * 3_600_000).toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)
  const body = {
    note: "Paket support LOKAL dari PC kasir (dibuat tanpa PC master). Tidak berisi database, PIN, token, atau kata sandi.",
    createdAt: now.toISOString(),
    device: clientInfo(extra),
  }
  return {
    blob: new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }),
    fileName: `paket-support_${wib}-${supportSource()}-lokal.json`,
  }
}

export async function collectPosLedgerReport(): Promise<PosLedgerReport> {
  const sales = loadPosSales()
  const register = getRegisterCode()
  const audit = auditSaleNumbers(sales)
  const totals = ledgerTotals(sales, register)
  const timing = posOutboxTiming()
  const digest = await fetchSalesDigest(register)
  return {
    duplicates: audit.duplicates.length,
    gaps: audit.gaps.length,
    duplicateSample: audit.duplicates.slice(0, 3).map((row) => `${row.saleNo}×${row.count}`).join(", "),
    gapSample: audit.gaps
      .slice(0, 2)
      .map((gap) => `${gap.registerCode} ${gap.day} kurang ${gap.missing.length}`)
      .join(", "),
    stalePending: staleOutboxCount(timing.enqueuedTimes, Date.now()),
    dead: timing.dead,
    pending: timing.pending,
    localCount: totals.count,
    localNominal: totals.nominal,
    masterCount: digest && !digest.partial ? digest.count : null,
    masterNominal: digest && !digest.partial ? digest.nominal : null,
    masterPartial: Boolean(digest?.partial),
    failureText: timing.pending > 0 ? outboxFailureReportText(summarizeOutboxFailures(loadOutboxFailureLog())) : null,
  }
}

export function buildDeps(api: SystemApi, licence: SystemCheckDeps["licence"]): SystemCheckDeps {
  const role = resolveLanDeviceRole()
  const desktop = isDesktopRuntime()
  return {
    role,
    isDesktop: desktop,
    masterHost: loadLanMasterHost(),
    probe: () => probeWithHealth(api.base),
    sidecarHealthy:
      desktop && role === "master"
        ? async () => {
            const { invoke } = await import("@tauri-apps/api/core")
            await invoke("get_sidecar_health")
            return true
          }
        : undefined,
    lanFirewall:
      desktop && role === "master"
        ? async () => {
            const { invoke } = await import("@tauri-apps/api/core")
            return invoke<LanFirewallStatus>("lan_firewall_status")
          }
        : undefined,
    restartSidecar:
      desktop && role === "master"
        ? async () => {
            const { invoke } = await import("@tauri-apps/api/core")
            await invoke("restart_sidecar")
          }
        : undefined,
    backup: () => api.backup({ reuseRecent: true }),
    serverChecks: (t) => api.checks(t),
    reconcileApply: async () => ({ applied: Number((await api.reconcile(true)).applied ?? 0) }),
    outbox: () => ({ pending: posOutboxPendingCount(), dead: posOutboxDeadCount() }),
    // Cek & Perbaiki is a manual run: retry held items now.
    flushOutbox: () => flushPosOutbox({ force: true }),
    posLedger: () => collectPosLedgerReport(),
    // Journals live in this PC's store: only the master PC posts the counter-journals.
    grReversalCheck:
      role === "master"
        ? () => {
            const found = listGrsMissingReversal()
            return { count: found.length, numbers: found.map((r) => r.number) }
          }
        : undefined,
    licence,
    now: () => new Date(),
  }
}

export { requeuePosDeadLetters }
