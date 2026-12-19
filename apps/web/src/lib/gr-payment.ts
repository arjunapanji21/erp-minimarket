/**
 * Cara bayar pada Nota Penerimaan Barang.
 *
 * Form tidak lagi meminta "nilai invoice": total tagihan = nilai GRN yang dihitung dari baris
 * (diskon + PPN). Pengguna hanya memilih cara bayar dan, untuk Tempo, mengisi DP / bayar dimuka.
 * Status invoice (`unpaid` / `partial` / `paid`) diturunkan dari DP dan total.
 */
import { loadCurrencySettings, roundMoney } from "@/lib/currency-settings"
import type { GrInvoiceStatus } from "@/lib/gr-store"

export type GrPayMode = "credit" | "paid" | "none"

export const GR_PAY_MODES: { value: GrPayMode; label: string; hint: string }[] = [
  { value: "credit", label: "Tempo (utang)", hint: "Barang masuk, sisa tagihan dicatat sebagai utang pemasok. DP boleh diisi." },
  { value: "paid", label: "Lunas saat terima", hint: "Dibayar penuh saat barang diterima — utang langsung lunas." },
  { value: "none", label: "Tanpa tagihan (bonus / konsinyasi / tunai lama)", hint: "Tidak membuat tagihan utang." },
]

export function grPayModeOf(status: GrInvoiceStatus | undefined, hasPo: boolean): GrPayMode {
  const effective: GrInvoiceStatus = status ?? (hasPo ? "unpaid" : "none")
  if (effective === "none") return "none"
  if (effective === "paid") return "paid"
  return "credit"
}

function money(value: number): number {
  return roundMoney(Math.max(0, Number(value) || 0), { code: loadCurrencySettings().code, locale: "" })
}

export type GrPaymentResolution =
  | {
      ok: true
      invoiceStatus: GrInvoiceStatus
      /** DP / jumlah dibayar saat terima; 0 bila belum ada. */
      amountPaid: number
      /** Sisa utang = total − dibayar. */
      remaining: number
    }
  | { ok: false; error: string }

/**
 * Turunkan status, jumlah dibayar, dan sisa dari cara bayar + total + DP.
 * DP 0 → unpaid; 0 < DP < total → partial; DP ≥ total (atau "Lunas") → paid. DP > total ditolak.
 */
export function resolveGrPayment(input: {
  mode: GrPayMode
  total: number
  downPayment: number
}): GrPaymentResolution {
  if (input.mode === "none") return { ok: true, invoiceStatus: "none", amountPaid: 0, remaining: 0 }
  const total = money(input.total)
  if (total <= 0) {
    return { ok: false, error: "Nilai penerimaan masih 0. Isi harga modal pada baris agar total tagihan terhitung." }
  }
  if (input.mode === "paid") return { ok: true, invoiceStatus: "paid", amountPaid: total, remaining: 0 }
  const raw = Number(input.downPayment) || 0
  if (raw < 0) return { ok: false, error: "DP tidak boleh negatif." }
  const dp = money(raw)
  if (dp > total) {
    return { ok: false, error: "DP lebih besar dari total penerimaan. Kurangi DP atau pilih \"Lunas saat terima\"." }
  }
  if (dp <= 0) return { ok: true, invoiceStatus: "unpaid", amountPaid: 0, remaining: total }
  if (dp >= total) return { ok: true, invoiceStatus: "paid", amountPaid: total, remaining: 0 }
  return { ok: true, invoiceStatus: "partial", amountPaid: dp, remaining: money(total - dp) }
}
