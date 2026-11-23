"use client"

import { useCallback, useMemo, useState } from "react"
import {
  loadLabelTemplates,
  newTemplateId,
  saveLabelTemplates,
  STANDARD_TEMPLATE_ID,
  standardElements,
  upsertTemplate,
  type LabelElement,
  type LabelTemplate,
} from "@/lib/label-template"

type Options = {
  widthMm: number
  heightMm: number
  showStoreName: boolean
  activeId: string
  onActiveIdChange: (id: string) => void
}

/**
 * Designer state: saved templates (per device) + the draft being edited.
 * The built-in "Standar" template follows the label size until it is edited.
 */
export function useLabelTemplates({
  widthMm,
  heightMm,
  showStoreName,
  activeId,
  onActiveIdChange,
}: Options) {
  const [templates, setTemplates] = useState<LabelTemplate[]>(() => loadLabelTemplates())
  const [draft, setDraft] = useState<LabelTemplate | null>(() => {
    return loadLabelTemplates().find((t) => t.id === activeId) ?? null
  })
  const [dirty, setDirty] = useState(false)

  const isStandard = draft === null
  const elements: LabelElement[] = useMemo(
    () => (draft ? draft.elements : standardElements(widthMm, heightMm, showStoreName)),
    [draft, widthMm, heightMm, showStoreName],
  )
  const name = draft?.name ?? "Standar"
  const id = draft?.id ?? STANDARD_TEMPLATE_ID

  const persist = useCallback((next: LabelTemplate[]) => {
    setTemplates(next)
    saveLabelTemplates(next)
  }, [])

  const setElements = useCallback(
    (next: LabelElement[]) => {
      setDraft((prev) =>
        prev
          ? { ...prev, elements: next }
          : // First edit of the standard layout becomes an unsaved custom draft.
            { id: "", name: "Template baru", widthMm, heightMm, elements: next },
      )
      setDirty(true)
    },
    [widthMm, heightMm],
  )

  const select = useCallback(
    (nextId: string) => {
      const found = templates.find((t) => t.id === nextId) ?? null
      setDraft(found ? { ...found, elements: found.elements.map((e) => ({ ...e })) } : null)
      setDirty(false)
      onActiveIdChange(found ? found.id : STANDARD_TEMPLATE_ID)
    },
    [templates, onActiveIdChange],
  )

  /** Save the draft; `asNew` (or an unsaved draft) creates a new template. */
  const save = useCallback(
    (templateName: string, asNew: boolean) => {
      const trimmed = templateName.trim() || "Template"
      const base: LabelTemplate = {
        id: !asNew && draft?.id ? draft.id : newTemplateId(),
        name: trimmed,
        widthMm,
        heightMm,
        elements: elements.map((e) => ({ ...e })),
      }
      persist(upsertTemplate(templates, base))
      setDraft(base)
      setDirty(false)
      onActiveIdChange(base.id)
      return base
    },
    [draft, elements, heightMm, widthMm, persist, templates, onActiveIdChange],
  )

  const remove = useCallback(() => {
    if (!draft?.id) {
      setDraft(null)
      setDirty(false)
      onActiveIdChange(STANDARD_TEMPLATE_ID)
      return
    }
    persist(templates.filter((t) => t.id !== draft.id))
    setDraft(null)
    setDirty(false)
    onActiveIdChange(STANDARD_TEMPLATE_ID)
  }, [draft, persist, templates, onActiveIdChange])

  return {
    templates,
    elements,
    setElements,
    id,
    name,
    isStandard,
    isSaved: Boolean(draft?.id),
    designedFor: draft ? { widthMm: draft.widthMm, heightMm: draft.heightMm } : null,
    dirty,
    select,
    save,
    remove,
  }
}
