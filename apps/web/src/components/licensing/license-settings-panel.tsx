import { useState } from 'react'
import { CopyIcon } from 'lucide-react'
import { toast } from 'sonner'
import { ValueSkeleton } from '@/components/loading-skeletons'
import { Badge } from '@starter/ui/badge'
import { Button } from '@starter/ui/button'
import { Separator } from '@starter/ui/separator'
import { Textarea } from '@starter/ui/textarea'
import { recordAudit } from '@/lib/audit-store'
import { pushNotification } from '@/lib/notifications-inbox'
import { isLicenseConfigured } from '@/lib/licensing/config'
import { LICENSE_REASON_MESSAGES } from '@/lib/licensing/messages'
import { buildLicenseRequestCode, REQUEST_REASON_LABEL } from '@/lib/licensing/request-code'
import { useLicenseAccess, useSharedLicense } from './license-access-context'
import { LicenseStatusBadge } from './license-status-badge'

/** Panel "License" untuk halaman Settings — HWID + aktivasi kunci vendor. */
export function LicenseSettingsPanel() {
  const { state, activate, deactivate, verifying } = useSharedLicense()
  const entitlements = useLicenseAccess()
  const [keyInput, setKeyInput] = useState('')
  const [message, setMessage] = useState<string | null>(null)

  const device = state.phase === 'loading' ? null : state.device
  const status = state.phase === 'licensed' ? state.status : null
  const payload = state.phase === 'licensed' ? state.payload : null
  const configured = isLicenseConfigured()

  async function copyHwid() {
    if (!device?.hwid) return
    try {
      await navigator.clipboard.writeText(device.hwid)
      toast.success('HWID disalin — tempel ke license generator internal')
    } catch {
      toast.message(device.hwid)
    }
  }

  async function copyRequestCode() {
    if (!device?.hwid) return
    const { code, reason } = await buildLicenseRequestCode({ hwid: device.hwid, licensed: state.phase === 'licensed' })
    try {
      await navigator.clipboard.writeText(code)
      toast.success(`Kode permintaan (${REQUEST_REASON_LABEL[reason]}) disalin — kirim ke admin Lunakeras lewat WhatsApp/email`)
    } catch {
      toast.message(code)
    }
  }

  async function onActivate() {
    if (!configured) {
      setMessage(
        'Public key lisensi belum dikonfigurasi di build ini. Hubungi vendor / rebuild dengan VITE_LICENSE_PUBLIC_KEY_B64URL.',
      )
      return
    }
    const result = await activate(keyInput)
    setMessage(
      result.ok
        ? 'Lisensi berhasil diaktifkan. Masa uji coba diganti dengan jangka waktu dari kunci.'
        : LICENSE_REASON_MESSAGES[result.reason],
    )
    if (result.ok) {
      setKeyInput('')
      recordAudit({
        action: 'activate',
        module: 'Settings',
        entity: 'License',
        details: 'Activated workspace license on this device.',
        metadata: { source: 'license-settings' },
      })
      pushNotification({
        title: 'Lisensi diaktifkan',
        body: 'Kunci lisensi berhasil diverifikasi. Hak akses mengikuti edisi & masa berlaku kunci.',
        category: 'system',
      })
    }
  }

  async function onDeactivate() {
    await deactivate()
    recordAudit({
      action: 'settings-change',
      module: 'Settings',
      entity: 'License',
      details: 'Removed license key from this device.',
      metadata: { source: 'license-settings' },
    })
    pushNotification({
      title: 'Lisensi dihapus',
      body: 'Kunci lisensi dihapus dari perangkat ini.',
      category: 'system',
    })
    setMessage('Lisensi dihapus. Status kembali ke masa uji coba (bila masih berlaku) atau mode baca saja.')
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="text-lg font-medium">Lisensi</h3>
        <p className="text-muted-foreground text-sm">
          Salin HWID ke license generator Lunakeras, tempel kunci{' '}
          <code className="text-xs">LIC1.…</code> di bawah. Setelah valid, masa uji coba
          30 hari diganti data dari kunci (edisi, expiry, fitur).
        </p>
      </div>
      <Separator />

      <div className="max-w-xl space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <LicenseStatusBadge
            status={status}
            trialDaysRemaining={entitlements.trialDaysRemaining}
          />
          {payload?.licensee ? <Badge variant="outline">{payload.licensee}</Badge> : null}
        </div>

        <div className="space-y-2">
          <p className="text-sm font-medium">ID Perangkat (HWID)</p>
          <div className="flex flex-wrap items-start gap-2">
            <code className="bg-muted min-w-0 flex-1 rounded-md px-3 py-2 font-mono text-xs break-all">
              {device?.hwid ?? <ValueSkeleton className="h-3 w-48" />}
            </code>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!device?.hwid}
              onClick={() => void copyHwid()}
            >
              <CopyIcon className="size-3.5" />
              Salin
            </Button>
          </div>
          {device && !device.isSecureSource ? (
            <p className="text-muted-foreground text-xs">
              Sumber: fallback browser (DEV) — bukan ID perangkat asli. Pakai build desktop
              (.exe) untuk HWID produksi.
            </p>
          ) : (
            <p className="text-muted-foreground text-xs">
              Kirim HWID ini ke admin Lunakeras untuk diterbitkan kunci lisensi.
            </p>
          )}
        </div>

        <div className="space-y-2 rounded-md border p-3" data-testid="license-request-code">
          <p className="text-sm font-medium">Ganti PC / instal ulang?</p>
          <p className="text-muted-foreground text-xs">
            Tekan tombol di bawah, kirim kode permintaan ke admin Lunakeras (WhatsApp/email), lalu tempel
            kunci baru di kolom aktivasi. Tidak perlu teknisi datang dan aplikasi tidak menghubungi internet.
          </p>
          <Button type="button" size="sm" variant="outline" disabled={!device?.hwid} onClick={() => void copyRequestCode()}>
            <CopyIcon className="size-3.5" />
            Salin kode permintaan lisensi
          </Button>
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
                <span className="text-xs">Modul sesuai edisi (tanpa daftar fitur khusus).</span>
              )}
            </div>
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {entitlements.mode === 'readonly'
              ? 'Masa uji coba berakhir. Tempel kunci lisensi untuk mengaktifkan kembali.'
              : typeof entitlements.trialDaysRemaining === 'number'
                ? `Belum ada kunci. Aplikasi dapat dipakai penuh selama uji coba (${entitlements.trialDaysRemaining} hari tersisa).`
                : 'Tidak ada lisensi aktif yang terverifikasi di perangkat ini.'}
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          Outlet:{' '}
          {entitlements.canAddOutlet
            ? 'multi-outlet (dari kunci lisensi)'
            : 'tunggal (maks. 1) — multi-outlet memerlukan fitur di kunci'}
        </p>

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
            <Button
              type="button"
              disabled={verifying || !keyInput.trim()}
              onClick={() => void onActivate()}
            >
              {verifying ? 'Memverifikasi…' : 'Aktivasi'}
            </Button>
            <Button type="button" variant="outline" onClick={() => void onDeactivate()}>
              Hapus lisensi dari perangkat
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
