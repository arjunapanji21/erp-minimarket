import { useState } from 'react'
import { Badge } from '@starter/ui/badge'
import { Button } from '@starter/ui/button'
import { Separator } from '@starter/ui/separator'
import { Textarea } from '@starter/ui/textarea'
import { useLicense } from '@/lib/licensing/use-license'
import { LICENSE_REASON_MESSAGES } from '@/lib/licensing/messages'
import { LicenseStatusBadge } from './license-status-badge'

/** Panel "License" untuk halaman Settings — info ringkas + ganti/hapus kunci. */
export function LicenseSettingsPanel() {
  const { state, activate, deactivate, verifying } = useLicense()
  const [keyInput, setKeyInput] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  const device = state.phase === 'loading' ? null : state.device
  const status = state.phase === 'licensed' ? state.status : null
  const payload = state.phase === 'licensed' ? state.payload : null

  async function onActivate() {
    const result = await activate(keyInput)
    setMessage(result.ok ? 'Lisensi berhasil diaktifkan.' : LICENSE_REASON_MESSAGES[result.reason])
    if (result.ok) setKeyInput('')
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="text-lg font-medium">License</h3>
        <p className="text-muted-foreground text-sm">
          Aktivasi offline berbasis ID perangkat (HWID) dan kunci bertanda tangan digital vendor.
        </p>
      </div>
      <Separator />

      <div className="max-w-xl space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <LicenseStatusBadge status={status} />
          {payload?.licensee ? <Badge variant="outline">{payload.licensee}</Badge> : null}
        </div>

        <div className="space-y-1">
          <p className="text-sm font-medium">ID Perangkat (HWID)</p>
          <code className="bg-muted block rounded-md px-3 py-2 font-mono text-xs break-all">
            {device?.hwid ?? 'Memuat…'}
          </code>
          {device && !device.isSecureSource ? (
            <p className="text-muted-foreground text-xs">
              Sumber: fallback browser (DEV) — bukan ID perangkat asli. Jalankan via Tauri untuk HWID produksi.
            </p>
          ) : null}
        </div>

        {status ? (
          <div className="text-muted-foreground space-y-1 text-sm">
            <p>
              Edisi: <span className="text-foreground font-medium">{status.edition ?? '-'}</span>
            </p>
            <p>
              Berlaku hingga:{' '}
              <span className="text-foreground font-medium">
                {new Date(status.expiresAt * 1000).toLocaleDateString('id-ID')}
              </span>{' '}
              (sisa {status.daysRemaining} hari)
            </p>
            <div className="flex flex-wrap gap-1 pt-1">
              {status.features.length ? (
                status.features.map((f) => (
                  <Badge key={f} variant="secondary">
                    {f}
                  </Badge>
                ))
              ) : (
                <span className="text-xs">Tidak ada daftar modul spesifik (semua modul standar).</span>
              )}
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {state.phase === 'unlicensed'
              ? LICENSE_REASON_MESSAGES[state.reason === 'device-error' ? 'malformed' : state.reason]
              : 'Tidak ada lisensi aktif yang terverifikasi di perangkat ini.'}
          </p>
        )}

        <div className="space-y-2">
          <label htmlFor="settings-license-key" className="text-sm font-medium">
            Ganti / masukkan Kunci Lisensi
          </label>
          <Textarea
            id="settings-license-key"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            placeholder="LIC1.…"
            rows={3}
            className="font-mono text-xs"
          />
          {message ? <p className="text-sm">{message}</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={verifying || !keyInput.trim()} onClick={() => void onActivate()}>
              {verifying ? 'Memverifikasi…' : 'Aktivasi'}
            </Button>
            <Button type="button" variant="outline" onClick={() => void deactivate()}>
              Hapus lisensi dari perangkat
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
