import { useEffect, useState } from "react"
import { ShieldCheckIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Separator } from "@starter/ui/separator"
import { Switch } from "@starter/ui/switch"
import { useTx } from "@/lib/i18n"
import { getCurrentActor, loadEntries, recordAudit } from "@/lib/audit-store"
import {
  hasPosPin,
  isPrivilegedRole,
  loadPosOperators,
  loadPosPolicy,
  presetPolicy,
  savePosPolicy,
  setPosPin,
  type ApprovalMode,
  type PosPreset,
  type PosSecurityPolicy,
} from "@/lib/pos-security-store"
import { getRegisterCode, setRegisterCode } from "@/lib/pos-sales-store"
import { posMasterEnabled, pushServerPosSettings, registerUserOnMaster } from "@/lib/pos-master-sync"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { businessDate } from "@/lib/business-day"

const RULE_FIELDS: { key: keyof PosSecurityPolicy["rules"]; label: string; thresholdLabel: string }[] = [
  { key: "voidLine", label: "Hapus item dari cart", thresholdLabel: "Cukup alasan sampai nilai item" },
  { key: "clearCart", label: "Clear cart", thresholdLabel: "Cukup alasan sampai total cart" },
  { key: "discardHeldBill", label: "Hapus nota simpan", thresholdLabel: "Cukup alasan sampai total nota" },
  { key: "resumeOtherHeldBill", label: "Ambil alih nota kasir lain", thresholdLabel: "Cukup alasan sampai total nota" },
  { key: "refundSale", label: "Refund / void penjualan selesai", thresholdLabel: "Cukup alasan sampai total penjualan" },
  { key: "manualDiscount", label: "Diskon manual & override harga", thresholdLabel: "Cukup alasan sampai nilai diskon/selisih" },
]

const MODE_OPTIONS: { value: ApprovalMode; label: string }[] = [
  { value: "allow", label: "Boleh langsung" },
  { value: "reason", label: "Perlu alasan" },
  { value: "supervisor", label: "PIN supervisor/manager" },
  { value: "owner", label: "PIN owner" },
  { value: "deny", label: "Dilarang" },
]

/** Ringkasan pengecualian POS dari audit (selalu aktif walau mode Autopilot). */
function PosExceptionSummary() {
  const entries = loadEntries().filter((e) => e.module === "Point of Sale")
  const today = businessDate(new Date())
  const todayEntries = entries.filter((e) => businessDate(e.at) === today)
  const count = (action: string) => todayEntries.filter((e) => e.action === action).length
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-medium">Pengecualian POS hari ini (dari Audit)</h4>
      <div className="grid max-w-2xl grid-cols-3 gap-2 text-center">
        {[
          { label: "Item/cart dihapus", value: count("delete") },
          { label: "Shift/nota berubah", value: count("status-change") },
          { label: "Penjualan selesai", value: count("create") },
        ].map((s) => (
          <div key={s.label} className="rounded-lg border p-3">
            <p className="text-xl font-semibold tabular-nums">{s.value}</p>
            <p className="text-muted-foreground text-xs">{s.label}</p>
          </div>
        ))}
      </div>
      <div className="max-w-2xl space-y-1">
        {entries.slice(0, 5).map((e) => (
          <p key={e.id} className="text-muted-foreground truncate text-xs">
            {new Date(e.at).toLocaleString()} · {e.actor.name} · {e.entity} — {e.details}
          </p>
        ))}
        {entries.length === 0 ? (
          <p className="text-muted-foreground text-xs">Belum ada event POS. Detail lengkap tersedia di Pengaturan → Log Audit (filter modul “Point of Sale”).</p>
        ) : null}
      </div>
    </div>
  )
}

export function PosSecuritySettingsPanel() {
  const tx = useTx()
  const actor = getCurrentActor()
  const canManage = isPrivilegedRole(actor.role)
  const [policy, setPolicy] = useState<PosSecurityPolicy>(() => loadPosPolicy())
  const [pinUser, setPinUser] = useState("")
  const [newPin, setNewPin] = useState("")
  const [currentPin, setCurrentPin] = useState("")
  // Temuan r7: user/PIN baru di slave wajib sesi owner/admin/manager atau PIN supervisor.
  const [approverUser, setApproverUser] = useState("")
  const [approverPin, setApproverPin] = useState("")
  const [registerCode, setRegisterCodeInput] = useState(() => getRegisterCode())
  const operators = loadPosOperators()

  useEffect(() => {
    if (!pinUser && operators[0]) setPinUser(operators[0].username)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function applyPreset(preset: Exclude<PosPreset, "custom">) {
    setPolicy((prev) => ({ ...presetPolicy(preset), defaultOpeningCash: prev.defaultOpeningCash }))
  }

  function updateRule(key: keyof PosSecurityPolicy["rules"], patch: Partial<PosSecurityPolicy["rules"][typeof key]>) {
    setPolicy((prev) => ({
      ...prev,
      preset: "custom",
      rules: { ...prev.rules, [key]: { ...prev.rules[key], ...patch } },
    }))
  }

  function persist() {
    savePosPolicy(policy)
    // E16: master memakai toleransi yang sama untuk menandai selisih kas tutup shift.
    if (!isLanSlaveDevice()) void pushServerPosSettings({ cashVarianceTolerance: policy.cashVarianceTolerance })
    recordAudit({
      action: "settings-change",
      module: "Settings",
      entity: "POS Security",
      details: `Kebijakan keamanan POS disimpan (preset: ${policy.preset}, mode satu operator: ${policy.singleOperatorMode ? "aktif" : "nonaktif"}).`,
      metadata: { preset: policy.preset, shiftMode: policy.shiftMode },
    })
    toast.success("Kebijakan keamanan POS disimpan")
  }

  async function savePin() {
    if (!/^\d{4,6}$/.test(newPin)) {
      toast.error("PIN harus 4–6 digit angka")
      return
    }
    const operator = operators.find((o) => o.username === pinUser)
    const slave = isLanSlaveDevice()
    if (posMasterEnabled() && operator) {
      const result = await registerUserOnMaster({
        username: operator.username,
        name: operator.name,
        role: operator.role,
        pin: newPin,
        ...(currentPin ? { currentPin } : {}),
        ...(approverUser && approverPin ? { approverUsername: approverUser, approverPin } : {}),
      })
      if (result.status === "rejected") {
        toast.error(`Master menolak: ${result.message}`)
        return
      }
      if (result.status === "unreachable" && slave) {
        // PIN dikelola master; slave tidak boleh mengubahnya sendiri saat offline.
        toast.error("Master tak terjangkau — PIN hanya bisa diubah saat terhubung ke master.")
        return
      }
      await setPosPin(pinUser, newPin, { skipMaster: true })
      setNewPin("")
      setCurrentPin("")
      setApproverPin("")
      if (result.status === "ok") {
        toast.success(`PIN POS untuk ${pinUser} diperbarui lokal & terdaftar di master`)
      } else {
        toast.message(`PIN ${pinUser} diperbarui lokal; master tak terjangkau — daftarkan ulang saat master tersedia`)
      }
      return
    }
    await setPosPin(pinUser, newPin, { skipMaster: true })
    setNewPin("")
    toast.success(`PIN POS untuk ${pinUser} diperbarui`)
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-lg font-medium">
          <ShieldCheckIcon className="size-5" /> {tx("POS Security", "Keamanan POS")}
        </h3>
        <p className="text-muted-foreground text-sm">
          Atur seberapa ketat POS: shift kasir, modal awal, dan kapan PIN supervisor diperlukan.
          Audit selalu aktif dan tidak dapat dimatikan — mode longgar mengganti pencegahan dengan jejak audit.
        </p>
      </div>
      <Separator />

      {!canManage ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Anda masuk sebagai {actor.name} ({actor.role ?? "tanpa role"}). Mengubah kebijakan hanya untuk
          manager/admin/owner — tampilan di bawah bersifat hanya-lihat.
        </p>
      ) : null}

      <fieldset disabled={!canManage} className="space-y-6">
        <div className="space-y-2">
          <Label>Preset keamanan</Label>
          <div className="flex flex-wrap gap-2">
            {(["autopilot", "balanced", "strict"] as const).map((preset) => (
              <Button
                key={preset}
                type="button"
                variant={policy.preset === preset ? "default" : "outline"}
                onClick={() => applyPreset(preset)}
              >
                {preset === "autopilot" ? "Autopilot" : preset === "balanced" ? "Seimbang" : "Ketat"}
              </Button>
            ))}
            {policy.preset === "custom" ? <Button type="button" variant="secondary" disabled>Kustom</Button> : null}
          </div>
          <p className="text-muted-foreground text-xs">
            Autopilot: tanpa supervisor pun bisnis tetap jalan (alasan + audit). Seimbang: PIN hanya di atas
            ambang nilai. Ketat: semua aksi sensitif perlu persetujuan.
          </p>
        </div>

        <div className="flex max-w-xl items-center justify-between gap-4 rounded-lg border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="pos-single-operator">Mode satu operator / kasir kepercayaan</Label>
            <p className="text-muted-foreground text-xs">
              Tidak ada supervisor: operator yang ditunjuk boleh menyetujui aksinya sendiri dengan alasan.
            </p>
          </div>
          <Switch
            id="pos-single-operator"
            checked={policy.singleOperatorMode}
            onCheckedChange={(checked) => setPolicy((p) => ({ ...p, preset: "custom", singleOperatorMode: checked }))}
          />
        </div>

        <div className="grid max-w-xl gap-4 sm:grid-cols-2">
          <div className="grid gap-2">
            <Label htmlFor="pos-shift-mode">Mode shift</Label>
            <Select
              value={policy.shiftMode}
              onValueChange={(value) => setPolicy((p) => ({ ...p, preset: "custom", shiftMode: value as PosSecurityPolicy["shiftMode"] }))}
            >
              <SelectTrigger id="pos-shift-mode"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="manual">Manual — kasir membuka shift</SelectItem>
                <SelectItem value="auto-on-first-sale">Otomatis pada transaksi pertama</SelectItem>
                <SelectItem value="virtual-daily">Virtual harian (tanpa open shift)</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pos-default-opening">Modal awal default (Rp)</Label>
            <Input
              id="pos-default-opening"
              type="number"
              min={0}
              value={policy.defaultOpeningCash}
              onChange={(e) => setPolicy((p) => ({ ...p, preset: "custom", defaultOpeningCash: Number(e.target.value) || 0 }))}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pos-variance">Toleransi selisih kas tutup shift (Rp)</Label>
            <Input
              id="pos-variance"
              type="number"
              min={0}
              value={policy.cashVarianceTolerance}
              onChange={(e) => setPolicy((p) => ({ ...p, preset: "custom", cashVarianceTolerance: Number(e.target.value) || 0 }))}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pos-approval-session">Persetujuan berlaku (detik)</Label>
            <Input
              id="pos-approval-session"
              type="number"
              min={0}
              max={600}
              value={policy.approvalSessionSeconds}
              onChange={(e) => setPolicy((p) => ({ ...p, preset: "custom", approvalSessionSeconds: Number(e.target.value) || 0 }))}
            />
          </div>
        </div>

        <div className="flex max-w-xl flex-col gap-3">
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="pos-require-opening">Modal awal wajib diisi</Label>
              <p className="text-muted-foreground text-xs">Matikan untuk Autopilot — modal boleh 0/tercatat belakangan.</p>
            </div>
            <Switch id="pos-require-opening" checked={policy.requireOpeningCash} onCheckedChange={(checked) => setPolicy((p) => ({ ...p, preset: "custom", requireOpeningCash: checked }))} />
          </div>
          <div className="flex items-center justify-between gap-4 rounded-lg border p-3">
            <div className="space-y-0.5">
              <Label htmlFor="pos-require-count">Hitung uang wajib saat tutup shift</Label>
              <p className="text-muted-foreground text-xs">Selisih terhadap uang yang diharapkan selalu dihitung & tercatat.</p>
            </div>
            <Switch id="pos-require-count" checked={policy.requireCloseCount} onCheckedChange={(checked) => setPolicy((p) => ({ ...p, preset: "custom", requireCloseCount: checked }))} />
          </div>
        </div>

        <div className="space-y-3">
          <h4 className="text-sm font-medium">Aturan persetujuan per aksi</h4>
          {RULE_FIELDS.map((field) => (
            <div key={field.key} className="grid max-w-2xl gap-2 rounded-lg border p-3 sm:grid-cols-[1fr_12rem_10rem] sm:items-end">
              <div className="space-y-0.5">
                <Label>{field.label}</Label>
                <p className="text-muted-foreground text-xs">{field.thresholdLabel} (Rupiah).</p>
              </div>
              <Select
                value={policy.rules[field.key].mode}
                onValueChange={(value) => updateRule(field.key, { mode: value as ApprovalMode })}
              >
                <SelectTrigger aria-label={field.label}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {MODE_OPTIONS.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Input
                type="number"
                min={0}
                aria-label={field.thresholdLabel}
                value={policy.rules[field.key].freeUpTo}
                onChange={(e) => updateRule(field.key, { freeUpTo: Number(e.target.value) || 0 })}
              />
            </div>
          ))}
        </div>

        <Button type="button" onClick={persist}>Simpan kebijakan POS</Button>

        <Separator />
        <PosExceptionSummary />

        <Separator />
        <div className="space-y-3">
          <h4 className="text-sm font-medium">Kode register perangkat ini</h4>
          <p className="text-muted-foreground max-w-xl text-xs">
            Menjadi prefix nomor struk (mis. TRX-K1-20261022-0001) agar nomor tidak bentrok antar
            master/slave walaupun offline. Tetapkan unik per perangkat, mis. K1 untuk master, K2 & K3 untuk slave.
            Berlaku untuk struk berikutnya; nomor lama tidak berubah.
          </p>
          <div className="flex max-w-xl flex-wrap items-end gap-2">
            <div className="grid gap-2">
              <Label htmlFor="pos-register-code">Kode register</Label>
              <Input
                id="pos-register-code"
                value={registerCode}
                maxLength={8}
                onChange={(e) => setRegisterCodeInput(e.target.value.toUpperCase())}
                className="w-32"
              />
            </div>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                const saved = setRegisterCode(registerCode)
                setRegisterCodeInput(saved)
                toast.success(`Kode register perangkat ini: ${saved}`)
              }}
            >
              Simpan Kode
            </Button>
          </div>
        </div>

        <Separator />
        <div className="space-y-3">
          <h4 className="text-sm font-medium">PIN POS per pengguna</h4>
          <p className="text-muted-foreground max-w-xl text-xs">
            Atur PIN 4–6 digit untuk setiap kasir. Pengguna tanpa PIN tidak dapat membuka laci/override
            yang dilindungi. PIN tersimpan sebagai hash PBKDF2, tidak pernah dalam teks biasa.
          </p>
          <div className="flex max-w-xl flex-wrap items-end gap-2">
            <div className="grid min-w-44 flex-1 gap-2">
              <Label htmlFor="pos-pin-user">Pengguna</Label>
              <Select value={pinUser} onValueChange={setPinUser}>
                <SelectTrigger id="pos-pin-user"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {operators.map((op) => (
                    <SelectItem key={op.username} value={op.username}>
                      {op.name} ({op.role}){hasPosPin(op.username) ? " · PIN aktif" : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pos-pin-new">PIN baru (4–6 digit)</Label>
              <Input type="password" autoComplete="off" id="pos-pin-new" inputMode="numeric" maxLength={6} value={newPin} onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ""))} className="w-36" />
            </div>
            {isLanSlaveDevice() ? (
              <div className="grid gap-2">
                <Label htmlFor="pos-pin-current">PIN lama (wajib di kasir)</Label>
                <Input type="password" autoComplete="off" id="pos-pin-current" inputMode="numeric" maxLength={6} value={currentPin} onChange={(e) => setCurrentPin(e.target.value.replace(/\D/g, ""))} className="w-36" />
              </div>
            ) : null}
            {isLanSlaveDevice() && !canManage ? (
              <>
                <div className="grid min-w-44 gap-2">
                  <Label htmlFor="pos-pin-approver">Penyetuju (user/PIN baru)</Label>
                  <Select value={approverUser} onValueChange={setApproverUser}>
                    <SelectTrigger id="pos-pin-approver"><SelectValue placeholder="Pilih manager" /></SelectTrigger>
                    <SelectContent>
                      {operators.filter((op) => isPrivilegedRole(op.role)).map((op) => (
                        <SelectItem key={op.username} value={op.username}>{op.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pos-pin-approver-pin">PIN penyetuju</Label>
                  <Input type="password" autoComplete="off" id="pos-pin-approver-pin" inputMode="numeric" maxLength={6} value={approverPin} onChange={(e) => setApproverPin(e.target.value.replace(/\D/g, ""))} className="w-36" />
                </div>
              </>
            ) : null}
            <Button type="button" variant="outline" onClick={() => void savePin()}>Atur PIN</Button>
          </div>
        </div>
      </fieldset>
    </div>
  )
}
