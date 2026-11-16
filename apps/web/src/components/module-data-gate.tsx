import { useCallback, useEffect, useState, type ReactNode } from "react"
import { useLocation } from "react-router-dom"
import { AlertCircleIcon, Loader2Icon, RefreshCwIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  pendingModuleHydration,
  resetHydrationSession,
  bindingsForModules,
  setFullInventoryHydrateAllowed,
} from "@/lib/business-collections"
import {
  getExtraHydrateCollectionsForPath,
  getModuleIdsForPath,
} from "@/lib/erp-modules"
import { isBrowserServerOnly } from "@/lib/runtime-mode"

const GATE_TIMEOUT_MS = 5000
/** Unduhan katalog penuh (puluhan ribu SKU, server-only) butuh waktu lebih lama dari modul biasa. */
const FULL_CATALOG_GATE_TIMEOUT_MS = 90_000

/** Modul yang membaca daftar katalog lengkap; POS, dasbor, dan sisanya memakai pencarian/ringkasan dari master. */
const FULL_CATALOG_MODULES = new Set(["inventory", "procurement", "manufacturing", "sales"])
const CATALOG_FREE_PATHS = new Set(["/inventory", "/inventory/stock", "/sales/legacy-archive"])
/** Hanya klien server-only: laporan valuasi dihitung di master (PC dengan salinan lokal tetap memakai salinannya). */
const SERVER_ONLY_CATALOG_FREE_PATHS = new Set(["/inventory/valuation"])
function needsFullCatalog(key: string, pathname: string): boolean {
  // Master Item memuat per halaman dari master (server-only); tidak perlu salinan penuh.
  if (pathname.replace(/\/+$/, "") === "/inventory") return false
  const [modulePart = ""] = key.split("|")
  return modulePart.split(",").some((id) => FULL_CATALOG_MODULES.has(id))
}

type GateStatus = "loading" | "ready" | "failed"

function moduleKeyForPath(pathname: string): string {
  // POS hanya butuh data inti (sudah dimuat saat boot) — jangan pernah ditahan.
  if (pathname.startsWith("/pos")) return ""
  const modules = getModuleIdsForPath(pathname).join(",")
  const extra = getExtraHydrateCollectionsForPath(pathname).join("+")
  return extra ? `${modules}|${extra}` : modules
}

/**
 * B30: data modul dimuat saat dibutuhkan. Saat rute modul dibuka dan datanya
 * belum ter-hydrate di sesi ini, tunggu sebentar (maks. 5 dtk). Timeout/gagal
 * menampilkan error + Retry — bukan unlock diam-diam sebagai sukses.
 */
export function ModuleDataGate({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const moduleKey = moduleKeyForPath(pathname)
  // Master Item (per halaman dari master), tampilan stok (tabel berhalaman dari master), dan arsip nota lama (SystemApi) tidak memakai salinan katalog.
  const barePath = pathname.replace(/\/+$/, "")
  const catalogFreePath = CATALOG_FREE_PATHS.has(barePath) || (isBrowserServerOnly() && SERVER_ONLY_CATALOG_FREE_PATHS.has(barePath))
  // POS: siap di first frame (hindari spinner satu frame).
  const [readyFor, setReadyFor] = useState<string | null>(() =>
    moduleKey === "" ? "" : null,
  )
  const [status, setStatus] = useState<GateStatus>(() =>
    moduleKey === "" ? "ready" : "loading",
  )
  const [retryToken, setRetryToken] = useState(0)

  const runHydration = useCallback((key: string, isRetry: boolean, path: string) => {
    // POS dan dasbor membaca katalog langsung dari master; halaman modul non-POS boleh memuat penuh.
    setFullInventoryHydrateAllowed(needsFullCatalog(key, path))
    if (!key) {
      setReadyFor("")
      setStatus("ready")
      return () => {}
    }
    let cancelled = false
    setStatus("loading")
    setReadyFor(null)

    const [modulePart, extraPart = ""] = key.split("|")
    const moduleIds = modulePart.split(",").filter(Boolean)
    const fullCatalog = needsFullCatalog(key, path)
    // `inventory` termasuk modul inti (hydrate saat boot, dilewati di server-only); minta eksplisit di sini.
    const extraCollections = [
      ...extraPart.split("+").filter(Boolean),
      ...(fullCatalog && isBrowserServerOnly() ? ["inventory"] : []),
    ]
    if (isRetry) {
      const collections = [
        ...bindingsForModules(moduleIds).map((b) => b.collection),
        ...extraCollections,
      ]
      resetHydrationSession(collections)
    }

    const pending = pendingModuleHydration(moduleIds, extraCollections)
    if (!pending) {
      setReadyFor(key)
      setStatus("ready")
      return () => {
        cancelled = true
      }
    }

    const timer = setTimeout(() => {
      if (cancelled) return
      setStatus("failed")
    }, fullCatalog && isBrowserServerOnly() ? FULL_CATALOG_GATE_TIMEOUT_MS : GATE_TIMEOUT_MS)

    void pending
      .then(() => {
        if (cancelled) return
        clearTimeout(timer)
        setReadyFor(key)
        setStatus("ready")
      })
      .catch(() => {
        if (cancelled) return
        clearTimeout(timer)
        setStatus("failed")
      })

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [])

  useEffect(() => {
    return runHydration(moduleKey, retryToken > 0, catalogFreePath ? "/inventory" : "")
  }, [moduleKey, retryToken, runHydration, catalogFreePath])

  if (status === "failed") {
    return (
      <div
        className="flex min-h-[40vh] flex-col items-center justify-center gap-3 px-4 text-center"
        data-testid="module-data-gate"
        data-status="failed"
      >
        <AlertCircleIcon className="size-8 text-destructive" />
        <div className="space-y-1">
          <p className="text-sm font-medium">Gagal memuat data modul</p>
          <p className="max-w-sm text-xs text-muted-foreground">
            {isBrowserServerOnly()
              ? "Master tidak terjangkau. Di mode browser tidak ada cache bisnis yang bisa dipakai sebagai sumber kebenaran — coba lagi saat master online."
              : "Server mungkin offline atau lambat. Coba lagi, atau lanjut dengan data lokal yang sudah ada."}
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button
            type="button"
            size="sm"
            onClick={() => setRetryToken((n) => n + 1)}
          >
            <RefreshCwIcon data-icon="inline-start" />
            Coba lagi
          </Button>
          {!isBrowserServerOnly() ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                setReadyFor(moduleKey)
                setStatus("ready")
              }}
            >
              Lanjut dengan cache
            </Button>
          ) : null}
        </div>
      </div>
    )
  }

  if (status === "loading" || readyFor !== moduleKey) {
    return (
      <div
        className="flex min-h-[40vh] items-center justify-center gap-2 text-sm text-muted-foreground"
        data-testid="module-data-gate"
        data-status="loading"
      >
        <Loader2Icon className="size-4 animate-spin" /> Memuat data modul…
      </div>
    )
  }

  return <>{children}</>
}
