import { useEffect, useState } from "react"
import { MonitorIcon, PrinterIcon, RefreshCwIcon } from "lucide-react"
import { toast } from "sonner"
import type { PrintSettings, PrinterInfo, VfdSettings } from "@starter/contracts"
import { VFD_BAUD_RATES } from "@starter/contracts"
import { Button } from "@starter/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@starter/ui/card"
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
import {
  applyTmU80Preset,
  buildTestPrintJob,
  listPrinters,
  loadPrintSettings,
  printJob,
  savePrintSettings,
} from "@/lib/print-service"
import { DEFAULT_VFD_SETTINGS, testVfd } from "@/lib/vfd-display"
import {
  hasVfdTarget,
  resolveVfdBaud,
  resolveVfdTransport,
  vfdTargetLabel,
} from "@/lib/vfd-transport"
import {
  loadLabelPrintSettings,
  saveLabelPrintSettings,
  type ItemBarcodeLabelSettings,
} from "@/lib/item-barcode-label"
import { LabelLayoutForm } from "@/components/item-barcode-labels/label-layout-form"

const NO_PRINTER = "__none__"

function kindLabel(kind: PrinterInfo["kind"]): string {
  if (kind === "thermal") return "Thermal"
  if (kind === "dot-matrix") return "Dot matrix"
  return "Sistem"
}

export function PrintSettingsPanel() {
  const [settings, setSettings] = useState<PrintSettings>(() => loadPrintSettings())
  const [labelSettings, setLabelSettings] = useState<ItemBarcodeLabelSettings>(() =>
    loadLabelPrintSettings(),
  )
  const [printers, setPrinters] = useState<PrinterInfo[]>([])
  const [busy, setBusy] = useState(false)
  const inTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

  function updateLabel(next: ItemBarcodeLabelSettings) {
    setLabelSettings(next)
    saveLabelPrintSettings(next)
  }

  async function refreshPrinters() {
    try {
      setPrinters(await listPrinters())
    } catch {
      setPrinters([])
    }
  }

  useEffect(() => {
    void refreshPrinters()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function update(patch: Partial<PrintSettings>) {
    setSettings((prev) => {
      const next = { ...prev, ...patch }
      savePrintSettings(next)
      return next
    })
  }

  const vfd: VfdSettings = { ...DEFAULT_VFD_SETTINGS, ...(settings.vfd ?? {}) }

  function updateVfd(patch: Partial<VfdSettings>) {
    update({ vfd: { ...vfd, ...patch } })
  }

  async function onTestVfd() {
    setBusy(true)
    try {
      if (!inTauri) {
        toast.error("Tes layar VFD hanya bisa dari aplikasi desktop (Tauri).")
      } else if (!hasVfdTarget(vfd)) {
        toast.error(
          resolveVfdTransport(vfd) === "serial"
            ? "Isi nama port serial layar VFD dulu."
            : "Pilih printer untuk layar VFD dulu.",
        )
      } else {
        const result = await testVfd(vfd)
        if (result.ok) {
          toast.success(`Tes tampilan terkirim ke ${vfdTargetLabel(vfd)}`)
        } else {
          toast.error(`Tes tampilan gagal: ${result.error}`)
        }
      }
    } finally {
      setBusy(false)
    }
  }

  async function onTest(role: "receipt" | "document") {
    setBusy(true)
    try {
      const outcome = await printJob(buildTestPrintJob(role), role)
      if (outcome.mode === "printer") {
        toast.success(`Test print terkirim ke ${outcome.result.printerName}`)
      } else {
        toast.success(`File ${outcome.filename} diunduh (mode browser — kirim raw ke printer untuk uji fisik)`)
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Test print gagal")
    } finally {
      setBusy(false)
    }
  }

  function printerSelect(
    value: string | undefined,
    onChange: (name: string | undefined) => void,
    placeholder: string,
  ) {
    return (
      <Select
        value={value ?? NO_PRINTER}
        onValueChange={(next) => onChange(next === NO_PRINTER ? undefined : next)}
      >
        <SelectTrigger>
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NO_PRINTER}>{placeholder}</SelectItem>
          {printers.map((printer) => (
            <SelectItem key={printer.name} value={printer.name}>
              {printer.name} · {kindLabel(printer.kind)}
              {printer.isDefault ? "· bawaan" : ""}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PrinterIcon className="size-4" /> Pencetakan
          </CardTitle>
          <CardDescription>
            Cetak senyap ESC/POS (thermal &amp; Epson TM-U220/U330) dan ESC/P (dot matrix
            form) lewat printer sistem — tanpa dialog. Default klien: 80&nbsp;mm, auto-cut
            off (cocok TM-U). Pengaturan ini khusus perangkat ini.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {!inTauri ? (
            <p className="rounded-lg border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
              Mode browser: daftar printer native tidak tersedia dan test print akan
              mengunduh file .prn. Jalankan aplikasi Tauri untuk cetak senyap langsung.
            </p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Printer Struk (ESC/POS / TM-U)</Label>
              {printerSelect(settings.receiptPrinter, (name) => update({ receiptPrinter: name }), "Otomatis (default sistem)")}
            </div>
            <div className="space-y-1.5">
              <Label>Printer Dokumen (Dot Matrix)</Label>
              {printerSelect(settings.documentPrinter, (name) => update({ documentPrinter: name }), "Sama seperti struk bila kosong")}
            </div>
            <div className="space-y-1.5">
              <Label>Lebar Kertas Struk</Label>
              <Select
                value={String(settings.paperWidthMm)}
                onValueChange={(value) => update({ paperWidthMm: value === "80" ? 80 : 58 })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="58">58 mm (32 kolom)</SelectItem>
                  <SelectItem value="80">80 mm (42 kolom)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Jumlah Salinan</Label>
              <Input
                type="number"
                min={1}
                max={5}
                value={settings.copies}
                onChange={(event) =>
                  update({ copies: Math.min(5, Math.max(1, Number(event.target.value) || 1)) })
                }
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="print-autocut">Potong Otomatis</Label>
              <p className="text-muted-foreground text-xs">
                Matikan untuk Epson TM-U (sering tanpa cutter). Thermal dengan cutter boleh
                diaktifkan.
              </p>
            </div>
            <Switch
              id="print-autocut"
              checked={settings.autoCut}
              onCheckedChange={(checked) => update({ autoCut: checked })}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="print-footer">Teks Footer Struk</Label>
            <Input
              id="print-footer"
              value={settings.footer}
              onChange={(event) => update({ footer: event.target.value })}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                update(applyTmU80Preset(settings))
                toast.success("Preset Epson TM-U 80mm diterapkan (auto-cut off)")
              }}
            >
              Preset Epson TM-U 80mm
            </Button>
            <Button type="button" variant="outline" onClick={() => void refreshPrinters()}>
              <RefreshCwIcon /> Muat Ulang Printer ({printers.length})
            </Button>
            <Button type="button" disabled={busy} onClick={() => void onTest("receipt")}>
              <PrinterIcon /> Test Struk
            </Button>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void onTest("document")}>
              <PrinterIcon /> Test Dokumen
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <MonitorIcon className="size-4" /> Layar VFD
          </CardTitle>
          <CardDescription>
            Layar pelanggan 2 baris × 20 karakter: menampilkan nama barang yang di-scan,
            harga, dan total bayar. Hanya jalan di aplikasi desktop. Pilih jalur kirim
            (antrean printer atau port serial/COM) dan protokol yang cocok dengan unit —
            coba &quot;Tes tampilan&quot; dulu. Khusus perangkat ini.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="vfd-enabled">Aktifkan Layar VFD</Label>
              <p className="text-muted-foreground text-xs">
                Nonaktif secara bawaan. Dibaca saat halaman kasir dibuka.
              </p>
            </div>
            <Switch
              id="vfd-enabled"
              checked={vfd.enabled}
              onCheckedChange={(checked) => updateVfd({ enabled: checked })}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Jalur kirim</Label>
              <Select
                value={resolveVfdTransport(vfd)}
                onValueChange={(value) =>
                  updateVfd({ transport: value === "serial" ? "serial" : "printer" })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="printer">Antrean printer (bawaan)</SelectItem>
                  <SelectItem value="serial">Port serial / COM (USB-serial)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {resolveVfdTransport(vfd) === "serial" ? (
              <>
                <div className="space-y-1.5">
                  <Label htmlFor="vfd-serial-port">Port serial</Label>
                  <Input
                    id="vfd-serial-port"
                    value={vfd.serialPort ?? ""}
                    placeholder="COM3 atau /dev/ttyUSB0"
                    onChange={(event) => updateVfd({ serialPort: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Baud rate</Label>
                  <Select
                    value={String(resolveVfdBaud(vfd))}
                    onValueChange={(value) => updateVfd({ baudRate: Number(value) })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {VFD_BAUD_RATES.map((rate) => (
                        <SelectItem key={rate} value={String(rate)}>
                          {rate}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-muted-foreground text-xs">
                    Format tetap 8 data bit, tanpa parity, 1 stop bit (8N1). Cek nomor COM di
                    Device Manager (Windows).
                  </p>
                </div>
              </>
            ) : (
              <div className="space-y-1.5">
                <Label>Printer Layar VFD</Label>
                {printerSelect(vfd.printer, (name) => updateVfd({ printer: name }), "Belum dipilih")}
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Protokol</Label>
              <Select
                value={vfd.protocol}
                onValueChange={(value) =>
                  updateVfd({ protocol: value === "epson-esc-q" ? "epson-esc-q" : "plain" })
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="plain">Teks polos (bawaan)</SelectItem>
                  <SelectItem value="epson-esc-q">Epson ESC Q A/B</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <div>
            <Button type="button" variant="outline" disabled={busy} onClick={() => void onTestVfd()}>
              <MonitorIcon /> Tes tampilan
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <PrinterIcon className="size-4" /> Label barcode barang
          </CardTitle>
          <CardDescription>
            Stiker item (nama + harga jual + barcode) untuk printer label TSPL seperti
            Blueprint BP-TR110. Cetak lewat dialog print OS — bukan ESC/POS. Pengaturan
            ini lokal di perangkat ini.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <LabelLayoutForm settings={labelSettings} onChange={updateLabel} idPrefix="label" />
          <p className="text-muted-foreground text-xs">
            Desain field, template, dan geser posisi cetak diatur dari dialog “Cetak label
            barcode” (Master Item / Penerimaan Barang).
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
