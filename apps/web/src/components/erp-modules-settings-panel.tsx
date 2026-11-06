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
  ERP_MODULE_ITEMS_KEY,
  getErpModulesSnapshot,
  isModuleEnabled,
  isModuleItemEnabled,
  loadEnabledModuleItems,
  loadEnabledModules,
  moduleItemKey,
  setModuleEnabled,
  setModuleItemEnabled,
  subscribeErpModules,
  type ErpModuleId,
} from "@/lib/erp-modules"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { useTx } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const LABELS_ID: Partial<Record<ErpModuleId, { label: string; description: string }>> = {
  dashboard: { label: "Dasbor", description: "Ringkasan pemilik, analitik, dan notifikasi." },
  messaging: { label: "Pesan", description: "Kotak masuk & obrolan internal antar staf." },
  finance: {
    label: "Keuangan & Akuntansi",
    description: "Kas & bank, piutang, utang, buku besar, aset, laporan keuangan.",
  },
  procurement: {
    label: "Pembelian",
    description: "PO, penerimaan barang (GR), dan pemasok. PR/RFQ opsional.",
  },
  inventory: {
    label: "Persediaan & Gudang",
    description: "Master item, mutasi, stok opname, transfer, valuasi.",
  },
  sales: {
    label: "Penjualan & POS",
    description: "Kasir, member, promo, dan pelanggan. Fitur CRM B2B opsional.",
  },
}

const ITEM_LABELS_ID: Record<string, string> = {
  "procurement:pr": "Permintaan pembelian",
  "procurement:rfq": "Permintaan penawaran",
  "procurement:po": "Pesanan pembelian",
  "procurement:goods-receipt": "Penerimaan barang",
  "procurement:vendors": "Manajemen vendor",
  "procurement:purchase-reports": "Laporan pembelian",
  "sales:pos": "Kasir (POS)",
  "sales:promotions": "Promosi",
  "sales:members": "Member",
  "sales:leads": "Prospek & pipeline",
  "sales:quotations": "Penawaran penjualan",
  "sales:sales-orders": "Pesanan penjualan",
  "sales:delivery-orders": "Pengiriman (surat jalan)",
  "sales:customers": "Manajemen pelanggan",
  "sales:sales-reports": "Laporan penjualan",
  "sales:legacy-archive": "Laporan arsip aplikasi lama",
  "finance:cash-bank": "Kas & bank",
  "finance:ar": "Piutang",
  "finance:ap": "Utang",
  "finance:gl": "Buku besar",
  "finance:fixed-assets": "Aset tetap",
  "finance:statements": "Laporan keuangan",
  "inventory:item-master": "Master item (SKU)",
  "inventory:price-labels": "Cetak label harga",
  "inventory:stock-views": "Kartu stok, batch & saldo",
  "inventory:stock-movements": "Pergerakan & transfer (multi-outlet)",
  "inventory:stock-taking": "Stok opname",
  "inventory:valuation": "Valuasi & laporan",
  "dashboard:executive-overview": "Overview",
  "dashboard:analytics": "Analitik",
  "dashboard:notifications": "Notifikasi",
  "messaging:inbox": "Kotak masuk",
}

/** E05 — owner/admin mengaktifkan modul + fitur toko dari UI. */
export function ErpModulesSettingsPanel() {
  const tx = useTx()
  useSyncExternalStore(subscribeErpModules, getErpModulesSnapshot, getErpModulesSnapshot)
  const enabled = loadEnabledModules()
  const itemFlags = loadEnabledModuleItems()
  const readOnly = isLanSlaveDevice()
  const modules = ERP_MODULES.filter((m) => m.availableInKit !== false && m.id !== "settings")

  function persistAndToast(label: string, value: boolean, kind: "modul" | "fitur") {
    const payload = {
      ...loadEnabledModules(),
      [ERP_MODULE_ITEMS_KEY]: loadEnabledModuleItems(),
    }
    syncStorageKeyToNest(ERP_MODULES_STORAGE_KEY, payload)
    recordAudit({
      action: "update",
      module: "Settings",
      entity: `${kind === "modul" ? "Modul" : "Fitur"} ${label}`,
      details: `${kind === "modul" ? "Modul" : "Fitur"} ${label} ${value ? "diaktifkan" : "dinonaktifkan"}.`,
      metadata: { enabled: value, kind },
    })
    toast.success(
      value
        ? tx(`${label} enabled`, `${kind === "modul" ? "Modul" : "Fitur"} ${label} diaktifkan`)
        : tx(`${label} disabled`, `${kind === "modul" ? "Modul" : "Fitur"} ${label} dinonaktifkan`),
    )
  }

  function toggleModule(id: ErpModuleId, value: boolean, label: string) {
    setModuleEnabled(id, value)
    persistAndToast(label, value, "modul")
  }

  function toggleItem(moduleId: ErpModuleId, itemId: string, value: boolean, label: string) {
    setModuleItemEnabled(moduleId, itemId, value)
    persistAndToast(label, value, "fitur")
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
                "Turn modules and features on or off. Applies to every PC in the store after sync.",
                "Nyalakan/matikan modul dan fitur toko. Berlaku untuk semua PC di toko setelah sinkron.",
              )}
        </p>
      </div>
      <ul className="divide-y rounded-lg border">
        {modules.map((mod) => {
          const id = LABELS_ID[mod.id]
          const label = tx(mod.label, id?.label ?? mod.label)
          const on = isModuleEnabled(mod.id, enabled)
          return (
            <li key={mod.id} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <Label
                    htmlFor={`module-${mod.id}`}
                    className="flex items-center gap-2 text-sm font-medium"
                  >
                    {label}
                    {mod.alwaysOn ? (
                      <Badge variant="secondary">{tx("Always on", "Selalu aktif")}</Badge>
                    ) : null}
                  </Label>
                  <p className="text-muted-foreground text-xs">
                    {tx(mod.description, id?.description ?? mod.description)}
                  </p>
                </div>
                <Switch
                  id={`module-${mod.id}`}
                  data-testid={`module-toggle-${mod.id}`}
                  checked={on}
                  disabled={readOnly || mod.alwaysOn}
                  onCheckedChange={(value) => toggleModule(mod.id, value, label)}
                />
              </div>
              {on && mod.items.length > 0 ? (
                <ul className="bg-muted/40 space-y-0 divide-y rounded-md border">
                  {mod.items
                    .filter((item) => !item.forceDisabled)
                    .map((item) => {
                    const key = moduleItemKey(mod.id, item.id)
                    const itemLabel = tx(
                      item.title,
                      ITEM_LABELS_ID[key] ?? item.title,
                    )
                    const itemOn = isModuleItemEnabled(mod.id, item.id, enabled, itemFlags)
                    return (
                      <li
                        key={key}
                        className={cn(
                          "flex items-center justify-between gap-3 px-3 py-2.5",
                          !itemOn && "opacity-70",
                        )}
                      >
                        <div className="min-w-0">
                          <Label
                            htmlFor={`module-item-${key}`}
                            className="text-sm font-normal"
                          >
                            {itemLabel}
                            {item.alwaysOn ? (
                              <Badge variant="outline" className="ml-2">
                                {tx("Required", "Wajib")}
                              </Badge>
                            ) : null}
                            {item.defaultEnabled === false ? (
                              <span className="text-muted-foreground ml-2 text-xs">
                                {tx("Off by default", "Default mati")}
                              </span>
                            ) : null}
                          </Label>
                          {item.description ? (
                            <p className="text-muted-foreground text-xs">{item.description}</p>
                          ) : null}
                        </div>
                        <Switch
                          id={`module-item-${key}`}
                          data-testid={`module-item-toggle-${key}`}
                          checked={itemOn}
                          disabled={readOnly || Boolean(item.alwaysOn)}
                          onCheckedChange={(value) =>
                            toggleItem(mod.id, item.id, value, itemLabel)
                          }
                        />
                      </li>
                    )
                  })}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
