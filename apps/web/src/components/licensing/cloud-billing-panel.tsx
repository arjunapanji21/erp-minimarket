/**
 * Ringkasan tagihan cloud — data dari lisensi aktif (bukan demo).
 * Invoice historis kosong sampai terhubung ke portal tagihan vendor.
 */

import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Separator } from "@starter/ui/separator"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@starter/ui/table"
import { useLanguage } from "@/lib/i18n"
import {
  useLicenseAccess,
  useSharedLicense,
} from "./license-access-context"
import { LicenseStatusBadge } from "./license-status-badge"

function formatExpiry(unixSec: number, lang: string): string {
  return new Date(unixSec * 1000).toLocaleDateString(
    lang === "id" ? "id-ID" : undefined,
    { day: "numeric", month: "short", year: "numeric" },
  )
}

export function CloudBillingPanel() {
  const { lang } = useLanguage()
  const { state } = useSharedLicense()
  const access = useLicenseAccess()
  const status = state.phase === "licensed" ? state.status : null
  const payload = state.phase === "licensed" ? state.payload : null

  const planName =
    status?.edition?.trim() ||
    (lang === "id" ? "Tanpa edisi" : "No edition")
  const isActive = Boolean(status && status.daysRemaining > 0)
  const modeLabel =
    access.mode === "readonly"
      ? lang === "id"
        ? "Hanya baca"
        : "Read-only"
      : lang === "id"
        ? "Aktif"
        : "Active"

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h4 className="text-sm font-medium">
          {lang === "id" ? "Langganan cloud" : "Cloud subscription"}
        </h4>
        <p className="text-muted-foreground text-xs">
          {lang === "id"
            ? "Paket mengikuti lisensi yang diaktifkan di perangkat ini. Invoice dari portal vendor akan muncul di sini bila sudah terhubung."
            : "Plan follows the license activated on this device. Vendor-portal invoices will appear here once connected."}
        </p>
      </div>

      <div className="grid max-w-3xl gap-6 lg:grid-cols-2">
        <div className="space-y-4 rounded-lg border p-4">
          <div className="space-y-1">
            <h4 className="text-sm font-medium">
              {lang === "id" ? "Paket saat ini" : "Current plan"}
            </h4>
            <p className="text-muted-foreground text-xs">
              {payload?.licensee
                ? payload.licensee
                : lang === "id"
                  ? "Lisensi perangkat (cloud)"
                  : "Device license (cloud)"}
            </p>
          </div>
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-2xl font-semibold tracking-tight">{planName}</p>
              <p className="text-muted-foreground text-sm">
                {status
                  ? lang === "id"
                    ? `Berlaku hingga ${formatExpiry(status.expiresAt, lang)} · sisa ${status.daysRemaining} hari`
                    : `Renews ${formatExpiry(status.expiresAt, lang)} · ${status.daysRemaining} days left`
                  : lang === "id"
                    ? "Belum ada lisensi aktif"
                    : "No active license"}
              </p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <LicenseStatusBadge status={status} />
              <Badge variant={isActive ? "secondary" : "outline"}>
                {modeLabel}
              </Badge>
            </div>
          </div>
          {status?.features?.length ? (
            <ul className="text-muted-foreground list-inside list-disc space-y-1 text-sm">
              {status.features.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground text-sm">
              {lang === "id"
                ? "Fitur mengikuti edisi lisensi standar."
                : "Features follow the standard license edition."}
            </p>
          )}
        </div>

        <div className="space-y-4 rounded-lg border p-4">
          <div className="space-y-1">
            <h4 className="text-sm font-medium">
              {lang === "id" ? "Pembayaran" : "Payment"}
            </h4>
            <p className="text-muted-foreground text-xs">
              {lang === "id"
                ? "Tagihan cloud dikelola vendor (aktivasi kunci / perpanjangan). Tidak ada kartu disimpan di aplikasi offline."
                : "Cloud billing is managed by the vendor (key activation / renewal). No card is stored in this offline app."}
            </p>
          </div>
          <p className="text-sm">
            {lang === "id"
              ? "Untuk perpanjang atau ubah paket, hubungi vendor dengan ID perangkat (HWID) di bawah."
              : "To renew or change plan, contact the vendor with the device ID (HWID) below."}
          </p>
          <Button type="button" variant="outline" disabled>
            {lang === "id" ? "Portal tagihan (segera)" : "Billing portal (soon)"}
          </Button>
        </div>
      </div>

      <Separator />

      <div className="max-w-3xl space-y-3">
        <div className="space-y-1">
          <h4 className="text-sm font-medium">
            {lang === "id" ? "Invoice" : "Invoices"}
          </h4>
          <p className="text-muted-foreground text-xs">
            {lang === "id"
              ? "Belum ada invoice tersinkron. Riwayat akan diisi dari portal tagihan cloud bila tersedia."
              : "No synced invoices yet. History will fill from the cloud billing portal when available."}
          </p>
        </div>
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>
                  {lang === "id" ? "Invoice" : "Invoice"}
                </TableHead>
                <TableHead>{lang === "id" ? "Tanggal" : "Date"}</TableHead>
                <TableHead>{lang === "id" ? "Jumlah" : "Amount"}</TableHead>
                <TableHead>{lang === "id" ? "Status" : "Status"}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              <TableRow>
                <TableCell
                  colSpan={4}
                  className="text-muted-foreground py-8 text-center text-sm"
                >
                  {lang === "id" ? "Tidak ada invoice" : "No invoices"}
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
        </div>
      </div>
    </div>
  )
}
