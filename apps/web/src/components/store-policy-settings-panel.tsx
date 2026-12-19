import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router-dom"
import { LockIcon, ShieldIcon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import { Separator } from "@starter/ui/separator"
import { Switch } from "@starter/ui/switch"
import { getCurrentActor, recordAudit } from "@/lib/audit-store"
import { loadCashBankStore } from "@/lib/cash-bank-store"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { DEFAULT_STORE_POLICY, HARD_MAX_CASH_MOVEMENT, STRICT_STORE_POLICY, rupiahText, type StorePolicy } from "@/lib/pos-cash-rules"
import {
  STORE_POLICY_EVENT,
  loadCachedStorePolicy,
  refreshStorePolicy,
  saveStorePolicyOnMaster,
} from "@/lib/pos-master-sync"

const LABELS: Record<keyof StorePolicy, string> = {
  cashVarianceTolerance: "Toleransi selisih kas",
  cashOutApprovalThreshold: "Ambang PIN kas keluar",
  cashMovementMax: "Batas satu pergerakan kas",
  blockCashOutOverDrawer: "Blokir kas keluar melebihi isi laci",
  voidStrictOrigin: "Void hanya di register asal",
  requireApprovalVoidRefund: "Refund/void butuh approval manager",
  allowNegativeStock: "Izinkan stok minus",
  cashOutTransferAccounts: "Rekening setoran kas keluar",
}

type AmountKey = "cashVarianceTolerance" | "cashOutApprovalThreshold" | "cashMovementMax"
type FlagKey = "blockCashOutOverDrawer" | "voidStrictOrigin" | "requireApprovalVoidRefund" | "allowNegativeStock"

function canEditRole(role: string | undefined): boolean {
  const r = (role ?? "").toLowerCase()
  return r === "owner" || r === "superadmin" || r === "admin"
}

function describe(value: StorePolicy[keyof StorePolicy]): string {
  if (Array.isArray(value)) return value.length === 0 ? "kosong" : value.map((a) => a.label).join(", ")
  if (typeof value === "boolean") return value ? "aktif" : "nonaktif"
  if (value === null) return "kosong"
  return rupiahText(Number(value))
}

function amountText(p: StorePolicy): Record<AmountKey, string> {
  return {
    cashVarianceTolerance:
      p.cashVarianceTolerance === null
        ? ""
        : formatNominalDisplay(p.cashVarianceTolerance),
    cashOutApprovalThreshold:
      p.cashOutApprovalThreshold === null
        ? ""
        : formatNominalDisplay(p.cashOutApprovalThreshold),
    cashMovementMax:
      p.cashMovementMax === null ? "" : formatNominalDisplay(p.cashMovementMax),
  }
}

/**
 * Pengaturan → Kebijakan & Keamanan Toko (r8).
 * Default longgar agar toko mudah beradaptasi; owner/admin dapat mengaktifkan aturan ketat.
 * Disimpan di master (PUT /pos/settings), ditegakkan server, diaudit, dan dibaca semua register.
 */
export function StorePolicySettingsPanel() {
  const actor = getCurrentActor()
  const slave = isLanSlaveDevice()
  const roleOk = canEditRole(actor.role)
  const canEdit = roleOk && !slave
  const [saved, setSaved] = useState<StorePolicy>(() => loadCachedStorePolicy())
  const [draft, setDraft] = useState<StorePolicy>(saved)
  const [amounts, setAmounts] = useState<Record<AmountKey, string>>(() => amountText(saved))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void refreshStorePolicy().then((p) => {
      if (!alive) return
      setSaved(p)
      setDraft(p)
      setAmounts(amountText(p))
    })
    const onChange = () => setSaved(loadCachedStorePolicy())
    window.addEventListener(STORE_POLICY_EVENT, onChange)
    return () => {
      alive = false
      window.removeEventListener(STORE_POLICY_EVENT, onChange)
    }
  }, [])

  function applyAll(p: StorePolicy) {
    setDraft(p)
    setAmounts(amountText(p))
  }

  /** Preset longgar/ketat tidak menghapus daftar rekening setoran yang sudah dipilih. */
  function applyPreset(p: StorePolicy) {
    applyAll({ ...p, cashOutTransferAccounts: draft.cashOutTransferAccounts })
  }

  // Rekening bank aktif di Kas & Bank; yang sudah terpilih tapi kini tidak ada tetap tampil agar bisa dilepas.
  const bankAccounts = useMemo(() => {
    const live = loadCashBankStore().accounts.filter((a) => a.type === "bank" && a.status === "active")
    const known = new Set(live.map((a) => a.id))
    return [
      ...live.map((a) => ({ accountId: a.id, label: a.name })),
      ...draft.cashOutTransferAccounts.filter((a) => !known.has(a.accountId)),
    ]
  }, [draft.cashOutTransferAccounts])

  function toggleTransferAccount(account: { accountId: string; label: string }, on: boolean) {
    setDraft((d) => ({
      ...d,
      cashOutTransferAccounts: on
        ? [...d.cashOutTransferAccounts.filter((a) => a.accountId !== account.accountId), account]
        : d.cashOutTransferAccounts.filter((a) => a.accountId !== account.accountId),
    }))
  }

  async function save() {
    const next: StorePolicy = { ...draft }
    for (const key of ["cashVarianceTolerance", "cashOutApprovalThreshold", "cashMovementMax"] as AmountKey[]) {
      const raw = amounts[key].trim()
      if (raw === "") {
        next[key] = null
        continue
      }
      const n = parseNominalInput(raw)
      if (!Number.isFinite(n) || n < 0 || (key === "cashMovementMax" && n <= 0)) {
        toast.error(`${LABELS[key]}: isi angka ${key === "cashMovementMax" ? "lebih dari 0" : "0 atau lebih"}, atau kosongkan.`)
        return
      }
      if (n > HARD_MAX_CASH_MOVEMENT) {
        toast.error(`${LABELS[key]}: maksimal ${rupiahText(HARD_MAX_CASH_MOVEMENT)}.`)
        return
      }
      next[key] = n
    }
    const changed = (Object.keys(LABELS) as (keyof StorePolicy)[]).filter((k) => JSON.stringify(next[k]) !== JSON.stringify(saved[k]))
    if (changed.length === 0) {
      toast.message("Tidak ada perubahan kebijakan.")
      return
    }
    setBusy(true)
    const patch = Object.fromEntries(changed.map((k) => [k, next[k]])) as Partial<StorePolicy>
    const result = await saveStorePolicyOnMaster(patch)
    setBusy(false)
    if (result.status === "unreachable") {
      toast.error("Server master tidak terjangkau — kebijakan belum disimpan.")
      return
    }
    if (result.status === "rejected") {
      toast.error(`Master menolak: ${result.message}`)
      return
    }
    const details = changed.map((k) => `${LABELS[k]}: ${describe(saved[k])} → ${describe(result.policy[k])}`).join("; ")
    recordAudit({
      action: "settings-change",
      module: "Settings",
      entity: "Kebijakan & Keamanan Toko",
      details: `${details}.`,
      metadata: { changed },
    })
    setSaved(result.policy)
    applyAll(result.policy)
    toast.success("Kebijakan toko disimpan — berlaku di semua register setelah tersinkron")
  }

  const amountField = (key: AmountKey, help: string, placeholder: string) => (
    <div className="grid gap-1.5">
      <Label htmlFor={`store-policy-${key}`}>{LABELS[key]} (Rp)</Label>
      <AmountInput
        id={`store-policy-${key}`}
        placeholder={placeholder}
        value={amounts[key]}
        onValueChange={(value) => setAmounts((a) => ({ ...a, [key]: value }))}
      />
      <p className="text-xs text-muted-foreground">{help}</p>
    </div>
  )

  const flagField = (key: FlagKey, help: string) => (
    <div className="flex items-start justify-between gap-4 rounded-lg border p-3">
      <div className="grid gap-0.5">
        <Label htmlFor={`store-policy-${key}`}>{LABELS[key]}</Label>
        <p className="text-xs text-muted-foreground">{help}</p>
      </div>
      <Switch
        id={`store-policy-${key}`}
        checked={draft[key]}
        onCheckedChange={(checked) => setDraft((d) => ({ ...d, [key]: checked }))}
      />
    </div>
  )

  return (
    <div className="space-y-6" data-testid="store-policy-panel">
      <div className="space-y-1">
        <h3 className="flex items-center gap-2 text-lg font-medium">
          <ShieldIcon className="size-5" /> Kebijakan &amp; Keamanan Toko
        </h3>
        <p className="text-sm text-muted-foreground">
          Bawaan sengaja longgar agar kasir mudah beradaptasi — semua kejadian tetap tercatat di audit dan laporan shift.
          Setelah tim terbiasa, aktifkan aturan ketat di bawah. Berlaku untuk semua register dan ditegakkan server master.
        </p>
      </div>
      <Separator />

      {slave ? (
        <p className="rounded-lg border border-sky-300 bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:bg-sky-950/40 dark:text-sky-200">
          Perangkat ini kasir (slave): kebijakan hanya bisa diubah dari PC master. Nilai di bawah adalah yang berlaku saat ini.
        </p>
      ) : !roleOk ? (
        <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          Anda masuk sebagai {actor.name} ({actor.role ?? "tanpa role"}). Hanya owner/admin yang dapat mengubah kebijakan toko — tampilan ini hanya-lihat.
        </p>
      ) : null}

      <fieldset disabled={!canEdit || busy} className="space-y-6">
        <div className="space-y-3">
          <h4 className="text-sm font-medium">Kas &amp; tutup shift</h4>
          <div className="grid gap-4 sm:grid-cols-3">
            {amountField(
              "cashVarianceTolerance",
              "Kosong = selisih hanya dicatat di laporan shift (Z-report). Diisi = selisih di atasnya wajib PIN supervisor dan masuk Inbox.",
              "Kosong (hanya dicatat)",
            )}
            {amountField(
              "cashOutApprovalThreshold",
              "Kosong = kas keluar tanpa PIN. Diisi = kas keluar di atas nominal ini wajib PIN supervisor/owner yang diverifikasi master.",
              "Kosong (tanpa PIN)",
            )}
            {amountField(
              "cashMovementMax",
              `Kosong = tanpa batas toko. Nominal di atas ${rupiahText(HARD_MAX_CASH_MOVEMENT)} selalu ditolak sebagai salah ketik.`,
              "Kosong (tanpa batas)",
            )}
          </div>
          {flagField(
            "blockCashOutOverDrawer",
            "Nonaktif (bawaan) = kas keluar melebihi perkiraan isi laci hanya diperingatkan dan ditandai untuk dicek, karena perkiraan laci bisa meleset (uang masuk yang tak tercatat). Aktif = ditolak.",
          )}
        </div>

        <div className="space-y-3" data-testid="store-policy-transfer-accounts">
          <h4 className="text-sm font-medium">Setor/transfer kas keluar ke rekening</h4>
          <p className="text-xs text-muted-foreground">
            Kasir bisa memilih "Setor/transfer ke rekening" saat kas keluar. Satu transaksi langsung mengurangi laci dan
            menambah saldo rekening bank (bukan dicatat sebagai beban). Kasir hanya bisa memilih rekening yang dicentang
            di sini. Ambang PIN supervisor mengikuti "Ambang PIN kas keluar" di atas. Setelah ini aktif, jangan lagi
            mencatat kas masuk manual di Kas &amp; Bank untuk setoran kasir agar saldo tidak dobel.
          </p>
          {bankAccounts.length === 0 ? (
            <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
              Belum ada rekening bank aktif. Buat rekening di menu Kas &amp; Bank terlebih dahulu.
            </p>
          ) : (
            bankAccounts.map((account) => {
              const on = draft.cashOutTransferAccounts.some((a) => a.accountId === account.accountId)
              return (
                <div key={account.accountId} className="flex items-center justify-between gap-4 rounded-lg border p-3">
                  <Label htmlFor={`store-policy-trf-${account.accountId}`}>{account.label}</Label>
                  <Switch
                    id={`store-policy-trf-${account.accountId}`}
                    checked={on}
                    onCheckedChange={(checked) => toggleTransferAccount(account, checked)}
                  />
                </div>
              )
            })
          )}
        </div>

        <div className="space-y-3">
          <h4 className="text-sm font-medium">Void, refund &amp; retur</h4>
          <p className="text-xs text-muted-foreground">
            Selalu berlaku: selama shift asal masih berjalan, void/refund/retur hanya dari register asal; setelah shift itu ditutup boleh dari register mana pun (uang keluar dari laci register yang memproses).
          </p>
          {flagField(
            "voidStrictOrigin",
            "Aktif = void hanya selama shift asal masih berjalan di register asal; setelah shift ditutup gunakan Refund/Retur.",
          )}
          {flagField(
            "requireApprovalVoidRefund",
            "Aktif = setiap void/refund/retur wajib PIN supervisor/manager yang diverifikasi master. Nonaktif = cukup alasan, tetap tercatat di audit.",
          )}
        </div>

        <div className="space-y-3">
          <h4 className="text-sm font-medium">Stok</h4>
          {flagField(
            "allowNegativeStock",
            "Aktif (bawaan) = penjualan tetap jalan walau stok sistem kurang; stok tercatat minus dan masuk Inbox untuk dicek. Nonaktif = stok berhenti di 0, selisih tetap masuk Inbox.",
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => void save()} data-testid="store-policy-save">
            Simpan kebijakan
          </Button>
          <Button type="button" variant="outline" onClick={() => applyPreset(STRICT_STORE_POLICY)} data-testid="store-policy-strict">
            Isi semua mode ketat
          </Button>
          <Button type="button" variant="ghost" onClick={() => applyPreset(DEFAULT_STORE_POLICY)} data-testid="store-policy-loose">
            Kembali ke bawaan longgar
          </Button>
        </div>
      </fieldset>

      <Separator />
      <div className="space-y-2 text-sm">
        <h4 className="flex items-center gap-2 font-medium">
          <LockIcon className="size-4" /> Selalu ketat (tidak bisa dimatikan)
        </h4>
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          <li>Hak akses per peran di server (kasir tidak bisa membuka data/aksi manajemen).</li>
          <li>Token perangkat LAN &amp; sesi login; perangkat yang dicabut langsung ditolak.</li>
          <li>Pengaturan toko hanya dari PC master; user/PIN baru dari perangkat kasir wajib sesi atau PIN manager.</li>
          <li>Integritas stok &amp; mutasi (buku besar stok tidak bisa diubah/dihapus dari kasir).</li>
          <li>Log audit tidak bisa dihapus; PIN disimpan sebagai hash.</li>
          <li>Validasi dasar: nominal negatif/nol, format angka, nominal mustahil ditolak.</li>
        </ul>
        <p className="text-xs text-muted-foreground">
          Program loyalti diatur di halaman <Link className="underline" to="/sales/members">Member</Link> (bawaan: belum diatur, tanpa poin). Kapan PIN supervisor diperlukan untuk aksi di keranjang diatur di tab Keamanan POS.
        </p>
      </div>
    </div>
  )
}
