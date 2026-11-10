"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { flushSync } from "react-dom"
import { PrinterIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Switch } from "@starter/ui/switch"
import { printPrintRootAfterPaint } from "@/lib/browser-print"
import { loadCompanyInfo } from "@/lib/company-info"
import { useTx } from "@/lib/i18n"
import {
  expandLabels,
  formatLabelPrice,
  itemBarcodeLabelExtraCss,
  LABEL_SIZE_PRESETS,
  loadLabelPrintSettings,
  saveLabelPrintSettings,
  totalLabelCopies,
  type ItemBarcodeLabelLine,
  type ItemBarcodeLabelPreset,
  type ItemBarcodeLabelSettings,
} from "@/lib/item-barcode-label"
import { ItemBarcodeLabelPrintRoot } from "@/components/item-barcode-labels/item-barcode-label-print-root"

type ItemBarcodeLabelDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  lines: ItemBarcodeLabelLine[]
  title?: string
  description?: string
}

export function ItemBarcodeLabelDialog({
  open,
  onOpenChange,
  lines: initialLines,
  title,
  description,
}: ItemBarcodeLabelDialogProps) {
  const tx = useTx()
  const [lines, setLines] = useState<ItemBarcodeLabelLine[]>([])
  const [settings, setSettings] = useState<ItemBarcodeLabelSettings>(() =>
    loadLabelPrintSettings(),
  )
  const [busy, setBusy] = useState(false)
  const [printPayload, setPrintPayload] = useState<ItemBarcodeLabelLine[] | null>(
    null,
  )
  const printRootRef = useRef<HTMLDivElement | null>(null)
  const storeName = useMemo(() => loadCompanyInfo().name, [])

  useEffect(() => {
    if (!open) {
      setPrintPayload(null)
      return
    }
    setLines(initialLines.map((line) => ({ ...line })))
    setSettings(loadLabelPrintSettings())
  }, [open, initialLines])

  const total = totalLabelCopies(lines)

  function updateSettings(patch: Partial<ItemBarcodeLabelSettings>) {
    setSettings((prev) => {
      let next: ItemBarcodeLabelSettings = { ...prev, ...patch }
      if (patch.preset && patch.preset !== "custom") {
        const meta = LABEL_SIZE_PRESETS.find((p) => p.value === patch.preset)
        if (meta) {
          next = { ...next, widthMm: meta.widthMm, heightMm: meta.heightMm }
        }
      }
      saveLabelPrintSettings(next)
      return next
    })
  }

  function setCopies(index: number, value: string) {
    const n = Math.max(0, Math.min(9999, Math.floor(Number(value) || 0)))
    setLines((prev) =>
      prev.map((line, i) => (i === index ? { ...line, copies: n } : line)),
    )
  }

  async function onPrint() {
    if (total <= 0) {
      toast.error(
        tx(
          "Set at least one label copy (qty > 0)",
          "Isi minimal satu salinan label (qty > 0)",
        ),
      )
      return
    }
    const expanded = expandLabels(lines)
    setBusy(true)
    try {
      flushSync(() => {
        setPrintPayload(expanded)
      })
      const result = await printPrintRootAfterPaint({
        title: tx("Item barcode labels", "Label barcode barang"),
        extraCss: itemBarcodeLabelExtraCss(settings),
        getRoot: () =>
          printRootRef.current?.querySelector("[data-item-barcode-label-root]") ??
          document.querySelector("[data-item-barcode-label-root]"),
      })
      if (!result.ok) {
        toast.error(result.error)
        return
      }
      toast.success(
        tx(
          `Print dialog opened · ${expanded.length} label(s)`,
          `Dialog cetak dibuka · ${expanded.length} label`,
        ),
      )
      onOpenChange(false)
    } finally {
      setBusy(false)
      setPrintPayload(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {title ?? tx("Print barcode labels", "Cetak label barcode")}
          </DialogTitle>
          <DialogDescription>
            {description ??
              tx(
                "Default qty = received qty. Set 0 to skip a line. Layout targets Blueprint BP-TR110 via the OS print dialog (TSPL driver).",
                "Qty default = qty diterima. Isi 0 untuk melewati baris. Layout untuk Blueprint BP-TR110 lewat dialog print OS (driver TSPL).",
              )}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-3">
          <div className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label>{tx("Label size", "Ukuran label")}</Label>
              <Select
                value={settings.preset}
                onValueChange={(value) =>
                  updateSettings({ preset: value as ItemBarcodeLabelPreset })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {LABEL_SIZE_PRESETS.map((preset) => (
                    <SelectItem key={preset.value} value={preset.value}>
                      {preset.labelId}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {settings.preset === "custom" ? (
              <>
                <div className="space-y-1.5">
                  <Label>{tx("Width (mm)", "Lebar (mm)")}</Label>
                  <Input
                    type="number"
                    min={10}
                    max={108}
                    step={0.1}
                    value={settings.widthMm}
                    onChange={(e) =>
                      updateSettings({
                        preset: "custom",
                        widthMm: Number(e.target.value) || 33,
                      })
                    }
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>{tx("Height (mm)", "Tinggi (mm)")}</Label>
                  <Input
                    type="number"
                    min={10}
                    max={108}
                    step={0.1}
                    value={settings.heightMm}
                    onChange={(e) =>
                      updateSettings({
                        preset: "custom",
                        heightMm: Number(e.target.value) || 15,
                      })
                    }
                  />
                </div>
              </>
            ) : null}
            <div className="space-y-1.5">
              <Label>{tx("Columns", "Kolom")}</Label>
              <Select
                value={String(settings.columns)}
                onValueChange={(value) =>
                  updateSettings({ columns: value === "2" ? 2 : 1 })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1-up</SelectItem>
                  <SelectItem value="2">2-up</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2">
              <Label htmlFor="ibl-store-name" className="text-sm font-normal">
                {tx("Store name on sticker", "Nama toko di stiker")}
              </Label>
              <Switch
                id="ibl-store-name"
                checked={settings.showStoreName}
                onCheckedChange={(checked) =>
                  updateSettings({ showStoreName: checked })
                }
              />
            </div>
          </div>

          {lines.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {tx(
                "No printable lines (need received qty and a linked item).",
                "Tidak ada baris yang bisa dicetak (butuh qty diterima + item terhubung).",
              )}
            </p>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              <table className="w-full text-sm">
                <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 font-medium">
                      {tx("Item", "Barang")}
                    </th>
                    <th className="px-3 py-2 font-medium">
                      {tx("Price", "Harga")}
                    </th>
                    <th className="w-24 px-3 py-2 font-medium">
                      {tx("Qty", "Qty")}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((line, index) => (
                    <tr key={`${line.itemId}-${line.unit}-${index}`} className="border-t">
                      <td className="px-3 py-2">
                        <div className="font-medium leading-snug">{line.name}</div>
                        <div className="text-xs text-muted-foreground tabular-nums">
                          {line.barcode}
                          {line.unit ? ` · ${line.unit}` : ""}
                        </div>
                      </td>
                      <td className="px-3 py-2 tabular-nums">
                        {formatLabelPrice(line.sellPrice)}
                      </td>
                      <td className="px-3 py-2">
                        <Input
                          type="number"
                          min={0}
                          max={9999}
                          className="h-8"
                          value={line.copies}
                          onChange={(e) => setCopies(index, e.target.value)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            {tx("Total stickers", "Total stiker")}:{" "}
            <span className="font-medium tabular-nums text-foreground">{total}</span>
            {" · "}
            {settings.widthMm}×{settings.heightMm} mm
            {settings.columns === 2 ? " · 2-up" : ""}
          </p>
        </div>

        <DialogFooter className="border-t pt-3">
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={busy}
          >
            {tx("Cancel", "Batal")}
          </Button>
          <Button
            type="button"
            disabled={busy || total <= 0}
            onClick={() => void onPrint()}
          >
            <PrinterIcon />
            {busy
              ? tx("Opening…", "Membuka…")
              : tx(`Print ${total} label(s)`, `Cetak ${total} label`)}
          </Button>
        </DialogFooter>

        {/* Off-screen print root — mounted only while printing */}
        <div ref={printRootRef} className="pointer-events-none fixed -left-[9999px] top-0">
          {printPayload ? (
            <ItemBarcodeLabelPrintRoot
              labels={printPayload}
              settings={settings}
              storeName={storeName}
            />
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
