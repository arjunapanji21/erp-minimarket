"use client"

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
  applyLabelPreset,
  applySheetPreset,
  LABEL_SIZE_PRESETS,
  LAYOUT_LIMITS,
  layoutWarnings,
  SHEET_PRESETS,
  type LabelSizePreset,
  type PaperMode,
  type SheetPreset,
} from "@/lib/label-layout"
import type { ItemBarcodeLabelSettings } from "@/lib/item-barcode-label"
import { LabelNumberField } from "@/components/item-barcode-labels/label-number-field"

type LabelLayoutFormProps = {
  settings: ItemBarcodeLabelSettings
  onChange: (next: ItemBarcodeLabelSettings) => void
  /** Called with a field key and whether its typed text is invalid. */
  onValidityChange?: (key: string, invalid: boolean) => void
  idPrefix?: string
}

type NumKey =
  | "widthMm"
  | "heightMm"
  | "columns"
  | "gapXMm"
  | "gapYMm"
  | "marginTopMm"
  | "marginRightMm"
  | "marginBottomMm"
  | "marginLeftMm"
  | "rollWidthMm"
  | "sheetWidthMm"
  | "sheetHeightMm"

/** Preset matching a width × height, else "custom". */
function presetFor(widthMm: number, heightMm: number): LabelSizePreset {
  return (
    LABEL_SIZE_PRESETS.find(
      (p) => p.value !== "custom" && p.widthMm === widthMm && p.heightMm === heightMm,
    )?.value ?? "custom"
  )
}

export function LabelLayoutForm({
  settings,
  onChange,
  onValidityChange,
  idPrefix = "ibl",
}: LabelLayoutFormProps) {
  const L = LAYOUT_LIMITS
  const warnings = layoutWarnings(settings)

  const setNum = (key: NumKey, value: number) => {
    let next: ItemBarcodeLabelSettings = { ...settings, [key]: value }
    if (key === "widthMm" || key === "heightMm") {
      next = { ...next, preset: presetFor(next.widthMm, next.heightMm) }
    }
    if (key === "sheetWidthMm" || key === "sheetHeightMm") {
      next = { ...next, sheetPreset: "custom" }
    }
    onChange(next)
  }

  const validity = (key: string) => (invalid: boolean) => onValidityChange?.(key, invalid)

  const field = (
    key: NumKey,
    label: string,
    limits: { min: number; max: number },
    extra?: { integer?: boolean; placeholder?: string; suffix?: string },
  ) => (
    <LabelNumberField
      key={key}
      label={label}
      value={settings[key]}
      min={limits.min}
      max={limits.max}
      integer={extra?.integer}
      placeholder={extra?.placeholder ?? (extra?.integer ? "1" : "0")}
      suffix={extra?.suffix ?? (extra?.integer ? undefined : "mm")}
      onCommit={(v) => setNum(key, v)}
      onValidityChange={validity(key)}
    />
  )

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="col-span-2 min-w-0 space-y-1">
          <Label className="text-xs">Ukuran label</Label>
          <Select
            value={settings.preset}
            onValueChange={(value) =>
              onChange({ ...settings, ...applyLabelPreset(settings, value as LabelSizePreset) })
            }
          >
            <SelectTrigger className="h-8 w-full">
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
        {field("widthMm", "Lebar label", L.labelSize, { placeholder: "33" })}
        {field("heightMm", "Tinggi label", L.labelSize, { placeholder: "15" })}
        {field("columns", "Kolom", L.columns, { integer: true, suffix: `${L.columns.min}–${L.columns.max}` })}
        {field("gapXMm", "Jarak horizontal", L.gap)}
        {field("gapYMm", "Jarak vertikal", L.gap)}
        <div className="col-span-2 flex min-w-0 items-center justify-between gap-3 rounded-md border px-3 py-1.5 sm:col-span-1">
          <Label htmlFor={`${idPrefix}-store-name`} className="text-xs font-normal">
            Nama toko di stiker
          </Label>
          <Switch
            id={`${idPrefix}-store-name`}
            checked={settings.showStoreName}
            onCheckedChange={(checked) => onChange({ ...settings, showStoreName: checked })}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {field("marginTopMm", "Margin atas", L.margin)}
        {field("marginRightMm", "Margin kanan", L.margin)}
        {field("marginBottomMm", "Margin bawah", L.margin)}
        {field("marginLeftMm", "Margin kiri", L.margin)}
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Jenis kertas</Label>
          <Select
            value={settings.paperMode}
            onValueChange={(value) => onChange({ ...settings, paperMode: value as PaperMode })}
          >
            <SelectTrigger className="h-8 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="roll">Roll (kontinu)</SelectItem>
              <SelectItem value="sheet">Lembar (A4/F4)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        {settings.paperMode === "roll" ? (
          field("rollWidthMm", "Lebar roll", L.rollWidth)
        ) : (
          <>
            <div className="min-w-0 space-y-1">
              <Label className="text-xs">Ukuran kertas</Label>
              <Select
                value={settings.sheetPreset}
                onValueChange={(value) =>
                  onChange({ ...settings, ...applySheetPreset(settings, value as SheetPreset) })
                }
              >
                <SelectTrigger className="h-8 w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SHEET_PRESETS.map((preset) => (
                    <SelectItem key={preset.value} value={preset.value}>
                      {preset.labelId}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {field("sheetWidthMm", "Lebar kertas", L.sheetSize, { placeholder: "210" })}
            {field("sheetHeightMm", "Tinggi kertas", L.sheetSize, { placeholder: "297" })}
          </>
        )}
      </div>

      <p className="text-muted-foreground text-[11px] leading-snug">
        {settings.paperMode === "roll"
          ? "Roll: satu baris label per halaman cetak; lebar roll 0 = otomatis. Jarak vertikal ditambahkan ke tinggi halaman — isi 0 bila printer memakai sensor gap."
          : "Lembar: label disusun per baris sampai halaman penuh."}{" "}
        Pengaturan disimpan di perangkat ini.
      </p>
      {warnings.map((w) => (
        <p key={w} className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">
          {w}
        </p>
      ))}
    </div>
  )
}
