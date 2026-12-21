import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { AlertCircleIcon, InfoIcon, RefreshCwIcon } from "lucide-react"
import { MasterOfflineState } from "@/components/master-offline-state"
import { PageSkeleton } from "@/components/loading-skeletons"
import { Button } from "@starter/ui/button"
import {
  getAccessSkippedCollections,
  pendingNamedHydration,
  resetHydrationSession,
  bindingsForModules,
  setFullGlHydrateAllowed,
  setFullInventoryHydrateAllowed,
} from "@/lib/business-collections"
import {
  getExtraHydrateCollectionsForPath,
  getModuleIdsForPath,
  getRequiredCollectionsForPath,
} from "@/lib/erp-modules"
import { isBrowserServerOnly } from "@/lib/runtime-mode"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { LAN_RECONNECTED_EVENT, LAN_STATUS_EVENT, getLanStatus } from "@/lib/lan-status"
import { clearSession } from "@/lib/auth"
import { appNavigate } from "@/lib/app-navigate"
import {
  classifyHydrateError,
  HydrateGateError,
  hydrateFailureCopy,
  type HydrateFailReason,
} from "@/lib/hydrate-failure"
import {
  GATE_PROGRESS_AFTER_MS,
  accessNoteText,
  buildGateKey,
  gateTimeoutMs,
  parseGateKey,
  progressText,
} from "@/lib/module-data-gate-policy"

/** Modul yang membaca daftar katalog lengkap; POS, dasbor, dan sisanya memakai pencarian/ringkasan dari master. */
const FULL_CATALOG_MODULES = new Set(["inventory", "procurement", "manufacturing", "sales"])
const CATALOG_FREE_PATHS = new Set(["/inventory", "/inventory/stock", "/sales/legacy-archive"])
/** Klien jarak jauh (browser & PC kasir slave): laporan valuasi dihitung di master; PC master memakai database lokalnya. */
const SERVER_ONLY_CATALOG_FREE_PATHS = new Set(["/inventory/valuation"])
function needsFullCatalog(key: string, pathname: string): boolean {
  // Master Item memuat per halaman dari master (server-only); tidak perlu salinan penuh.
  if (pathname.replace(/\/+$/, "") === "/inventory") return false
  return parseGateKey(key).moduleIds.some((id) => FULL_CATALOG_MODULES.has(id))
}

type GateStatus = "loading" | "ready" | "failed"

/** Halaman yang membaca master langsung (kartu punya status offline sendiri) tidak digerbang untuk klien jarak jauh. */
const DIRECT_READ_PREFIXES = ["/dashboard", "/analytics"]
/** Pengaturan tetap terbuka saat master putus: di sinilah alamat master diperbaiki. */
const OFFLINE_EXEMPT_PREFIXES = ["/settings", "/users"]
function pathStartsWith(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
}

function moduleKeyForPath(pathname: string): string {
  // POS hanya butuh data inti (sudah dimuat saat boot) — jangan pernah ditahan.
  if (pathname.startsWith("/pos")) return ""
  if (isLanSlaveDevice() && pathStartsWith(pathname, DIRECT_READ_PREFIXES)) return ""
  return buildGateKey({
    // Halaman terpetakan hanya menunggu koleksinya sendiri; yang belum terpetakan memakai seluruh koleksi modul.
    required: getRequiredCollectionsForPath(pathname),
    moduleIds: getModuleIdsForPath(pathname),
    extra: getExtraHydrateCollectionsForPath(pathname),
  })
}

/** Koleksi yang harus siap sebelum halaman tampil, untuk kunci gerbang ini. */
function collectionsForKey(key: string, fullCatalog: boolean): string[] {
  const parsed = parseGateKey(key)
  return [
    ...bindingsForModules(parsed.moduleIds).map((b) => b.collection),
    ...parsed.collections,
    // `inventory` termasuk modul inti (hydrate saat boot, dilewati di server-only); minta eksplisit di sini.
    ...(fullCatalog && isBrowserServerOnly() ? ["inventory"] : []),
  ]
}

/**
 * B30: data modul dimuat saat dibutuhkan. Saat rute dibuka dan datanya belum ter-hydrate di sesi ini, gerbang
 * menunggu koleksi yang dibutuhkan halaman itu saja. Klien browser menunggu hingga 60 dtk dan menampilkan progres
 * setelah 5 dtk; kegagalan menampilkan penyebab yang sebenarnya (sesi habis, peran, koneksi, penyimpanan) + Coba lagi.
 * Koleksi yang dilewati karena hak akses bukan kegagalan: halaman tampil dengan keterangan akses.
 */
export function ModuleDataGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const moduleKey = moduleKeyForPath(pathname)
  // Master Item (per halaman dari master), tampilan stok (tabel berhalaman dari master), dan arsip nota lama (SystemApi) tidak memakai salinan katalog.
  const barePath = pathname.replace(/\/+$/, "")
  const catalogFreePath = CATALOG_FREE_PATHS.has(barePath) || (isLanSlaveDevice() && SERVER_ONLY_CATALOG_FREE_PATHS.has(barePath))
  // Laporan keuangan menghitung dari seluruh jurnal; halaman lain di browser cukup jendela jurnal terbaru.
  const fullGl = barePath === "/finance/statements"
  // POS: siap di first frame (hindari spinner satu frame).
  const [readyFor, setReadyFor] = useState<string | null>(() =>
    moduleKey === "" ? "" : null,
  )
  const [status, setStatus] = useState<GateStatus>(() =>
    moduleKey === "" ? "ready" : "loading",
  )
  const [failure, setFailure] = useState<HydrateFailReason | null>(null)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [showProgress, setShowProgress] = useState(false)
  const [accessNote, setAccessNote] = useState<string | null>(null)
  const [retryToken, setRetryToken] = useState(0)
  // Klien jarak jauh tidak punya salinan yang boleh dipakai: master putus → "Master tidak terhubung".
  const strict = isLanSlaveDevice()
  const [lanOffline, setLanOffline] = useState(() => strict && getLanStatus() === "offline")

  useEffect(() => {
    if (!strict) return
    const onStatus = (event: Event) => {
      const status = (event as CustomEvent<{ status?: string }>).detail?.status
      if (status) setLanOffline(status === "offline")
    }
    const onReconnect = () => {
      setLanOffline(false)
      setRetryToken((n) => n + 1)
    }
    window.addEventListener(LAN_STATUS_EVENT, onStatus)
    window.addEventListener(LAN_RECONNECTED_EVENT, onReconnect)
    return () => {
      window.removeEventListener(LAN_STATUS_EVENT, onStatus)
      window.removeEventListener(LAN_RECONNECTED_EVENT, onReconnect)
    }
  }, [strict])

  const runHydration = useCallback((key: string, isRetry: boolean, path: string, wantFullGl: boolean) => {
    // POS dan dasbor membaca katalog langsung dari master; halaman modul non-POS boleh memuat penuh.
    const fullCatalog = needsFullCatalog(key, path)
    setFullInventoryHydrateAllowed(fullCatalog)
    setFullGlHydrateAllowed(wantFullGl)
    if (!key) {
      setReadyFor("")
      setStatus("ready")
      setAccessNote(null)
      return () => {}
    }
    let cancelled = false
    setStatus("loading")
    setReadyFor(null)
    setFailure(null)
    setProgress(null)
    setShowProgress(false)
    setAccessNote(null)

    const collections = collectionsForKey(key, fullCatalog)
    if (isRetry) resetHydrationSession(collections)

    const onReady = () => {
      setAccessNote(accessNoteText(getAccessSkippedCollections(collections)))
      setReadyFor(key)
      setStatus("ready")
    }

    const pending = pendingNamedHydration(
      collections,
      (done, total) => {
        if (!cancelled) setProgress({ done, total })
      },
      { strict: isLanSlaveDevice() },
    )
    if (!pending) {
      onReady()
      return () => {
        cancelled = true
      }
    }

    // Lambat bukan gagal: setelah 5 dtk tampilkan progres, tetap menunggu sampai batas waktu.
    const progressTimer = setTimeout(() => {
      if (!cancelled) setShowProgress(true)
    }, GATE_PROGRESS_AFTER_MS)
    const timeoutTimer = setTimeout(() => {
      if (cancelled) return
      setFailure("timeout")
      setStatus("failed")
    }, gateTimeoutMs({ browser: isBrowserServerOnly(), fullCatalog: fullCatalog && isBrowserServerOnly() }))
    const clearTimers = () => {
      clearTimeout(progressTimer)
      clearTimeout(timeoutTimer)
    }

    void pending
      .then(() => {
        if (cancelled) return
        clearTimers()
        onReady()
      })
      .catch((error: unknown) => {
        if (cancelled) return
        clearTimers()
        setFailure(error instanceof HydrateGateError ? error.reason : classifyHydrateError(error))
        setStatus("failed")
      })

    return () => {
      cancelled = true
      clearTimers()
    }
  }, [])

  useEffect(() => {
    return runHydration(moduleKey, retryToken > 0, catalogFreePath ? "/inventory" : "", fullGl)
  }, [moduleKey, retryToken, runHydration, catalogFreePath, fullGl])

  if (strict && moduleKey !== "" && !pathStartsWith(pathname, OFFLINE_EXEMPT_PREFIXES)) {
    const needsMaster = collectionsForKey(moduleKey, false).length > 0
    if (lanOffline && needsMaster) {
      return <MasterOfflineState kind="offline" onRetry={() => setRetryToken((n) => n + 1)} testId="module-data-gate" />
    }
  }

  if (status === "failed") {
    const copy = hydrateFailureCopy(failure ?? "network")
    if (strict && (failure === "network" || failure === "timeout")) {
      return <MasterOfflineState kind="offline" onRetry={() => setRetryToken((n) => n + 1)} testId="module-data-gate" />
    }
    return (
      <div
        className="flex min-h-[40vh] flex-col items-center justify-center gap-3 px-4 text-center"
        data-testid="module-data-gate"
        data-status="failed"
        data-reason={failure ?? "network"}
      >
        <AlertCircleIcon className="size-8 text-destructive" />
        <div className="space-y-1">
          <p className="text-sm font-medium">{copy.title}</p>
          <p className="max-w-sm text-xs text-muted-foreground">{copy.text}</p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {copy.needsLogin ? (
            <Button
              type="button"
              size="sm"
              onClick={() => {
                clearSession()
                appNavigate(navigate, "/login", { replace: true })
              }}
            >
              Login ulang
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant={copy.needsLogin ? "outline" : "default"}
            onClick={() => setRetryToken((n) => n + 1)}
          >
            <RefreshCwIcon data-icon="inline-start" />
            Coba lagi
          </Button>
          {!strict ? (
            // PC master membaca database-nya sendiri; hanya klien jarak jauh yang tidak boleh memakai salinan.
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setReadyFor(moduleKey)
                setStatus("ready")
              }}
            >
              Lanjut dengan data lokal
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  if (status === "loading" || readyFor !== moduleKey) {
    const label = showProgress ? progressText(pathname, progress) : "Memuat data modul"
    return (
      <>
        <PageSkeleton testId="module-data-gate" data-status="loading" label={label} />
        {showProgress ? (
          <p
            className="px-4 pb-4 text-center text-xs text-muted-foreground md:px-6"
            data-testid="module-data-gate-progress"
            role="status"
          >
            {label}
          </p>
        ) : null}
      </>
    )
  }

  return (
    <>
      {accessNote ? (
        <p
          className="mx-4 mt-3 flex items-start gap-2 rounded-md border bg-muted/40 px-3 py-2 text-xs text-muted-foreground md:mx-6"
          data-testid="module-data-gate-access-note"
        >
          <InfoIcon className="mt-0.5 size-3.5 shrink-0" />
          {accessNote}
        </p>
      ) : null}
      {children}
    </>
  )
}
