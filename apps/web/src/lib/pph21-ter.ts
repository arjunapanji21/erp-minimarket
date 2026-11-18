/**
 * PPh Pasal 21 for permanent employees (pegawai tetap) — #220.
 *
 * Sources (verified against the official documents, not from memory):
 * - TER tables: Lampiran PP 58/2023 (pajak.go.id/sites/default/files/lampiran/Lampiran%20PP58TAHUN2023.pdf),
 *   section A/B/C "Tarif Efektif Bulanan Kategori A/B/C" — 44 / 40 / 41 rows, transcribed row by row.
 *   Category mapping (pajak.go.id article "Simpel Pakai TER"): A = TK/0, TK/1, K/0;
 *   B = TK/2, TK/3, K/1, K/2; C = K/3.
 * - Monthly base (PMK 168/2023 Pasal 5 ayat (3)): penghasilan bruto includes wages, allowances,
 *   overtime, bonus AND employer-paid JKK, JKM and BPJS Kesehatan contributions.
 * - January–November: bruto × TER bulanan. Last tax period (December): annual PKP × Pasal 17,
 *   minus PPh 21 already withheld (DJP leaflet "Simplifikasi Penghitungan PPh Pasal 21", PMK 168/2023
 *   Lampiran examples). Over-withholding is refunded to the employee.
 * - Deductions for the annual figure (PMK 168/2023 Pasal 10): biaya jabatan 5% of bruto, max
 *   Rp6.000.000/year or Rp500.000/month (capped per month worked, see Lampiran example Tuan B);
 *   employee-paid JHT + JP contributions.
 * - PTKP (PMK 101/PMK.010/2016 Pasal 1): Rp54.000.000 self, +Rp4.500.000 married,
 *   +Rp4.500.000 per dependent, max 3 dependents.
 * - Pasal 17 ayat (1) huruf a as amended by UU HPP (DJP "Paparan Sosialisasi UU HPP 2021"):
 *   0–60jt 5%, >60–250jt 15%, >250–500jt 25%, >500jt–5M 30%, >5M 35%.
 *   PKP is rounded down to full thousands (PMK 168/2023 Pasal 14 ayat (5) pattern).
 * Not covered: employees leaving before December (their last period should also use Pasal 17),
 * non-resident / no-NPWP surcharges, natura, irregular-only income.
 */

export type PtkpStatus = "TK/0" | "TK/1" | "TK/2" | "TK/3" | "K/0" | "K/1" | "K/2" | "K/3"
export type TerCategory = "A" | "B" | "C"

export const PTKP_STATUSES: PtkpStatus[] = ["TK/0", "TK/1", "TK/2", "TK/3", "K/0", "K/1", "K/2", "K/3"]

export function isPtkpStatus(v: unknown): v is PtkpStatus {
  return typeof v === "string" && (PTKP_STATUSES as string[]).includes(v)
}

/** PMK 101/PMK.010/2016 Pasal 1. */
export const PTKP_SELF = 54_000_000
export const PTKP_MARRIED = 4_500_000
export const PTKP_PER_DEPENDENT = 4_500_000

export function annualPtkp(status: PtkpStatus): number {
  const [kind, deps] = status.split("/")
  const dependents = Math.min(3, Math.max(0, Number(deps) || 0))
  return PTKP_SELF + (kind === "K" ? PTKP_MARRIED : 0) + dependents * PTKP_PER_DEPENDENT
}

export function terCategory(status: PtkpStatus): TerCategory {
  if (status === "TK/0" || status === "TK/1" || status === "K/0") return "A"
  if (status === "K/3") return "C"
  return "B"
}

const J = 1_000_000
/** [upper bound of monthly bruto (inclusive), rate in percent]; last row is open-ended. */
type Row = [number, number]

/** Lampiran PP 58/2023 huruf A — Kategori A (44 rows). */
const TER_A: Row[] = [
  [5.4 * J, 0], [5.65 * J, 0.25], [5.95 * J, 0.5], [6.3 * J, 0.75], [6.75 * J, 1], [7.5 * J, 1.25],
  [8.55 * J, 1.5], [9.65 * J, 1.75], [10.05 * J, 2], [10.35 * J, 2.25], [10.7 * J, 2.5], [11.05 * J, 3],
  [11.6 * J, 3.5], [12.5 * J, 4], [13.75 * J, 5], [15.1 * J, 6], [16.95 * J, 7], [19.75 * J, 8],
  [24.15 * J, 9], [26.45 * J, 10], [28 * J, 11], [30.05 * J, 12], [32.4 * J, 13], [35.4 * J, 14],
  [39.1 * J, 15], [43.85 * J, 16], [47.8 * J, 17], [51.4 * J, 18], [56.3 * J, 19], [62.2 * J, 20],
  [68.6 * J, 21], [77.5 * J, 22], [89 * J, 23], [103 * J, 24], [125 * J, 25], [157 * J, 26],
  [206 * J, 27], [337 * J, 28], [454 * J, 29], [550 * J, 30], [695 * J, 31], [910 * J, 32],
  [1400 * J, 33], [Number.POSITIVE_INFINITY, 34],
]

/** Lampiran PP 58/2023 huruf B — Kategori B (40 rows). */
const TER_B: Row[] = [
  [6.2 * J, 0], [6.5 * J, 0.25], [6.85 * J, 0.5], [7.3 * J, 0.75], [9.2 * J, 1], [10.75 * J, 1.5],
  [11.25 * J, 2], [11.6 * J, 2.5], [12.6 * J, 3], [13.6 * J, 4], [14.95 * J, 5], [16.4 * J, 6],
  [18.45 * J, 7], [21.85 * J, 8], [26 * J, 9], [27.7 * J, 10], [29.35 * J, 11], [31.45 * J, 12],
  [33.95 * J, 13], [37.1 * J, 14], [41.1 * J, 15], [45.8 * J, 16], [49.5 * J, 17], [53.8 * J, 18],
  [58.5 * J, 19], [64 * J, 20], [71 * J, 21], [80 * J, 22], [93 * J, 23], [109 * J, 24],
  [129 * J, 25], [163 * J, 26], [211 * J, 27], [374 * J, 28], [459 * J, 29], [555 * J, 30],
  [704 * J, 31], [957 * J, 32], [1405 * J, 33], [Number.POSITIVE_INFINITY, 34],
]

/** Lampiran PP 58/2023 huruf C — Kategori C (41 rows). */
const TER_C: Row[] = [
  [6.6 * J, 0], [6.95 * J, 0.25], [7.35 * J, 0.5], [7.8 * J, 0.75], [8.85 * J, 1], [9.8 * J, 1.25],
  [10.95 * J, 1.5], [11.2 * J, 1.75], [12.05 * J, 2], [12.95 * J, 3], [14.15 * J, 4], [15.55 * J, 5],
  [17.05 * J, 6], [19.5 * J, 7], [22.7 * J, 8], [26.6 * J, 9], [28.1 * J, 10], [30.1 * J, 11],
  [32.6 * J, 12], [35.4 * J, 13], [38.9 * J, 14], [43 * J, 15], [47.4 * J, 16], [51.2 * J, 17],
  [55.8 * J, 18], [60.4 * J, 19], [66.7 * J, 20], [74.5 * J, 21], [83.2 * J, 22], [95.6 * J, 23],
  [110 * J, 24], [134 * J, 25], [169 * J, 26], [221 * J, 27], [390 * J, 28], [463 * J, 29],
  [561 * J, 30], [709 * J, 31], [965 * J, 32], [1419 * J, 33], [Number.POSITIVE_INFINITY, 34],
]

const TER_TABLES: Record<TerCategory, Row[]> = { A: TER_A, B: TER_B, C: TER_C }

/** Monthly effective rate (fraction, e.g. 0.06) for a monthly gross income and PTKP status. */
export function terMonthlyRate(monthlyBruto: number, status: PtkpStatus): number {
  const bruto = Math.max(0, monthlyBruto)
  const rows = TER_TABLES[terCategory(status)]
  const row = rows.find(([upTo]) => bruto <= upTo) ?? rows[rows.length - 1]
  // Percent → fraction without float noise (0.25% → 0.0025).
  return Math.round(row[1] * 100) / 10_000
}

/** Pasal 17 ayat (1) huruf a (UU HPP) on annual PKP. */
export const PASAL17_BRACKETS: { upTo: number; rate: number }[] = [
  { upTo: 60 * J, rate: 0.05 },
  { upTo: 250 * J, rate: 0.15 },
  { upTo: 500 * J, rate: 0.25 },
  { upTo: 5_000 * J, rate: 0.3 },
  { upTo: Number.POSITIVE_INFINITY, rate: 0.35 },
]

export function pasal17Tax(annualPkp: number): number {
  let tax = 0
  let lower = 0
  for (const b of PASAL17_BRACKETS) {
    if (annualPkp <= lower) break
    tax += (Math.min(annualPkp, b.upTo) - lower) * b.rate
    lower = b.upTo
  }
  return Math.round(tax)
}

export const BIAYA_JABATAN_RATE = 0.05
export const BIAYA_JABATAN_MONTHLY_CAP = 500_000

export type AnnualPph21Input = {
  /** Sum of monthly tax bruto for the year (including December). */
  annualBruto: number
  /** Months worked/paid in the year (for the biaya jabatan cap). */
  months: number
  /** Employee-paid JHT + JP contributions for the year. */
  pensionContributions: number
  status: PtkpStatus
}

export function annualPph21(input: AnnualPph21Input): { pkp: number; tax: number; biayaJabatan: number } {
  const bruto = Math.max(0, input.annualBruto)
  const months = Math.min(12, Math.max(1, Math.round(input.months)))
  const biayaJabatan = Math.min(bruto * BIAYA_JABATAN_RATE, BIAYA_JABATAN_MONTHLY_CAP * months)
  const neto = bruto - biayaJabatan - Math.max(0, input.pensionContributions)
  const pkp = Math.max(0, Math.floor((neto - annualPtkp(input.status)) / 1000) * 1000)
  return { pkp, tax: pasal17Tax(pkp), biayaJabatan: Math.round(biayaJabatan) }
}
