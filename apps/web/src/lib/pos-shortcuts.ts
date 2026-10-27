/**
 * Keyboard shortcuts for the kit POS (retail cashier UX).
 * Mapped to actions the in-app POS already supports — inspired by erp-master
 * cashier F-keys, without OTP / cloud sync ceremonies.
 */

export type PosShortcutDef = {
  key: string
  labelEn: string
  labelId: string
  /** When false, handler should no-op if a text field (other than search) is focused. */
  allowInFields?: boolean
}

/** Ordered for the F1 help dialog. */
export const POS_SHORTCUTS: PosShortcutDef[] = [
  { key: "F1", labelEn: "Show keyboard shortcuts", labelId: "Tampilkan pintasan keyboard", allowInFields: true },
  { key: "F2", labelEn: "Focus product search", labelId: "Fokus cari produk", allowInFields: true },
  { key: "F3", labelEn: "Open barcode scanner", labelId: "Buka pemindai barcode" },
  { key: "F5", labelEn: "Hold / save draft bill", labelId: "Simpan nota (hold)" },
  { key: "F6", labelEn: "Open held bills", labelId: "Buka nota tersimpan" },
  { key: "F7", labelEn: "Reprint last receipt", labelId: "Cetak ulang struk terakhir" },
  { key: "Ctrl+Enter", labelEn: "Checkout / pay", labelId: "Bayar / checkout", allowInFields: true },
  { key: "F11", labelEn: "Open shift", labelId: "Buka shift" },
  { key: "F12", labelEn: "Close shift", labelId: "Tutup shift" },
  { key: "Escape", labelEn: "Close dialogs", labelId: "Tutup dialog", allowInFields: true },
  { key: "Ctrl+D", labelEn: "Focus discount", labelId: "Fokus diskon" },
]

export type PosShortcutHandlers = {
  showHelp: () => void
  focusSearch: () => void
  openScanner: () => void
  holdBill: () => void
  openHeldBills: () => void
  reprintLast: () => void
  openCheckout: () => void
  openShift: () => void
  closeShift: () => void
  closeOverlays: () => void
  focusDiscount: () => void
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  const tag = target.tagName
  if (tag === "TEXTAREA" || tag === "SELECT") return true
  if (tag === "INPUT") {
    const type = (target as HTMLInputElement).type
    return type !== "button" && type !== "checkbox" && type !== "radio" && type !== "submit"
  }
  return target.isContentEditable
}

function matchShortcut(event: KeyboardEvent): string | null {
  const key = event.key
  if (key === "F1" || key === "F2" || key === "F3" || key === "F5" || key === "F6" || key === "F7" || key === "F11" || key === "F12") {
    return key
  }
  if (key === "Escape") return "Escape"
  if ((event.ctrlKey || event.metaKey) && key === "Enter") return "Ctrl+Enter"
  if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === "d") return "Ctrl+D"
  return null
}

/**
 * Attach window-level POS shortcuts. Returns cleanup.
 * Skips F-keys that should not fire while typing in unrelated fields
 * (search field still receives F2 via focusSearch).
 */
export function bindPosShortcuts(
  handlers: PosShortcutHandlers,
  options?: { enabled?: boolean },
): () => void {
  const onKeyDown = (event: KeyboardEvent) => {
    if (options?.enabled === false) return
    const id = matchShortcut(event)
    if (!id) return

    const def = POS_SHORTCUTS.find((s) => s.key === id)
    const inField = isEditableTarget(event.target)
    if (inField && !def?.allowInFields) {
      // Allow F2 even from search input (re-focus / select-all).
      if (id !== "F2") return
    }

    event.preventDefault()
    switch (id) {
      case "F1":
        handlers.showHelp()
        break
      case "F2":
        handlers.focusSearch()
        break
      case "F3":
        handlers.openScanner()
        break
      case "F5":
        handlers.holdBill()
        break
      case "F6":
        handlers.openHeldBills()
        break
      case "F7":
        handlers.reprintLast()
        break
      case "Ctrl+Enter":
        handlers.openCheckout()
        break
      case "F11":
        handlers.openShift()
        break
      case "F12":
        handlers.closeShift()
        break
      case "Escape":
        handlers.closeOverlays()
        break
      case "Ctrl+D":
        handlers.focusDiscount()
        break
    }
  }

  window.addEventListener("keydown", onKeyDown)
  return () => window.removeEventListener("keydown", onKeyDown)
}
