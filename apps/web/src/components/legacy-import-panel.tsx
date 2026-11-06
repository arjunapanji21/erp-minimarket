"use client"

import { useState } from "react"
import { Link } from "react-router-dom"
import { FolderOpenIcon, Loader2Icon, PackageOpenIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { SystemApi } from "@/lib/system-check"
import { useTx } from "@/lib/i18n"

type SourceId = "software-minimarket" | "ipos5" | "lunakeras-pack"

type Kantor = { code: string; name: string; stockQty: number; skuCount: number }

type Preview = {
  source: SourceId
  fileName: string
  items: number
  vendors: number
  customers: number
  members: number
  hppZero: number
  emptyBarcode: number
  sales: { docs: number; from: string | null; to: string | null; total: number }
  purchases: { docs: number; from: string | null; to: string | null; total: number }
  kantor: Kantor[]
  conflicts: { sku: number; barcode: number; samples: { sku: string[]; barcode: string[] } }
  warnings: string[]
  notes: string[]
}

type Job = {
  id: string
  done: boolean
  error?: string
  percent: number
  detail: string
  result?: Preview | ApplyResult
}

type ApplyResult = {
  itemsCreated: number
  itemsUpdated: number
  itemsSkipped: number
  salesArchived: number
  purchasesArchived: number
  errorCount: number
  errors: Array<{ scope: string; message: string }>
  backupName: string
}

function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window
}

const SOURCES: Array<{ id: SourceId; label: string }> = [
  { id: "software-minimarket", label: "Software Minimarket (.sql)" },
  { id: "ipos5", label: "iPOS5 (.i5bu)" },
  { id: "lunakeras-pack", label: "Pack LUNAKERAS (.json)" },
]

export function LegacyImportPanel({
  ownerUsername,
  ownerPin,
  busy,
  setBusy,
}: {
  ownerUsername: string
  ownerPin: string
  busy: boolean
  setBusy: (value: boolean) => void
}) {
  const tx = useTx()
  const [source, setSource] = useState<SourceId>("software-minimarket")
  const [path, setPath] = useState("")
  const [mode, setMode] = useState<"skip" | "update">("skip")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [previewedKantor, setPreviewedKantor] = useState<string[]>(["*"])
  const [kantor, setKantor] = useState<string[]>(["*"])
  const [progress, setProgress] = useState("")
  const [result, setResult] = useState<ApplyResult | null>(null)

  async function browse() {
    try {
      const { open } = await import("@tauri-apps/plugin-dialog")
      const picked = await open({
        multiple: false,
        directory: false,
        filters: [{ name: "Backup aplikasi lama", extensions: ["sql", "i5bu", "json"] }],
      })
      if (typeof picked === "string") {
        setPath(picked)
        setPreview(null)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Could not open the file dialog", "Dialog file gagal dibuka"))
    }
  }

  async function waitJob(api: SystemApi, jobId: string): Promise<Job> {
    for (;;) {
      const job = await api.migration<Job>("GET", `/jobs/${encodeURIComponent(jobId)}`)
      setProgress(job.detail || `${job.percent}%`)
      if (job.done) return job
      await new Promise((resolve) => window.setTimeout(resolve, 700))
    }
  }

  async function onPreview() {
    const api = SystemApi.forThisDevice()
    if (!api) {
      toast.error(tx("Master API is not reachable", "API master tidak terjangkau"))
      return
    }
    if (!path.trim()) {
      toast.error(tx("Choose a backup file first", "Pilih berkas backup dulu"))
      return
    }
    if (source === "ipos5" && kantor.length === 0) {
      toast.error(tx("Pick at least one office, or all of them", "Pilih minimal satu kantor, atau semua"))
      return
    }
    setBusy(true)
    setResult(null)
    try {
      const started = await api.migration<{ jobId: string }>("POST", "/preview", {
        path: path.trim(),
        source,
        kantorIds: kantor,
      })
      const job = await waitJob(api, started.jobId)
      if (job.error || !job.result || !("items" in job.result)) throw new Error(job.error || tx("Preview failed", "Pratinjau gagal"))
      const next = job.result as Preview
      setPreview(next)
      setPreviewedKantor(kantor)
      toast.message(tx("Preview is ready", "Pratinjau siap"))
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Preview failed", "Pratinjau gagal"))
    } finally {
      setBusy(false)
      setProgress("")
    }
  }

  function toggleKantor(code: string) {
    setKantor((current) => {
      if (code === "*") return current.includes("*") ? [] : ["*"]
      const withoutAll = current.filter((id) => id !== "*")
      if (code !== "*" && current.includes("*")) return [code]
      return withoutAll.includes(code) ? withoutAll.filter((id) => id !== code) : [...withoutAll, code]
    })
  }

  const kantorKey = [...kantor].sort().join(",")
  const previewKey = [...previewedKantor].sort().join(",")
  const kantorStale = Boolean(preview?.kantor.length) && kantorKey !== previewKey

  async function onApply() {
    const api = SystemApi.forThisDevice()
    if (!api) {
      toast.error(tx("Master API is not reachable", "API master tidak terjangkau"))
      return
    }
    if (!ownerUsername.trim() || !ownerPin.trim()) {
      toast.error(tx("Enter the owner username and PIN", "Isi username dan PIN pemilik"))
      return
    }
    if (source === "ipos5" && kantor.length === 0) {
      toast.error(tx("Pick at least one office, or all of them", "Pilih minimal satu kantor, atau semua"))
      return
    }
    if (
      !window.confirm(
        tx(
          "Import this backup? A database backup is created first. Sales and purchases go to the read-only archive, not the live register or stock ledger.",
          "Impor backup ini? Backup database dibuat lebih dulu. Penjualan dan pembelian masuk arsip baca-saja, bukan ke kasir atau kartu stok.",
        ),
      )
    ) {
      return
    }
    setBusy(true)
    try {
      const started = await api.migration<{ jobId: string }>("POST", "/apply", {
        path: path.trim(),
        source,
        mode,
        kantorIds: kantor,
        ownerUsername: ownerUsername.trim(),
        ownerPin,
      })
      const job = await waitJob(api, started.jobId)
      if (job.error || !job.result || !("itemsCreated" in job.result)) throw new Error(job.error || tx("Import failed", "Impor gagal"))
      const applied = job.result as ApplyResult
      setResult(applied)
      toast.message(
        tx(
          `Import finished (${applied.itemsCreated} new, ${applied.itemsUpdated} updated). Reloading catalog…`,
          `Impor selesai (${applied.itemsCreated} baru, ${applied.itemsUpdated} diperbarui). Memuat ulang katalog…`,
        ),
      )
      // Buang cache/cursor lokal dulu — reload biasa bisa meninggalkan katalog kosong.
      const { reloadAppAfterRestore } = await import("@/lib/db-epoch-client")
      window.setTimeout(() => {
        void reloadAppAfterRestore()
      }, 1200)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : tx("Import failed", "Impor gagal"))
    } finally {
      setBusy(false)
      setProgress("")
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <PackageOpenIcon className="size-4" />
          {tx("Import from a previous app", "Impor dari aplikasi lama")}
        </CardTitle>
        <CardDescription>
          {tx(
            "Reads the backup on this PC. Catalog, suppliers, and customers are written to the master. Old sales and purchases stay in a report archive.",
            "Membaca backup di PC ini. Katalog, pemasok, dan pelanggan ditulis ke master. Penjualan dan pembelian lama tetap di arsip laporan.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          {SOURCES.map((item) => (
            <Button
              key={item.id}
              type="button"
              size="sm"
              variant={source === item.id ? "default" : "outline"}
              disabled={busy}
              onClick={() => {
                setSource(item.id)
                setPreview(null)
              }}
            >
              {item.label}
            </Button>
          ))}
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="legacy-path">{tx("Backup file path", "Path berkas backup")}</Label>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              id="legacy-path"
              value={path}
              onChange={(event) => {
                setPath(event.target.value)
                setPreview(null)
              }}
              placeholder={tx("Full path on this PC", "Path lengkap di PC ini")}
              disabled={busy}
              className="font-mono text-xs"
            />
            <Button type="button" variant="outline" disabled={busy || !isTauri()} onClick={() => void browse()}>
              <FolderOpenIcon className="size-4" />
              {tx("Browse", "Telusuri")}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={mode === "skip" ? "default" : "outline"} disabled={busy} onClick={() => setMode("skip")}>
            {tx("Skip existing SKU", "Lewati SKU yang sudah ada")}
          </Button>
          <Button type="button" size="sm" variant={mode === "update" ? "default" : "outline"} disabled={busy} onClick={() => setMode("update")}>
            {tx("Update existing SKU", "Perbarui SKU yang sudah ada")}
          </Button>
        </div>
        {preview && preview.kantor.length > 0 ? (
          <div className="space-y-2">
            <p className="text-sm font-medium">{tx("Offices (stock is summed)", "Kantor (stok dijumlahkan)")}</p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={kantor.includes("*")} onChange={() => toggleKantor("*")} disabled={busy} />
              {tx("All offices", "Semua kantor")}
            </label>
            {preview.kantor.map((row) => (
              <label key={row.code} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={!kantor.includes("*") && kantor.includes(row.code)}
                  onChange={() => toggleKantor(row.code)}
                  disabled={busy}
                />
                <span>
                  {row.code} — {row.name} · {tx("stock", "stok")} {row.stockQty} · {row.skuCount} SKU
                </span>
              </label>
            ))}
            {kantor.length === 0 ? (
              <p className="text-sm">{tx("Pick at least one office, or all of them", "Pilih minimal satu kantor, atau semua")}</p>
            ) : null}
            {kantorStale ? (
              <p className="text-sm">{tx("Preview again after changing offices", "Pratinjau ulang setelah mengubah kantor")}</p>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={busy} onClick={() => void onPreview()}>
            {busy ? <Loader2Icon className="size-4 animate-spin" /> : null}
            {tx("Preview", "Pratinjau")}
          </Button>
          <Button type="button" variant="secondary" disabled={busy || !preview || kantorStale || (source === "ipos5" && kantor.length === 0)} onClick={() => void onApply()}>
            {tx("Import", "Impor")}
          </Button>
          <Button type="button" variant="ghost" asChild>
            <Link to="/sales/legacy-archive">{tx("Open archive report", "Buka laporan arsip")}</Link>
          </Button>
        </div>
        {progress ? <p className="text-muted-foreground text-sm">{progress}</p> : null}
        {preview ? (
          <div className="bg-muted/40 space-y-1 rounded-md p-3 text-sm">
            <p>
              {preview.fileName}: {preview.items.toLocaleString("id-ID")} {tx("items", "barang")} · {preview.vendors}{" "}
              {tx("suppliers", "pemasok")} · {preview.customers} {tx("customers", "pelanggan")} · {preview.members} member
            </p>
            <p>
              {tx("Sales archive", "Arsip penjualan")} {preview.sales.docs.toLocaleString("id-ID")} ({preview.sales.from ?? "—"} – {preview.sales.to ?? "—"})
            </p>
            <p>
              {tx("Purchase archive", "Arsip pembelian")} {preview.purchases.docs.toLocaleString("id-ID")} ({preview.purchases.from ?? "—"} – {preview.purchases.to ?? "—"})
            </p>
            <p>
              HPP 0: {preview.hppZero.toLocaleString("id-ID")} · {tx("empty barcode", "barcode kosong")}: {preview.emptyBarcode.toLocaleString("id-ID")} · SKU{" "}
              {tx("already in catalog", "sudah ada")}: {preview.conflicts.sku.toLocaleString("id-ID")} · {tx("barcode clash", "barcode bentrok")}:{" "}
              {preview.conflicts.barcode.toLocaleString("id-ID")}
            </p>
            {preview.notes.map((note) => (
              <p key={note} className="text-muted-foreground">
                {note}
              </p>
            ))}
            {preview.warnings.slice(0, 5).map((warning) => (
              <p key={warning}>{warning}</p>
            ))}
          </div>
        ) : null}
        {result ? (
          <div className="space-y-1 text-sm">
            <p>
              {tx("Created", "Baru")} {result.itemsCreated} · {tx("updated", "diperbarui")} {result.itemsUpdated} · {tx("skipped", "dilewati")} {result.itemsSkipped}
            </p>
            <p>
              {tx("Archived sales", "Penjualan diarsipkan")} {result.salesArchived} · {tx("archived purchases", "pembelian diarsipkan")} {result.purchasesArchived}
            </p>
            <p>
              {tx("Backup", "Backup")}: {result.backupName || "—"} · {tx("errors", "galat")} {result.errorCount}
            </p>
            {result.errors.slice(0, 8).map((issue) => (
              <p key={`${issue.scope}-${issue.message}`}>
                {issue.scope}: {issue.message}
              </p>
            ))}
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
