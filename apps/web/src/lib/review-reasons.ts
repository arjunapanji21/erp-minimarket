/**
 * Indonesian labels for the review reasons the master puts on a POS sale (`reviewReasons`, format
 * `code` or `code:detail`) and for POS exception types. The raw code is never shown to the owner;
 * an unknown code is humanised ("kode-baru" → "Kode baru") instead.
 */

const REASON_LABELS: Record<string, string> = {
  "hpp-estimasi": "HPP perkiraan: stok tidak cukup, dihitung dengan harga beli terakhir",
  "hpp-tidak-diketahui": "HPP tidak diketahui: belum ada harga beli untuk barang ini",
  "hpp-fifo-tidak-diketahui": "HPP FIFO tidak diketahui: stok sudah dipotong oleh percobaan sebelumnya",
  "stok-kurang": "Stok sistem kurang saat dijual",
  "approval-master-terlambat-sync": "Persetujuan master terlambat tersinkron",
  "approval-offline-lokal": "Persetujuan offline, belum diverifikasi master",
  "nota-offline-shift-sudah-tutup": "Nota offline masuk setelah shift ditutup",
  "jam-kasir-maju": "Jam kasir lebih cepat dari PC master",
  "nomor-struk-ganda": "Nomor struk ganda",
  "override-harga-tanpa-approval-master": "Harga diubah tanpa persetujuan master",
  "harga-lama-cache-slave": "Harga lama dari cache kasir",
  "harga-di-bawah-master": "Harga jual di bawah harga master",
  "harga-di-bawah-master-offline": "Harga jual di bawah harga master (nota offline)",
  "promo-tidak-terverifikasi": "Promo belum terverifikasi master",
  "promo-kuota-terlampaui": "Kuota promo terlampaui",
  "poin-tidak-terverifikasi": "Penukaran poin belum terverifikasi master",
  "diskon-manual-tanpa-approval-master": "Diskon manual tanpa persetujuan master",
  "migration-archive": "Arsip migrasi",
  "nota-ditautkan-ke-shift-terbuka": "Nota offline ditautkan ke shift terbuka (shift kasir asal)",
}

const EXCEPTION_LABELS: Record<string, string> = {
  "cash-variance": "Selisih kas",
  "stock-shortage": "Stok kurang",
  "stock-diverged": "Mutasi stok tidak diterapkan",
  "clock-skew": "Jam kasir salah",
  "approval-late-sync": "Persetujuan terlambat",
  "action-offline-unverified": "Aksi offline belum diverifikasi",
  "offline-sale-after-shift-close": "Nota setelah shift tutup",
  "duplicate-sale-no": "Nomor struk ganda",
  "price-override-unverified": "Ubah harga tanpa persetujuan",
  "price-stale-cache": "Harga lama di kasir",
  "price-below-master": "Harga di bawah master",
  "price-below-master-offline": "Harga di bawah master (offline)",
  "promo-unverified": "Promo belum terverifikasi",
  "promo-quota-exceeded": "Kuota promo terlampaui",
  "points-unverified": "Poin belum terverifikasi",
  "manual-discount-unverified": "Diskon manual tanpa persetujuan",
  "shift-reconcile-review": "Shift berbeda kasir vs master",
  "auto-shift-needs-count": "Shift otomatis perlu hitung",
  "late-cash-movement": "Kas terlambat",
  "late-item-conflict": "Konflik data terlambat",
  "offline-sale-linked": "Nota offline ditautkan ke shift terbuka",
}

function humanise(code: string): string {
  const words = code.replace(/[-_]+/g, " ").trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Perlu ditinjau"
}

/** Split `code:detail` (detail = item id, duplicate sale no, ...). */
export function parseReviewReason(reason: string): { code: string; detail: string } {
  const raw = String(reason ?? "").trim()
  const at = raw.indexOf(":")
  return at < 0 ? { code: raw, detail: "" } : { code: raw.slice(0, at), detail: raw.slice(at + 1) }
}

export function reviewReasonLabel(reason: string): string {
  const { code } = parseReviewReason(reason)
  return REASON_LABELS[code] ?? humanise(code)
}

export function posExceptionLabel(type: string): string {
  return EXCEPTION_LABELS[type] ?? humanise(type)
}

type LineRef = { productId?: string; inventoryId?: string; sku?: string; name?: string }

/**
 * One readable line per reason, with the item name from the sale lines when the detail is an item
 * id ("Stok sistem kurang saat dijual · Teh Botol"). Duplicate reasons are shown once.
 */
export function describeReviewReasons(reasons: readonly string[] | undefined, lines: readonly LineRef[] = []): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const reason of reasons ?? []) {
    if (seen.has(reason)) continue
    seen.add(reason)
    const { code, detail } = parseReviewReason(reason)
    const label = reviewReasonLabel(reason)
    if (!detail) {
      out.push(label)
      continue
    }
    if (code === "nomor-struk-ganda" || code === "nota-ditautkan-ke-shift-terbuka") {
      out.push(`${label} · ${detail}`)
      continue
    }
    const line = lines.find((l) => l.productId === detail || l.inventoryId === detail || l.sku === detail)
    out.push(line?.name ? `${label} · ${line.name}` : label)
  }
  return out
}
