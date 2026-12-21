/**
 * Id sisi klien yang aman dipakai berkali-kali (idempoten) dan tidak bentrok antar perangkat.
 * Jalan di http non-secure (HP membuka http://192.168.x.x): `randomUUID` tidak ada, `getRandomValues` ada.
 */
export function newClientId(): string {
  const c = (globalThis as { crypto?: Crypto }).crypto
  if (c && typeof c.randomUUID === "function") return c.randomUUID()
  const bytes = new Uint8Array(16)
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes)
  else for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256)
  bytes[6] = (bytes[6]! & 0x0f) | 0x40
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** 8 karakter pertama UUID — cukup untuk penanda manusia di nomor shift. */
export function shortClientId(): string {
  return newClientId().replace(/-/g, "").slice(0, 8)
}

export function newSaleId(): string {
  return `sale-${newClientId()}`
}

export function newCashMovementId(): string {
  return `CASH-${newClientId()}`
}

export function newReturnId(): string {
  return `RET-${newClientId()}`
}

/** `SHF-<YYYYMMDD>-<register>-<uuid8>` — register ikut agar dua perangkat tidak pernah memakai id yang sama. */
export function newShiftId(registerCode: string, now: Date = new Date()): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  const register = registerCode.replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "REG"
  return `SHF-${y}${m}${d}-${register}-${shortClientId()}`
}
