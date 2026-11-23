"use client"

import { useCallback, useMemo, useRef, useState } from "react"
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { printPrintRootAfterPaint } from "@/lib/browser-print"
import { loadCompanyInfo } from "@/lib/company-info"
import { useTx } from "@/lib/i18n"
import {
  expandLabels,
  formatLabelPrice,
  itemBarcodeLabelExtraCss,
  loadLabelPrintSettings,
  saveLabelPrintSettings,
  totalLabelCopies,
  type ItemBarcodeLabelLine,
  type ItemBarcodeLabelSettings,
} from "@/lib/item-barcode-label"
import { pageCount } from "@/lib/label-layout"
import { visibleElements, type LabelContext, type LabelData } from "@/lib/label-template"
import { ItemBarcodeLabelPrintRoot } from "@/components/item-barcode-labels/item-barcode-label-print-root"
import { LabelDesigner } from "@/components/item-barcode-labels/label-designer"
import { LabelLayoutForm } from "@/components/item-barcode-labels/label-layout-form"
import { LabelLinesTable } from "@/components/item-barcode-labels/label-lines-table"
import { LabelPrintPreview } from "@/components/item-barcode-labels/label-print-preview"
import { useLabelTemplates } from "@/components/item-barcode-labels/use-label-templates"

type ItemBarcodeLabelDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  lines: ItemBarcodeLabelLine[]
  title?: string
  description?: string
}

const SAMPLE_LABEL: LabelData = {
  name: "Contoh Nama Barang 500 ml",
  sku: "SKU000001",
  barcode: "8991234567890",
  unit: "pcs",
  sellPrice: 12500,
}

export function ItemBarcodeLabelDialog({
  open,
  onOpenChange,
  lines,
  title,
  description,
}: ItemBarcodeLabelDialogProps) {
  const tx = useTx()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[94vh] flex-col gap-0 overflow-hidden sm:max-w-6xl">
        <DialogHeader>
          <DialogTitle>{title ?? tx("Print barcode labels", "Cetak label barcode")}</DialogTitle>
          <DialogDescription>
            {description ??
              tx(
                "Default qty = received qty. Set 0 to skip a line. Layout targets Blueprint BP-TR110 via the OS print dialog (TSPL driver).",
                "Qty default = qty diterima. Isi 0 untuk melewati baris. Layout untuk Blueprint BP-TR110 lewat dialog print OS (driver TSPL).",
              )}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <LabelDialogBody initialLines={lines} onClose={() => onOpenChange(false)} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** Mounted per open, so settings/templates reload from this device each time. */
function LabelDialogBody({
  initialLines,
  onClose,
}: {
  initialLines: ItemBarcodeLabelLine[]
  onClose: () => void
}) {
  const tx = useTx()
  const [lines, setLines] = useState<ItemBarcodeLabelLine[]>(() =>
    initialLines.map((line) => ({ ...line })),
  )
  const [settings, setSettings] = useState<ItemBarcodeLabelSettings>(() => loadLabelPrintSettings())
  const [invalid, setInvalid] = useState<ReadonlySet<string>>(() => new Set())
  const [busy, setBusy] = useState(false)
  const [printPayload, setPrintPayload] = useState<ItemBarcodeLabelLine[] | null>(null)
  const printRootRef = useRef<HTMLDivElement | null>(null)

  const [ctx] = useState<LabelContext>(() => ({
    storeName: loadCompanyInfo().name,
    date: new Date(),
    formatPrice: formatLabelPrice,
  }))

  const updateSettings = useCallback((next: ItemBarcodeLabelSettings) => {
    setSettings(next)
    saveLabelPrintSettings(next)
  }, [])

  const onActiveTemplate = useCallback(
    (templateId: string) =>
      setSettings((prev) => {
        const next = { ...prev, templateId }
        saveLabelPrintSettings(next)
        return next
      }),
    [],
  )

  const designer = useLabelTemplates({
    widthMm: settings.widthMm,
    heightMm: settings.heightMm,
    showStoreName: settings.showStoreName,
    activeId: settings.templateId,
    onActiveIdChange: onActiveTemplate,
  })

  const onValidity = useCallback((key: string, isInvalid: boolean) => {
    setInvalid((prev) => {
      if (prev.has(key) === isInvalid) return prev
      const next = new Set(prev)
      if (isInvalid) next.add(key)
      else next.delete(key)
      return next
    })
  }, [])

  const total = totalLabelCopies(lines)
  const expanded = useMemo(() => expandLabels(lines), [lines])
  const printElements = visibleElements(designer.elements, settings.showStoreName)
  const sample = lines[0] ?? SAMPLE_LABEL
  const previewLabels = expanded.length > 0 ? expanded : [sample]
  const pages = pageCount(settings, total)
  const hasInvalid = invalid.size > 0

  async function onPrint() {
    if (total <= 0) {
      toast.error(tx("Set at least one label copy (qty > 0)", "Isi minimal satu salinan label (qty > 0)"))
      return
    }
    if (hasInvalid) {
      toast.error("Perbaiki isian ukuran yang belum valid")
      return
    }
    setBusy(true)
    try {
      flushSync(() => setPrintPayload(expanded))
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
      onClose()
    } finally {
      setBusy(false)
      setPrintPayload(null)
    }
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto py-3">
        <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,440px)]">
          <Tabs defaultValue="layout" className="min-w-0">
            <TabsList>
              <TabsTrigger value="layout">Label & kertas</TabsTrigger>
              <TabsTrigger value="design">Desain label</TabsTrigger>
            </TabsList>
            <TabsContent value="layout" className="min-w-0 space-y-4 pt-2">
              <div className="rounded-lg border p-3">
                <LabelLayoutForm settings={settings} onChange={updateSettings} onValidityChange={onValidity} />
              </div>
              <LabelLinesTable lines={lines} onLinesChange={setLines} />
            </TabsContent>
            <TabsContent value="design" className="min-w-0 pt-2">
              <LabelDesigner
                widthMm={settings.widthMm}
                heightMm={settings.heightMm}
                showStoreName={settings.showStoreName}
                data={sample}
                ctx={ctx}
                designer={designer}
              />
            </TabsContent>
          </Tabs>

          <section className="min-w-0 space-y-2" aria-label="Pratinjau cetak">
            <h3 className="text-sm font-medium">Pratinjau & posisi cetak</h3>
            <LabelPrintPreview
              layout={settings}
              elements={printElements}
              labels={previewLabels}
              ctx={ctx}
              onOffsetChange={(offset) => updateSettings({ ...settings, ...offset })}
            />
          </section>
        </div>
      </div>

      <DialogFooter className="flex-col gap-2 border-t pt-3 sm:flex-row sm:items-center">
        <p className="text-muted-foreground mr-auto text-xs" data-testid="label-total">
          {tx("Total stickers", "Total stiker")}:{" "}
          <span className="text-foreground font-medium tabular-nums">{total}</span>
          {" · "}
          {settings.widthMm}×{settings.heightMm} mm · {settings.columns} kolom ·{" "}
          {settings.paperMode === "roll" ? "roll" : "lembar"} · {pages} halaman
        </p>
        <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
          {tx("Cancel", "Batal")}
        </Button>
        <Button type="button" disabled={busy || total <= 0 || hasInvalid} onClick={() => void onPrint()}>
          <PrinterIcon />
          {busy ? tx("Opening…", "Membuka…") : tx(`Print ${total} label(s)`, `Cetak ${total} label`)}
        </Button>
      </DialogFooter>

      {/* Off-screen print root — mounted only while printing */}
      <div ref={printRootRef} className="pointer-events-none fixed -left-[9999px] top-0">
        {printPayload ? (
          <ItemBarcodeLabelPrintRoot
            labels={printPayload}
            settings={settings}
            elements={printElements}
            ctx={ctx}
          />
        ) : null}
      </div>
    </>
  )
}
