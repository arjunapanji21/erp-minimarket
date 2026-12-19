/**
 * Daftar halaman → kolom tanggal untuk filter tanggal `ResourceDataTable`.
 *
 * Transaksi: default "30 hari". Data master: default "Semua waktu" (agar data tidak tampak
 * hilang). Tipe baris dibuat struktural supaya berkas ini tidak bergantung pada store mana pun.
 */
import type { ListDateFilterConfig } from "@/lib/list-date-filter"

type WithDate = { date: string }

function byDate(
  label: string,
  defaultPreset: ListDateFilterConfig<WithDate>["defaultPreset"] = "30d",
  urlKey?: string,
) {
  return { field: (row: WithDate) => row.date, label, defaultPreset, urlKey } satisfies ListDateFilterConfig<WithDate>
}

export const DATE_FILTERS = {
  // — Transaksi (30 hari) —
  goodsReceipt: byDate("Tanggal GRN"),
  purchaseOrder: byDate("Tanggal PO"),
  salesOrder: byDate("Tanggal pesanan"),
  salesQuotation: byDate("Tanggal penawaran"),
  deliveryOrder: byDate("Tanggal pengiriman"),
  cashMovement: byDate("Tanggal kas"),
  journal: byDate("Tanggal jurnal"),
  stockMovement: byDate("Tanggal mutasi"),
  stockTransfer: byDate("Tanggal transfer", "30d", "transfer"),
  stockTaking: byDate("Tanggal opname"),
  materialIssuance: byDate("Tanggal pengeluaran"),
  qualityCheck: byDate("Tanggal QC"),
  attendance: byDate("Tanggal absensi"),
  timesheet: byDate("Tanggal timesheet"),
  budgetExpense: byDate("Tanggal biaya"),

  /** Tagihan pemasok/pelanggan: yang belum lunas selalu tampil di luar rentang. */
  apBill: {
    field: (row: { issueDate: string }) => row.issueDate,
    keepVisible: (row: { status: string }) => row.status !== "paid",
    label: "Tanggal tagihan",
    defaultPreset: "30d",
  },
  arInvoice: {
    field: (row: { issueDate: string }) => row.issueDate,
    keepVisible: (row: { status: string }) => row.status !== "paid",
    label: "Tanggal faktur",
    defaultPreset: "30d",
  },
  /** Perintah produksi: yang belum selesai/batal selalu tampil. */
  workOrder: {
    field: (row: { createdAt: string }) => row.createdAt,
    keepVisible: (row: { status: string }) => row.status !== "completed" && row.status !== "cancelled",
    label: "Tanggal dibuat",
    defaultPreset: "30d",
  },
  leaveRequest: {
    field: (row: { createdAt: string }) => row.createdAt,
    label: "Tanggal pengajuan",
    defaultPreset: "30d",
    urlKey: "leave",
  },

  // — Dokumen berkala yang jumlahnya sedikit (Semua waktu) —
  payrollRun: {
    field: (row: { payDate: string }) => row.payDate,
    label: "Tanggal bayar",
    defaultPreset: "all",
  },
  depreciationRun: {
    field: (row: { runDate: string }) => row.runDate,
    label: "Tanggal proses",
    defaultPreset: "all",
    urlKey: "run",
  },
  performanceReview: {
    field: (row: { createdAt: string }) => row.createdAt,
    label: "Tanggal dibuat",
    defaultPreset: "all",
  },
  lead: {
    field: (row: { createdAt: string }) => row.createdAt,
    label: "Tanggal masuk",
    defaultPreset: "all",
  },

  // — Data master (Semua waktu) —
  masterUpdated: {
    field: (row: { updatedAt: string }) => row.updatedAt,
    label: "Terakhir diperbarui",
    defaultPreset: "all",
  },
  masterCreated: {
    field: (row: { createdAt: string }) => row.createdAt,
    label: "Tanggal dibuat",
    defaultPreset: "all",
  },
  memberJoined: {
    field: (row: { joinedAt: string }) => row.joinedAt,
    label: "Tanggal bergabung",
    defaultPreset: "all",
  },
  teamJoined: {
    field: (row: { joinedAt: string }) => row.joinedAt,
    label: "Tanggal bergabung",
    defaultPreset: "all",
  },
  employeeHired: {
    field: (row: { hiredAt: string }) => row.hiredAt,
    label: "Tanggal masuk kerja",
    defaultPreset: "all",
  },
  /** Pemasok/pelanggan di halaman AP/AR (tabel kedua → parameter URL berawalan). */
  apVendor: {
    field: (row: { createdAt: string }) => row.createdAt,
    label: "Tanggal dibuat",
    defaultPreset: "all",
    urlKey: "vendor",
  },
  arCustomer: {
    field: (row: { createdAt: string }) => row.createdAt,
    label: "Tanggal dibuat",
    defaultPreset: "all",
    urlKey: "customer",
  },
  fixedAsset: {
    field: (row: { acquisitionDate: string }) => row.acquisitionDate,
    label: "Tanggal perolehan",
    defaultPreset: "all",
  },
} as const satisfies Record<string, ListDateFilterConfig<never>>
