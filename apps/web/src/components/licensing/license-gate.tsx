import { useState, type ReactNode } from 'react'
import { CheckIcon, CopyIcon, KeyRoundIcon, ShieldAlertIcon } from 'lucide-react'
import { Badge } from '@starter/ui/badge'
import { Button } from '@starter/ui/button'
import { Textarea } from '@starter/ui/textarea'
import { useLicense } from '@/lib/licensing/use-license'
import { LICENSE_REASON_MESSAGES } from '@/lib/licensing/messages'

/**
 * Gate aktivasi: valid → children; belum/gagal → halaman "Aktivasi Diperlukan"
 * (bukan modal yang bisa ditutup). Bila lisensi tidak diwajibkan / public key
 * belum dikonfigurasi, gate pass-through agar developer tidak terkunci.
 */
export function LicenseGate({ children }: { children: ReactNode }) {
  const { state, enforced, activate, verifying } = useLicense()
  const [keyInput, setKeyInput] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)

  if (state.phase === 'loading') {
    return (
      <div className="flex min-h-svh items-center justify-center p-6">
        <p className="text-muted-foreground text-sm">Memeriksa lisensi…</p>
      </div>
    )
  }

  if (!enforced || state.phase === 'licensed' || state.phase === 'not-configured') {
    return <>{children}</>
  }

  const hwid = state.device?.hwid ?? '-'
  const reasonMessage =
    state.reason === 'device-error'
      ? 'Tidak dapat membaca ID perangkat. Coba mulai ulang aplikasi.'
      : LICENSE_REASON_MESSAGES[state.reason]

  async function onActivate() {
    setError(null)
    if (!keyInput.trim()) {
      setError(LICENSE_REASON_MESSAGES.malformed)
      return
    }
    const result = await activate(keyInput)
    if (!result.ok) setError(LICENSE_REASON_MESSAGES[result.reason])
  }

  async function onCopyHwid() {
    try {
      await navigator.clipboard.writeText(hwid)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="flex min-h-svh items-center justify-center p-4">
      <div className="w-full max-w-xl space-y-6 rounded-xl border p-6 shadow-sm">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <ShieldAlertIcon className="text-destructive size-5" />
            <h1 className="text-xl font-semibold tracking-tight">Aktivasi Diperlukan</h1>
          </div>
          <p className="text-muted-foreground text-sm">
            Aplikasi ini belum teraktivasi di perangkat ini. Kirim ID Perangkat di bawah ke vendor,
            lalu tempel Kunci Lisensi yang Anda terima.
          </p>
          {state.device && !state.device.isSecureSource ? (
            <Badge variant="outline">Mode DEV (browser) — ID perangkat tidak aman untuk produksi</Badge>
          ) : null}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">ID Perangkat (HWID)</p>
          <div className="flex items-start gap-2">
            <code className="bg-muted min-w-0 flex-1 rounded-md px-3 py-2 font-mono text-xs break-all">
              {hwid}
            </code>
            <Button type="button" variant="outline" size="sm" onClick={() => void onCopyHwid()}>
              {copied ? <CheckIcon /> : <CopyIcon />}
              {copied ? 'Tersalin' : 'Salin'}
            </Button>
          </div>
        </div>

        <div className="space-y-2">
          <label htmlFor="license-key-input" className="text-sm font-medium">
            Kunci Lisensi
          </label>
          <Textarea
            id="license-key-input"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="LIC1.…"
            rows={4}
            className="font-mono text-xs"
          />
        </div>

        {error ?? reasonMessage ? (
          <p className="text-destructive text-sm" role="alert">
            {error ?? reasonMessage}
          </p>
        ) : null}

        <Button type="button" className="w-full" disabled={verifying} onClick={() => void onActivate()}>
          <KeyRoundIcon />
          {verifying ? 'Memverifikasi…' : 'Aktivasi'}
        </Button>
      </div>
    </div>
  )
}
