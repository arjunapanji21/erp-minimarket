import * as React from "react"
import { Settings2Icon } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@starter/ui/button"
import { Card, CardContent } from "@starter/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import { recordAudit } from "@/lib/audit-store"
import { formatMoney, loadCurrencySettings } from "@/lib/currency-settings"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  LOYALTY_UPDATED_EVENT,
  loadLoyaltyConfig,
  saveLoyaltyConfig,
  type LoyaltyConfig,
} from "@/lib/member-store"

/** Ringkasan + editor aturan loyalti Rupiah (E07). Hanya bisa diubah dari PC master. */
export function LoyaltySettingsCard({ onChange }: { onChange?: () => void }) {
  const currency = loadCurrencySettings()
  const [config, setConfig] = React.useState<LoyaltyConfig>(() => loadLoyaltyConfig())
  const [open, setOpen] = React.useState(false)
  const [draft, setDraft] = React.useState<LoyaltyConfig>(config)
  const [moneyDraft, setMoneyDraft] = React.useState({
    spendPerPoint: "",
    pointValue: "",
    tierMinSpend: [] as string[],
  })
  const readOnly = isLanSlaveDevice()

  function syncMoneyDraft(from: LoyaltyConfig) {
    setMoneyDraft({
      spendPerPoint: formatNominalDisplay(from.spendPerPoint),
      pointValue: formatNominalDisplay(from.pointValue),
      tierMinSpend: from.tiers.map((t) => formatNominalDisplay(t.minLifetimeSpend)),
    })
  }

  React.useEffect(() => {
    const handler = () => setConfig(loadLoyaltyConfig())
    window.addEventListener(LOYALTY_UPDATED_EVENT, handler)
    window.addEventListener("storage", handler)
    return () => {
      window.removeEventListener(LOYALTY_UPDATED_EVENT, handler)
      window.removeEventListener("storage", handler)
    }
  }, [])

  function save() {
    const spendPerPoint = parseNominalInput(moneyDraft.spendPerPoint)
    const pointValue = parseNominalInput(moneyDraft.pointValue)
    const tiers = draft.tiers.map((t, i) => ({
      ...t,
      minLifetimeSpend: parseNominalInput(moneyDraft.tierMinSpend[i] ?? "") || 0,
    }))
    const prevTiers = tiers.map((t) => t.minLifetimeSpend)
    for (let i = 1; i < prevTiers.length; i++) {
      if (prevTiers[i] <= prevTiers[i - 1]) {
        toast.error("Ambang tier harus naik: Silver < Gold < Platinum.")
        return
      }
    }
    if (!(spendPerPoint > 0) || !(pointValue > 0)) {
      toast.error("Belanja per poin dan nilai poin harus lebih dari 0.")
      return
    }
    const next = saveLoyaltyConfig({
      ...draft,
      spendPerPoint,
      pointValue,
      tiers,
      configured: true,
    })
    setConfig(next)
    setOpen(false)
    recordAudit({
      action: "settings-change",
      module: "Point of Sale",
      entity: "Aturan loyalti member",
      details: `Rp ${next.spendPerPoint} = 1 poin; 1 poin = Rp ${next.pointValue}; tier ${next.tiers.map((t) => `${t.label} ≥ ${t.minLifetimeSpend} ×${t.earnMultiplier}`).join(", ")}.`,
    })
    toast.success("Aturan loyalti disimpan dan dikirim ke semua kasir")
    onChange?.()
  }

  function disable() {
    const next = saveLoyaltyConfig({ ...config, configured: false })
    setConfig(next)
    setOpen(false)
    recordAudit({
      action: "settings-change",
      module: "Point of Sale",
      entity: "Aturan loyalti member",
      details: "Program loyalti dinonaktifkan (belum diatur). Poin member yang ada tetap tersimpan.",
    })
    toast.success("Program loyalti dinonaktifkan — poin member tetap tersimpan")
    onChange?.()
  }

  return (
    <Card size="sm" data-testid="loyalty-settings">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 py-1 text-xs text-muted-foreground">
        {!config.configured ? (
          <div className="grid gap-0.5" data-testid="loyalty-unset">
            <span className="font-medium text-foreground">Program loyalti belum diatur</span>
            <span>
              Member belum mendapat atau menukar poin. Atur nilai poin dan tier agar sesuai toko Anda — poin member yang sudah ada tetap tersimpan.
            </span>
          </div>
        ) : (
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>
            <span className="font-medium text-foreground">Poin</span>: belanja {formatMoney(config.spendPerPoint, currency)} = 1 poin · 1 poin ={" "}
            {formatMoney(config.pointValue, currency)}
          </span>
          {config.tiers.map((tier) => (
            <span key={tier.value}>
              <span className="font-medium text-foreground">{tier.label}</span>: belanja ≥ {formatMoney(tier.minLifetimeSpend, currency)} · poin ×
              {tier.earnMultiplier}
            </span>
          ))}
        </div>
        )}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={readOnly}
          title={readOnly ? "Aturan loyalti diatur dari PC master" : undefined}
          onClick={() => {
            setDraft(config)
            syncMoneyDraft(config)
            setOpen(true)
          }}
          data-testid="loyalty-settings-edit"
        >
          <Settings2Icon /> {config.configured ? "Atur poin & tier" : "Atur program loyalti"}
        </Button>
      </CardContent>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Aturan loyalti member</DialogTitle>
            <DialogDescription>
              Berlaku untuk semua kasir setelah tersinkron. Nilai dalam Rupiah.
              {!config.configured ? " Angka di bawah hanya contoh — ubah sesuai toko Anda lalu simpan untuk mengaktifkan." : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1">
                <Label htmlFor="loy-spend">Belanja per 1 poin (Rp)</Label>
                <AmountInput
                  id="loy-spend"
                  value={moneyDraft.spendPerPoint}
                  onValueChange={(spendPerPoint) =>
                    setMoneyDraft((m) => ({ ...m, spendPerPoint }))
                  }
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="loy-value">Nilai 1 poin saat ditukar (Rp)</Label>
                <AmountInput
                  id="loy-value"
                  value={moneyDraft.pointValue}
                  onValueChange={(pointValue) =>
                    setMoneyDraft((m) => ({ ...m, pointValue }))
                  }
                />
              </div>
            </div>
            {draft.tiers.map((tier, idx) => (
              <div key={tier.value} className="grid grid-cols-[6rem_1fr_6rem] items-end gap-3">
                <span className="pb-2 text-sm font-medium">{tier.label}</span>
                <div className="grid gap-1">
                  <Label className="text-xs">Total belanja minimum (Rp)</Label>
                  <AmountInput
                    disabled={tier.value === "bronze"}
                    value={moneyDraft.tierMinSpend[idx] ?? ""}
                    onValueChange={(display) => {
                      setMoneyDraft((m) => {
                        const tierMinSpend = [...m.tierMinSpend]
                        tierMinSpend[idx] = display
                        return { ...m, tierMinSpend }
                      })
                    }}
                  />
                </div>
                <div className="grid gap-1">
                  <Label className="text-xs">Pengali poin</Label>
                  <Input
                    type="number"
                    min={1}
                    step={0.05}
                    value={tier.earnMultiplier}
                    onChange={(e) => {
                      const tiers = draft.tiers.map((t, i) => (i === idx ? { ...t, earnMultiplier: Number(e.target.value) } : t))
                      setDraft({ ...draft, tiers })
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
          <DialogFooter>
            {config.configured ? (
              <Button type="button" variant="ghost" className="mr-auto" onClick={disable} data-testid="loyalty-settings-disable">
                Nonaktifkan program
              </Button>
            ) : null}
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Batal
            </Button>
            <Button type="button" onClick={save} data-testid="loyalty-settings-save">
              Simpan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  )
}
