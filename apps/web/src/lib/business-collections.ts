/**
 * Registry koleksi bisnis → localStorage + hydrate/sync Nest SQLite.
 * Keys disimpan sebagai literal (hindari circular import dengan *-store).
 */
import {
  scheduleCollectionSync,
  hydrateCollection,
  loadBase,
  peekCollectionTotal,
  readLocalCache,
  saveServerBase,
  writeLocalCache,
  writeLocalCacheReliable,
  type HydrateCollectionOpts,
  invalidateSharedReads,
} from "@/lib/collection-bridge"
import { isIncompleteHydrateFetch } from "@/lib/store-sync-policy"
import { getKitDataClient, prepareKitDataClient } from "@/lib/kit-data-client"
import {
  classifyHydrateError,
  HydrateGateError,
  mostSevereReason,
  usesRetryCooldown,
  type HydrateFailReason,
} from "@/lib/hydrate-failure"
import {
  applyRemoteChanges,
  mergeHydrateRows,
  mergePendingLocalRows,
  type AppendOnlyPolicy,
  type RemoteChange,
} from "@/lib/collection-sync-plan"
import { isPurchaseCollection, mayPushCollectionToMaster } from "@/lib/collection-write-policy"
import { isBrowserServerOnly, isLanSlaveDevice } from "@/lib/lan-role-store"
import { limitsSyncToCashierData } from "@/lib/sync-scope"
import { isCashierLiveCollection } from "@/lib/store-sync-policy"
import { hasManagerLanSession } from "@/lib/lan-user-session"
import { MASTER_CHANGED_EVENT } from "@/lib/change-probe"
import { LAN_RECONNECTED_EVENT } from "@/lib/lan-status"
import {
  finalizeInventoryHydrateIds,
  inventoryMetaIds,
  inventoryRowCount,
  loadInventoryRowsByIds,
  refreshInventoryStockStatsAsync,
} from "@/lib/inventory-row-storage"

/** Koleksi yang di PC kasir hanya dibuka master untuk sesi owner/admin/manager (E14). */
// #18: cermin allow-list server (collection-policy.ts) — back-office ditolak server untuk kasir tanpa sesi manager.
const MANAGER_READ_COLLECTIONS = new Set([
  "auth_accounts", "audit_logs", "users", "payroll", "employees", "team", "projects", "vendors", "goods_receipts",
  "purchase_orders", "stock_taking", "stock_movements", "material_issuance", "bom",
  "work_orders", "quality_checks", "cash_bank", "finance", "ap", "ar", "gl", "budgeting", "fixed_assets", "valuations",
  "performance", "files",
])

export type CollectionBinding = {
  collection: string
  storageKey: string
  shape: "array" | "wrap" | "raw"
  wrapKey?: string
  toRows?: (cached: unknown) => Array<Record<string, unknown> & { id: string }>
  fromRows?: (rows: Array<Record<string, unknown>>) => unknown
  /** Log/riwayat: baris yang dipangkas lokal tidak pernah dihapus di master. */
  appendOnly?: AppendOnlyPolicy
  /** Hydrate hanya N baris terbaru (sisanya dimuat per halaman dari master). */
  hydrateLimit?: number
}

/** Batas baris yang di-cache lokal untuk koleksi riwayat besar (B31). */
export const AUDIT_HYDRATE_LIMIT = 500
/**
 * Klien browser (HP via tunnel): GL hanya memuat jurnal terbaru sampai GL dipindah ke daftar berhalaman server.
 * Master/desktop tetap memuat penuh. Daftar akun selalu dimuat penuh (lihat `fetchBrowserGlAccounts`).
 */
export const BROWSER_GL_HYDRATE_LIMIT = 3000
export const STOCK_MOVEMENTS_HYDRATE_LIMIT = 5000
/** GR dokumen bisa besar; batasi cache lokal (riwayat lama tetap di Nest). */
export const GOODS_RECEIPTS_HYDRATE_LIMIT = 500

function wrapBinding(collection: string, storageKey: string, wrapKey: string): CollectionBinding {
  return { collection, storageKey, shape: "wrap", wrapKey }
}

function arrayBinding(collection: string, storageKey: string): CollectionBinding {
  return { collection, storageKey, shape: "array" }
}

function stripBase(row: Record<string, unknown>): Record<string, unknown> {
  const {
    createdAt: _c,
    updatedAt: _u,
    version: _v,
    deletedAt: _d,
    originDeviceId: _o,
    ...rest
  } = row
  return rest
}

export const ACTIVE_COLLECTION_BINDINGS: CollectionBinding[] = [
  arrayBinding("inventory", "starter.inventory"),
  /** Akun login PBKDF2 — sync master→slave agar multi-kasir satu kredensial. */
  arrayBinding("auth_accounts", "starter.auth.accounts"),
  /** Profil perusahaan — SoT bersama antar perangkat LAN. */
  {
    collection: "company_profile",
    storageKey: "starter.company-profile",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "company", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  arrayBinding("roles", "starter.roles"),
  /** Aturan loyalti member (E07) — Rupiah; ditulis dari master, slave mengikuti. */
  {
    collection: "loyalty_config",
    storageKey: "starter.pos.loyalty",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "loyalty", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  /** Pajak POS (PPN) — SoT master; kasir slave mengikuti (#58). */
  {
    collection: "tax_settings",
    storageKey: "starter.tax-settings",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "tax", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  /** Mata uang toko — SoT master; kasir slave mengikuti (#58). */
  {
    collection: "currency_settings",
    storageKey: "starter.currency-settings",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "currency", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  /**
   * Subset akun Kas & Bank untuk tombol bayar POS (#58).
   * Bukan full `cash_bank` (mutasi/saldo) — aman untuk CASHIER_LIVE tanpa ACL keuangan penuh.
   */
  arrayBinding("pos_payment_accounts", "starter.pos.payment-accounts"),
  /** Modul aktif (E05) — pengaturan toko, ditulis dari PC master; slave mengikuti. */
  {
    collection: "erp_modules",
    storageKey: "starter.erp.modules",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "modules", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  /** Warna tema toko — SoT master; semua klien mengikuti. Mode terang/gelap tetap per perangkat. */
  {
    collection: "theme_settings",
    storageKey: "starter.store-theme",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "theme", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  /** Logo/branding toko — SoT master. */
  {
    collection: "branding_settings",
    storageKey: "starter.branding",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "branding", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  // print_settings sengaja TIDAK disinkronkan: printer, mode cetak & lebar kertas
  // berbeda per PC kasir (B29) — disimpan lokal di perangkat masing-masing.
  /** Status lisensi master (kunci + HWID master) — slave mengikuti (ADR-008, B08). */
  {
    collection: "license_status",
    storageKey: "starter.license.master-status",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "master", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  {
    collection: "pos_security_policy",
    storageKey: "starter.pos.security-policy",
    shape: "raw",
    toRows: (c) => {
      const row = (c && typeof c === "object" ? c : {}) as Record<string, unknown>
      return [{ id: "policy", ...row }]
    },
    fromRows: (rows) => {
      const row = rows[0]
      if (!row) return null
      const rest = stripBase(row)
      delete rest.id
      return rest
    },
  },
  {
    collection: "unit_master",
    storageKey: "starter.unit-master",
    shape: "array",
    toRows: (cached) => {
      const units = Array.isArray(cached) ? cached : []
      return units
        .map((u) => {
          const row = u as Record<string, unknown>
          const code = String(row.code ?? "")
          return { ...row, id: code ? `unit_${code}` : String(row.id ?? "") }
        })
        .filter((r) => r.id)
    },
    fromRows: (rows) =>
      rows.map((row) => {
        const rest = stripBase(row)
        delete rest.id
        return rest
      }),
  },
  arrayBinding("product_groups", "starter.product-groups"),
  arrayBinding("product_categories", "starter.product-categories"),
  wrapBinding("customers", "starter.sales.customers", "customers"),
  wrapBinding("vendors", "starter.procurement.vendors", "vendors"),
  wrapBinding("leads", "starter.sales.leads", "leads"),
  wrapBinding("quotations", "starter.sales.quotations", "quotations"),
  wrapBinding("sales_orders", "starter.sales.orders", "orders"),
  wrapBinding("delivery_orders", "starter.sales.delivery-orders", "orders"),
  arrayBinding("promos", "starter.pos.promos"),
  arrayBinding("members", "starter.pos.members"),
  wrapBinding("purchase_orders", "starter.procurement.po", "orders"),
  {
    ...wrapBinding("goods_receipts", "starter.procurement.gr", "receipts"),
    hydrateLimit: GOODS_RECEIPTS_HYDRATE_LIMIT,
  },
  {
    collection: "stock_movements",
    storageKey: "starter.inventory.movements",
    shape: "raw",
    // Mutasi stok = riwayat (tidak pernah dihapus); transfer draft boleh dihapus.
    appendOnly: { removableKinds: ["transfer"] },
    hydrateLimit: STOCK_MOVEMENTS_HYDRATE_LIMIT,
    toRows: (cached) => {
      const store = (cached ?? {}) as { transfers?: unknown[]; movements?: unknown[] }
      const transfers = Array.isArray(store.transfers) ? store.transfers : []
      const movements = Array.isArray(store.movements) ? store.movements : []
      return [
        ...transfers.map((t) => ({
          ...(t as object),
          id: String((t as { id: string }).id),
          _kind: "transfer",
        })),
        ...movements.map((m) => ({
          ...(m as object),
          id: String((m as { id: string }).id),
          _kind: "movement",
        })),
      ] as Array<Record<string, unknown> & { id: string }>
    },
    fromRows: (rows) => ({
      transfers: rows
        .filter((r) => r._kind === "transfer")
        .map((r) => {
          const rest = stripBase(r)
          delete rest._kind
          return rest
        }),
      movements: rows
        .filter((r) => r._kind === "movement")
        .map((r) => {
          const rest = stripBase(r)
          delete rest._kind
          return rest
        }),
    }),
  },
  wrapBinding("stock_taking", "starter.inventory.stock-taking", "sessions"),
  /** Lokasi stok Toko/Gudang (E15) — default dibuat master saat start. */
  arrayBinding("stock_locations", "starter.inventory.locations"),
  {
    collection: "valuations",
    storageKey: "starter.inventory.valuation",
    shape: "raw",
    // `fifo_<itemId>` rows are written by the master only (FIFO layers): never removed from here.
    appendOnly: { removableKinds: ["cost", "meta"] },
    /**
     * Phase 4: meta + satu baris per itemId (dirty patch HPP),
     * plus kompatibilitas blob legacy `valuation_current.costs`.
     */
    toRows: (cached) => {
      const v = (cached ?? {}) as {
        method?: string
        costs?: Record<string, number>
        updatedAt?: string
      }
      const method = typeof v.method === "string" ? v.method : "average"
      const updatedAt =
        typeof v.updatedAt === "string" ? v.updatedAt : new Date().toISOString()
      const costs = v.costs && typeof v.costs === "object" ? v.costs : {}
      const rows: Array<Record<string, unknown> & { id: string }> = [
        { id: "valuation_current", method, updatedAt, _kind: "meta" },
      ]
      for (const [itemId, unitCost] of Object.entries(costs)) {
        const n = Number(unitCost)
        if (!itemId || !Number.isFinite(n) || n < 0) continue
        rows.push({
          id: `vc_${itemId}`,
          itemId,
          unitCost: n,
          _kind: "cost",
        })
      }
      return rows
    },
    fromRows: (rows) => {
      const costs: Record<string, number> = {}
      const fifo: Record<string, { qty: number; value: number; lastCost: number }> = {}
      let method = "fifo"
      let updatedAt = new Date().toISOString()
      for (const row of rows) {
        const kind = String(row._kind ?? "")
        if (kind === "fifo") {
          const itemId = String(row.itemId ?? "").trim()
          const qty = Number(row.qty)
          const value = Number(row.value)
          if (itemId && Number.isFinite(qty) && Number.isFinite(value)) {
            fifo[itemId] = { qty, value, lastCost: Math.max(0, Number(row.lastCost) || 0) }
          }
          continue
        }
        if (kind === "cost" || (row.itemId != null && row.unitCost != null && kind !== "meta")) {
          const itemId = String(row.itemId ?? "").trim()
          const n = Number(row.unitCost)
          if (itemId && Number.isFinite(n) && n >= 0) costs[itemId] = n
          continue
        }
        // Legacy blob: satu dokumen berisi map costs.
        if (row.costs && typeof row.costs === "object") {
          for (const [key, value] of Object.entries(row.costs as Record<string, unknown>)) {
            const n = Number(value)
            if (key && Number.isFinite(n) && n >= 0) costs[key] = n
          }
        }
        if (typeof row.method === "string") method = row.method
        if (typeof row.updatedAt === "string") updatedAt = row.updatedAt
      }
      return { method, costs, fifo, updatedAt }
    },
  },
]

export const REST_COLLECTION_BINDINGS: CollectionBinding[] = [
  arrayBinding("employees", "starter.employees"),
  wrapBinding("bom", "starter.manufacturing.boms", "boms"),
  wrapBinding("work_orders", "starter.manufacturing.work-orders", "orders"),
  wrapBinding("quality_checks", "starter.manufacturing.quality-checks", "checks"),
  wrapBinding("material_issuance", "starter.manufacturing.material-issuances", "issuances"),
  {
    collection: "ap",
    storageKey: "starter.finance.ap",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as {
        vendors?: { id: string }[]
        bills?: { id: string }[]
        payments?: { id: string }[]
      }
      return [
        ...(s.vendors ?? []).map((r) => ({ ...r, _kind: "vendor" })),
        ...(s.bills ?? []).map((r) => ({ ...r, _kind: "bill" })),
        ...(s.payments ?? []).map((r) => ({ ...r, _kind: "payment" })),
      ]
    },
    fromRows: (rows) => ({
      vendors: rows.filter((r) => r._kind === "vendor").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      bills: rows.filter((r) => r._kind === "bill").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      payments: rows.filter((r) => r._kind === "payment").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "ar",
    storageKey: "starter.finance.ar",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as {
        customers?: { id: string }[]
        invoices?: { id: string }[]
        payments?: { id: string }[]
      }
      return [
        ...(s.customers ?? []).map((r) => ({ ...r, _kind: "customer" })),
        ...(s.invoices ?? []).map((r) => ({ ...r, _kind: "invoice" })),
        ...(s.payments ?? []).map((r) => ({ ...r, _kind: "payment" })),
      ]
    },
    fromRows: (rows) => ({
      customers: rows.filter((r) => r._kind === "customer").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      invoices: rows.filter((r) => r._kind === "invoice").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      payments: rows.filter((r) => r._kind === "payment").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "gl",
    storageKey: "starter.finance.gl",
    shape: "raw",
    // Retensi lokal memangkas jurnal — jangan kirim remove ke Nest (mirip audit_logs).
    appendOnly: { removableKinds: ["account"] },
    toRows: (c) => {
      const s = (c ?? {}) as { accounts?: { id: string }[]; journals?: { id: string }[] }
      return [
        ...(s.accounts ?? []).map((r) => ({ ...r, _kind: "account" })),
        ...(s.journals ?? []).map((r) => ({ ...r, _kind: "journal" })),
      ]
    },
    fromRows: (rows) => ({
      accounts: rows.filter((r) => r._kind === "account").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      journals: rows.filter((r) => r._kind === "journal").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "cash_bank",
    storageKey: "starter.finance.cash-banks",
    shape: "raw",
    // Retensi lokal memangkas mutasi — jangan hapus riwayat di Nest.
    appendOnly: { removableKinds: ["account"] },
    toRows: (c) => {
      const s = (c ?? {}) as { accounts?: { id: string }[]; movements?: { id: string }[] }
      return [
        ...(s.accounts ?? []).map((r) => ({ ...r, _kind: "account" })),
        ...(s.movements ?? []).map((r) => ({ ...r, _kind: "movement" })),
      ]
    },
    fromRows: (rows) => ({
      accounts: rows.filter((r) => r._kind === "account").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      movements: rows.filter((r) => r._kind === "movement").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "budgeting",
    storageKey: "starter.projects.budgeting",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as { budgets?: { id: string }[]; expenses?: { id: string }[] }
      return [
        ...(s.budgets ?? []).map((r) => ({ ...r, _kind: "budget" })),
        ...(s.expenses ?? []).map((r) => ({ ...r, _kind: "expense" })),
      ]
    },
    fromRows: (rows) => ({
      budgets: rows.filter((r) => r._kind === "budget").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      expenses: rows.filter((r) => r._kind === "expense").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "fixed_assets",
    storageKey: "starter.finance.fixed-assets",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as {
        categories?: { id: string }[]
        assets?: { id: string }[]
        depreciationRuns?: { id: string }[]
      }
      return [
        ...(s.categories ?? []).map((r) => ({ ...r, _kind: "category" })),
        ...(s.assets ?? []).map((r) => ({ ...r, _kind: "asset" })),
        ...(s.depreciationRuns ?? []).map((r) => ({ ...r, _kind: "run" })),
      ]
    },
    fromRows: (rows) => ({
      categories: rows.filter((r) => r._kind === "category").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      assets: rows.filter((r) => r._kind === "asset").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      depreciationRuns: rows.filter((r) => r._kind === "run").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  arrayBinding("team", "starter.team"),
  arrayBinding("outlets", "starter.outlets"),
  arrayBinding("projects", "starter.projects"),
  wrapBinding("notifications", "starter.notifications-inbox", "items"),
  arrayBinding("messages", "starter.messages"),
  // Audit log lokal dipangkas 500 entri; master menyimpan semuanya (append-only).
  { ...arrayBinding("audit_logs", "starter.settings.audit-logs"), appendOnly: true, hydrateLimit: AUDIT_HYDRATE_LIMIT },
  {
    collection: "approvals",
    storageKey: "starter.settings.approvals",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as { workflows?: { id: string }[]; requests?: { id: string }[] }
      return [
        ...(s.workflows ?? []).map((r) => ({ ...r, _kind: "workflow" })),
        ...(s.requests ?? []).map((r) => ({ ...r, _kind: "request" })),
      ]
    },
    fromRows: (rows) => ({
      workflows: rows.filter((r) => r._kind === "workflow").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      requests: rows.filter((r) => r._kind === "request").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "payroll",
    storageKey: "starter.hr.payroll",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as {
        runs?: { id: string }[]
        salaryConfigs?: { id: string }[]
      }
      return [
        ...(s.runs ?? []).map((r) => ({ ...r, _kind: "run" })),
        ...(s.salaryConfigs ?? []).map((r) => ({ ...r, _kind: "salary" })),
      ]
    },
    fromRows: (rows) => ({
      runs: rows.filter((r) => r._kind === "run").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      salaryConfigs: rows.filter((r) => r._kind === "salary").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "performance",
    storageKey: "starter.hr.performance",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as {
        templates?: { id: string }[]
        reviews?: { id: string }[]
      }
      return [
        ...(s.templates ?? []).map((r) => ({ ...r, _kind: "template" })),
        ...(s.reviews ?? []).map((r) => ({ ...r, _kind: "review" })),
      ]
    },
    fromRows: (rows) => ({
      templates: rows.filter((r) => r._kind === "template").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      reviews: rows.filter((r) => r._kind === "review").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  {
    collection: "attendance",
    storageKey: "starter.hr.attendance-leaves",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as {
        attendance?: { id: string }[]
        leaves?: { id: string }[]
        entitlements?: { id: string }[]
      }
      return [
        ...(s.attendance ?? []).map((r) => ({ ...r, _kind: "attendance" })),
        ...(s.leaves ?? []).map((r) => ({ ...r, _kind: "leave" })),
        ...(s.entitlements ?? []).map((r) => ({ ...r, _kind: "entitlement" })),
      ]
    },
    fromRows: (rows) => ({
      attendance: rows.filter((r) => r._kind === "attendance").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      leaves: rows.filter((r) => r._kind === "leave").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
      entitlements: rows.filter((r) => r._kind === "entitlement").map((r) => {
        const rest = stripBase(r)
        delete rest._kind
        return rest
      }),
    }),
  },
  wrapBinding("timesheets", "starter.projects.timesheets", "entries"),
  arrayBinding("voucher_programs", "starter.pos.voucher-programs"),
  arrayBinding("reminders", "starter.reminders"),
  {
    collection: "files",
    storageKey: "starter.files",
    shape: "raw",
    toRows: (c) => {
      const s = (c ?? {}) as { nodes?: { id: string }[] }
      return (s.nodes ?? []).map((r) => ({ ...r }))
    },
    fromRows: (rows) => ({ nodes: rows.map((r) => stripBase(r)) }),
  },
]

export const ALL_COLLECTION_BINDINGS = [
  ...ACTIVE_COLLECTION_BINDINGS,
  ...REST_COLLECTION_BINDINGS,
]

function defaultToRows(
  binding: CollectionBinding,
  cached: unknown,
): Array<Record<string, unknown> & { id: string }> {
  if (binding.toRows) return binding.toRows(cached)
  if (binding.shape === "array" && Array.isArray(cached)) {
    return cached.filter((r) => r && typeof r === "object" && "id" in (r as object)) as Array<
      Record<string, unknown> & { id: string }
    >
  }
  if (binding.shape === "wrap" && binding.wrapKey && cached && typeof cached === "object") {
    const list = (cached as Record<string, unknown>)[binding.wrapKey]
    if (Array.isArray(list)) {
      return list.filter((r) => r && typeof r === "object" && "id" in (r as object)) as Array<
        Record<string, unknown> & { id: string }
      >
    }
  }
  return []
}

function defaultFromRows(binding: CollectionBinding, rows: Array<Record<string, unknown>>): unknown {
  if (binding.fromRows) return binding.fromRows(rows)
  const domain = rows.map((row) => stripBase(row))
  if (binding.shape === "wrap" && binding.wrapKey) {
    return { [binding.wrapKey]: domain }
  }
  return domain
}

const HYDRATE_EVENTS: Record<string, string> = {
  "starter.notifications-inbox": "starter:notifications-inbox",
  "starter.messages": "starter:messages-updated",
  "starter.settings.approvals": "approvals-updated",
  "starter.settings.audit-logs": "audit-log-updated",
  "starter.license.master-status": "starter:license",
  "starter.erp.modules": "erp-modules-changed",
  "starter.pos.loyalty": "loyalty-config-changed",
  "starter.tax-settings": "starter:tax-settings",
  "starter.currency-settings": "starter:currency-settings",
  "starter.store-theme": "starter:store-theme",
  "starter.branding": "starter:branding-settings",
  "starter.company-profile": "starter:company-profile",
  "starter.pos.payment-accounts": "starter:pos-payment-accounts",
  "starter.inventory": "starter:inventory-updated",
  "starter.pos.promos": "starter:promos-updated",
  "starter.pos.members": "starter:members-updated",
  "starter.procurement.vendors": "starter:vendor-store",
  "starter.sales.customers": "starter:customer-store",
  "starter.procurement.gr": "starter:gr-store",
  "starter.inventory.valuation": "starter:valuation-updated",
  "starter.finance.cash-banks": "cash-bank-updated",
  "starter.finance.gl": "gl-updated",
  "starter.finance.ap": "ap-updated",
  "starter.finance.ar": "ar-updated",
  "starter.unit-master": "starter:unit-master-updated",
  "starter.product-groups": "starter:category-master-updated",
  "starter.product-categories": "starter:category-master-updated",
  "starter.outlets": "starter:outlets-updated",
  "starter.inventory.stock-taking": "starter:stock-taking-updated",
}

/** Jumlah baris domain di cache lokal (array atau wrap `{ key: [] }`). */
export function localCollectionRowCount(collection: string): number {
  // Inventori row-KV: hitung dari meta — jangan parse 25k row untuk gap check (#59).
  if (collection === "inventory") return inventoryRowCount()
  const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === collection)
  if (!binding) return 0
  const cached = readLocalCache<unknown>(binding.storageKey, null)
  const rows = defaultToRows(binding, cached)
  return Array.isArray(rows) ? rows.length : 0
}

function localCacheNonEmpty(storageKey: string): boolean {
  try {
    if (storageKey === "starter.inventory") {
      // Meta ter-cache di inventory-row-storage: jangan parse 25k id lagi per panggilan.
      if (localStorage.getItem("starter.inventory.meta")) return inventoryRowCount() > 0
    }
    const raw = localStorage.getItem(storageKey)
    if (!raw) return false
    const parsed = JSON.parse(raw) as unknown
    if (Array.isArray(parsed)) return parsed.length > 0
    // Wrap kosong `{ vendors: [] }` / `{ receipts: [] }` = cache kosong.
    if (parsed && typeof parsed === "object") {
      const binding = ALL_COLLECTION_BINDINGS.find((b) => b.storageKey === storageKey)
      if (binding?.shape === "wrap" && binding.wrapKey) {
        const inner = (parsed as Record<string, unknown>)[binding.wrapKey]
        return Array.isArray(inner) && inner.length > 0
      }
      const values = Object.values(parsed as Record<string, unknown>)
      if (values.length === 1 && Array.isArray(values[0])) return values[0].length > 0
      return values.some((value) => {
        if (Array.isArray(value)) return value.length > 0
        return value != null && value !== ""
      })
    }
    return Boolean(parsed)
  } catch {
    return false
  }
}

/**
 * Slave tidak menerima hash akun dari master (B11). Pertahankan verifier lokal
 * (dibuat saat login sukses di perangkat ini) agar login offline tetap jalan.
 */
function mergeLocalVerifiers(
  binding: CollectionBinding,
  rows: Array<Record<string, unknown>>,
): Array<Record<string, unknown>> {
  if (binding.collection !== "auth_accounts") return rows
  const local = readLocalCache<Array<Record<string, unknown>>>(binding.storageKey, [])
  if (!Array.isArray(local) || local.length === 0) return rows
  const byId = new Map(local.map((row) => [String(row.id), row]))
  return rows.map((row) => {
    if (typeof row.hash === "string" && row.hash) return row
    const prev = byId.get(String(row.id))
    if (!prev || typeof prev.hash !== "string" || !prev.hash) return row
    return { ...row, salt: prev.salt, hash: prev.hash }
  })
}

/** Gate modul menyalakan ini saat halaman non-POS butuh seluruh katalog di klien server-only. */
let fullInventoryHydrateAllowed = false
/** Katalog penuh sudah diunduh di sesi ini (server-only); reset bersama himpunan kerja. */
let inventoryFullyLoaded = false
export function setFullInventoryHydrateAllowed(allowed: boolean): void {
  if (allowed && !inventoryFullyLoaded && isBrowserServerOnly()) {
    // Sesi hydrate bisa sudah ditandai selesai (boot/sync inkremental) padahal katalog tak pernah diunduh.
    resetHydrationSession(["inventory"])
  }
  fullInventoryHydrateAllowed = allowed
}
/** Himpunan kerja dibuang (boot/impor): katalog penuh perlu diunduh lagi bila ada halaman yang memintanya. */
export function markInventoryCatalogDiscarded(): void {
  inventoryFullyLoaded = false
  resetHydrationSession(["inventory"])
}

/** Halaman keuangan (laporan keuangan) butuh seluruh jurnal; klien browser memuat penuh hanya untuk itu. */
let fullGlHydrateAllowed = false
/** GL penuh sudah diunduh di sesi ini (server-only). */
let glFullyLoaded = false
export function setFullGlHydrateAllowed(allowed: boolean): void {
  if (allowed && !glFullyLoaded && isBrowserServerOnly()) resetHydrationSession(["gl"])
  fullGlHydrateAllowed = allowed
}

/** Batas unduhan efektif: batas bawaan binding, atau jendela jurnal terbaru untuk GL di klien browser. */
function effectiveHydrateLimit(binding: CollectionBinding): number | undefined {
  if (binding.hydrateLimit) return binding.hydrateLimit
  if (binding.collection === "gl" && isBrowserServerOnly() && !fullGlHydrateAllowed) return BROWSER_GL_HYDRATE_LIMIT
  return undefined
}

type HydrateOutcome = "written" | "skipped" | "failed"

/**
 * Hasil hidrasi satu koleksi: `outcome` + alasan (hanya bila `failed`).
 * `skip: "access"` = dilewati karena peran perangkat tidak boleh membaca koleksi ini (bukan kegagalan).
 * `skip: "empty"` = koleksi di master memang kosong; unduhan sudah tuntas dan tidak ada yang perlu ditulis.
 */
export type HydrateResult = {
  outcome: HydrateOutcome
  reason?: HydrateFailReason
  skip?: "access" | "empty"
}

export type HydrateBusinessOpts = {
  /** Paksa ukuran halaman unduhan Nest (catch-up agresif setelah impor). */
  pageSize?: number
}

/** Koleksi yang ditulis progresif per halaman agar crash di tengah tidak meninggalkan UI 0. */
const PROGRESSIVE_HYDRATE = new Set([
  "inventory",
  "vendors",
  "customers",
  "members",
  "goods_receipts",
])

export async function hydrateBusinessCollection(
  collection: string,
  opts: HydrateBusinessOpts = {},
): Promise<boolean> {
  return (await hydrateBusinessCollectionDetailed(collection, opts)).outcome === "written"
}

/**
 * Untuk sinkron bundle pengaturan: true bila unduhan tuntas (tertulis, atau master memang kosong).
 * Master kosong bukan kegagalan — kalau dianggap gagal, etag tidak pernah tersimpan dan bundle diunduh ulang tiap siklus.
 */
export async function hydrateBusinessCollectionSettled(collection: string): Promise<boolean> {
  const result = await hydrateBusinessCollectionDetailed(collection)
  return result.outcome === "written" || (result.outcome === "skipped" && result.skip === "empty")
}

/** Hidrasi yang sedang berjalan per koleksi: pemanggil serentak ikut satu unduhan (bukan dua kali). */
const inflightHydrate = new Map<string, Promise<HydrateResult>>()

function hydrateBusinessCollectionDetailed(
  collection: string,
  opts: HydrateBusinessOpts = {},
): Promise<HydrateResult> {
  const running = inflightHydrate.get(collection)
  if (running) return running
  const run = (async () => {
    const fullServerOnly = collection === "inventory" && isBrowserServerOnly() && fullInventoryHydrateAllowed
    const fullGl = collection === "gl" && isBrowserServerOnly() && fullGlHydrateAllowed
    const result = await hydrateBusinessCollectionInner(collection, opts)
    // Hitungan master yang dibagikan sebelum data lokal berubah tidak boleh dipakai pemeriksaan sesudahnya.
    if (result.outcome === "written") invalidateSharedReads()
    if (fullServerOnly && result.outcome === "written") inventoryFullyLoaded = true
    if (collection === "gl" && result.outcome === "written") glFullyLoaded = fullGl
    return result
  })().finally(() => {
    if (inflightHydrate.get(collection) === run) inflightHydrate.delete(collection)
  })
  inflightHydrate.set(collection, run)
  return run
}

type HydratedRow = NonNullable<Awaited<ReturnType<typeof hydrateCollection>>>[number]

/** Batas tunggu pemeriksaan sebab gagal: jaringan yang sudah putus tidak boleh menahan gerbang lebih lama. */
const HYDRATE_PROBE_TIMEOUT_MS = 8_000

/**
 * `hydrateCollection` menelan error-nya (hanya mengembalikan null). Sebab gagal ditentukan dengan satu
 * permintaan ringan ke koleksi yang sama: status HTTP (401/403/429/5xx) atau kegagalan jaringan/timeout.
 * Bila permintaan ini berhasil, kegagalan tadi sesaat → dianggap jaringan.
 */
async function probeHydrateFailure(collection: string): Promise<HydrateFailReason> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await prepareKitDataClient()
    const probe = getKitDataClient()
      .collection<HydratedRow>(collection)
      .list({ limit: 1, skipCount: true })
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error("probe timeout"), { name: "TimeoutError" })), HYDRATE_PROBE_TIMEOUT_MS)
    })
    await Promise.race([probe, timeout])
    return "network"
  } catch (error) {
    return classifyHydrateError(error)
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** Seluruh akun GL dari master (urut lama → baru; akun dibuat lebih dulu daripada jurnal sehingga masuk batas). */
async function fetchBrowserGlAccounts(): Promise<HydratedRow[]> {
  await prepareKitDataClient()
  const rows = await getKitDataClient()
    .collection<HydratedRow>("gl")
    .list({ search: "account", limit: 1000, skipCount: true })
  return rows.filter((row) => row && (row as { _kind?: unknown })._kind === "account")
}

async function hydrateBusinessCollectionInner(
  collection: string,
  opts: HydrateBusinessOpts = {},
): Promise<HydrateResult> {
  const hydrateStarted = typeof performance !== "undefined" ? performance.now() : 0
  const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === collection)
  const finishHydrate = (
    outcome: HydrateOutcome,
    rows = 0,
    extra: Pick<HydrateResult, "reason" | "skip"> = {},
  ): HydrateResult => {
    if (hydrateStarted) {
      void import("@/lib/perf-telemetry").then(({ recordHydrateDuration, warnIfPayloadLarge }) => {
        recordHydrateDuration(collection, performance.now() - hydrateStarted, {
          outcome,
          rows,
        })
        if (!binding?.hydrateLimit && rows > 5_000) {
          warnIfPayloadLarge(`hydrate:${collection}`, rows * 256)
        }
      })
    }
    return { outcome, ...extra }
  }
  if (!binding) return finishHydrate("skipped")
  // Klien server-only membaca katalog langsung dari master (pencarian/scan); tanpa unduh 30k item,
  // kecuali halaman modul yang memang butuh daftar lengkap membukanya (gate modul).
  if (binding.collection === "inventory" && isBrowserServerOnly() && !fullInventoryHydrateAllowed) {
    return finishHydrate("skipped")
  }
  // Layar POS: jangan unduh GR/keuangan/riwayat — payload besar menjatuhkan WebView.
  if (limitsSyncToCashierData() && !isCashierLiveCollection(binding.collection)) {
    return finishHydrate("skipped")
  }
  // E14: akun & audit log hanya dibuka master untuk owner/admin/manager di PC kasir.
  // Bukan kegagalan: gerbang modul tidak boleh menganggapnya "gagal" (halaman tampil dengan keterangan akses).
  if (MANAGER_READ_COLLECTIONS.has(binding.collection) && isLanSlaveDevice() && !hasManagerLanSession()) {
    return finishHydrate("skipped", 0, { skip: "access" })
  }
  const previousBase = loadBase(binding.collection)
  const hydrateLimit = effectiveHydrateLimit(binding)
  const remoteTotal = hydrateLimit ? null : await peekCollectionTotal(binding.collection)

  const hydrateOpts: HydrateCollectionOpts = {
    limit: hydrateLimit,
    pageSize: opts.pageSize,
  }
  let inventoryProgressiveWrote = false
  if (!hydrateLimit && PROGRESSIVE_HYDRATE.has(binding.collection)) {
    let inventoryHydratedLen = 0
    let inventoryPageCount = 0
    let crmPageCount = 0
    /** CRM / inventori: jangan fsync SQLite tiap page (O(n²) I/O). */
    const FLUSH_EVERY = 5
    const isCrmProgressive =
      binding.collection === "customers" ||
      binding.collection === "vendors" ||
      binding.collection === "members"
    hydrateOpts.onPage = async (_page, accumulated) => {
      // Inventori: tulis hanya page rows (hindari rewrite blob/array tumbuh O(n²)).
      if (binding.collection === "inventory") {
        const pageRows = accumulated.slice(inventoryHydratedLen) as Array<
          Record<string, unknown> & { id: string }
        >
        inventoryHydratedLen = accumulated.length
        inventoryPageCount += 1
        inventoryProgressiveWrote = true
        const { writeInventoryHydratePage } = await import("@/lib/inventory-row-storage")
        writeInventoryHydratePage(
          pageRows.map((row) => stripBase(row) as Record<string, unknown> & { id: string }),
        )
        if (inventoryPageCount % FLUSH_EVERY !== 0) return
        try {
          const { flushBigStorage } = await import("@/lib/big-storage")
          await flushBigStorage(true)
        } catch {
          /* halaman berikutnya mencoba lagi */
        }
        return
      }
      const partial = defaultFromRows(binding, accumulated)
      if (partial === null || partial === undefined) return
      await writeLocalCacheReliable(binding.storageKey, partial)
      crmPageCount += 1
      const shouldFlush = !isCrmProgressive || crmPageCount % FLUSH_EVERY === 0
      if (!shouldFlush) return
      try {
        const { flushBigStorage } = await import("@/lib/big-storage")
        await flushBigStorage(true)
      } catch {
        /* halaman berikutnya mencoba lagi */
      }
    }
  }

  let fetched = await hydrateCollection(binding.collection, hydrateOpts)
  if (fetched === null) return finishHydrate("failed", 0, { reason: await probeHydrateFailure(binding.collection) })

  // GL jendela (browser): daftar akun tidak boleh ikut terpotong — jurnal lama mendorong akun keluar dari jendela terbaru.
  if (binding.collection === "gl" && hydrateLimit && !binding.hydrateLimit) {
    try {
      const seen = new Set(fetched.map((row) => String(row.id)))
      const accounts = await fetchBrowserGlAccounts()
      fetched = [...fetched, ...accounts.filter((row) => !seen.has(String(row.id)))]
    } catch (error) {
      return finishHydrate("failed", fetched.length, { reason: classifyHydrateError(error) })
    }
  }

  // Nest penuh tapi unduhan 0 / jauh di bawah total → jangan anggap sukses / jangan kunci [].
  if (isIncompleteHydrateFetch(fetched.length, remoteTotal)) {
    console.warn(
      `[hydrate] ${collection} tidak lengkap ${fetched.length}/${remoteTotal ?? "?"} — dianggap gagal`,
    )
    if (fetched.length === 0) return finishHydrate("failed", 0, { reason: "incomplete" })
    // Partial sudah tertulis lewat onPage; tetap "failed" agar catch-up mengulang.
    // Inventori progressive: jangan full-rewrite sisa parsial (#59).
    if (binding.collection === "inventory" && inventoryProgressiveWrote) {
      return finishHydrate("failed", fetched.length, { reason: "incomplete" })
    }
  }

  // Pertahankan baris lokal yang belum sempat tersinkron (master sempat offline).
  // Kecuali koleksi yang slave kasir tidak boleh push (gl dll) — ambil SoT master saja.
  // #69 browser-server-only: Nest adalah sumber kebenaran — jangan pertahankan dirty lokal.
  const keepPending =
    !isBrowserServerOnly() &&
    binding.collection !== "auth_accounts" &&
    mayPushCollectionToMaster(binding.collection)

  // Inventori progressive (#59): finalisasi meta ids saja — skip persistInventoryRowsFull.
  if (binding.collection === "inventory" && inventoryProgressiveWrote) {
    const fetchedIds = fetched
      .map((row) => (row && typeof row === "object" ? String((row as { id?: unknown }).id ?? "") : ""))
      .filter(Boolean)
    const fetchedSet = new Set(fetchedIds)
    let finalIds = fetchedIds
    if (keepPending) {
      // Pertahankan SKU lokal yang belum ada di Nest (belum push), tanpa load penuh.
      const localOnlyIds = inventoryMetaIds().filter((id) => !fetchedSet.has(id))
      if (localOnlyIds.length > 0) {
        finalIds = [...fetchedIds, ...localOnlyIds]
        // Jangan sync subset — planSync bisa hapus Nest. Dorong penuh async.
        void import("@/lib/inventory-store").then(async ({ loadInventoryAsync }) => {
          const all = await loadInventoryAsync()
          scheduleCollectionSync(
            "inventory",
            all as Array<Record<string, unknown> & { id: string }>,
            { appendOnly: binding.appendOnly },
          )
        })
      }
    }
    if (finalIds.length === 0 && localCacheNonEmpty(binding.storageKey)) {
      console.warn(
        `[hydrate] Nest ${collection} kosong — mempertahankan cache lokal ${binding.storageKey}`,
      )
      return finishHydrate("skipped", 0, { skip: "empty" })
    }
    if (finalIds.length === 0 && remoteTotal != null && remoteTotal > 0) {
      console.warn(`[hydrate] menolak tulis kosong untuk ${collection} (Nest ${remoteTotal})`)
      return finishHydrate("failed", 0, { reason: "incomplete" })
    }
    if (!finalizeInventoryHydrateIds(finalIds)) {
      return finishHydrate("failed", fetched.length, { reason: "storage-full" })
    }
    void import("@/lib/inventory-store").then(({ invalidateInventoryParsedCache }) => {
      invalidateInventoryParsedCache()
    })
    void refreshInventoryStockStatsAsync()
    // continue to rememberServerBase / flush / event below (skip writeLocalCacheReliable)
  } else {
    const localRows = keepPending
      ? defaultToRows(binding, readLocalCache<unknown>(binding.storageKey, null))
      : []
    // Master = SoT: its own edits/deletes not yet sent to Nest (API still starting after a cold
    // boot, PC turned off before the send) must survive a full hydrate, not fall back to Nest.
    const keepLocalEdits = keepPending && !isLanSlaveDevice() && !binding.hydrateLimit
    const merge = keepLocalEdits
      ? mergeHydrateRows({
          collection: binding.collection,
          serverRows: fetched,
          localRows,
          base: previousBase,
          appendOnly: binding.appendOnly,
        })
      : null
    const mergedRows = merge
      ? merge.rows
      : keepPending
        ? mergePendingLocalRows({ serverRows: fetched, localRows, base: previousBase })
        : fetched
    // Input yang belum dikonfirmasi master (ledger menyimpan isi barisnya) tidak boleh hilang oleh unduhan ulang.
    const rows = await overlayPendingLedgerRows(binding.collection, mergedRows)
    // DB Nest baru/kosong: jangan hapus katalog lokal yang sudah ada (belum di-push).
    if (rows.length === 0 && localCacheNonEmpty(binding.storageKey)) {
      console.warn(
        `[hydrate] Nest ${collection} kosong — mempertahankan cache lokal ${binding.storageKey}`,
      )
      return finishHydrate("skipped", 0, { skip: "empty" })
    }
    // Nest melaporkan isi tapi hasil unduhan kosong — jangan timpa cache dengan [].
    if (rows.length === 0 && remoteTotal != null && remoteTotal > 0) {
      console.warn(`[hydrate] menolak tulis kosong untuk ${collection} (Nest ${remoteTotal})`)
      return finishHydrate("failed", 0, { reason: "incomplete" })
    }
    const next = defaultFromRows(binding, mergeLocalVerifiers(binding, rows))
    // Jangan timpa cache lokal dengan null/undefined dari koleksi Nest kosong.
    if (next === null || next === undefined) return finishHydrate("skipped", 0, { skip: "empty" })
    if (!(await writeLocalCacheReliable(binding.storageKey, next))) {
      console.warn(
        `[hydrate] gagal menulis cache ${binding.storageKey} (${rows.length} baris) — kuota/penyimpanan`,
      )
      return finishHydrate("failed", rows.length, { reason: "storage-full" })
    }
    if (keepPending && (rows.length !== fetched.length || (merge?.pending ?? 0) > 0)) {
      scheduleCollectionSync(
        binding.collection,
        rows as Array<Record<string, unknown> & { id: string }>,
        { appendOnly: binding.appendOnly },
      )
    }
  }
  // Basis sync hanya setelah cache lokal tertulis — hindari planSync menghapus Nest
  // bila tulis gagal / cache masih kosong setelah drop epoch.
  // Katalog besar: hash berchunk + merge bila hydrateLimit (jangan buang id di luar window).
  const { rememberServerBaseAsync } = await import("@/lib/collection-bridge")
  await rememberServerBaseAsync(binding.collection, fetched, {
    merge: Boolean(hydrateLimit),
    chunkSize: fetched.length >= 2000 ? 200 : 400,
  })
  // Katalog besar: flush SQLite/IDB segera agar tidak hilang sebelum debounce/reload.
  try {
    const { flushBigStorage } = await import("@/lib/big-storage")
    await flushBigStorage(true)
  } catch {
    /* best-effort */
  }
  if (isIncompleteHydrateFetch(fetched.length, remoteTotal)) {
    return finishHydrate("failed", fetched.length, { reason: "incomplete" })
  }
  const eventName = HYDRATE_EVENTS[binding.storageKey]
  if (eventName && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(eventName))
    } catch {
      /* ignore */
    }
  }
  return finishHydrate("written", fetched.length)
}

/** Event "data berubah" per kunci cache (literal: hindari circular import). */
const CHANGE_EVENTS: Record<string, string> = {
  "starter.inventory": "starter:inventory-updated",
  "starter.pos.promos": "starter:promos-updated",
  "starter.pos.members": "starter:members-updated",
  "starter.pos.voucher-programs": "starter:voucher-programs-updated",
  "starter.pos.security-policy": "starter:pos-security",
  "starter.unit-master": "starter:unit-master-updated",
  "starter.product-groups": "starter:category-master-updated",
  "starter.product-categories": "starter:category-master-updated",
  "starter.finance.cash-banks": "cash-bank-updated",
  "starter.finance.gl": "gl-updated",
  "starter.finance.ap": "ap-updated",
  "starter.finance.ar": "ar-updated",
  "starter.inventory.valuation": "starter:valuation-updated",
}

/**
 * Live sync inventori: hanya sentuh row yang berubah (#59).
 * Hindari readLocalCache penuh + persistInventoryRowsFull.
 */
function applyInventoryRemoteCollectionChanges(changes: RemoteChange[]): boolean {
  if (isBrowserServerOnly() && !fullInventoryHydrateAllowed) {
    // Himpunan kerja kecil: segarkan hanya item yang sedang dipegang klien ini.
    const held = new Set(inventoryMetaIds())
    const rows = changes
      .filter((c) => c.entityId && held.has(c.entityId) && c.payload && !c.payload.deletedAt)
      .map((c) => c.payload as Record<string, unknown>)
    if (rows.length > 0) {
      void import("@/lib/inventory-remote").then(({ mergeRemoteCatalogRows }) => mergeRemoteCatalogRows(rows))
    }
    return true
  }
  const base = loadBase("inventory")
  if (!base) return false
  if (changes.length === 0) return true

  const touchedIds = [
    ...new Set(
      changes
        .map((change) => change.entityId)
        .filter((id): id is string => typeof id === "string" && id.length > 0),
    ),
  ]
  const localRows = loadInventoryRowsByIds<Record<string, unknown> & { id: string }>(touchedIds)
  const result = applyRemoteChanges({
    collection: "inventory",
    localRows,
    base,
    changes,
  })
  saveServerBase("inventory", result.base)
  if (result.changed === 0) return true

  const dirtyIds: string[] = []
  const deletedIds: string[] = []
  for (const change of changes) {
    const id = change.entityId
    if (!id) continue
    if (change.operation === "delete" || !change.payload || change.payload.deletedAt) {
      deletedIds.push(id)
    } else {
      dirtyIds.push(id)
    }
  }
  const upserts = result.rows.filter((row) => dirtyIds.includes(row.id))
  if (!writeLocalCache("starter.inventory", upserts, { dirtyIds, deletedIds })) return false
  void import("@/lib/inventory-store").then(({ invalidateInventoryParsedCache }) => {
    invalidateInventoryParsedCache()
  })
  void refreshInventoryStockStatsAsync()
  const eventName = CHANGE_EVENTS["starter.inventory"] ?? HYDRATE_EVENTS["starter.inventory"]
  if (eventName && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(eventName))
    } catch {
      /* ignore */
    }
  }
  return true
}

/**
 * Terapkan perubahan sync/pull ke cache lokal satu koleksi (tanpa unduh ulang).
 * `false` = koleksi tidak bisa diterapkan inkremental (pakai hydrate penuh).
 */
export function applyRemoteCollectionChanges(collection: string, changes: RemoteChange[]): boolean {
  if (collection === "inventory") return applyInventoryRemoteCollectionChanges(changes)
  const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === collection)
  if (!binding || collection === "auth_accounts" || binding.hydrateLimit) return false
  const base = loadBase(collection)
  // Belum pernah hydrate di perangkat ini → butuh data penuh dulu.
  if (!base) return false
  if (changes.length === 0) return true
  const localRows = defaultToRows(binding, readLocalCache<unknown>(binding.storageKey, null))
  const result = applyRemoteChanges({ collection, localRows, base, changes })
  saveServerBase(collection, result.base)
  if (result.changed === 0) return true
  const next = defaultFromRows(binding, result.rows)
  if (next === null || next === undefined) return true
  if (!writeLocalCache(binding.storageKey, next)) return false
  const eventName = CHANGE_EVENTS[binding.storageKey] ?? HYDRATE_EVENTS[binding.storageKey]
  if (eventName && typeof window !== "undefined") {
    try {
      window.dispatchEvent(new Event(eventName))
    } catch {
      /* ignore */
    }
  }
  return true
}

/* ── Hydrate per modul aktif (B30) ───────────────────────────────────
 * Koleksi dikelompokkan per modul ERP. Boot hanya memuat "core" (POS, login,
 * lisensi, katalog) + modul yang aktif; modul lain dimuat saat diaktifkan
 * atau saat rutenya dibuka (ModuleDataGate). Modul = id ErpModuleId (string
 * agar file ini tidak mengimpor registry navigasi).
 */
export const CORE_MODULE = "core"
const COLLECTION_MODULE: Record<string, string> = {
  customers: "sales",
  leads: "sales",
  quotations: "sales",
  sales_orders: "sales",
  delivery_orders: "sales",
  vendors: "procurement",
  purchase_orders: "procurement",
  goods_receipts: "procurement",
  stock_movements: "inventory",
  stock_taking: "inventory",
  stock_locations: "inventory",
  valuations: "inventory",
  bom: "manufacturing",
  work_orders: "manufacturing",
  quality_checks: "manufacturing",
  material_issuance: "manufacturing",
  ap: "finance",
  ar: "finance",
  gl: "finance",
  cash_bank: "finance",
  fixed_assets: "finance",
  projects: "projects",
  budgeting: "projects",
  timesheets: "projects",
  reminders: "projects",
  files: "projects",
  employees: "hr",
  payroll: "hr",
  performance: "hr",
  attendance: "hr",
  messages: "messaging",
}

export function moduleOfCollection(collection: string): string {
  return COLLECTION_MODULE[collection] ?? CORE_MODULE
}

export function bindingsForModules(moduleIds: Iterable<string>): CollectionBinding[] {
  const wanted = new Set(moduleIds)
  return ALL_COLLECTION_BINDINGS.filter((b) => wanted.has(moduleOfCollection(b.collection)))
}

/** Hydrate yang sudah berjalan/selesai di sesi ini, per koleksi. */
const sessionHydrate = new Map<string, Promise<boolean>>()
/**
 * Kegagalan terakhir per koleksi. Hanya kegagalan jaringan (`usesRetryCooldown`) yang menahan navigasi selama
 * 60 dtk; 401/403/storage tidak — pengguna yang memperbaikinya langsung boleh mencoba lagi.
 */
const failures = new Map<string, { at: number; reason: HydrateFailReason }>()
const RETRY_AFTER_FAIL_MS = 60_000
/** Koleksi yang dilewati pada hidrasi terakhir karena peran perangkat tidak boleh membacanya (bukan kegagalan). */
const accessSkipped = new Set<string>()

/** Subset `names` yang dilewati karena hak akses; halaman memakainya untuk keterangan akses. */
export function getAccessSkippedCollections(names: Iterable<string>): string[] {
  return [...new Set(names)].filter(
    (name) => accessSkipped.has(name) || (limitsSyncToCashierData() && !isCashierLiveCollection(name)),
  )
}
let hydrationEnabled = false

/** Dipanggil boot: false untuk slave yang belum dipasangkan (jangan banjiri 401). */
export function setBusinessHydrationEnabled(enabled: boolean): void {
  hydrationEnabled = enabled
}

/**
 * Penanda "master berubah" (kursor sync / tersambung kembali). Mode ketat klien jarak jauh memakai ulang hasil
 * unduhan sesi ini hanya bila penanda belum bergerak; selain itu halaman yang dibuka mengambil ulang dari master.
 */
let masterChangeTick = 0
const hydratedAtTick = new Map<string, number>()
if (typeof window !== "undefined") {
  const bump = () => {
    masterChangeTick += 1
  }
  window.addEventListener(MASTER_CHANGED_EVENT, bump)
  window.addEventListener(LAN_RECONNECTED_EVENT, () => {
    bump()
    // Master tersambung lagi: kegagalan jaringan sebelumnya tidak boleh menahan halaman (cooldown).
    failures.clear()
  })
}

function hydrateOnce(collection: string, strict = false): Promise<boolean> {
  if (limitsSyncToCashierData() && !isCashierLiveCollection(collection)) {
    return Promise.resolve(false)
  }
  const existing = sessionHydrate.get(collection)
  if (existing && (!strict || hydratedAtTick.get(collection) === masterChangeTick)) return existing
  if (existing) sessionHydrate.delete(collection)
  hydratedAtTick.set(collection, masterChangeTick)
  const run = hydrateBusinessCollectionDetailed(collection)
    .then((result) => {
      accessSkipped.delete(collection)
      // written = sukses. skipped hanya OK bila sudah ada cache lokal yang bisa dipakai.
      if (result.outcome === "written") {
        failures.delete(collection)
        return true
      }
      if (result.outcome === "skipped") {
        // Dilewati karena hak akses: bukan kegagalan, halaman tampil dengan keterangan akses.
        if (result.skip === "access") {
          failures.delete(collection)
          accessSkipped.add(collection)
          return true
        }
        // Mode ketat: dilewati dengan sengaja (bukan gagal) — tidak ada salinan lama yang dijadikan alasan.
        return strict ? true : hasHydrationBase(collection)
      }
      failures.set(collection, { at: Date.now(), reason: result.reason ?? "network" })
      return false
    })
    .catch((error) => {
      failures.set(collection, { at: Date.now(), reason: classifyHydrateError(error) })
      return false
    })
  sessionHydrate.set(collection, run)
  // Gagal → boleh dicoba lagi pada kunjungan berikutnya; dilewati karena akses → nilai ulang (peran bisa berganti).
  void run.then((ok) => {
    const retryNext = !ok || accessSkipped.has(collection)
    if (retryNext && sessionHydrate.get(collection) === run) sessionHydrate.delete(collection)
  })
  return run
}

async function runLimited(bindings: CollectionBinding[], fn: (b: CollectionBinding) => Promise<unknown>): Promise<void> {
  const queue = [...bindings]
  const workers = Array.from({ length: Math.min(6, queue.length) }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await fn(next)
  })
  await Promise.all(workers)
}

/** Sudah pernah hydrate penuh di perangkat ini (basis + cache lokal ada)? */
export function hasHydrationBase(collection: string): boolean {
  const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === collection)
  return Boolean(binding && loadBase(collection) && localCacheNonEmpty(binding.storageKey))
}

/**
 * Boot inkremental: koleksi ini sudah disegarkan lewat sync/pull (hanya baris
 * berubah) — jangan unduh ulang penuh di sesi ini.
 */
export function adoptIncrementalHydration(collections: string[], run: Promise<boolean>): void {
  for (const collection of collections) {
    if (sessionHydrate.has(collection)) continue
    const tracked = run.catch(() => false)
    sessionHydrate.set(collection, tracked)
    void tracked.then((ok) => {
      if (!ok && sessionHydrate.get(collection) === tracked) sessionHydrate.delete(collection)
    })
  }
}

/** Hydrate koleksi milik modul tertentu (sekali per sesi). */
export async function hydrateModules(moduleIds: Iterable<string>): Promise<void> {
  if (!hydrationEnabled) return
  await runLimited(bindingsForModules(moduleIds), (b) => hydrateOnce(b.collection))
}

/** Kemajuan gerbang: `done` dari `total` koleksi wajib sudah selesai. */
export type HydrateProgress = (done: number, total: number) => void

/**
 * Promise hydrate koleksi bernama; null bila sudah siap dipakai.
 * Jangan anggap “siap” hanya karena cooldown gagal — tanpa cache lokal → reject (`HydrateGateError`) agar gate gagal
 * dengan alasan yang benar.
 */
export function pendingNamedHydration(
  collections: Iterable<string>,
  onProgress?: HydrateProgress,
  opts: { strict?: boolean } = {},
): Promise<void> | null {
  const strict = opts.strict === true
  if (!hydrationEnabled) return null
  const names = [...new Set([...collections].map((c) => String(c).trim()).filter(Boolean))]
  if (names.length === 0) return null
  const now = Date.now()
  const needed: string[] = []
  const blockedWithoutCache: string[] = []
  for (const name of names) {
    // Scope kasir: koleksi non-live diabaikan (bukan gagal gate).
    if (limitsSyncToCashierData() && !isCashierLiveCollection(name)) continue
    const failed = failures.get(name)
    if (failed && usesRetryCooldown(failed.reason) && now - failed.at <= RETRY_AFTER_FAIL_MS) {
      // Mode ketat: salinan lama bukan alasan untuk membuka halaman.
      if (strict || !hasHydrationBase(name)) blockedWithoutCache.push(name)
      continue
    }
    needed.push(name)
  }
  const failureFor = (failedNames: string[]): HydrateGateError =>
    new HydrateGateError(
      mostSevereReason(failedNames.map((name) => failures.get(name)?.reason ?? "network")),
      failedNames,
    )
  if (needed.length === 0) {
    if (blockedWithoutCache.length > 0) return Promise.reject(failureFor(blockedWithoutCache))
    return null
  }
  let done = 0
  const total = needed.length
  const wait = async () => {
    const results = await Promise.all(
      needed.map((name) =>
        hydrateOnce(name, strict).then((ok) => {
          done += 1
          onProgress?.(done, total)
          return ok
        }),
      ),
    )
    const failed = needed.filter((name, i) => !results[i] && (strict || !hasHydrationBase(name)))
    if (failed.length > 0) throw failureFor(failed)
  }
  return wait()
}

/** Promise hydrate modul (+ koleksi ekstra path); null bila sudah siap. */
export function pendingModuleHydration(
  moduleIds: string[],
  extraCollections: readonly string[] = [],
  onProgress?: HydrateProgress,
): Promise<void> | null {
  const fromModules = bindingsForModules(moduleIds).map((b) => b.collection)
  return pendingNamedHydration([...fromModules, ...extraCollections], onProgress)
}

/** Hapus cache sesi hydrate agar koleksi diunduh ulang (bukan skip “sudah di sesi ini”). */
export function resetHydrationSession(collections?: Iterable<string>): void {
  if (!collections) {
    sessionHydrate.clear()
    failures.clear()
    accessSkipped.clear()
    return
  }
  for (const name of collections) {
    sessionHydrate.delete(name)
    failures.delete(name)
    accessSkipped.delete(name)
  }
}

/** Paksa hydrate ulang (mis. setelah pairing / ganti master): reset cache sesi. */
export async function hydrateAllBusinessCollections(
  bindings: CollectionBinding[] = ALL_COLLECTION_BINDINGS,
): Promise<void> {
  resetHydrationSession(bindings.map((b) => b.collection))
  const prev = hydrationEnabled
  hydrationEnabled = true
  try {
    await runLimited(bindings, (b) => hydrateOnce(b.collection))
  } finally {
    hydrationEnabled = prev || hydrationEnabled
  }
}

export type HydrateCollectionReport = {
  collection: string
  outcome: HydrateOutcome
  localRows: number
  reason?: HydrateFailReason
}

/**
 * Hydrate ulang paksa + laporkan hasil per koleksi (untuk tombol “Ulang sync” di slave).
 * Tidak memakai cache sesi; setiap koleksi diunduh lagi dari master.
 */
export async function forceHydrateBusinessCollections(
  bindings: CollectionBinding[] = ALL_COLLECTION_BINDINGS,
): Promise<HydrateCollectionReport[]> {
  resetHydrationSession(bindings.map((b) => b.collection))
  const prev = hydrationEnabled
  hydrationEnabled = true
  const reports: HydrateCollectionReport[] = []
  try {
    const { yieldToUi } = await import("@/lib/heavy-work")
    // Parallelism rendah agar UI tetap responsif saat katalog besar.
    const queue = [...bindings]
    const workers = Array.from({ length: Math.min(2, queue.length) }, async () => {
        for (let next = queue.shift(); next; next = queue.shift()) {
        const b = next
        if (limitsSyncToCashierData() && !isCashierLiveCollection(b.collection)) {
          reports.push({ collection: b.collection, outcome: "skipped", localRows: 0 })
          await yieldToUi()
          continue
        }
        const result = await hydrateBusinessCollectionDetailed(b.collection)
        const outcome = result.outcome
        const cached = readLocalCache<unknown>(b.storageKey, null)
        const rows = defaultToRows(b, cached)
        reports.push({ collection: b.collection, outcome, localRows: rows.length, reason: result.reason })
        sessionHydrate.set(
          b.collection,
          Promise.resolve(
            outcome === "written" ||
              (outcome === "skipped" && hasHydrationBase(b.collection)),
          ),
        )
        if (outcome === "failed") failures.set(b.collection, { at: Date.now(), reason: result.reason ?? "network" })
        else failures.delete(b.collection)
        await yieldToUi()
      }
    })
    await Promise.all(workers)
  } finally {
    hydrationEnabled = prev || hydrationEnabled
  }
  return reports
}

export function scheduleBindingSync(
  binding: CollectionBinding,
  cached: unknown,
  dirty?: { upsertIds?: string[]; deletedIds?: string[] },
): void {
  void scheduleCollectionSync(binding.collection, defaultToRows(binding, cached), {
    appendOnly: binding.appendOnly,
    dirty,
  })
}

/** Koleksi konfigurasi toko yang ditulis dari master (objek tunggal). */
export const MASTER_SETTINGS_COLLECTIONS = [
  "company_profile",
  "erp_modules",
  "tax_settings",
  "currency_settings",
  "loyalty_config",
  "pos_security_policy",
  "pos_payment_accounts",
  "theme_settings",
  "branding_settings",
] as const

/**
 * Master = sumber kebenaran: pengaturan yang tersimpan di PC master tetapi belum pernah
 * sampai ke Nest (diubah sebelum sinkron ada / Nest baru) didorong sekali agar klien lain
 * mewarisinya. Hanya koleksi yang kosong di Nest; yang sudah ada tidak ditimpa (tidak ada
 * unduh/unggah ulang massal).
 */
export async function pushMasterSettingsIfNestEmpty(): Promise<string[]> {
  if (isLanSlaveDevice()) return []
  const pushed: string[] = []
  const { seedStoreThemeFromDevice } = await import("@/lib/store-theme")
  seedStoreThemeFromDevice()
  for (const name of MASTER_SETTINGS_COLLECTIONS) {
    const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === name)
    if (!binding || !localCacheNonEmpty(binding.storageKey)) continue
    const total = await peekCollectionTotal(name)
    if (total !== 0) continue
    scheduleBindingSync(binding, readLocalCache<unknown>(binding.storageKey, null))
    pushed.push(name)
  }
  return pushed
}

export function bindingByStorageKey(key: string): CollectionBinding | undefined {
  return ALL_COLLECTION_BINDINGS.find((b) => b.storageKey === key)
}

/** Dual-write: setelah persist localStorage, sync snapshot ke Nest. */
export function syncStorageKeyToNest(
  storageKey: string,
  cached: unknown,
  dirty?: { upsertIds?: string[]; deletedIds?: string[] },
): void {
  const binding = bindingByStorageKey(storageKey)
  if (!binding) return
  // E14: slave kasir tidak push gl/keuangan/stok/dll (403 di master). Purchases saved on a cashier
  // PC are queued anyway and wait for a manager login (scheduleCollectionSync holds them).
  const heldPurchase = isLanSlaveDevice() && isPurchaseCollection(binding.collection)
  if (!mayPushCollectionToMaster(binding.collection) && !heldPurchase) return
  scheduleBindingSync(binding, cached, dirty)
}

async function overlayPendingLedgerRows<T extends { id?: unknown }>(collection: string, rows: T[]): Promise<T[]> {
  try {
    const { loadCollectionSyncLedger, ledgerOverlay } = await import("@/lib/collection-sync-ledger")
    const entry = loadCollectionSyncLedger()[collection]
    if (!entry || (!entry.rows && entry.deletedIds.length === 0)) return rows
    return ledgerOverlay(rows, entry)
  } catch {
    return rows
  }
}

/**
 * Slave: re-send rows on the durable ledger that this session is not already sending
 * (app was closed / reloaded before the master confirmed them). `force` = also restart
 * collections waiting for their automatic retry. Returns the collections queued.
 */
export async function resumePendingCollectionSyncs(opts: { force?: boolean } = {}): Promise<string[]> {
  // Master juga mengirim antrean ke Nest lokalnya: perubahan yang belum ter-ACK sebelum PC mati
  // harus dikirim ulang saat sinkron berikutnya (bukan hanya menunggu hidrasi).
  const { loadCollectionSyncLedger, ledgerHint } = await import("@/lib/collection-sync-ledger")
  const { isCollectionSyncQueued } = await import("@/lib/collection-bridge")
  const queued: string[] = []
  for (const [collection, entry] of Object.entries(loadCollectionSyncLedger())) {
    const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === collection)
    if (!binding) continue
    if (isCollectionSyncQueued(collection) && !opts.force) continue
    const rows = defaultToRows(binding, readLocalCache<unknown>(binding.storageKey, null))
    if (rows.length === 0) continue
    void scheduleCollectionSync(collection, rows, {
      appendOnly: binding.appendOnly,
      dirty: ledgerHint(entry) ?? undefined,
    })
    queued.push(collection)
    const { yieldToUi } = await import("@/lib/heavy-work")
    await yieldToUi()
  }
  return queued
}

/** Short labels (name / number / SKU) of local rows, for the "not yet at the master" list. */
export function describeLocalRows(collection: string, ids: readonly string[]): string[] {
  if (ids.length === 0) return []
  const labelOf = (row: Record<string, unknown> | undefined, id: string): string => {
    if (!row) return id.slice(0, 8)
    for (const key of ["name", "number", "refNumber", "title", "sku", "code"]) {
      const value = row[key]
      if (typeof value === "string" && value.trim()) return value.trim()
    }
    return id.slice(0, 8)
  }
  if (collection === "inventory") {
    const byId = new Map(loadInventoryRowsByIds<Record<string, unknown> & { id: string }>([...ids]).map((r) => [r.id, r]))
    return ids.map((id) => labelOf(byId.get(id), id))
  }
  const binding = ALL_COLLECTION_BINDINGS.find((b) => b.collection === collection)
  if (!binding) return ids.map((id) => id.slice(0, 8))
  const byId = new Map(defaultToRows(binding, readLocalCache<unknown>(binding.storageKey, null)).map((r) => [r.id, r]))
  return ids.map((id) => labelOf(byId.get(id), id))
}
