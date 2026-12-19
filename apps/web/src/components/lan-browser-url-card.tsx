"use client"

import { useMemo, useState } from "react"
import { encode } from "uqr"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Label } from "@starter/ui/label"
import { useTx } from "@/lib/i18n"

type LanBrowserUrlCardProps = {
  addresses: string[]
  port?: number
}

/** URL + QR untuk membuka UI ERP di HP/laptop (server-only browser, #67). */
export function LanBrowserUrlCard({
  addresses,
  port = 8787,
}: LanBrowserUrlCardProps) {
  const tx = useTx()
  const urls = useMemo(
    () =>
      [...new Set(addresses)]
        .filter(Boolean)
        .map((ip) => `http://${ip}:${port}/`),
    [addresses, port],
  )
  const [active, setActive] = useState(0)
  const url = urls[Math.min(active, Math.max(0, urls.length - 1))] ?? null
  const qr = useMemo(() => (url ? encode(url) : null), [url])

  async function copyUrl() {
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      toast.success(tx("URL copied", "URL disalin"))
    } catch {
      toast.message(url)
    }
  }

  if (!urls.length) {
    return (
      <div className="grid gap-2 rounded-lg border p-3">
        <Label>{tx("Open ERP in browser", "Buka ERP di browser")}</Label>
        <p className="text-xs text-muted-foreground">
          {tx(
            "Check connection first to show this PC’s LAN IP, then open the URL on a phone/laptop on the same Wi-Fi.",
            "Cek koneksi dulu agar IP LAN PC ini muncul, lalu buka URL di HP/laptop Wi-Fi toko yang sama.",
          )}
        </p>
      </div>
    )
  }

  return (
    <div className="grid gap-3 rounded-lg border p-3">
      <div className="space-y-1">
        <Label>{tx("Open ERP in browser", "Buka ERP di browser")}</Label>
        <p className="text-xs text-muted-foreground">
          {tx(
            "Open this address on a phone/laptop and sign in — no code needed. Server-only client (not a cashier slave). Keep this master PC on; do not expose port 8787 to the internet.",
            "Buka alamat ini di HP/laptop lalu login. Tidak perlu kode. Klien server-only (bukan slave kasir). Biarkan PC master menyala; jangan buka port 8787 ke internet.",
          )}
        </p>
      </div>

      {urls.length > 1 ? (
        <div className="flex flex-wrap gap-1.5">
          {urls.map((item, index) => (
            <Button
              key={item}
              type="button"
              size="sm"
              variant={index === active ? "default" : "outline"}
              className="font-mono text-xs"
              onClick={() => setActive(index)}
            >
              {addresses[index]}
            </Button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-wrap items-start gap-4">
        {qr ? (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox={`0 0 ${qr.size} ${qr.size}`}
            className="size-36 shrink-0 rounded-md border bg-white p-1"
            role="img"
            aria-label={tx("QR code for ERP URL", "Kode QR URL ERP")}
          >
            <rect width={qr.size} height={qr.size} fill="#fff" />
            {qr.data.map((row, y) =>
              row.map((cell, x) =>
                cell ? (
                  <rect
                    key={`${x}-${y}`}
                    x={x}
                    y={y}
                    width={1}
                    height={1}
                    fill="#000"
                  />
                ) : null,
              ),
            )}
          </svg>
        ) : null}
        <div className="grid min-w-0 flex-1 gap-2">
          <code className="break-all rounded-md bg-muted px-2 py-1.5 font-mono text-xs">
            {url}
          </code>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => void copyUrl()}>
              {tx("Copy URL", "Salin URL")}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {tx(
              "Printers must be set up on the device that prints. Silent thermal print needs the desktop app.",
              "Printer harus dipasang di perangkat yang mencetak. Cetak thermal senyap membutuhkan aplikasi desktop.",
            )}
          </p>
        </div>
      </div>
    </div>
  )
}
