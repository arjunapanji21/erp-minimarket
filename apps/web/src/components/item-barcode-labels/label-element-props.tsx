"use client"

import { Trash2Icon } from "lucide-react"
import { Button } from "@starter/ui/button"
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
  ELEMENT_LIMITS,
  fieldLabel,
  type LabelAlign,
  type LabelElement,
} from "@/lib/label-template"
import { LabelNumberField } from "@/components/item-barcode-labels/label-number-field"

type LabelElementPropsProps = {
  element: LabelElement
  onChange: (el: LabelElement) => void
  onDelete: () => void
}

function ToggleRow({
  id,
  label,
  checked,
  onChange,
}: {
  id: string
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border px-2.5 py-1.5">
      <Label htmlFor={id} className="text-xs font-normal">
        {label}
      </Label>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  )
}

/** Property panel for the selected designer element. */
export function LabelElementProps({ element: el, onChange, onDelete }: LabelElementPropsProps) {
  const set = (patch: Partial<LabelElement>) => onChange({ ...el, ...patch })
  const { pos, size, fontPt } = ELEMENT_LIMITS
  const isBarcode = el.kind === "barcode"

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{fieldLabel(el.kind)}</p>
        <Button type="button" size="sm" variant="ghost" onClick={onDelete}>
          <Trash2Icon /> Hapus
        </Button>
      </div>

      {el.kind === "text" ? (
        <div className="space-y-1">
          <Label htmlFor={`${el.id}-text`} className="text-xs">
            Teks
          </Label>
          <Input
            id={`${el.id}-text`}
            className="h-8"
            value={el.text}
            maxLength={200}
            onChange={(e) => set({ text: e.target.value })}
          />
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2">
        <LabelNumberField label="Posisi X" suffix="mm" value={el.xMm} {...pos} onCommit={(v) => set({ xMm: v })} />
        <LabelNumberField label="Posisi Y" suffix="mm" value={el.yMm} {...pos} onCommit={(v) => set({ yMm: v })} />
        <LabelNumberField label="Lebar" suffix="mm" value={el.wMm} {...size} onCommit={(v) => set({ wMm: v })} />
        <LabelNumberField
          label={isBarcode ? "Tinggi barcode" : "Tinggi"}
          suffix="mm"
          value={el.hMm}
          {...size}
          onCommit={(v) => set({ hMm: v })}
        />
        <LabelNumberField
          label={isBarcode ? "Font teks barcode" : "Ukuran font"}
          suffix="pt"
          value={el.fontPt}
          {...fontPt}
          onCommit={(v) => set({ fontPt: v })}
        />
        <div className="min-w-0 space-y-1">
          <Label className="text-xs">Perataan</Label>
          <Select value={el.align} onValueChange={(v) => set({ align: v as LabelAlign })}>
            <SelectTrigger className="h-8 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="left">Kiri</SelectItem>
              <SelectItem value="center">Tengah</SelectItem>
              <SelectItem value="right">Kanan</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {isBarcode ? (
        <div className="space-y-1">
          <Label className="text-xs">Jenis barcode</Label>
          <Select value={el.barcodeType} onValueChange={() => set({ barcodeType: "code128" })}>
            <SelectTrigger className="h-8 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="code128">Kode 128 (Code128)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <ToggleRow id={`${el.id}-bold`} label="Tebal" checked={el.bold} onChange={(v) => set({ bold: v })} />
        {isBarcode ? (
          <ToggleRow
            id={`${el.id}-showtext`}
            label="Teks di bawah barcode"
            checked={el.showText}
            onChange={(v) => set({ showText: v })}
          />
        ) : null}
        {el.kind === "price" ? (
          <ToggleRow
            id={`${el.id}-unit`}
            label="Tampilkan satuan"
            checked={el.showUnit}
            onChange={(v) => set({ showUnit: v })}
          />
        ) : null}
      </div>
    </div>
  )
}
