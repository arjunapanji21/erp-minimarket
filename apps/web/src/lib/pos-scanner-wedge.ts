/**
 * E18: tangkap scanner keyboard-wedge di mana pun fokus berada (bukan hanya kolom cari).
 * Scanner mengetik cepat (< ~50 ms/karakter) diakhiri Enter; ketikan manusia lebih lambat.
 */
const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"])

export type WedgeOptions = { maxGapMs?: number; minLength?: number }

export function createWedgeBuffer(options: WedgeOptions = {}) {
  const maxGap = options.maxGapMs ?? 60
  const minLength = options.minLength ?? 4
  let buf = ""
  let last = 0
  return {
    /** Kembalikan kode bila `key` = Enter menutup burst scanner yang valid. */
    feed(key: string, at: number): string | null {
      if (at - last > maxGap) buf = ""
      last = at
      if (key === "Enter") {
        const code = buf
        buf = ""
        return code.length >= minLength ? code : null
      }
      if (key.length === 1) buf += key
      // Scanner mengirim Shift untuk huruf kapital — modifier tidak memutus burst.
      else if (!MODIFIER_KEYS.has(key)) buf = ""
      return null
    },
    reset() {
      buf = ""
      last = 0
    },
  }
}

/** Elemen yang menerima ketikan sendiri — scanner global tidak boleh mencuri inputnya. */
export function isTypingTarget(el: Element | null): boolean {
  if (!el) return false
  const tag = el.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  return (el as HTMLElement).isContentEditable === true
}
