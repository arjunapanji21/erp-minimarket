import { useState } from "react"
import { KeyRoundIcon, ExternalLinkIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
import { Textarea } from "@starter/ui/textarea"
import { LICENSE_REASON_MESSAGES } from "@/lib/licensing/messages"
import { useLicenseAccess, useSharedLicense } from "./license-access-context"

/**
 * Banner mode baca saja — muncul setelah jendela diam 30 hari habis
 * tanpa kunci lisensi (tanpa menyebut "trial").
 */
export function LicenseReadonlyBanner() {
  const { mode } = useLicenseAccess()
  const { activate, verifying, state } = useSharedLicense()
  const [open, setOpen] = useState(false)
  const [keyInput, setKeyInput] = useState("")
  const [error, setError] = useState<string | null>(null)

  if (mode !== "readonly") return null

  const hwid = state.phase === "loading" ? null : state.device?.hwid

  async function onActivate() {
    setError(null)
    if (!keyInput.trim()) {
      setError(LICENSE_REASON_MESSAGES.malformed)
      return
    }
    const result = await activate(keyInput)
    if (!result.ok) {
      setError(LICENSE_REASON_MESSAGES[result.reason])
      return
    }
    setKeyInput("")
    setOpen(false)
  }

  return (
    <div
      className="border-amber-500/40 bg-amber-50 text-amber-950 dark:bg-amber-950/40 dark:text-amber-50 shrink-0 border-b px-4 py-3 print:hidden"
      role="status"
      data-license-banner
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1 text-sm">
          <p className="font-medium">Aplikasi dalam mode baca saja</p>
          <p className="text-amber-900/80 dark:text-amber-50/80">
            Masa penggunaan tanpa kunci lisensi telah berakhir. Masukkan kunci
            lisensi untuk mengaktifkan kembali penulisan data. Hubungi{" "}
            <a
              href="https://lunakeras.com"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
            >
              lunakeras.com
              <ExternalLinkIcon className="size-3.5" />
            </a>{" "}
            untuk informasi lebih lanjut.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          className="shrink-0"
          onClick={() => setOpen((v) => !v)}
        >
          <KeyRoundIcon />
          {open ? "Tutup" : "Masukkan kunci lisensi"}
        </Button>
      </div>

      {open ? (
        <div className="mt-3 max-w-xl space-y-2">
          {hwid ? (
            <p className="text-xs break-all opacity-80">
              HWID: <code className="font-mono">{hwid}</code>
            </p>
          ) : null}
          <Textarea
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="LIC1.…"
            rows={3}
            className="bg-background font-mono text-xs"
          />
          {error ? (
            <p className="text-destructive text-sm" role="alert">
              {error}
            </p>
          ) : null}
          <Button
            type="button"
            disabled={verifying || !keyInput.trim()}
            onClick={() => void onActivate()}
          >
            <KeyRoundIcon />
            {verifying ? "Memverifikasi…" : "Aktivasi"}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
