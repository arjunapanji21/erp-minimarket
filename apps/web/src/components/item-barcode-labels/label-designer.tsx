"use client"

import { useState } from "react"
import { PlusIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import {
  createElement,
  fieldLabel,
  LABEL_FIELD_OPTIONS,
  type LabelContext,
  type LabelData,
  type LabelFieldKind,
} from "@/lib/label-template"
import { LabelDesignerCanvas } from "@/components/item-barcode-labels/label-designer-canvas"
import { LabelElementProps } from "@/components/item-barcode-labels/label-element-props"
import { LabelTemplateBar } from "@/components/item-barcode-labels/label-template-bar"
import type { useLabelTemplates } from "@/components/item-barcode-labels/use-label-templates"

type LabelDesignerProps = {
  widthMm: number
  heightMm: number
  showStoreName: boolean
  data: LabelData
  ctx: LabelContext
  designer: ReturnType<typeof useLabelTemplates>
}

/** Field palette + canvas + property panel + template save/load. */
export function LabelDesigner({
  widthMm,
  heightMm,
  showStoreName,
  data,
  ctx,
  designer,
}: LabelDesignerProps) {
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const { elements, setElements } = designer
  const selected = elements.find((e) => e.id === selectedId) ?? null
  const sizeMismatch =
    designer.designedFor &&
    (designer.designedFor.widthMm !== widthMm || designer.designedFor.heightMm !== heightMm)

  function addField(kind: LabelFieldKind) {
    const el = createElement(kind, { widthMm, heightMm })
    setElements([...elements, el])
    setSelectedId(el.id)
  }

  function updateElement(next: (typeof elements)[number]) {
    setElements(elements.map((e) => (e.id === next.id ? next : e)))
  }

  function deleteElement(id: string) {
    setElements(elements.filter((e) => e.id !== id))
    setSelectedId(null)
  }

  function onDeleteTemplate() {
    if (designer.isSaved && !window.confirm(`Hapus template "${designer.name}" dari perangkat ini?`)) {
      return
    }
    designer.remove()
    setSelectedId(null)
  }

  return (
    <div className="space-y-3">
      <LabelTemplateBar
        key={`${designer.id}|${designer.name}|${designer.isStandard}`}
        templates={designer.templates}
        activeId={designer.id}
        activeName={designer.name}
        isStandard={designer.isStandard}
        isSaved={designer.isSaved}
        dirty={designer.dirty}
        onSelect={(id) => {
          designer.select(id)
          setSelectedId(null)
        }}
        onSave={designer.save}
        onDelete={onDeleteTemplate}
      />

      <div className="flex flex-wrap gap-1.5" aria-label="Tambah field">
        {LABEL_FIELD_OPTIONS.map((opt) => (
          <Button
            key={opt.kind}
            type="button"
            size="sm"
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => addField(opt.kind)}
          >
            <PlusIcon /> {opt.labelId}
          </Button>
        ))}
      </div>

      {sizeMismatch ? (
        <p className="text-[11px] leading-snug text-amber-600 dark:text-amber-400">
          Template dibuat untuk {designer.designedFor!.widthMm}×{designer.designedFor!.heightMm} mm,
          label sekarang {widthMm}×{heightMm} mm. Periksa posisi field.
        </p>
      ) : null}
      {!showStoreName && elements.some((e) => e.kind === "store") ? (
        <p className="text-muted-foreground text-[11px]">
          Field nama toko tidak dicetak karena “Nama toko di stiker” mati.
        </p>
      ) : null}

      <LabelDesignerCanvas
        widthMm={widthMm}
        heightMm={heightMm}
        elements={elements}
        data={data}
        ctx={ctx}
        selectedId={selectedId}
        onSelect={setSelectedId}
        onElementChange={updateElement}
        onElementDelete={deleteElement}
      />

      <div className="flex flex-wrap gap-1.5">
        {elements.map((el) => (
          <Button
            key={el.id}
            type="button"
            size="sm"
            variant={el.id === selectedId ? "secondary" : "ghost"}
            className="h-7 px-2 text-xs"
            onClick={() => setSelectedId(el.id)}
          >
            {fieldLabel(el.kind)}
          </Button>
        ))}
      </div>

      {selected ? (
        <LabelElementProps
          key={selected.id}
          element={selected}
          onChange={updateElement}
          onDelete={() => deleteElement(selected.id)}
        />
      ) : (
        <p className="text-muted-foreground text-xs">Pilih field di kanvas untuk mengatur propertinya.</p>
      )}
    </div>
  )
}
