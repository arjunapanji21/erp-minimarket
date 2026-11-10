/**
 * Quick-add Item Master for PO / GRN (#65) — browser-backed facade over pure core.
 */
import { hasPermission } from "@/lib/access-control"
import { recordAudit } from "@/lib/audit-store"
import type { SessionUser } from "@/lib/auth"
import { ensureCategoryExists } from "@/lib/category-master-store"
import {
  createInventoryItem,
  loadInventory,
  persistInventory,
} from "@/lib/inventory-store"
import {
  INVENTORY_ITEM_MASTER_PERMISSION,
  persistQuickAddInventoryItem as persistQuickAddInventoryItemCore,
  type QuickAddFormInput,
  type QuickAddPersistDeps,
  type QuickAddResult,
} from "@/lib/inventory-quick-add-core"
import { persistValuationCostPatch } from "@/lib/valuation-store"

export {
  INVENTORY_ITEM_MASTER_PERMISSION,
  buildInventoryCodeOwnerMap,
  buildPoLineFromInventoryItem,
  buildQuickAddPrefill,
  collectItemCodeCandidates,
  findInventoryCodeConflict,
  generateUniqueSku,
  inventoryCodeConflictMessage,
  looksLikeProductCode,
  resolveQuickAddCodes,
  unauthorizedQuickAddMessage,
  validateInventoryCodesUnique,
  type InventoryCodeConflict,
  type InventoryCodeSurface,
  type InventoryCodeUniquenessInput,
  type QuickAddFormInput,
  type QuickAddPersistDeps,
  type QuickAddPrefill,
  type QuickAddResult,
} from "@/lib/inventory-quick-add-core"

export function canQuickAddInventoryItem(
  session?: SessionUser | null,
): boolean {
  return hasPermission(INVENTORY_ITEM_MASTER_PERMISSION, session ?? undefined)
}

function browserDeps(
  overrides: Partial<QuickAddPersistDeps> = {},
): QuickAddPersistDeps {
  return {
    loadItems: overrides.loadItems ?? loadInventory,
    persistItems: overrides.persistItems ?? persistInventory,
    persistValuation: overrides.persistValuation ?? persistValuationCostPatch,
    audit:
      overrides.audit ??
      ((payload) => {
        recordAudit(payload)
      }),
    ensureCategory: overrides.ensureCategory ?? ensureCategoryExists,
    createItem: overrides.createItem ?? createInventoryItem,
    hasCreatePermission:
      overrides.hasCreatePermission ?? (() => canQuickAddInventoryItem()),
  }
}

/**
 * Simpan item baru ke master SKU (qty 0), set HPP dari harga beli, audit create.
 * Tidak mengisi stok — stok bertambah lewat GRN posted.
 */
export function persistQuickAddInventoryItem(
  input: QuickAddFormInput,
  deps: Partial<QuickAddPersistDeps> = {},
): QuickAddResult {
  return persistQuickAddInventoryItemCore(input, browserDeps(deps))
}
