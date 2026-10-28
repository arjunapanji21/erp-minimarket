"use client"

import { useSyncExternalStore } from "react"
import { toast } from "sonner"
import { Badge } from "@starter/ui/badge"
import { Label } from "@starter/ui/label"
import { Switch } from "@starter/ui/switch"
import { recordAudit } from "@/lib/audit-store"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import {
  ERP_MODULES,
  ERP_MODULES_STORAGE_KEY,
  getErpModulesSnapshot,
  isModuleEnabled,
  loadEnabledModules,
  setModuleEnabled,
  subscribeErpModules,
  type ErpModuleId,
} from "@/lib/erp-modules"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { useTx } from "@/lib/i18n"

const LABELS_ID: Partial<Record<ErpModuleId, { label: string; description: string }>> = {
  dashboard: { label: "Dasbor", description: "Ringkasan pemilik, analitik, dan notifikasi." },
  messaging: { label: "Pesan", description: "Kotak masuk & obrolan internal antar staf." },
  finance: { label: "Keuangan & Akuntansi", description: "Kas & bank, piutang, utang, buku besar, aset, laporan keuangan." },
  procurement: { label: "Pembelian", description: "Permintaan, PO, penerimaan barang (GR), dan pemasok." },
  inventory: { label: "Inventaris & Gudang", description: "Master item, mutasi, stok opname, transfer, valuasi." },
  sales: { label: "Penjualan & POS", description: "Kasir, member, promo, pesanan, dan pelanggan." },
}

/** E05 — owner/admin mengaktifkan modul toko dari UI (bukan localStorage manual). */
export function ErpModulesSettingsPanel() {
  const tx = useTx()
  // Snapshot string agar re-render saat modul berubah (lokal maupun dari master).
  useSyncExternalStore(subscribeErpModules, getErpModulesSnapshot, getErpModulesSnapshot)
  const enabled = loadEnabledModules()
  const readOnly = isLanSlaveDevice()
  const modules = ERP_MODULES.filter((m) => m.availableInKit !== false && m.id !== "settings")

  function toggle(id: ErpModuleId, value: boolean, label: string) {
    const next = setModuleEnabled(id, value)
    syncStorageKeyToNest(ERP_MODULES_STORAGE_KEY, next)
    recordAudit({
      action: "update",
      module: "Settings",
      entity: `Modul ${label}`,
      details: `Modul ${label} ${value ? "diaktifkan" : "dinonaktifkan"}.`,
      metadata: { module: id, enabled: value },
    })
    toast.success(value ? tx(`${label} enabled`, `Modul ${label} diaktifkan`) : tx(`${label} disabled`, `Modul ${label} dinonaktifkan`))
  }

  return (
    <div className="space-y-6" data-testid="erp-modules-panel">
      <div className="space-y-1">
        <h3 className="text-lg font-medium">{tx("Modules", "Modul")}</h3>
        <p className="text-muted-foreground text-sm">
          {readOnly
            ? tx(
                "Modules are managed from the master PC; this cashier PC follows it.",
                "Modul diatur dari PC master; PC kasir ini mengikuti pengaturan master.",
              )
            : tx(
                "Turn store modules on or off. Applies to every PC in the store after sync.",
                "Nyalakan/matikan modul toko. Berlaku untuk semua PC di toko setelah sinkron.",
              )}
        </p>
      </div>
      <ul className="divide-y rounded-lg border">
        {modules.map((mod) => {
          const id = LABELS_ID[mod.id]
          const label = tx(mod.label, id?.label ?? mod.label)
          const on = isModuleEnabled(mod.id, enabled)
          return (
            <li key={mod.id} className="flex items-start justify-between gap-4 p-4">
              <div className="min-w-0 space-y-1">
                <Label htmlFor={`module-${mod.id}`} className="flex items-center gap-2 text-sm font-medium">
                  {label}
                  {mod.alwaysOn ? <Badge variant="secondary">{tx("Always on", "Selalu aktif")}</Badge> : null}
                </Label>
                <p className="text-muted-foreground text-xs">{tx(mod.description, id?.description ?? mod.description)}</p>
              </div>
              <Switch
                id={`module-${mod.id}`}
                data-testid={`module-toggle-${mod.id}`}
                checked={on}
                disabled={readOnly || mod.alwaysOn}
                onCheckedChange={(value) => toggle(mod.id, value, label)}
              />
            </li>
          )
        })}
      </ul>
    </div>
  )
}
