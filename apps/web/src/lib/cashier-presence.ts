/**
 * Layar kasir sedang dipakai. Sync berat (GR, keuangan, riwayat penuh)
 * harus menyingkir — ditulis dari PosPage, dibaca jalur sync tanpa impor balik.
 */

type Presence = { onPos: boolean; midSale: boolean }

let presence: Presence = { onPos: false, midSale: false }
const listeners = new Set<() => void>()

export function setCashierPresence(next: Presence): void {
  if (presence.onPos === next.onPos && presence.midSale === next.midSale) return
  presence = next
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* ignore */
    }
  }
}

export function isCashierOnPos(): boolean {
  return presence.onPos
}

/** Keranjang terisi atau dialog bayar terbuka — jangan selipkan tulis besar. */
export function isCashierMidSale(): boolean {
  return presence.midSale
}

export function subscribeCashierPresence(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function resetCashierPresenceForTests(): void {
  presence = { onPos: false, midSale: false }
  listeners.clear()
}

/** A sale is being saved right now (pay pressed). Read by the update installer. */
let saleSaving = false

export function setSaleSaving(value: boolean): void {
  if (saleSaving === value) return
  saleSaving = value
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* ignore */
    }
  }
}

export function isSaleSaving(): boolean {
  return saleSaving
}
