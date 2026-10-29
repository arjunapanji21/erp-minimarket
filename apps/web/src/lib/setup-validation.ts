/**
 * E03/E04: validasi wizard setup master — murni agar dipakai UI (pesan per kolom)
 * dan completeSetup (penegakan terakhir).
 */
export const APP_PRODUCT_NAME = "LUNAKERAS ERP - POS & Back Office"

export function validateStoreName(raw: string): string | null {
  const name = raw.trim()
  if (!name) return "Nama usaha wajib diisi (tampil di struk & kop dokumen)."
  if (name.length < 3) return "Nama usaha minimal 3 karakter."
  if (name.toLowerCase() === APP_PRODUCT_NAME.toLowerCase() || /^lunakeras erp\b/i.test(name)) {
    return "Isi dengan nama toko Anda, bukan nama aplikasi."
  }
  return null
}

export type OwnerFields = { ownerName: string; ownerEmail: string; password: string; password2: string }

export function validateOwner(input: OwnerFields): Partial<Record<keyof OwnerFields, string>> {
  const errors: Partial<Record<keyof OwnerFields, string>> = {}
  if (!input.ownerName.trim()) errors.ownerName = "Nama pemilik wajib diisi."
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.ownerEmail.trim())) errors.ownerEmail = "Masukkan email yang valid."
  if (input.password.length < 8) errors.password = "Kata sandi minimal 8 karakter."
  else if (input.password !== input.password2) errors.password2 = "Kata sandi tidak cocok."
  return errors
}
