"use client"

import {
  formatAmountInput as formatMoneyInput,
  parseAmountInput as parseMoneyInput,
  type MoneyInputFormat,
} from "@/lib/money-input"
import * as React from "react"
import { AnimatePresence, motion } from "framer-motion"
import {
  CircleCheckIcon,
  InfoIcon,
  KeyboardIcon,
    MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  ScanBarcodeIcon,
  SearchIcon,
  ShoppingCartIcon,
  Trash2Icon,
  UserRoundIcon,
} from "lucide-react"
import { toast } from "sonner"
import { buildZReport, collectShiftSalesForZReport } from "@/lib/pos-z-report"
import { createWedgeBuffer, isTypingTarget } from "@/lib/pos-scanner-wedge"
import { cartWatchKey, diffCartAgainstCatalog, type CartWatchSnapshot } from "@/lib/pos-cart-watch"
import { setCashierPresence, setSaleSaving } from "@/lib/cashier-presence"
import {
  AmountInput,
  formatNominalDisplay,
  parseNominalInput,
} from "@/components/amount-input"
import {
  ensurePosDrawerAccount,
  legacyPaymentMethodFromAccount,
  listPosPaymentOptions,
  postPosCashInToLedger,
  postPosCashOutToLedger,
  postPosRefundToLedger,
  postPosSaleToLedger,
  resolvePosPaymentOption,
  type PosPaymentOption,
} from "@/lib/pos-finance-bridge"
import { POS_PAYMENT_ACCOUNTS_EVENT } from "@/lib/pos-payment-accounts"
import { BarcodeScannerDialog } from "@/components/barcode-scanner-dialog"
import { ShellMainContent } from "@/components/shell-main-content"
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@starter/ui/avatar"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Skeleton } from "@starter/ui/skeleton"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion"
import { useSessionUser } from "@/hooks/use-session-user"
import { motionTransition } from "@/lib/page-motion"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Switch } from "@starter/ui/switch"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { SearchableSelect } from "@/components/searchable-select"
import { filterSalesByReceiptQuery } from "@/lib/pos-sales-search"
import { DiscountKindToggle } from "@/components/goods-receipt/gr-discount-kind-toggle"
import {
  clampDiscountValue,
  discountAmountFor,
  parseDiscountInput,
  type DiscountInputMode,
} from "@/lib/discount-input"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@starter/ui/sheet"
import {
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  formatMoney as formatCurrency,
  getCurrencyOption,
  loadCurrencySettings,
  roundMoney as roundCurrency,
  tenderDenomsFor,
  type CurrencySettings,
} from "@/lib/currency-settings"
import {
  TAX_SETTINGS_EVENT,
  TAX_SETTINGS_KEY,
  computeTax,
  formatTaxLineLabel,
  loadTaxSettings,
  type TaxSettings,
} from "@/lib/tax-settings"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@starter/ui/tooltip"
import {
  adjustInventoryQuantity,
  categoryLabel,
  findInventoryByScanCode,
  findInventoryItemBySku,
  INVENTORY_CATEGORIES,
  type InventoryCategory,
  type InventoryUnitConversion,
  loadInventory,
  maxQtyInUnit,
  persistInventoryLocal,
  priceForUnit,
  sellableUnits,
  toBaseQuantity,
  type InventoryItem,
} from "@/lib/inventory-store"
import { useDeferredInventorySnapshot } from "@/lib/store-snapshots"
import { readsCatalogFromMaster, scanCatalogRemote, searchCatalogRemote } from "@/lib/inventory-remote"
import { unitLabel } from "@/lib/unit-master-store"
import { cn } from "@/lib/utils"
import { describeReviewReasons } from "@/lib/review-reasons"
import { useTx } from "@/lib/i18n"
import {
  bestAutomaticPromo,
  countMemberPromoUsageToday,
  evaluatePromo,
  findAvailableOffers,
  findPromoByCode,
  loadPromos,
  persistPromos,
  adjustPromoUsage,
  scopedPromoLines,
  PROMO_UPDATED_EVENT,
  PROMO_STORAGE_KEY,
  type Promo,
  type PromoEvaluation,
} from "@/lib/promo-store"
import {
  bestVoucherProgram,
  issueVoucher,
  loadVoucherPrograms,
} from "@/lib/voucher-store"
import {
  applySaleToMember,
  createMember,
  loadLoyaltyConfig,
  LOYALTY_UPDATED_EVENT,
  loadMembers,
  memberTier,
  persistMembers,
  pointsEarnedFor,
  pointsRedeemValue as calcPointsRedeemValue,
  reverseSaleFromMember,
  searchMembers,
  tierLabel,
  MEMBER_UPDATED_EVENT,
  MEMBER_STORAGE_KEY,
  type Member,
} from "@/lib/member-store"
import { getCurrentActor, recordAudit } from "@/lib/audit-store"
import { loadCompanyInfo } from "@/lib/company-info"
import { useVfdDisplay } from "@/hooks/use-vfd-display"
import { printJob } from "@/lib/print-service"
import { bindPosShortcuts, POS_SHORTCUTS } from "@/lib/pos-shortcuts"
import {
  flushPosOutbox,
  POS_OUTBOX_EVENT,
  posMasterEnabled,
  posOutboxDeadCount,
  posOutboxPendingCount,
  pushSaleStatusToMaster,
  pushSaleToMaster,
  pushShiftCloseToMaster,
  pushCashMovementToMaster,
  pushShiftOpenToMaster,
  verifyApprovalOnMaster,
  fetchPosSalesPage,
  pushSaleReturnToMaster,
  loadCachedCashLimits,
  refreshCashLimits,
  fetchOpenShiftIds,
  STORE_POLICY_EVENT,
  fetchMasterOpenShift,
  loadShiftConflict,
  POS_SHIFT_REMAP_EVENT,
  POS_SHIFT_RECONCILED_EVENT,
  shiftRecordFromMaster,
  commitPosAction,
  commitShiftClose,
  isShiftGoneOnMaster,
  ensureShiftOpenOnMaster,
  isShiftOpenAcked,
  posWritesDirect,
  preflightDirectWrite,
  registerShiftConflict,
  PosWriteError,
  type ShiftConflict,
} from "@/lib/pos-master-sync"
import {
  cashOutTransferBreakdown,
  drawerBreakdown,
  evaluateCashMovement,
  isSpuriousZeroCountAgainstOpening,
  refundIsCash,
  saleActionBlockedReason,
  transferToLabel,
  varianceNeedsApproval,
  type RefundMethod,
} from "@/lib/pos-cash-rules"
import { isFullyReturned, memberReturnEffect, planSaleReturn, remainingReturnable } from "@/lib/pos-returns"
import {
  buildCatalogIndex,
  countCatalogMatches,
  findByCode,
  searchCatalog,
} from "@/lib/pos-catalog-index"
import { flushCriticalStorage } from "@/lib/big-storage"
import {
  recordOutboxCloseException,
  shiftCloseBlockedByOutbox,
  type OutboxCloseException,
} from "@/lib/pos-ledger-audit"

/** Kartu produk per langkah (2f): 20k kartu sekaligus membuat POS beku ±10 dtk. */
const POS_GRID_STEP = 60
import { mergeById } from "@/lib/master-history"
import { LoadMoreFromMaster } from "@/components/load-more-from-master"
import { averageCostForUnit, belowAverageCostWarning } from "@/lib/price-cost-guard"
import { loadValuationStore, unitCostFor } from "@/lib/valuation-store"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { newCashMovementId, newReturnId, newSaleId, newShiftId } from "@/lib/client-id"
import {
  type PosApprovalMarker,
  allocateSaleNo,
  appendCashMovement,
  appendPosSale,
  getRegisterCode,
  loadCashMovements,
  loadPosSales,
  loadRecentPosSales,
  patchPosSale,
  POS_SALES_UI_WINDOW,
  type CashOutDestination,
  type PosCashMovement,
  type PosSaleRecord,
} from "@/lib/pos-sales-store"
import {
  appendShiftHistory,
  evaluatePosAction,
  expectedShiftCash,
  isOwnerRole,
  isPrivilegedRole,
  isShiftOwner,
  loadHeldBills,
  loadPosOperators,
  loadPosPolicy,
  persistOwnedShift,
  normalizePosUsername,
  resolveShiftAccess,
  saveActiveShift,
  saveHeldBills,
  verifyPosPin,
  POS_SECURITY_EVENT,
  POS_SHIFT_EVENT,
  POS_SHIFT_KEY,
  type ActionRequirement,
  type PosActionKind,
  type PosHeldBill,
  type PosSecurityPolicy,
  type PosShiftRecord,
} from "@/lib/pos-security-store"

const CART_KEY = "starter.pos-cart"

type ProductCategory = "all" | InventoryCategory

type Product = {
  id: string
  name: string
  category: Exclude<ProductCategory, "all">
  /** Harga per satuan dasar (alias UI). */
  price: number
  /** Alias Item Master — dipakai `priceForUnit` / helper inventori. */
  sellPrice: number
  sku: string
  /** Barcode Item Master (scanner keyboard-wedge). */
  barcode?: string
  /** Stok on-hand dalam satuan dasar (alias UI). */
  stock: number
  /** Alias Item Master `quantity` — helper stok/UoM. */
  quantity: number
  /** Satuan dasar. */
  unit: string
  conversions: InventoryUnitConversion[]
  /**
   * Optional product photo; falls back to letter avatar when empty.
   * At runtime this is overlaid from Item Masters (`imageUrl` / primary
   * picture in `starter.inventory`) — see `catalog` in PosPage — so Item
   * Masters is the single source of truth for product pictures.
   */
  image?: string
}

type CartLine = {
  productId: string
  /** Satuan jual baris ini (default = satuan dasar produk). */
  unit: string
  quantity: number
  /** Override harga satuan (hasil persetujuan diskon manual); kosong = harga katalog. */
  unitPrice?: number
  /** Bukti approval override harga (dikirim ke master untuk validasi). */
  priceOverride?: PosApprovalMarker
}

function cartLineKey(productId: string, unit: string): string {
  return `${productId}::${unit}`
}

function normalizeCartLines(raw: unknown): CartLine[] {
  if (!Array.isArray(raw)) return []
  const out: CartLine[] = []
  for (const row of raw) {
    if (!row || typeof row !== "object") continue
    const productId = String((row as CartLine).productId ?? "")
    if (!productId) continue
    const quantity = Math.max(0, Number((row as CartLine).quantity) || 0)
    if (quantity <= 0) continue
    const unit = String((row as CartLine).unit || "").trim() || "pcs"
    const unitPriceRaw = Number((row as CartLine).unitPrice)
    out.push({
      productId,
      unit,
      quantity,
      ...(Number.isFinite(unitPriceRaw) && unitPriceRaw > 0
        ? { unitPrice: unitPriceRaw }
        : {}),
    })
  }
  return out
}

const PRESET_CATEGORIES: { value: ProductCategory; label: string }[] = [
  { value: "all", label: "Semua" },
  ...INVENTORY_CATEGORIES.map((c) => ({
    value: c.value as ProductCategory,
    label: c.label,
  })),
]


function formatMoney(value: number, settings: CurrencySettings) {
  return formatCurrency(value, settings)
}

function roundMoney(value: number, settings: CurrencySettings) {
  return roundCurrency(value, settings)
}

function moneyInputFormat(settings: CurrencySettings): MoneyInputFormat {
  const option = getCurrencyOption(settings.code)
  return {
    locale: settings.locale || option.defaultLocale,
    fractionDigits: option.fractionDigits,
  }
}

/** Format nominal untuk kolom uang diterima (id-ID: 10000 → "10.000"). */
function formatAmountInput(value: number, settings: CurrencySettings) {
  return formatMoneyInput(value, moneyInputFormat(settings))
}

/** Parse kolom uang diterima sesuai locale — "10.000" (IDR) = 10000 (N02). */
function parseAmountInput(display: string, settings: CurrencySettings) {
  return parseMoneyInput(display, moneyInputFormat(settings))
}

/** Exact total plus nearest useful tender denominations at or above amount due. */
function nearestTenderAmounts(total: number, settings: CurrencySettings) {
  const amount = roundMoney(total, settings)
  const amounts = new Set<number>()
  amounts.add(amount)

  const option = getCurrencyOption(settings.code)
  if (option.fractionDigits > 0) {
    amounts.add(Math.ceil(amount))
  }

  for (const denom of tenderDenomsFor(settings)) {
    const next = Math.ceil(amount / denom) * denom
    if (next >= amount) amounts.add(roundMoney(next, settings))
  }

  const epsilon = option.fractionDigits === 0 ? 0.5 : 0.001
  return [...amounts]
    .filter((value) => value >= amount - epsilon)
    .sort((a, b) => a - b)
    .slice(0, 6)
}

function loadCart(): CartLine[] {
  try {
    const raw = localStorage.getItem(CART_KEY)
    if (!raw) return []
    return normalizeCartLines(JSON.parse(raw))
  } catch {
    return []
  }
}

function saveCart(lines: CartLine[]) {
  localStorage.setItem(CART_KEY, JSON.stringify(lines))
}

/** Debounce tulis keranjang agar scan cepat tidak memukul localStorage tiap item. */
const CART_SAVE_DEBOUNCE_MS = 160

type ApprovalSource = "master" | "offline-local" | "local" | "self" | "allow"

type PendingPosAction = {
  /** "cashOut" = kas keluar di atas ambang (E08) — selalu PIN yang diverifikasi master. */
  kind: PosActionKind | "cashOut"
  title: string
  targetId: string
  amount: number
  requirement: ActionRequirement
  /** Slave offline boleh memakai PIN supervisor lokal (master meninjau saat sync). */
  offlineAllowed?: boolean
  execute: (ctx: {
    reason: string
    approverUsername: string | null
    approvalSource: ApprovalSource
    approvalId?: string | null
  }) => void | Promise<void>
}

/** Alasan cepat per jenis aksi — jangan campur (mis. "Salah scan" untuk diskon). */
const REASON_OPTIONS_BY_KIND: Record<PosActionKind | "cashOut", readonly string[]> = {
  voidLine: [
    "Salah scan",
    "Pelanggan berubah pikiran",
    "Item rusak",
    "Salah kuantitas",
    "Lainnya",
  ],
  clearCart: [
    "Pelanggan batal belanja",
    "Salah keranjang / reset",
    "Ganti ke transaksi baru",
    "Tes kasir",
    "Lainnya",
  ],
  discardHeldBill: [
    "Nota tidak dilanjutkan",
    "Duplikat / salah simpan",
    "Pelanggan batal transaksi",
    "Ganti ke nota baru",
    "Lainnya",
  ],
  resumeOtherHeldBill: [
    "Ambil alih kasir lain",
    "Bantuan supervisor",
    "Kasir sebelumnya keluar",
    "Lainnya",
  ],
  manualDiscount: [
    "Promo toko / member",
    "Harga kompetitor",
    "Kompensasi pelanggan",
    "Kesalahan harga di label",
    "Lainnya",
  ],
  refundSale: [
    "Barang dikembalikan",
    "Salah transaksi",
    "Komplain pelanggan",
    "Kesalahan kasir",
    "Lainnya",
  ],
  cashOut: [
    "Setoran bank / drop",
    "Bayar operasional",
    "Tarik kas manajemen",
    "Lainnya",
  ],
}

const CLOSE_VARIANCE_REASONS = [
  "Selisih hitung uang",
  "Uang robek / ditolak",
  "Kas keluar belum dicatat",
  "Kesalahan kembalian",
  "Lainnya",
] as const

function reasonOptionsFor(
  kind: PosActionKind | "cashOut" | null | undefined,
): readonly string[] {
  if (!kind) return REASON_OPTIONS_BY_KIND.voidLine
  return REASON_OPTIONS_BY_KIND[kind] ?? REASON_OPTIONS_BY_KIND.voidLine
}

function formatShiftOpenedAt(iso: string) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return "—"
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date)
}

function productInitials(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => part[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?"
  )
}

function ProductAvatar({
  product,
  className,
  fallbackClassName,
}: {
  product: Pick<Product, "name" | "image">
  className?: string
  fallbackClassName?: string
}) {
  return (
    <Avatar className={cn("size-10 rounded-lg after:rounded-lg", className)}>
      {product.image ? (
        <AvatarImage
          src={product.image}
          alt={product.name}
          className="rounded-lg"
        />
      ) : null}
      <AvatarFallback
        className={cn(
          "rounded-lg bg-primary/15 text-xs font-medium text-primary",
          fallbackClassName,
        )}
      >
        {productInitials(product.name)}
      </AvatarFallback>
    </Avatar>
  )
}

function ProductMedia({ product }: { product: Pick<Product, "name" | "image"> }) {
  if (product.image) {
    return (
      <img
        src={product.image}
        alt={product.name}
        className="aspect-square w-full object-cover"
      />
    )
  }

  return (
    <div
      className="flex aspect-square w-full items-center justify-center bg-primary/15 text-2xl font-medium tracking-tight text-primary"
      aria-hidden
    >
      {productInitials(product.name)}
    </div>
  )
}

/** Scroll container dengan fade atas/bawah saat konten overflow. */
function FadeScrollArea({
  className,
  children,
  contentClassName,
}: {
  className?: string
  children: React.ReactNode
  contentClassName?: string
}) {
  const ref = React.useRef<HTMLDivElement>(null)
  const fadeTopRef = React.useRef(false)
  const fadeBottomRef = React.useRef(false)
  const [fadeTop, setFadeTop] = React.useState(false)
  const [fadeBottom, setFadeBottom] = React.useState(false)

  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    const syncFades = () => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => {
        const { scrollTop, scrollHeight, clientHeight } = el
        const max = scrollHeight - clientHeight
        const nextTop = scrollTop > 4
        const nextBottom = max > 4 && scrollTop < max - 4
        if (nextTop !== fadeTopRef.current) {
          fadeTopRef.current = nextTop
          setFadeTop(nextTop)
        }
        if (nextBottom !== fadeBottomRef.current) {
          fadeBottomRef.current = nextBottom
          setFadeBottom(nextBottom)
        }
      })
    }
    syncFades()
    el.addEventListener("scroll", syncFades, { passive: true })
    const ro = new ResizeObserver(syncFades)
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener("scroll", syncFades)
      ro.disconnect()
    }
  }, [])

  return (
    <div className={cn("relative min-h-0 flex-1", className)}>
      <div
        ref={ref}
        className={cn(
          "h-full overflow-x-hidden overflow-y-auto overscroll-contain",
          contentClassName,
        )}
      >
        {children}
      </div>
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 top-0 z-10 h-7 bg-gradient-to-b from-background to-transparent transition-opacity duration-150",
          fadeTop ? "opacity-100" : "opacity-0",
        )}
      />
      <div
        aria-hidden
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 z-10 h-10 bg-gradient-to-t from-background to-transparent transition-opacity duration-150",
          fadeBottom ? "opacity-100" : "opacity-0",
        )}
      />
    </div>
  )
}

/** Input modal awal — state lokal agar ketikan tidak me-render ulang seluruh POS. */
function OpeningCashInput({
  id,
  valueRef,
  defaultValue,
  currencySettings,
}: {
  id: string
  valueRef: React.MutableRefObject<string>
  defaultValue: string
  currencySettings: CurrencySettings
}) {
  const [value, setValue] = React.useState(() => {
    const n = Number(defaultValue)
    return Number.isFinite(n) && defaultValue.trim() !== ""
      ? formatNominalDisplay(n, currencySettings)
      : ""
  })
  valueRef.current = value
  return (
    <AmountInput
      id={id}
      currencySettings={currencySettings}
      value={value}
      onValueChange={setValue}
      placeholder="0"
    />
  )
}

type CatalogNavKey =
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowLeft"
  | "ArrowRight"
  | "Escape"

/** Kotak cari katalog — state lokal + commit deferred ke parent (ketikan tetap mulus). */
function PosCatalogSearch({
  inputRef,
  placeholder,
  onQueryChange,
  onEnter,
  onNavigate,
  gridNavActive = false,
}: {
  inputRef: React.RefObject<HTMLInputElement | null>
  placeholder: string
  onQueryChange: (query: string) => void
  onEnter: (query: string) => void
  onNavigate?: (key: CatalogNavKey) => void
  /** true bila ada item ter-highlight — ArrowLeft/Right pindah kartu, bukan caret. */
  gridNavActive?: boolean
}) {
  const [local, setLocal] = React.useState("")
  const deferred = React.useDeferredValue(local)
  React.useEffect(() => {
    onQueryChange(deferred)
  }, [deferred, onQueryChange])
  return (
    <div className="relative min-w-0 flex-1 basis-40">
      <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        ref={inputRef}
        value={local}
        onChange={(event) => setLocal(event.target.value)}
        onKeyDown={(event) => {
          const key = event.key
          if (!onNavigate) {
            if (key === "Enter") {
              event.preventDefault()
              onEnter(local)
            }
            return
          }
          if (key === "ArrowUp" || key === "ArrowDown" || key === "Escape") {
            event.preventDefault()
            onNavigate(key)
            return
          }
          if (
            (key === "ArrowLeft" || key === "ArrowRight") &&
            gridNavActive
          ) {
            event.preventDefault()
            onNavigate(key)
            return
          }
          if (key !== "Enter") return
          event.preventDefault()
          onEnter(local)
        }}
        placeholder={placeholder}
        className="ps-8"
        aria-controls="pos-product-grid"
        aria-autocomplete="list"
      />
    </div>
  )
}

/** Dialog pilih satuan — panah ↑/↓ + Enter, Esc batal. */
function PosUnitPickDialog({
  product,
  currencySettings,
  reservedBase,
  onPick,
  onClose,
}: {
  product: Product | null
  currencySettings: CurrencySettings
  reservedBase: number
  onPick: (productId: string, unit: string) => void
  onClose: () => void
}) {
  const tx = useTx()
  const units = React.useMemo(
    () => (product ? sellableUnits(product) : []),
    [product],
  )
  const enabledIndexes = React.useMemo(() => {
    if (!product) return [] as number[]
    return units
      .map((unit, i) => (priceForUnit(product, unit) > 0 ? i : -1))
      .filter((i) => i >= 0)
  }, [product, units])
  const [active, setActive] = React.useState(0)
  const listRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!product) return
    setActive(enabledIndexes[0] ?? 0)
    const timer = window.setTimeout(() => listRef.current?.focus(), 0)
    return () => window.clearTimeout(timer)
  }, [product, enabledIndexes])

  function move(delta: number) {
    if (enabledIndexes.length === 0) return
    const pos = enabledIndexes.indexOf(active)
    const from = pos >= 0 ? pos : 0
    const next =
      enabledIndexes[(from + delta + enabledIndexes.length) % enabledIndexes.length]!
    setActive(next)
  }

  function confirmActive() {
    if (!product) return
    const unit = units[active]
    if (!unit) return
    if (priceForUnit(product, unit) <= 0) return
    onPick(product.id, unit)
  }

  return (
    <Dialog
      open={product !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{tx("Choose unit", "Pilih satuan")}</DialogTitle>
          <DialogDescription>
            {product
              ? tx(
                  `${product.name} · stock ${product.stock} ${product.unit}`,
                  `${product.name} · stok ${product.stock} ${product.unit}`,
                )
              : null}
          </DialogDescription>
        </DialogHeader>
        <div
          ref={listRef}
          role="listbox"
          tabIndex={0}
          aria-label={tx("Units", "Satuan")}
          aria-activedescendant={
            product && units[active] ? `pos-unit-${units[active]}` : undefined
          }
          className="grid gap-2 outline-none"
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault()
              event.stopPropagation()
              move(1)
              return
            }
            if (event.key === "ArrowUp") {
              event.preventDefault()
              event.stopPropagation()
              move(-1)
              return
            }
            if (event.key === "Enter") {
              event.preventDefault()
              event.stopPropagation()
              confirmActive()
            }
          }}
        >
          {product
            ? units.map((unit, index) => {
                const price = priceForUnit(product, unit)
                const onHand = maxQtyInUnit(product, unit, reservedBase)
                const disabled = price <= 0
                const selected = index === active && !disabled
                return (
                  <Button
                    key={unit}
                    id={`pos-unit-${unit}`}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={selected}
                    variant="outline"
                    className={
                      selected
                        ? "h-auto justify-between border-primary px-3 py-2 ring-2 ring-primary/40"
                        : "h-auto justify-between px-3 py-2"
                    }
                    disabled={disabled}
                    onMouseEnter={() => {
                      if (!disabled) setActive(index)
                    }}
                    onClick={() => {
                      if (disabled) return
                      onPick(product.id, unit)
                    }}
                  >
                    <span className="font-medium">{unitLabel(unit)}</span>
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {formatMoney(price, currencySettings)} · stok {onHand}
                    </span>
                  </Button>
                )
              })
            : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {tx("Cancel", "Batal")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type PosProductGridProps = {
  products: Product[]
  currencySettings: CurrencySettings
  onAdd: (productId: string) => void
  shownCount: number
  totalCount: number
  onShowMore: () => void
  activeIndex: number
  onColumnsChange?: (cols: number) => void
  /** Cold-load katalog (deferred inventory) — jangan tampilkan "tidak ditemukan". */
  catalogLoading?: boolean
}

const PosProductGrid = React.memo(function PosProductGrid({
  products,
  currencySettings,
  onAdd,
  shownCount,
  totalCount,
  onShowMore,
  activeIndex,
  onColumnsChange,
  catalogLoading = false,
}: PosProductGridProps) {
  const gridRef = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    const el = gridRef.current
    if (!el || !onColumnsChange) return
    const measure = () => {
      const kids = [...el.children] as HTMLElement[]
      if (kids.length === 0) {
        onColumnsChange(1)
        return
      }
      const top = kids[0]!.offsetTop
      let n = 0
      for (const child of kids) {
        if (child.offsetTop !== top) break
        n += 1
      }
      onColumnsChange(Math.max(1, n))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [onColumnsChange, products.length])

  React.useEffect(() => {
    if (activeIndex < 0) return
    const node = gridRef.current?.querySelector(
      `[data-pos-card-index="${activeIndex}"]`,
    )
    node?.scrollIntoView({ block: "nearest", inline: "nearest" })
  }, [activeIndex])

  if (products.length === 0) {
    if (catalogLoading) {
      // Same grid template as the product cards so nothing shifts when the catalog lands.
      return (
        <div
          className="grid gap-3"
          style={{ gridTemplateColumns: "repeat(auto-fill, minmax(10rem, 1fr))" }}
          role="status"
          aria-label="Memuat katalog"
          data-testid="pos-catalog-skeleton"
        >
          {Array.from({ length: 8 }, (_, i) => (
            <div key={i} className="flex flex-col gap-2 rounded-xl border p-3">
              <Skeleton className="aspect-square w-full rounded-lg" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-5 w-20" />
            </div>
          ))}
        </div>
      )
    }
    return (
      <Card>
        <CardHeader>
          <CardTitle>Produk tidak ditemukan</CardTitle>
          <CardDescription>
            Coba kata kunci atau filter kategori lain.
          </CardDescription>
        </CardHeader>
      </Card>
    )
  }
  return (
    <>
      <div
        ref={gridRef}
        id="pos-product-grid"
        role="listbox"
        aria-label="Hasil pencarian produk"
        className="grid gap-3"
        style={{
          gridTemplateColumns: "repeat(auto-fill, minmax(10rem, 1fr))",
        }}
      >
        {products.map((product, index) => {
          const active = index === activeIndex
          return (
          <Card
            key={product.id}
            role="option"
            aria-selected={active}
            data-testid="pos-product-card"
            data-pos-card-index={index}
            size="sm"
            className={cn(
              "cursor-pointer gap-0 overflow-hidden bg-card pt-0 transition-colors hover:bg-muted/40",
              active &&
                "ring-2 ring-primary ring-offset-2 ring-offset-background",
            )}
            onClick={() => onAdd(product.id)}
          >
            <ProductMedia product={product} />
            <CardHeader className="gap-1.5 pt-3">
              <CardTitle className="line-clamp-2 text-sm leading-snug">
                {product.name}
              </CardTitle>
              <CardDescription className="font-mono text-xs">
                {product.sku}
                {product.conversions.length > 0
                  ? ` · ${unitLabel(product.unit)}+`
                  : ` · ${unitLabel(product.unit)}`}
              </CardDescription>
            </CardHeader>
            <CardFooter className="flex items-center justify-between border-t-0 bg-transparent py-2.5">
              <span className="text-sm font-semibold tabular-nums">
                {formatMoney(product.price, currencySettings)}
                <span className="text-muted-foreground text-[10px] font-normal">
                  /{unitLabel(product.unit)}
                </span>
              </span>
              <span className="text-[11px] text-muted-foreground">
                {product.stock} {unitLabel(product.unit)}
              </span>
            </CardFooter>
          </Card>
          )
        })}
      </div>
      {totalCount > shownCount ? (
        <div
          className="flex items-center justify-center gap-3 py-3 text-xs text-muted-foreground"
          data-testid="pos-grid-more"
        >
          <span>
            Menampilkan {shownCount.toLocaleString("id-ID")} dari{" "}
            {totalCount.toLocaleString("id-ID")} produk — ketik nama/SKU atau
            scan barcode untuk mempersempit
          </span>
          <Button type="button" size="sm" variant="outline" onClick={onShowMore}>
            Tampilkan lebih banyak
          </Button>
        </div>
      ) : null}
    </>
  )
})

/** Defensive read of a future/legacy `barcode` field (no such field exists yet). */
function optionalBarcode(value: unknown): string | undefined {
  if (!value || typeof value !== "object") return undefined
  const barcode = (value as { barcode?: unknown }).barcode
  return typeof barcode === "string" && barcode.trim()
    ? barcode.trim()
    : undefined
}

function scanNameTokens(value: string): string[] {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length > 2)
}

/** Map an Item Master onto a POS product: SKU → name → shared name tokens. */
function mapInventoryItemToProduct(
  item: InventoryItem,
  catalog: Product[],
): Product | undefined {
  const bySku = catalog.find(
    (product) =>
      product.sku.toUpperCase() === item.sku.trim().toUpperCase(),
  )
  if (bySku) return bySku

  const needle = item.name.trim().toLowerCase()
  const byName = catalog.find((product) => {
    const name = product.name.toLowerCase()
    return name === needle || name.includes(needle) || needle.includes(name)
  })
  if (byName) return byName

  const needleTokens = new Set(scanNameTokens(item.name))
  let best: { product: Product; score: number } | undefined
  for (const product of catalog) {
    const score = scanNameTokens(product.name).filter((token) =>
      needleTokens.has(token),
    ).length
    if (score > 0 && (!best || score > best.score)) {
      best = { product, score }
    }
  }
  return best?.product
}

/**
 * Resolve a scanned / typed code to a POS product.
 * Order: exact POS SKU → inventory (Item Master) SKU linked to a POS
 * product → `barcode` field if one ever exists → normalized product /
 * inventory name (for manual entry).
 */
function findProductByScannedCode(
  rawCode: string,
  catalog: Product[],
  inventoryItems: InventoryItem[],
): Product | undefined {
  const code = rawCode.trim()
  if (!code) return undefined
  const upper = code.toUpperCase()

  const bySku = catalog.find((product) => product.sku.toUpperCase() === upper)
  if (bySku) return bySku

  const inventoryBySku = findInventoryItemBySku(inventoryItems, code)
  if (inventoryBySku) {
    const linked = mapInventoryItemToProduct(inventoryBySku, catalog)
    if (linked) return linked
  }

  const byBarcode = catalog.find(
    (product) => optionalBarcode(product)?.toUpperCase() === upper,
  )
  if (byBarcode) return byBarcode
  const inventoryByBarcode = inventoryItems.find(
    (item) => optionalBarcode(item)?.toUpperCase() === upper,
  )
  if (inventoryByBarcode) {
    const linked = mapInventoryItemToProduct(inventoryByBarcode, catalog)
    if (linked) return linked
  }

  const needle = code.toLowerCase()
  const byName = catalog.find((product) => {
    const name = product.name.toLowerCase()
    return name === needle || name.includes(needle) || needle.includes(name)
  })
  if (byName) return byName
  const inventoryByName = inventoryItems.find((item) => {
    const name = item.name.toLowerCase()
    return name === needle || name.includes(needle) || needle.includes(name)
  })
  if (inventoryByName) {
    return mapInventoryItemToProduct(inventoryByName, catalog)
  }
  return undefined
}

/** Short confirmation beep via WebAudio; silently no-ops when unavailable. */
function playScanBeep() {
  try {
    const AudioCtor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!AudioCtor) return
    const ctx = new AudioCtor()
    const oscillator = ctx.createOscillator()
    const gain = ctx.createGain()
    oscillator.type = "sine"
    oscillator.frequency.value = 880
    gain.gain.value = 0.08
    oscillator.connect(gain)
    gain.connect(ctx.destination)
    oscillator.start()
    oscillator.stop(ctx.currentTime + 0.09)
    oscillator.onended = () => void ctx.close().catch(() => undefined)
  } catch {
    // Audio is best-effort feedback only.
  }
}

export function PosPage() {
  const tx = useTx()
  const sessionUser = useSessionUser()
  const actor = React.useMemo(
    () => getCurrentActor(),
    [sessionUser.email, sessionUser.name, sessionUser.role],
  )
  const operators = React.useMemo(() => loadPosOperators(), [])
  const [policy, setPolicy] = React.useState<PosSecurityPolicy>(() => loadPosPolicy())
  const [query, setQuery] = React.useState("")
  const [searchEpoch, setSearchEpoch] = React.useState(0)
  const [highlightIndex, setHighlightIndex] = React.useState(-1)
  const gridColsRef = React.useRef(1)
  const [category, setCategory] = React.useState<ProductCategory>("all")
  const [cart, setCart] = React.useState<CartLine[]>(() => loadCart())
  const cartRef = React.useRef(cart)
  cartRef.current = cart
  const [shift, setShift] = React.useState<PosShiftRecord | null>(() =>
    resolveShiftAccess(getCurrentActor().username).owned,
  )
  const [foreignShift, setForeignShift] = React.useState<PosShiftRecord | null>(() =>
    resolveShiftAccess(getCurrentActor().username).foreign,
  )
  // Register masih dipegang shift kasir lain → transaksi diblokir. Diturunkan dari data, bukan state.
  const blockedByForeignShift = Boolean(foreignShift) && !shift
  const [openCashier, setOpenCashier] = React.useState(() => {
    const self = loadPosOperators().find((o) => o.username === getCurrentActor().username)
    return self?.username ?? loadPosOperators()[0]?.username ?? ""
  })
  const openingCashRef = React.useRef(String(loadPosPolicy().defaultOpeningCash || ""))
  const [takeoverPin, setTakeoverPin] = React.useState("")
  const [heldBills, setHeldBills] = React.useState<PosHeldBill[]>(() => loadHeldBills())
  const [heldOpen, setHeldOpen] = React.useState(false)
  const [pendingAction, setPendingAction] = React.useState<PendingPosAction | null>(null)
  const [cashLimits, setCashLimits] = React.useState(() => loadCachedCashLimits())
  const [returnRefundMethod, setReturnRefundMethod] = React.useState<RefundMethod>("original")
  /** Tukar barang: retur yang nilainya menjadi potongan nota pengganti berikutnya. */
  const [pendingExchange, setPendingExchange] = React.useState<{ returnId: string; saleNo: string; amount: number } | null>(null)
  React.useEffect(() => {
    let alive = true
    void refreshCashLimits().then((limits) => {
      if (alive) setCashLimits(limits)
    })
    // Kebijakan & Keamanan Toko (r8): ikuti perubahan dari Pengaturan/sinkron master.
    const onPolicy = () => setCashLimits(loadCachedCashLimits())
    window.addEventListener(STORE_POLICY_EVENT, onPolicy)
    const timer = window.setInterval(() => {
      void refreshCashLimits().then((limits) => {
        if (alive) setCashLimits(limits)
      })
    }, 60_000)
    return () => {
      alive = false
      window.removeEventListener(STORE_POLICY_EVENT, onPolicy)
      window.clearInterval(timer)
    }
  }, [])
  const [actionReason, setActionReason] = React.useState<string>(
    reasonOptionsFor("voidLine")[0] ?? "Lainnya",
  )
  const [approverUsername, setApproverUsername] = React.useState("")
  const [approverPin, setApproverPin] = React.useState("")
  const [pinAttempts, setPinAttempts] = React.useState(0)
  const [closeOpen, setCloseOpen] = React.useState(false)
  const [countedCashInput, setCountedCashInput] = React.useState("")
  const [closeApprover, setCloseApprover] = React.useState("")
  const [closePin, setClosePin] = React.useState("")
  const [closeReason, setCloseReason] = React.useState<string>(
    CLOSE_VARIANCE_REASONS[0],
  )
  const [sales, setSales] = React.useState<PosSaleRecord[]>(() => loadRecentPosSales())
  const [movements, setMovements] = React.useState<PosCashMovement[]>(() => loadCashMovements())
  const [historyOpen, setHistoryOpen] = React.useState(false)
  // Riwayat nota: 20 per tampilan dari ledger lokal (500 terbaru), lalu halaman lama dari master (B31).
  const [historyShown, setHistoryShown] = React.useState(20)
  const [olderSales, setOlderSales] = React.useState<PosSaleRecord[]>([])
  const [salesTotal, setSalesTotal] = React.useState<number | null>(null)
  const [historyLoading, setHistoryLoading] = React.useState(false)
  const [historyError, setHistoryError] = React.useState<string | null>(null)
  // Retur per baris (B24)
  const [returnTarget, setReturnTarget] = React.useState<PosSaleRecord | null>(null)
  const [returnQty, setReturnQty] = React.useState<Record<number, string>>({})
  const [returnReason, setReturnReason] = React.useState("")
  const historySales = React.useMemo(() => mergeById(sales, olderSales), [sales, olderSales])
  const [historyQuery, setHistoryQuery] = React.useState("")
  const filteredHistorySales = React.useMemo(
    () => filterSalesByReceiptQuery(historySales, historyQuery),
    [historySales, historyQuery],
  )
  // Nota lama di luar ledger lokal: cari ke master (q) setelah jeda ketik, gabungkan ke daftar.
  React.useEffect(() => {
    const q = historyQuery.trim()
    if (!historyOpen) {
      if (historyQuery) setHistoryQuery("")
      return
    }
    if (q.length < 2) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void fetchPosSalesPage({ limit: 50, offset: 0, q }).then((page) => {
        if (cancelled || !page) return
        setOlderSales((prev) => mergeById(prev, page.rows))
      })
    }, 350)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [historyOpen, historyQuery])
  const loadMoreHistory = React.useCallback(async () => {
    if (historyShown < historySales.length) {
      setHistoryShown((n) => n + 20)
      return
    }
    setHistoryLoading(true)
    setHistoryError(null)
    const page = await fetchPosSalesPage({ limit: 50, offset: historySales.length })
    setHistoryLoading(false)
    if (!page) {
      setHistoryError("master tidak terjangkau")
      return
    }
    setSalesTotal(page.total)
    setOlderSales((prev) => mergeById(prev, page.rows))
    setHistoryShown((n) => n + 20)
  }, [historyShown, historySales.length])
  const [printReceipt, setPrintReceipt] = React.useState(true)
  const [printShiftReport, setPrintShiftReport] = React.useState(true)
  const [cashMoveKind, setCashMoveKind] = React.useState<"cash-in" | "cash-out" | null>(null)
  const [cashMoveAmount, setCashMoveAmount] = React.useState("")
  const [cashMoveReason, setCashMoveReason] = React.useState("")
  /** Kas keluar: "expense" = pengeluaran tunai (beban); "transfer" = setor ke rekening bank pemilik. */
  const [cashMoveMode, setCashMoveMode] = React.useState<"expense" | "transfer">("expense")
  const [cashMoveAccountId, setCashMoveAccountId] = React.useState("")
  // Dialog kas keluar: mulai dari "Pengeluaran tunai"; daftar rekening setoran disegarkan saat dibuka.
  React.useEffect(() => {
    setCashMoveMode("expense")
    setCashMoveAccountId("")
    if (cashMoveKind !== "cash-out") return
    let alive = true
    void refreshCashLimits().then((limits) => {
      if (alive) setCashLimits(limits)
    })
    return () => {
      alive = false
    }
  }, [cashMoveKind])
  const [promos, setPromos] = React.useState<Promo[]>(() => loadPromos())
  const [members, setMembers] = React.useState<Member[]>(() => loadMembers())
  const [selectedMemberId, setSelectedMemberId] = React.useState<string | null>(null)
  const [memberQuery, setMemberQuery] = React.useState("")
  const [promoCodeInput, setPromoCodeInput] = React.useState("")
  const [appliedPromoId, setAppliedPromoId] = React.useState<string | null>(null)
  const [promoMessage, setPromoMessage] = React.useState<{ ok: boolean; text: string } | null>(null)
  const [redeemPointsInput, setRedeemPointsInput] = React.useState("")
  // r8: loyalti default "belum diatur" → tanpa poin diperoleh/ditukar sampai owner mengatur.
  const [loyaltyConfig, setLoyaltyConfig] = React.useState(() => loadLoyaltyConfig())
  React.useEffect(() => {
    const onChange = () => setLoyaltyConfig(loadLoyaltyConfig())
    window.addEventListener(LOYALTY_UPDATED_EVENT, onChange)
    window.addEventListener("storage", onChange)
    return () => {
      window.removeEventListener(LOYALTY_UPDATED_EVENT, onChange)
      window.removeEventListener("storage", onChange)
    }
  }, [])
  const [quickMemberOpen, setQuickMemberOpen] = React.useState(false)
  const [quickMemberName, setQuickMemberName] = React.useState("")
  const [quickMemberPhone, setQuickMemberPhone] = React.useState("")
  const [discountInput, setDiscountInput] = React.useState("")
  /** Mode input diskon manual: nominal (Rp) default, atau persen (%) dari subtotal. */
  const [discountMode, setDiscountMode] = React.useState<DiscountInputMode>("fixed")
  const [approvedDiscountValue, setApprovedDiscountValue] = React.useState(0)
  const [approvedDiscountMode, setApprovedDiscountMode] = React.useState<DiscountInputMode>("fixed")
  /** Bukti approval diskon manual untuk validasi master (B15). */
  const [discountApproval, setDiscountApproval] = React.useState<PosApprovalMarker | null>(null)
  const [overrideLine, setOverrideLine] = React.useState<{
    productId: string
    unit: string
    name: string
    value: string
  } | null>(null)
  /** Produk dengan multi-satuan: dialog pilih satuan sebelum masuk cart. */
  const [unitPickProduct, setUnitPickProduct] = React.useState<Product | null>(null)
  const [outboxPending, setOutboxPending] = React.useState(() => posOutboxPendingCount())
  const [outboxDead, setOutboxDead] = React.useState(() => posOutboxDeadCount())
  const [outboxApprover, setOutboxApprover] = React.useState("")
  const [outboxPin, setOutboxPin] = React.useState("")
  const [outboxReason, setOutboxReason] = React.useState("")
  const [shiftConflict, setShiftConflict] = React.useState<ShiftConflict | null>(() => loadShiftConflict())
  const [taxSettings, setTaxSettings] = React.useState<TaxSettings>(() =>
    loadTaxSettings(),
  )
  const [currencySettings, setCurrencySettings] =
    React.useState<CurrencySettings>(() => loadCurrencySettings())
  const [cartOpen, setCartOpen] = React.useState(false)
  const [scannerOpen, setScannerOpen] = React.useState(false)
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = React.useState(false)
  const [checkoutOpen, setCheckoutOpen] = React.useState(false)
  const [paymentSuccess, setPaymentSuccess] = React.useState<{
    saleNo: string
    total: number
    change: number
    tendered: number
    paymentLabel: string
    isCash: boolean
    sale: PosSaleRecord
  } | null>(null)
  const [paymentOptions, setPaymentOptions] = React.useState<PosPaymentOption[]>(
    () => listPosPaymentOptions(),
  )
  const [paymentAccountId, setPaymentAccountId] = React.useState(
    () => listPosPaymentOptions()[0]?.accountId ?? "",
  )
  const [tendered, setTendered] = React.useState("")
  const [paymentReference, setPaymentReference] = React.useState("")
  const [cartButtonInView, setCartButtonInView] = React.useState(true)
  // B04: jangan pakai setState sebagai callback ref — Radix Slot (SheetTrigger asChild)
  // membuat composed ref baru tiap render → ref(null)/ref(el) → setState → render → loop
  // ("Maximum update depth exceeded" saat Buka Shift). Simpan node di ref biasa.
  const cartButtonNodeRef = React.useRef<HTMLButtonElement | null>(null)
  const cartButtonObserverRef = React.useRef<IntersectionObserver | null>(null)
  const cartButtonRef = React.useCallback((node: HTMLButtonElement | null) => {
    if (!node || node === cartButtonNodeRef.current) return
    cartButtonNodeRef.current = node
    cartButtonObserverRef.current?.disconnect()
    if (typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      ([entry]) => {
        setCartButtonInView(entry.isIntersecting)
      },
      { threshold: 0 },
    )
    observer.observe(node)
    cartButtonObserverRef.current = observer
  }, [])
  // Item Master = SoT gambar/harga/stok; deferred agar first paint tidak freeze (issue #46).
  const { items: inventoryItems, ready: inventoryReady } =
    useDeferredInventorySnapshot()
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const reducedMotion = usePrefersReducedMotion()

  // Debounce persist keranjang; flush saat unmount / sebelum unload.
  React.useEffect(() => {
    const timer = window.setTimeout(() => saveCart(cart), CART_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [cart])
  React.useEffect(() => {
    const flush = () => saveCart(cartRef.current)
    window.addEventListener("pagehide", flush)
    return () => {
      window.removeEventListener("pagehide", flush)
      flush()
    }
  }, [])

  const refreshShiftAccess = React.useEffectEvent(() => {
    const { owned, foreign } = resolveShiftAccess(actor.username)
    setShift((prev) => {
      if (prev?.id === owned?.id && prev?.openedAt === owned?.openedAt) return prev
      return owned
    })
    setForeignShift((prev) => {
      if (prev?.id === foreign?.id) return prev
      return foreign
    })
    setOpenCashier(actor.username)
  })

  // B04: fungsi dari useEffectEvent tidak stabil — jangan jadikan dependency effect,
  // kalau tidak effect ini jalan tiap render dan membaca storage sebelum shift baru
  // dipersist (shift ↔ null bolak-balik → "Maximum update depth exceeded").
  React.useEffect(() => {
    refreshShiftAccess()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor.username])

  React.useEffect(() => {
    persistOwnedShift(shift, actor.username)
  }, [shift, actor.username])

  React.useEffect(() => {
    const refresh = () => setPolicy(loadPosPolicy())
    window.addEventListener(POS_SECURITY_EVENT, refresh)
    return () => window.removeEventListener(POS_SECURITY_EVENT, refresh)
  }, [])

  React.useEffect(() => {
    const refresh = () => {
      setOutboxPending(posOutboxPendingCount())
      setOutboxDead(posOutboxDeadCount())
      setShiftConflict(loadShiftConflict())
    }
    // Shift lokal yatim dipetakan ke shift master yang masih terbuka (storage direset).
    const onRemap = () => {
      setMovements(loadCashMovements())
      refresh()
    }
    // Shift closed on the master was reconciled automatically (the master's answer is the ack).
    const onReconciled = (event: Event) => {
      const detail = (event as CustomEvent<{ shiftId: string; status: string; rule: string }>).detail
      setMovements(loadCashMovements())
      refresh()
      if (!detail) return
      if (detail.status === "needs-review") {
        toast.warning(`Shift ${detail.shiftId} berbeda dengan master. Data tidak diubah; supervisor meninjau laporan rekonsiliasi.`)
      } else if (detail.status === "resolved") {
        toast.message(`Shift ${detail.shiftId} sama dengan master — ditandai tertutup dan terkirim.`)
      }
    }
    window.addEventListener(POS_OUTBOX_EVENT, refresh)
    window.addEventListener(POS_SHIFT_REMAP_EVENT, onRemap)
    window.addEventListener(POS_SHIFT_RECONCILED_EVENT, onReconciled)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(POS_OUTBOX_EVENT, refresh)
      window.removeEventListener(POS_SHIFT_REMAP_EVENT, onRemap)
      window.removeEventListener(POS_SHIFT_RECONCILED_EVENT, onReconciled)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  React.useEffect(() => {
    const onShiftChanged = () => refreshShiftAccess()
    const onStorage = (event: StorageEvent) => {
      if (event.key === POS_SHIFT_KEY || event.key === null) refreshShiftAccess()
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshShiftAccess()
    }
    window.addEventListener(POS_SHIFT_EVENT, onShiftChanged)
    window.addEventListener("storage", onStorage)
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", onShiftChanged)
    return () => {
      window.removeEventListener(POS_SHIFT_EVENT, onShiftChanged)
      window.removeEventListener("storage", onStorage)
      document.removeEventListener("visibilitychange", onVisible)
      window.removeEventListener("focus", onShiftChanged)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  React.useEffect(() => {
    setCashierPresence({
      onPos: true,
      midSale: cart.length > 0 || checkoutOpen,
    })
    return () => setCashierPresence({ onPos: false, midSale: false })
  }, [cart.length, checkoutOpen])

  React.useEffect(() => {
    void flushPosOutbox()
    // Multi-kasir: tarik harga/stok/promo terbaru dari master (inkremental,
    // hanya baris yang berubah) agar konsisten antar perangkat.
    void (async () => {
      try {
        const { refreshLiveCollections } = await import("@/lib/live-refresh")
        await refreshLiveCollections()
      } catch {
        /* best-effort */
      }
    })()
  }, [])

  // E18: setelah bayar / dialog ditutup, fokus kembali ke kolom cari agar scan berikutnya langsung masuk.
  const anyPosDialogOpen =
    checkoutOpen ||
    paymentSuccess !== null ||
    heldOpen ||
    scannerOpen ||
    unitPickProduct !== null

  /** Kembalikan fokusur ke kotak cari (setelah klik kartu / scan / Enter) — defer agar menang dari fokus tombol. */
  const refocusCatalogSearch = React.useCallback(() => {
    const run = () => {
      if (blockedByForeignShift) return
      if (checkoutOpen || paymentSuccess || heldOpen || scannerOpen) return
      const el = searchInputRef.current
      if (!el) return
      el.focus({ preventScroll: true })
    }
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(run)
    })
  }, [blockedByForeignShift, checkoutOpen, paymentSuccess, heldOpen, scannerOpen])

  React.useEffect(() => {
    if (anyPosDialogOpen || blockedByForeignShift) return
    const timer = window.setTimeout(() => {
      if (!isTypingTarget(document.activeElement)) searchInputRef.current?.focus()
    }, 150)
    return () => window.clearTimeout(timer)
  }, [anyPosDialogOpen, blockedByForeignShift])

  // Setelah kotak cari di-remount (searchEpoch), fokusur harus ikut pindah ke input baru.
  React.useEffect(() => {
    if (searchEpoch === 0 || blockedByForeignShift || anyPosDialogOpen) return
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus({ preventScroll: true })
    }, 0)
    return () => window.clearTimeout(timer)
  }, [searchEpoch, blockedByForeignShift, anyPosDialogOpen])

  // E18: scanner keyboard-wedge ditangkap global (fokus di luar kolom cari).
  const handleScanRef = React.useRef<(code: string) => boolean>(() => false)
  React.useEffect(() => {
    handleScanRef.current = handleScan
  })
  React.useEffect(() => {
    if (blockedByForeignShift) return
    const wedge = createWedgeBuffer()
    function onKey(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      if (isTypingTarget(document.activeElement)) {
        wedge.reset()
        return
      }
      // Dialog terbuka (bayar, PIN, dll.) — jangan tambah item diam-diam.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return
      const code = wedge.feed(event.key, event.timeStamp || performance.now())
      if (code) {
        event.preventDefault()
        handleScanRef.current(code)
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [blockedByForeignShift])

  React.useEffect(() => {
    if (blockedByForeignShift) return
    return bindPosShortcuts({
      showHelp: () => setShortcutsHelpOpen(true),
      focusSearch: () => {
        searchInputRef.current?.focus()
        searchInputRef.current?.select()
      },
      openScanner: () => setScannerOpen(true),
      holdBill: () => holdCurrentCart(),
      openHeldBills: () => setHeldOpen(true),
      reprintLast: () => {
        const last = sales.find((s) => s.status === "completed")
        if (!last) {
          toast.message(tx("No completed sale to reprint", "Belum ada penjualan selesai untuk dicetak ulang"))
          return
        }
        void printSaleReceipt(last, "COPY")
      },
      openCheckout: () => {
        if (cart.length === 0) {
          toast.message(tx("Cart is empty", "Keranjang kosong"))
          return
        }
        void openCheckout()
      },
      openShift: () => {
        if (shift) {
          toast.message(tx("Shift already open", "Shift sudah terbuka"))
          return
        }
        document.getElementById("pos-open-cashier")?.focus()
      },
      closeShift: () => {
        if (!shift) {
          toast.message(tx("No active shift", "Tidak ada shift aktif"))
          return
        }
        setCloseOpen(true)
      },
      closeOverlays: () => {
        setShortcutsHelpOpen(false)
        setCheckoutOpen(false)
        setScannerOpen(false)
        setHeldOpen(false)
        setHistoryOpen(false)
        setCartOpen(false)
        setQuickMemberOpen(false)
        setUnitPickProduct(null)
      },
      focusDiscount: () => {
        if (cart.length === 0) {
          toast.message(tx("Cart is empty", "Keranjang kosong"))
          return
        }
        void openCheckout().then(() => {
          window.setTimeout(() => {
            document.getElementById("pos-discount")?.focus()
          }, 50)
        })
      },
    })
    // Intentional: bind stable window listener; handlers close over latest state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockedByForeignShift, shift, cart.length, sales, tx])

  React.useEffect(() => {
    const refresh = () => {
      setPromos(loadPromos())
      setMembers(loadMembers())
    }
    const onStorage = (event: StorageEvent) => {
      if (
        event.key === PROMO_STORAGE_KEY ||
        event.key === MEMBER_STORAGE_KEY ||
        event.key === null
      ) {
        refresh()
      }
    }
    window.addEventListener(PROMO_UPDATED_EVENT, refresh)
    window.addEventListener(MEMBER_UPDATED_EVENT, refresh)
    window.addEventListener("storage", onStorage)
    // #227: promo quota usage from the master's sales (best-effort; offline keeps the local count).
    void import("@/lib/promo-usage-sync").then(({ refreshPromoUsageFromMaster }) => refreshPromoUsageFromMaster())
    return () => {
      window.removeEventListener(PROMO_UPDATED_EVENT, refresh)
      window.removeEventListener(MEMBER_UPDATED_EVENT, refresh)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  // Katalog POS = Item Master: harga jual (sellPrice) dan stok (quantity)
  // berasal dari Inventory sebagai satu-satunya sumber kebenaran. Item
  // terarsip atau tanpa harga jual tidak dijual di POS.
  // Bangun catalog+index berchunk (yield) agar tidak freeze satu commit sync.
  const POS_CATALOG_CHUNK = 400
  const [catalog, setCatalog] = React.useState<Product[]>([])
  const [catalogIndex, setCatalogIndex] = React.useState(() =>
    buildCatalogIndex<Product>([]),
  )
  const [catalogReady, setCatalogReady] = React.useState(false)

  React.useEffect(() => {
    if (!inventoryReady) {
      // Keep previous catalogReady/catalog while deferred snapshot reloads (SWR).
      return
    }
    let cancelled = false

    const yieldToMain = () =>
      new Promise<void>((resolve) => {
        window.setTimeout(resolve, 0)
      })

    void (async () => {
      const products: Product[] = []
      for (let i = 0; i < inventoryItems.length; i++) {
        if (cancelled) return
        const item = inventoryItems[i]!
        if (item.status === "archived") continue
        const sellable =
          item.sellPrice > 0 ||
          item.conversions.some((c) => (c.sellPrice ?? 0) > 0)
        if (!sellable) continue
        const sellPrice = Number(item.sellPrice)
        const quantity = Number(item.quantity)
        const price = Number.isFinite(sellPrice) ? Math.max(0, sellPrice) : 0
        const stock = Number.isFinite(quantity) ? quantity : 0
        products.push({
          id: item.id,
          name: item.name,
          category: item.category,
          price,
          sellPrice: price,
          sku: item.sku,
          barcode: optionalBarcode(item),
          stock,
          quantity: stock,
          unit: item.unit,
          conversions: item.conversions,
          image: item.imageUrl || undefined,
        })
        if (products.length % POS_CATALOG_CHUNK === 0) await yieldToMain()
      }
      if (cancelled) return

      // Bangun indeks juga berchunk agar map/hay tidak satu burst panjang.
      const byId = new Map<string, Product>()
      const byCode = new Map<string, Product>()
      const hay: string[] = new Array(products.length)
      for (let i = 0; i < products.length; i++) {
        if (cancelled) return
        const p = products[i]!
        byId.set(p.id, p)
        const sku = p.sku?.trim().toUpperCase()
        if (sku && !byCode.has(sku)) byCode.set(sku, p)
        const barcode = p.barcode?.trim().toUpperCase()
        if (barcode && !byCode.has(barcode)) byCode.set(barcode, p)
        const convCodes: string[] = []
        for (const conv of p.conversions ?? []) {
          const cb = conv.barcode?.trim().toUpperCase()
          if (cb && !byCode.has(cb)) {
            byCode.set(cb, p)
            convCodes.push(cb)
          }
        }
        hay[i] =
          `${p.name}\u0001${p.sku}\u0001${p.barcode ?? ""}\u0001${convCodes.join("\u0001")}`.toLowerCase()
        if ((i + 1) % POS_CATALOG_CHUNK === 0) await yieldToMain()
      }
      if (cancelled) return
      setCatalog(products)
      setCatalogIndex({ products, byId, byCode, hay })
      setCatalogReady(true)
    })()

    return () => {
      cancelled = true
    }
  }, [inventoryReady, inventoryItems])

  React.useEffect(() => {
    const refreshTax = () => setTaxSettings(loadTaxSettings())
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshPay = () => {
      const next = listPosPaymentOptions()
      setPaymentOptions(next)
      setPaymentAccountId((prev) =>
        next.some((o) => o.accountId === prev) ? prev : (next[0]?.accountId ?? ""),
      )
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === TAX_SETTINGS_KEY || event.key === null) refreshTax()
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null)
        refreshCurrency()
      if (event.key === "starter.pos.payment-accounts" || event.key === null) refreshPay()
    }
    window.addEventListener(TAX_SETTINGS_EVENT, refreshTax)
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener(POS_PAYMENT_ACCOUNTS_EVENT, refreshPay)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(TAX_SETTINGS_EVENT, refreshTax)
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener(POS_PAYMENT_ACCOUNTS_EVENT, refreshPay)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  React.useEffect(() => {
    return () => {
      cartButtonObserverRef.current?.disconnect()
      cartButtonObserverRef.current = null
      cartButtonNodeRef.current = null
    }
  }, [])

  const showFloatingCartBanner =
    !cartButtonInView && !cartOpen && !checkoutOpen

  const categoryOptions = React.useMemo(() => {
    const seen = new Set(
      PRESET_CATEGORIES.map((c) => c.value).filter((v) => v !== "all"),
    )
    const extras: { value: ProductCategory; label: string }[] = []
    for (const p of catalog) {
      if (!p.category || seen.has(p.category)) continue
      seen.add(p.category)
      extras.push({ value: p.category, label: categoryLabel(p.category) })
    }
    extras.sort((a, b) => a.label.localeCompare(b.label, "id"))
    return [...PRESET_CATEGORIES, ...extras]
  }, [catalog])
  // `query` sudah di-defer dari PosCatalogSearch — jangan defer lagi (hindari lag ganda).
  const [gridLimit, setGridLimit] = React.useState(POS_GRID_STEP)
  React.useEffect(() => setGridLimit(POS_GRID_STEP), [query, category])
  // Fast path: stop setelah gridLimit (jangan countAll di keystroke).
  const searchResult = React.useMemo(
    () => searchCatalog(catalogIndex, query, category, { limit: gridLimit, countAll: false }),
    [catalogIndex, query, category, gridLimit],
  )
  const products = searchResult.items
  // Total pasti dihitung di idle agar "Menampilkan X dari Y" akurat tanpa memblok ketikan.
  const [exactMatchTotal, setExactMatchTotal] = React.useState<number | null>(null)
  React.useEffect(() => {
    let cancelled = false
    setExactMatchTotal(null)
    const run = () => {
      if (cancelled) return
      setExactMatchTotal(countCatalogMatches(catalogIndex, query, category))
    }
    const useIdle = typeof window.requestIdleCallback === "function"
    const idleId = useIdle
      ? window.requestIdleCallback(run, { timeout: 400 })
      : window.setTimeout(run, 0)
    return () => {
      cancelled = true
      if (useIdle) window.cancelIdleCallback(idleId)
      else window.clearTimeout(idleId)
    }
  }, [catalogIndex, query, category])
  const catalogTotalCount = exactMatchTotal ?? searchResult.total
  React.useEffect(() => {
    setHighlightIndex(-1)
  }, [query, category])
  React.useEffect(() => {
    setHighlightIndex((i) => {
      if (i < 0) return i
      if (products.length === 0) return -1
      return Math.min(i, products.length - 1)
    })
  }, [products.length])

  const onGridColumnsChange = React.useCallback((cols: number) => {
    gridColsRef.current = Math.max(1, cols)
  }, [])

  const navigateCatalogHighlight = React.useCallback(
    (key: CatalogNavKey) => {
      if (products.length === 0) {
        setHighlightIndex(-1)
        return
      }
      if (key === "Escape") {
        setHighlightIndex(-1)
        return
      }
      const cols = gridColsRef.current
      const last = products.length - 1
      setHighlightIndex((prev) => {
        if (prev < 0) {
          return key === "ArrowUp" ? last : 0
        }
        if (key === "ArrowRight") return Math.min(last, prev + 1)
        if (key === "ArrowLeft") return Math.max(0, prev - 1)
        if (key === "ArrowDown") return Math.min(last, prev + cols)
        if (key === "ArrowUp") return Math.max(0, prev - cols)
        return prev
      })
    },
    [products.length],
  )

  // E17: item dihapus / harga berubah di master saat ada di keranjang → beri tahu kasir.
  const cartWatchRef = React.useRef<CartWatchSnapshot>({})
  React.useEffect(() => {
    if (catalogIndex.byId.size === 0) return
    const result = diffCartAgainstCatalog(cartWatchRef.current, cart, (productId, unit) => {
      const product = catalogIndex.byId.get(productId)
      if (!product) return null
      return { name: product.name, price: priceForUnit(product, unit || product.unit) }
    })
    cartWatchRef.current = { ...result.next }
    if (result.removed.length > 0) {
      const gone = new Set(result.removed.map((r) => r.key))
      setCart((prev) => prev.filter((l) => !gone.has(cartWatchKey(l.productId, l.unit))))
      toast.warning(
        `Item dihapus dari Item Master dan dikeluarkan dari keranjang: ${result.removed.map((r) => r.name).join(", ")}`,
        { duration: 10_000 },
      )
    }
    for (const change of result.priceChanges) {
      toast.warning(
        `Harga ${change.name} (${change.unit}) berubah ${formatMoney(change.from, currencySettings)} → ${formatMoney(change.to, currencySettings)}. Total keranjang diperbarui.`,
        { duration: 10_000 },
      )
    }
  }, [cart, catalogIndex, currencySettings])

  const cartDetails = React.useMemo(() => {
    return cart
      .map((line) => {
        const product = catalogIndex.byId.get(line.productId)
        if (!product) return null
        const unit = line.unit || product.unit
        const catalogPrice = priceForUnit(product, unit)
        const unitPrice = line.unitPrice ?? catalogPrice
        return {
          ...line,
          unit,
          unitPrice,
          catalogPrice,
          product,
          lineTotal: unitPrice * line.quantity,
          baseQuantity: toBaseQuantity(product, line.quantity, unit),
        }
      })
      .filter(Boolean) as {
      productId: string
      unit: string
      quantity: number
      unitPrice: number
      catalogPrice: number
      product: Product
      lineTotal: number
      baseQuantity: number
      priceOverride?: PosApprovalMarker
    }[]
  }, [cart, catalogIndex])

  /** Stok dasar yang sudah dipesan baris cart lain untuk produk yang sama. */
  function reservedBaseForProduct(productId: string, exceptUnit?: string): number {
    return cartDetails
      .filter(
        (line) =>
          line.productId === productId &&
          (exceptUnit === undefined || line.unit !== exceptUnit),
      )
      .reduce((sum, line) => sum + line.baseQuantity, 0)
  }

  /**
   * E09: produk yang qty di keranjang (satuan dasar, semua baris) melebihi stok
   * sistem. Tidak memblokir (barang fisik ada di tangan pelanggan), tapi tampil
   * terus di keranjang & dialog bayar, dan master mencatat stok minus + exception.
   */
  const shortStock = React.useMemo(() => {
    const need = new Map<string, { product: Product; base: number }>()
    for (const line of cartDetails) {
      const cur = need.get(line.productId)
      need.set(line.productId, { product: line.product, base: (cur?.base ?? 0) + line.baseQuantity })
    }
    const short = new Map<string, { name: string; onHand: number; need: number; unit: string }>()
    for (const [id, { product, base }] of need) {
      if (base > product.stock) {
        short.set(id, { name: product.name, onHand: product.stock, need: base, unit: product.unit })
      }
    }
    return short
  }, [cartDetails])

  const itemCount = cartDetails.reduce((sum, line) => sum + line.quantity, 0)
  const subtotal = cartDetails.reduce((sum, line) => sum + line.lineTotal, 0)
  // Member & promo: satu promo terbaik per transaksi (kode yang diterapkan
  // menang atas promo otomatis); promo menggantikan diskon manual.
  const selectedMember =
    members.find((member) => member.id === selectedMemberId && member.status === "active") ?? null
  const promoCartLines = cartDetails.map((line) => ({
    productId: line.productId,
    category: line.product.category as string,
    quantity: line.quantity,
    unitPrice: line.unitPrice,
    lineTotal: line.lineTotal,
  }))
  const hasMember = selectedMember !== null
  // Batas pemakaian per member per hari ditegakkan dari ledger penjualan.
  const promoPool = promos.filter(
    (promo) =>
      !(
        promo.maxUsesPerMemberPerDay > 0 &&
        selectedMember &&
        countMemberPromoUsageToday(sales, promo.id, selectedMember.id) >=
          promo.maxUsesPerMemberPerDay
      ),
  )
  const paymentOption =
    resolvePosPaymentOption(paymentAccountId) ?? paymentOptions[0] ?? null
  const paymentMethod = legacyPaymentMethodFromAccount(paymentOption?.accountId)
  const promoEvalOptions = { hasMember, paymentMethod }
  const appliedCodePromo: PromoEvaluation | null = appliedPromoId
    ? (() => {
        const promo = promoPool.find((entry) => entry.id === appliedPromoId)
        return promo ? evaluatePromo(promo, promoCartLines, promoEvalOptions) : null
      })()
    : null
  const activePromo: PromoEvaluation | null =
    appliedCodePromo?.eligible
      ? appliedCodePromo
      : bestAutomaticPromo(promoPool, promoCartLines, promoEvalOptions)
  const promoOffers = findAvailableOffers(promoPool, promoCartLines, promoEvalOptions).filter(
    (offer) => !offer.promo.code || offer.promo.id === appliedPromoId,
  )
  const promoDiscount = activePromo?.eligible ? activePromo.discount : 0
  const promoLineIds = React.useMemo(
    () =>
      new Set(
        activePromo?.eligible
          ? scopedPromoLines(activePromo.promo, promoCartLines).map((line) => line.productId)
          : [],
      ),
    // promoCartLines diturunkan dari cartDetails setiap render
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activePromo, cartDetails],
  )
  // Basis diskon manual = subtotal keranjang; hasil selalu nominal dan tidak melebihi subtotal.
  const manualDiscountAmount =
    approvedDiscountValue > 0
      ? discountAmountFor(subtotal, approvedDiscountMode, approvedDiscountValue)
      : 0
  const manualDiscountLabel =
    approvedDiscountMode === "percent" ? `Diskon ${approvedDiscountValue}%` : "Diskon"
  const discountPreviewAmount = discountAmountFor(
    subtotal,
    discountMode,
    parseDiscountInput(discountInput) ?? 0,
  )
  const discountAmount = promoDiscount > 0 ? promoDiscount : manualDiscountAmount
  // Penukaran poin member: potongan setelah promo/diskon manual.
  const redeemPointsRequested = Math.max(0, Math.floor(Number(redeemPointsInput) || 0))
  const redeemPoints = selectedMember && loyaltyConfig.configured
    ? Math.min(redeemPointsRequested, selectedMember.points)
    : 0
  const redeemValueRaw = calcPointsRedeemValue(redeemPoints, loyaltyConfig)
  const redeemValue = Math.min(
    redeemValueRaw,
    Math.max(0, subtotal - discountAmount),
  )
  const totalDiscount = discountAmount + redeemValue
  const taxableSubtotal = roundCurrency(Math.max(0, subtotal - totalDiscount), currencySettings)
  const tax = computeTax(taxableSubtotal, taxSettings)
  const total = roundCurrency(taxableSubtotal + tax, currencySettings)

  // Layar VFD pelanggan (hanya membaca state kasir; no-op bila VFD nonaktif).
  const vfdCartLines = React.useMemo(
    () =>
      cartDetails.map((line) => ({
        key: `${line.productId}|${line.unit}`,
        name: line.product.name,
        unitPrice: line.unitPrice,
        quantity: line.quantity,
      })),
    [cartDetails],
  )
  const [vfdStoreName] = React.useState(() => loadCompanyInfo().name)
  useVfdDisplay({
    cart: vfdCartLines,
    total,
    paymentOpen: checkoutOpen,
    saleDone: paymentSuccess !== null,
    storeName: vfdStoreName,
  })
  const pointsEarnedPreview = selectedMember
    ? pointsEarnedFor(total, memberTier(selectedMember), loyaltyConfig)
    : 0
  const isCashPayment = paymentOption?.kind === "cash"
  // Tukar barang: nilai retur ikut membayar nota ini; pelanggan cukup membayar selisih (tunai).
  const exchangeCredit = pendingExchange ? Math.max(0, pendingExchange.amount) : 0
  const parsedTendered = parseAmountInput(tendered, currencySettings)
  const tenderedValue = tendered.trim() === "" && exchangeCredit > 0 ? 0 : parsedTendered
  const tenderedFilled =
    (tendered.trim() !== "" || exchangeCredit > 0) && Number.isFinite(tenderedValue)
  const change = tenderedFilled ? tenderedValue + exchangeCredit - total : 0
  const requiresReference = !isCashPayment
  const referenceFilled = paymentReference.trim() !== ""
  const discountPending =
    promoDiscount === 0 &&
    ((Number(discountInput) || 0) !== approvedDiscountValue ||
      (approvedDiscountValue > 0 && discountMode !== approvedDiscountMode))
  const canCompleteSale =
    cartDetails.length > 0 &&
    !discountPending &&
    tenderedFilled &&
    (exchangeCredit > 0 && !isCashPayment ? false : true) &&
    (isCashPayment ? tenderedValue + exchangeCredit >= total : referenceFilled)
  const quickTenders = nearestTenderAmounts(total, currencySettings)
  const activeHeldBills = heldBills.filter((b) => b.status === "held")
  const cashierName = shift?.cashierName ?? (sessionUser.name.trim() || "—")

  function createShiftRecord(cashierUsername: string, cashierNameValue: string, openingCash: number, virtual: boolean): PosShiftRecord {
    return {
      id: newShiftId(getRegisterCode()),
      cashierUsername,
      cashierName: cashierNameValue,
      openedAt: new Date().toISOString(),
      openingCash,
      transactionCount: 0,
      cashSalesTotal: 0,
      virtual,
    }
  }

  function requireOwnedShift(): PosShiftRecord | null {
    const access = resolveShiftAccess(actor.username)
    if (access.foreign) {
      setForeignShift(access.foreign)
      setShift(null)
      toast.error(
        `Shift ${access.foreign.id} masih milik ${access.foreign.cashierName}. Tidak bisa dioperasikan oleh akun lain.`,
      )
      return null
    }
    if (!access.owned) {
      if (shift && !isShiftOwner(shift, actor.username)) {
        setShift(null)
        toast.error("Shift aktif bukan milik Anda.")
      }
      return null
    }
    if (!shift || shift.id !== access.owned.id) setShift(access.owned)
    return access.owned
  }

  function shiftOpenPayload(opened: PosShiftRecord) {
    return {
      id: opened.id,
      registerCode: getRegisterCode(),
      cashierUsername: opened.cashierUsername,
      cashierName: opened.cashierName,
      openingCash: opened.openingCash,
      openedAt: opened.openedAt,
    }
  }

  /** Direct mode: continue this register's shift that is still open on the master (same cashier). */
  async function resumeMasterShiftDirect(): Promise<boolean> {
    const master = await fetchMasterOpenShift(getRegisterCode())
    if (master.status !== "open") return false
    const record = shiftRecordFromMaster(master.summary)
    if (normalizePosUsername(master.summary.shift.cashierUsername) !== normalizePosUsername(actor.username)) return false
    persistOwnedShift(record, actor.username)
    setShift(record)
    setForeignShift(null)
    setMovements(loadCashMovements())
    recordAudit({
      action: "update",
      module: "Point of Sale",
      entity: `Shift ${record.id}`,
      details: `Shift ${record.id} dilanjutkan dari master (modal ${record.openingCash}).`,
      metadata: { shiftId: record.id, resumedFromMaster: true },
    })
    return true
  }

  /**
   * Direct mode (master PC / browser): make sure the server has this shift before a transaction that
   * depends on it. False = stop (message shown, nothing stored, nothing queued).
   */
  async function announceShiftDirect(current: PosShiftRecord): Promise<boolean> {
    if (!posWritesDirect() || isShiftOpenAcked(current.id)) return true
    try {
      await ensureShiftOpenOnMaster(shiftOpenPayload(current))
      return true
    } catch (error) {
      await explainDirectShiftOpenFailure(error, "Ulangi transaksi.")
      return false
    }
  }

  /** Direct mode: the server did not take a shift-open. Shows why (conflict with another open shift, or no answer); nothing is queued. */
  async function explainDirectShiftOpenFailure(error: unknown, resumeHint: string): Promise<void> {
    const original = error instanceof PosWriteError ? error.original : error
    const active = registerShiftConflict(original)
    if (!active) {
      toast.error(error instanceof Error ? error.message : String(error))
      return
    }
    if (await resumeMasterShiftDirect().catch(() => false)) {
      toast.message(`Shift ${active.id} masih terbuka di master — dilanjutkan. ${resumeHint}`)
    } else {
      toast.error(
        `Register ini masih punya shift terbuka milik ${active.cashierName} di master (${active.id}). Minta pemiliknya atau supervisor menutupnya dulu.`,
      )
    }
  }

  function ensureShift(): PosShiftRecord | null {
    const access = resolveShiftAccess(actor.username)
    if (access.foreign) {
      setForeignShift(access.foreign)
      setShift(null)
      toast.error(
        `Shift ${access.foreign.id} masih milik ${access.foreign.cashierName}. Tutup atau ambil alih dulu.`,
      )
      return null
    }
    if (access.owned) {
      if (!shift || shift.id !== access.owned.id) setShift(access.owned)
      return access.owned
    }
    if (policy.shiftMode === "manual") {
      toast.error("Buka shift terlebih dahulu sebelum bertransaksi.")
      return null
    }
    const opened = createShiftRecord(actor.username, actor.name, policy.defaultOpeningCash, policy.shiftMode === "virtual-daily")
    // Persist dulu agar pembaca storage (refreshShiftAccess) langsung melihat shift baru (B04).
    persistOwnedShift(opened, actor.username)
    setShift(opened)
    setForeignShift(null)
    if (posWritesDirect()) {
      // Master / browser: no outbox. Announce early; every transaction re-checks before it is sent
      // (`announceShiftDirect`), so a failure here is harmless.
      void ensureShiftOpenOnMaster(shiftOpenPayload(opened)).catch(() => undefined)
    } else {
      pushShiftOpenToMaster(shiftOpenPayload(opened))
    }
    recordAudit({
      action: "create",
      module: "Point of Sale",
      entity: `Shift ${opened.id}`,
      details: `Shift ${opened.virtual ? "virtual harian" : "otomatis"} dibuka untuk ${opened.cashierName} dengan modal ${opened.openingCash}.`,
      metadata: { shiftId: opened.id, virtual: opened.virtual },
    })
    return opened
  }

  async function openShift() {
    const access = resolveShiftAccess(actor.username)
    if (access.foreign) {
      setForeignShift(access.foreign)
      toast.error(
        `Masih ada shift aktif milik ${access.foreign.cashierName} (${access.foreign.id}). Tutup atau ambil alih terlebih dahulu.`,
      )
      return
    }
    if (access.owned) {
      setShift(access.owned)
      toast.message("Anda sudah punya shift aktif.")
      return
    }
    const selectedUsername = openCashier || actor.username
    if (selectedUsername !== actor.username) {
      toast.error(
        "Shift hanya boleh dibuka atas nama akun yang sedang login. Minta kasir tersebut login sendiri.",
      )
      return
    }
    // Register ini mungkin masih punya shift terbuka di master (mis. storage perangkat
    // direset). Lanjutkan shift itu — jangan buat shift lokal yatim yang ditolak master.
    const master = await fetchMasterOpenShift(getRegisterCode())
    if (master.status === "open") {
      const snap = master.summary.shift
      const record = shiftRecordFromMaster(master.summary)
      if (normalizePosUsername(snap.cashierUsername) === normalizePosUsername(actor.username)) {
        persistOwnedShift(record, actor.username)
        setShift(record)
        setForeignShift(null)
        setMovements(loadCashMovements())
        recordAudit({
          action: "update",
          module: "Point of Sale",
          entity: `Shift ${record.id}`,
          details: `Shift ${record.id} dilanjutkan dari master (modal ${record.openingCash}).`,
          metadata: { shiftId: record.id, resumedFromMaster: true },
        })
        toast.success(
          `Shift ${record.id} masih terbuka di master — dilanjutkan (modal ${formatMoney(record.openingCash, currencySettings)}).`,
        )
        return
      }
      saveActiveShift(record)
      setForeignShift(record)
      setShift(null)
      toast.error(
        `Register ini masih punya shift terbuka milik ${snap.cashierName} di master (${snap.id}). Minta pemiliknya atau supervisor menutupnya dulu.`,
      )
      return
    }
    const operator =
      operators.find((o) => o.username === actor.username) ?? {
        username: actor.username,
        name: actor.name || sessionUser.name || actor.username,
        role: actor.role ?? "cashier",
      }
    const openingCashRaw = openingCashRef.current
    const openingCash =
      openingCashRaw.trim() === ""
        ? Number.NaN
        : parseNominalInput(openingCashRaw, currencySettings)
    if (policy.requireOpeningCash && !Number.isFinite(openingCash)) {
      toast.error("Modal awal wajib diisi sesuai kebijakan POS.")
      return
    }
    const opened = createShiftRecord(operator.username, operator.name, Number.isFinite(openingCash) ? openingCash : policy.defaultOpeningCash, false)
    const directOpen = posWritesDirect()
    if (directOpen) {
      // Master / browser: the server must accept the shift first; refused → no local shift at all.
      try {
        await commitPosAction({ kind: "shift-open", shift: shiftOpenPayload(opened) })
      } catch (error) {
        await explainDirectShiftOpenFailure(error, "Silakan lanjutkan transaksi.")
        return
      }
    }
    // Persist dulu agar pembaca storage (refreshShiftAccess) langsung melihat shift baru (B04).
    persistOwnedShift(opened, actor.username)
    setShift(opened)
    setForeignShift(null)
    if (!directOpen) pushShiftOpenToMaster(shiftOpenPayload(opened))
    recordAudit({
      action: "create",
      module: "Point of Sale",
      entity: `Shift ${opened.id}`,
      details: `Shift dibuka oleh ${opened.cashierName} dengan modal awal ${opened.openingCash}.`,
      metadata: { shiftId: opened.id, openingCash: opened.openingCash },
    })
    toast.success(`Shift dibuka untuk ${operator.name}`)
  }

  async function forceCloseForeignShift() {
    if (!foreignShift) return
    if (!isPrivilegedRole(actor.role)) {
      toast.error("Hanya supervisor/manager/owner yang dapat menutup shift kasir lain.")
      return
    }
    if (takeoverPin.trim().length < 4) {
      toast.error("Masukkan PIN pemilik shift atau PIN supervisor Anda.")
      return
    }
    const okOwner = await verifyPosPin(foreignShift.cashierUsername, takeoverPin)
    const okSelf = await verifyPosPin(actor.username, takeoverPin)
    if (!okOwner && !okSelf) {
      toast.error("PIN tidak valid. Gunakan PIN pemilik shift atau PIN akun supervisor Anda.")
      return
    }
    const expected = expectedShiftCash(foreignShift, movements)
    // Owner PIN → tutup atas nama pemilik (bukan forceClose). Supervisor PIN → forceClose + pin ke Nest.
    const closeInput = okSelf
      ? {
          shiftId: foreignShift.id,
          countedCash: null,
          expectedCash: expected,
          variance: null,
          closedByUsername: actor.username,
          forceClose: true,
          forceClosePin: takeoverPin,
        }
      : {
          shiftId: foreignShift.id,
          countedCash: null,
          expectedCash: expected,
          variance: null,
          closedByUsername: foreignShift.cashierUsername,
          forceClose: false,
        }
    const directClose = posWritesDirect()
    if (directClose) {
      // Master / browser: the server must accept the close first (a wrong PIN etc. leaves everything as it was).
      try {
        await commitShiftClose(closeInput)
      } catch (error) {
        if (!isShiftGoneOnMaster(error)) {
          toast.error(error instanceof Error ? error.message : String(error))
          return
        }
      }
    }
    appendShiftHistory({
      ...foreignShift,
      closedAt: new Date().toISOString(),
      countedCash: null,
      expectedCash: expected,
      variance: null,
      closedBy: actor.username,
    })
    if (!directClose) pushShiftCloseToMaster(closeInput)
    recordAudit({
      action: "status-change",
      module: "Point of Sale",
      entity: `Shift ${foreignShift.id}`,
      details: `Shift milik ${foreignShift.cashierName} ditutup paksa oleh ${actor.name} (${actor.username}). Verifikasi: ${okSelf ? "PIN supervisor" : "PIN pemilik"}.`,
      metadata: {
        shiftId: foreignShift.id,
        foreignCashier: foreignShift.cashierUsername,
        forcedClose: true,
        verifiedAs: okSelf ? "supervisor-pin" : "owner-pin",
      },
    })
    saveActiveShift(null)
    setForeignShift(null)
    setTakeoverPin("")
    toast.success(`Shift ${foreignShift.id} milik ${foreignShift.cashierName} ditutup`)
  }

  function guardAction(input: {
    kind: PosActionKind
    title: string
    targetId: string
    amount: number
    offlineAllowed?: boolean
    execute: PendingPosAction["execute"]
  }) {
    let { requirement } = evaluatePosAction({
      action: input.kind,
      actorRole: actor.role,
      amount: input.amount,
      policy,
    })
    // Mode ketat "Refund/void butuh approval manager" (r8): wajib PIN supervisor yang diverifikasi master.
    if (
      cashLimits.requireApprovalVoidRefund &&
      input.kind === "refundSale" &&
      (requirement === "allow" || requirement === "reason")
    ) {
      requirement = "supervisor"
    }
    if (requirement === "deny") {
      toast.error("Aksi ini dilarang oleh kebijakan keamanan POS.")
      recordAudit({
        action: "reject",
        module: "Point of Sale",
        entity: input.title,
        details: `Aksi ditolak kebijakan POS: ${input.title}.`,
        metadata: { actionKind: input.kind, amount: input.amount },
      })
      return
    }
    if (requirement === "allow") {
      void input.execute({
        reason: "",
        approverUsername: null,
        approvalSource: "allow",
        approvalId: null,
      })
      return
    }
    // Tidak ada self-approval (B10): penyetuju harus orang lain.
    const approvers = operators.filter(
      (o) =>
        o.username !== actor.username &&
        (requirement === "owner" ? isOwnerRole(o.role) : isPrivilegedRole(o.role)),
    )
    setApproverUsername(approvers[0]?.username ?? "")
    setApproverPin("")
    setActionReason(reasonOptionsFor(input.kind)[0] ?? "Lainnya")
    setPendingAction({ ...input, requirement })
  }

  async function confirmPendingAction() {
    if (!pendingAction) return
    let approver: string | null = null
    let approvalSource: ApprovalSource = "self"
    let approvalId: string | null = null
    if (pendingAction.requirement === "supervisor" || pendingAction.requirement === "owner") {
      if (pinAttempts >= 5) {
        toast.error("Terlalu banyak PIN salah. Tunggu dan coba lagi.")
        return
      }
      const operator = operators.find((o) => o.username === approverUsername)
      if (!operator) {
        toast.error("Pilih supervisor/owner yang menyetujui.")
        return
      }
      const roleOk = pendingAction.requirement === "owner" ? isOwnerRole(operator.role) : isPrivilegedRole(operator.role)
      if (!roleOk) {
        toast.error("Pengguna terpilih tidak berhak menyetujui aksi ini.")
        return
      }
      approver = operator.username
      // Kas keluar: supervisor/owner boleh mengotorisasi miliknya sendiri dengan PIN (E08).
      if (operator.username === actor.username && pendingAction.kind !== "cashOut") {
        toast.error("Tidak boleh menyetujui aksi sendiri — minta supervisor lain.")
        return
      }
      if (posMasterEnabled()) {
        const master = await verifyApprovalOnMaster({
          action: pendingAction.kind,
          targetId: pendingAction.targetId,
          approverUsername: operator.username,
          pin: approverPin,
          requestedByUsername: actor.username,
          reason: actionReason,
          requireServer: pendingAction.kind === "cashOut",
        })
        if (master.status === "master") {
          approvalSource = "master"
          approvalId = master.approvalId
        } else if (master.status === "rejected") {
          setPinAttempts((n) => n + 1)
          toast.error("Master menolak approval. Periksa PIN/role penyetuju di master.")
          return
        } else if (pendingAction.kind === "cashOut") {
          toast.error("Kas keluar di atas ambang wajib PIN yang diverifikasi master — master tidak terjangkau.")
          return
        } else if (isLanSlaveDevice() && pendingAction.kind === "refundSale" && !pendingAction.offlineAllowed) {
          toast.error(
            "Master tidak terjangkau — void/refund dari kasir memerlukan approval master. Coba lagi setelah koneksi pulih.",
          )
          return
        } else {
          // Master tak terjangkau → verifikasi lokal, ditandai offline di audit.
          const okPin = await verifyPosPin(operator.username, approverPin)
          if (!okPin) {
            setPinAttempts((n) => n + 1)
            toast.error("PIN penyetuju tidak valid.")
            return
          }
          approvalSource = "offline-local"
          toast.message("Master tak terjangkau — approval offline tercatat dan akan divalidasi saat sync.")
        }
      } else {
        const okPin = await verifyPosPin(operator.username, approverPin)
        if (!okPin) {
          setPinAttempts((n) => n + 1)
          toast.error("PIN penyetuju tidak valid.")
          return
        }
        approvalSource = "local"
      }
    }
    setPinAttempts(0)
    void pendingAction.execute({
      reason: actionReason,
      approverUsername: approver,
      approvalSource,
      approvalId,
    })
    setPendingAction(null)
    setApproverPin("")
  }

  function applyDiscount() {
    const typed = parseDiscountInput(discountInput)
    if (typed === null || (discountMode === "percent" && typed > 100)) {
      toast.error(
        discountMode === "percent"
          ? "Diskon harus antara 0–100%."
          : "Diskon nominal tidak boleh negatif.",
      )
      return
    }
    if (typed === 0) {
      setApprovedDiscountValue(0)
      setDiscountApproval(null)
      return
    }
    if (promoDiscount > 0) {
      // Aturan eksplisit (B25): promo dan diskon manual tidak digabung.
      toast.error(
        "Promo sedang aktif — diskon manual tidak bisa digabung dengan promo. Lepas promo dulu bila ingin memakai diskon manual.",
      )
      return
    }
    // Nominal yang melebihi subtotal dipotong ke subtotal.
    const value = clampDiscountValue(subtotal, discountMode, typed)
    const mode = discountMode
    const amount = discountAmountFor(subtotal, mode, value)
    if (amount <= 0) {
      toast.error("Diskon tidak dapat diterapkan: keranjang kosong.")
      return
    }
    if (value !== typed) setDiscountInput(String(value))
    const discountLabel = mode === "percent" ? `${value}%` : formatMoney(amount, currencySettings)
    const discountTarget = shift?.id ?? "cart-aktif"
    guardAction({
      kind: "manualDiscount",
      targetId: discountTarget,
      title: `Diskon manual ${discountLabel}`,
      amount,
      execute: (ctx) => {
        setApprovedDiscountValue(value)
        setApprovedDiscountMode(mode)
        setDiscountApproval({
          approvalId: ctx.approvalId ?? null,
          approverUsername: ctx.approverUsername,
          source: ctx.approvalSource,
          targetId: discountTarget,
        })
        recordAudit({
          action: "update",
          module: "Point of Sale",
          entity: "Diskon cart POS",
          details: `Diskon ${discountLabel} (${amount}) diterapkan. Alasan: ${ctx.reason || "-"}${ctx.approverUsername ? ` · Disetujui ${ctx.approverUsername}` : ""}.`,
          metadata: { mode, value, percent: mode === "percent" ? value : null, amount, approver: ctx.approverUsername, approvalSource: ctx.approvalSource },
        })
        toast.success(`Diskon ${discountLabel} diterapkan`)
      },
    })
  }


  function applyPromoCode() {
    const code = promoCodeInput.trim().toUpperCase()
    if (!code) return
    const promo = findPromoByCode(promos, code)
    if (
      promo &&
      promo.maxUsesPerMemberPerDay > 0 &&
      selectedMember &&
      countMemberPromoUsageToday(sales, promo.id, selectedMember.id) >=
        promo.maxUsesPerMemberPerDay
    ) {
      setAppliedPromoId(null)
      setPromoMessage({
        ok: false,
        text: `Batas pemakaian promo ini untuk member hari ini sudah tercapai (${promo.maxUsesPerMemberPerDay}x).`,
      })
      return
    }
    if (!promo) {
      setAppliedPromoId(null)
      setPromoMessage({ ok: false, text: `Kode ${code} tidak ditemukan.` })
      return
    }
    const result = evaluatePromo(promo, promoCartLines, promoEvalOptions)
    if (!result.eligible) {
      setAppliedPromoId(null)
      setPromoMessage({ ok: false, text: result.reason })
      return
    }
    setAppliedPromoId(promo.id)
    setAppliedDiscountReset()
    setPromoMessage({
      ok: true,
      text: `Promo ${promo.name} diterapkan: -${formatMoney(result.discount, currencySettings)}.`,
    })
    toast.success(`Promo ${promo.code || promo.name} diterapkan`)
  }

  function setAppliedDiscountReset() {
    setApprovedDiscountValue(0)
    setDiscountApproval(null)
    setDiscountInput("")
  }

  function removeAppliedPromo() {
    setAppliedPromoId(null)
    setPromoCodeInput("")
    setPromoMessage(null)
  }

  function selectMember(member: Member) {
    setSelectedMemberId(member.id)
    setMemberQuery("")
    setRedeemPointsInput("")
    toast.success(`Member ${member.name} (${tierLabel(memberTier(member))}) dipilih`)
  }

  function clearMember() {
    setSelectedMemberId(null)
    setMemberQuery("")
    setRedeemPointsInput("")
  }

  function resetPromoMember() {
    clearMember()
    removeAppliedPromo()
  }

  function submitQuickMember() {
    const result = createMember(members, {
      name: quickMemberName,
      phone: quickMemberPhone,
      status: "active",
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    const next = [result, ...members]
    setMembers(next)
    persistMembers(next)
    void import("@/lib/party-bridges").then(({ ensureCustomerFromMember }) => {
      ensureCustomerFromMember(result)
    })
    setSelectedMemberId(result.id)
    setQuickMemberOpen(false)
    setQuickMemberName("")
    setQuickMemberPhone("")
    recordAudit({
      action: "create",
      module: "Sales & CRM",
      entity: `Member ${result.code}`,
      details: `Member ${result.name} didaftarkan cepat dari POS (tersinkron ke Manajemen Pelanggan).`,
    })
    toast.success(`Member ${result.code} terdaftar dan dipilih`)
  }

  /** Average-cost helper for one selling unit of a cart line (0 when unknown). */
  function lineAverageCost(line: { product: Product; quantity: number; baseQuantity: number }): number {
    const factor = line.quantity > 0 ? line.baseQuantity / line.quantity : 1
    return averageCostForUnit(unitCostFor(loadValuationStore(), line.product), factor)
  }

  function applyPriceOverride() {
    if (!overrideLine) return
    const line = cartDetails.find(
      (l) =>
        l.productId === overrideLine.productId && l.unit === overrideLine.unit,
    )
    const nextPrice = parseNominalInput(overrideLine.value, currencySettings)
    if (!line || !Number.isFinite(nextPrice) || nextPrice < 0) {
      toast.error("Harga baru tidak valid.")
      return
    }
    const difference = Math.abs(nextPrice - line.catalogPrice) * line.quantity
    // #253: below the average-cost helper → warning only; the sale is never blocked.
    const belowAvg = belowAverageCostWarning(nextPrice, lineAverageCost(line), (n) => formatMoney(n, currencySettings))
    if (belowAvg) toast.warning(belowAvg)
    guardAction({
      kind: "manualDiscount",
      targetId: cartLineKey(overrideLine.productId, overrideLine.unit),
      title: `Override harga ${overrideLine.name}`,
      amount: difference,
      execute: (ctx) => {
        setCart((prev) =>
          prev.map((l) =>
            l.productId === overrideLine.productId && l.unit === overrideLine.unit
              ? {
                  ...l,
                  unitPrice: nextPrice,
                  priceOverride: {
                    approvalId: ctx.approvalId ?? null,
                    approverUsername: ctx.approverUsername,
                    source: ctx.approvalSource,
                  },
                }
              : l,
          ),
        )
        recordAudit({
          action: "update",
          module: "Point of Sale",
          entity: `Override harga ${overrideLine.name}`,
          details: `Harga ${overrideLine.unit} diubah dari ${line.catalogPrice} menjadi ${nextPrice}. Alasan: ${ctx.reason || "-"}${ctx.approverUsername ? ` · Disetujui ${ctx.approverUsername}` : ""}.`,
          metadata: {
            productId: overrideLine.productId,
            unit: overrideLine.unit,
            from: line.catalogPrice,
            to: nextPrice,
            approver: ctx.approverUsername,
            approvalSource: ctx.approvalSource,
          },
        })
        setOverrideLine(null)
        toast.success("Harga diperbarui")
      },
    })
  }

  /** Cocokkan baris penjualan ke Item Master via SKU, lalu nama ternormalisasi. */
  function matchInventoryItem(items: InventoryItem[], sku: string, name: string): InventoryItem | undefined {
    return (
      items.find((item) => item.id === sku) ??
      findInventoryItemBySku(items, sku) ??
      items.find((item) => item.name.trim().toLowerCase() === name.trim().toLowerCase())
    )
  }

  function adjustStockForLines(
    lines: {
      productId?: string
      sku: string
      name: string
      quantity: number
      unit?: string
      baseQuantity?: number
    }[],
    direction: 1 | -1,
  ): number {
    const items = loadInventory()
    let next = items
    let matched = 0
    const dirtyIds = new Set<string>()
    for (const line of lines) {
      const item = matchInventoryItem(next, line.productId ?? line.sku, line.name)
      if (!item) continue
      matched += 1
      const unit = line.unit || item.unit
      const baseDelta =
        line.baseQuantity != null && line.baseQuantity > 0
          ? line.baseQuantity
          : toBaseQuantity(item, line.quantity, unit)
      // Salin array sekali, lalu ganti hanya baris yang berubah (bukan map 30k item per baris nota).
      if (next === items) next = items.slice()
      const index = next.findIndex((candidate) => candidate.id === item.id)
      if (index >= 0) next[index] = adjustInventoryQuantity(next[index], direction * baseDelta)
      dirtyIds.add(item.id)
    }
    if (matched > 0) {
      // Lokal saja — Nest submitSale/updateSaleStatus yang menulis SoT qty.
      // Hanya baris kotor yang ditulis; tanpa dirtyIds seluruh katalog (30k baris) ditulis ulang per nota.
      // Event INVENTORY_UPDATED memicu useDeferredInventorySnapshot (coalesced).
      persistInventoryLocal(next, { dirtyIds: [...dirtyIds] })
    }
    return matched
  }

  /**
   * r8: void/refund/retur nota register lain hanya setelah shift asalnya ditutup.
   * Status shift asal dibaca dari master; tak terjangkau → aman: anggap masih berjalan.
   */
  async function saleActionAllowed(sale: PosSaleRecord, action: "void" | "refund" | "return"): Promise<boolean> {
    const currentRegister = getRegisterCode()
    let originShiftOpen: boolean
    if (shift && sale.shiftId === shift.id) originShiftOpen = true
    else if (!sale.shiftId) originShiftOpen = false
    else if (posMasterEnabled()) {
      const open = await fetchOpenShiftIds()
      if (open === null) {
        if (sale.registerCode && sale.registerCode !== currentRegister) {
          toast.error("Master tak terjangkau — status shift asal tidak bisa dipastikan. Coba lagi setelah koneksi pulih.")
          return false
        }
        originShiftOpen = false
      } else originShiftOpen = open.has(sale.shiftId)
    } else originShiftOpen = false
    const blocked = saleActionBlockedReason({ action, saleRegister: sale.registerCode, currentRegister, originShiftOpen, policy: cashLimits })
    if (blocked) {
      toast.error(blocked)
      return false
    }
    return true
  }

  async function changeSaleStatus(sale: PosSaleRecord, status: "refunded" | "voided") {
    if (!shift && (status === "voided" || sale.paymentMethod === "cash")) {
      toast.error(`Buka shift dulu — uang ${status === "voided" ? "void" : "refund"} keluar dari laci shift aktif.`)
      return
    }
    if (!(await saleActionAllowed(sale, status === "voided" ? "void" : "refund"))) return
    guardAction({
      kind: "refundSale",
      targetId: sale.id,
      title: `${status === "refunded" ? "Refund" : "Void"} penjualan ${sale.saleNo}`,
      amount: sale.total,
      // Void (uang belum keluar dari laci berbeda) boleh offline; refund tetap wajib master.
      offlineAllowed: status === "voided",
      execute: async (ctx) => {
        const statusItem = {
          kind: "sale-status" as const,
          saleId: sale.id,
          status,
          ...(ctx.approvalId ? { approvalId: ctx.approvalId } : {}),
          ...(shift?.id ? { refundShiftId: shift.id } : {}),
          ...(ctx.approvalSource === "offline-local" && ctx.approverUsername
            ? { offlineApproval: { approverUsername: ctx.approverUsername, reason: ctx.reason, approvedAt: new Date().toISOString() } }
            : {}),
        }
        const direct = posWritesDirect()
        if (direct) {
          // Master / browser: the server decides first; refused or unreachable → nothing changes locally.
          if (shift && !(await announceShiftDirect(shift))) return
          try {
            await commitPosAction(statusItem)
          } catch (error) {
            toast.error(`${error instanceof Error ? error.message : String(error)} Nota tidak berubah — coba lagi.`)
            return
          }
        }
        // Refund date = the day omzet drops (the receipt's own day is not rewritten).
        setSales(patchPosSale(sale.id, { status, statusUpdatedAt: new Date().toISOString() }))
        // Uang refund keluar dari laci shift yang sedang aktif, termasuk untuk
        // penjualan shift sebelumnya (B24).
        if (sale.paymentMethod === "cash" && shift) {
          setShift((prev) =>
            prev ? { ...prev, cashRefundTotal: (prev.cashRefundTotal ?? 0) + sale.total } : prev,
          )
        }
        if (status === "refunded" || status === "voided") {
          const acct =
            sale.paymentAccountId ||
            (sale.paymentMethod === "cash" ? ensurePosDrawerAccount().id : null)
          if (acct && sale.total > 0) {
            // Audit: earlier partial returns already left the drawer; refund only the rest.
            const rest = Math.max(0, sale.total - (Number(sale.returnedAmount) || 0))
            const rev = rest > 0
              ? postPosRefundToLedger({
                  accountId: acct,
                  amount: rest,
                  saleNo: sale.saleNo,
                  sale,
                  cumulativeAmount: sale.total,
                })
              : ({ ok: true } as const)
            if (!rev.ok) {
              toast.message(`Status diubah; Kas & Bank: ${rev.error}`)
            }
          }
        }
        if (!direct) {
          pushSaleStatusToMaster(
            sale.id,
            status,
            ctx.approvalId ?? undefined,
            shift?.id,
            ctx.approvalSource === "offline-local" && ctx.approverUsername
              ? { approverUsername: ctx.approverUsername, reason: ctx.reason, approvedAt: new Date().toISOString() }
              : undefined,
          )
        }
        // Nota klien jarak jauh: server sudah membalik poin (memberEffect), jangan dibalik lagi di sini.
        if (sale.memberId && !sale.memberEffect?.applied) {
          const reversed = reverseSaleFromMember(loadMembers(), sale.memberId, {
            total: sale.total,
            pointsEarned: sale.pointsEarned ?? 0,
            pointsRedeemed: sale.pointsRedeemed ?? 0,
          })
          setMembers(reversed)
          if (!isLanSlaveDevice()) persistMembers(reversed)
        }
        if (sale.promoId) {
          const nextPromos = adjustPromoUsage(loadPromos(), sale.promoId, -1)
          setPromos(nextPromos)
          if (!isLanSlaveDevice()) persistPromos(nextPromos)
        }
        if (sale.issuedVoucherCode) {
          const voided = loadPromos().map((promo) =>
            promo.code === sale.issuedVoucherCode && promo.usedCount === 0
              ? { ...promo, active: false }
              : promo,
          )
          setPromos(voided)
          if (!isLanSlaveDevice()) persistPromos(voided)
        }
        const restored = adjustStockForLines(sale.lines, 1)
        recordAudit({
          action: "status-change",
          module: "Point of Sale",
          entity: `Penjualan ${sale.saleNo}`,
          details: `Penjualan ${status === "refunded" ? "di-refund" : "di-void"} (${sale.total}). Stok dipulihkan untuk ${restored} baris. Alasan: ${ctx.reason || "-"}${ctx.approverUsername ? ` · Disetujui ${ctx.approverUsername}` : ""}.`,
          metadata: { saleNo: sale.saleNo, status, approver: ctx.approverUsername, approvalSource: ctx.approvalSource },
        })
        toast.success(`${sale.saleNo} ${status === "refunded" ? "di-refund" : "di-void"}`)
      },
    })
  }

  function returnPlanFor(sale: PosSaleRecord) {
    const requested: Record<number, number> = {}
    for (const [k, v] of Object.entries(returnQty)) {
      const n = Number(String(v).replace(",", "."))
      if (Number.isFinite(n) && n > 0) requested[Number(k)] = n
    }
    return planSaleReturn(sale, requested, getCurrencyOption(currencySettings.code).fractionDigits)
  }

  function openReturnDialog(sale: PosSaleRecord) {
    setReturnTarget(sale)
    setReturnQty({})
    setReturnReason("")
    setReturnRefundMethod(sale.paymentMethod === "cash" ? "cash" : "original")
  }

  async function submitSaleReturn() {
    const sale = returnTarget
    if (!sale) return
    if (!(await saleActionAllowed(sale, "return"))) return
    const plan = returnPlanFor(sale)
    if (!plan.ok) {
      toast.error(plan.error)
      return
    }
    if (!returnReason.trim()) {
      toast.error("Alasan retur wajib diisi")
      return
    }
    // Cash refunds leave the active shift's drawer; without one the money is booked nowhere.
    if (!shift && refundIsCash(sale.paymentMethod, returnRefundMethod)) {
      toast.error("Buka shift dulu — uang retur tunai keluar dari laci shift aktif.")
      return
    }
    // Direct mode: a retry after a timeout reuses the id (the server may have stored it; it dedups by id).
    const returnKey = `${sale.id}|${plan.lines.map((l) => `${l.lineIndex}:${l.quantity}`).join(",")}`
    const reusedReturnId = posWritesDirect() && directReturnAttemptRef.current?.key === returnKey ? directReturnAttemptRef.current.id : null
    const returnId =
      reusedReturnId ?? newReturnId()
    if (posWritesDirect()) directReturnAttemptRef.current = { key: returnKey, id: returnId }
    guardAction({
      kind: "refundSale",
      targetId: sale.id,
      title: `Retur ${plan.lines.reduce((s, l) => s + l.quantity, 0)} item dari ${sale.saleNo}`,
      amount: plan.amount,
      execute: async (ctx) => {
        const refundMethod: RefundMethod =
          returnRefundMethod === "exchange" ? "exchange" : refundIsCash(sale.paymentMethod, returnRefundMethod) ? "cash" : "original"
        const returnPayload = {
          id: returnId,
          lines: plan.lines.map((l) => ({ lineIndex: l.lineIndex, quantity: l.quantity })),
          reason: `${returnReason.trim()}${ctx.reason ? ` · ${ctx.reason}` : ""}`,
          ...(ctx.approvalId ? { approvalId: ctx.approvalId } : {}),
          ...(shift?.id ? { refundShiftId: shift.id } : {}),
          cashierUsername: shift?.cashierUsername ?? actor.username,
          refundMethod,
        }
        const direct = posWritesDirect()
        if (direct) {
          // Master / browser: the server decides first; refused or unreachable → nothing changes locally.
          if (shift && !(await announceShiftDirect(shift))) return
          try {
            await commitPosAction({ kind: "sale-return", saleId: sale.id, payload: returnPayload })
          } catch (error) {
            if (error instanceof PosWriteError && error.kind === "rejected") directReturnAttemptRef.current = null
            toast.error(`${error instanceof Error ? error.message : String(error)} Retur belum tercatat — coba lagi.`)
            return
          }
          directReturnAttemptRef.current = null
        }
        const updatedSale: PosSaleRecord = {
          ...sale,
          returnMode: "lines",
          returnedQuantities: plan.returnedQuantities,
          returnedAmount: plan.returnedAmount,
          status: plan.fully ? "refunded" : sale.status,
          // Omzet drops on the return day; the master sends the same event back on hydrate.
          returnEvents: [
            ...(sale.returnEvents ?? []),
            {
              id: returnId,
              at: new Date().toISOString(),
              amount: plan.amount,
              lines: plan.lines.map((l) => ({
                lineIndex: l.lineIndex,
                quantity: l.quantity,
                amount: l.amount,
                cost: l.quantity * (Number(sale.lines[l.lineIndex]?.unitCost) || 0),
              })),
            },
          ],
        }
        setSales(patchPosSale(sale.id, () => updatedSale))
        setOlderSales((prev) => prev.map((s) => (s.id === sale.id ? updatedSale : s)))
        // Uang retur tunai keluar dari laci shift aktif (B24/E12); non-tunai bisa kembali ke kartu/QR.
        // Tukar barang lewat laci seperti tunai: nota pengganti tunai menerima nilai ini kembali.
        if ((refundMethod === "cash" || refundMethod === "exchange") && shift) {
          setShift((prev) => (prev ? { ...prev, cashRefundTotal: (prev.cashRefundTotal ?? 0) + plan.amount } : prev))
        }
        const refundAccountId =
          refundMethod === "exchange"
            ? ensurePosDrawerAccount().id
            : sale.paymentAccountId || (refundMethod === "cash" ? ensurePosDrawerAccount().id : null)
        if (refundAccountId && plan.amount > 0) {
          const refundLedger = postPosRefundToLedger({
            accountId: refundAccountId,
            amount: plan.amount,
            saleNo: sale.saleNo,
            sale,
            cumulativeAmount: plan.returnedAmount,
          })
          if (!refundLedger.ok) {
            toast.message(
              `Retur tercatat; Kas & Bank: ${refundLedger.error}`,
            )
          }
        }
        if (!direct) pushSaleReturnToMaster(sale.id, returnPayload)
        // Nota klien jarak jauh: server sudah membalik poin (memberEffect), jangan dibalik lagi di sini.
        if (sale.memberId && !sale.memberEffect?.applied) {
          // Retur sebagian: poin diperoleh dibalik proporsional; penuh: semua + poin ditukar.
          const effect = memberReturnEffect({
            total: sale.total,
            pointsEarned: sale.pointsEarned,
            pointsRedeemed: sale.pointsRedeemed,
            returnedBefore: sale.returnedAmount,
            amount: plan.amount,
            fully: plan.fully,
          })
          if (effect.pointsEarned || effect.pointsRedeemed || effect.total) {
            const reversed = reverseSaleFromMember(loadMembers(), sale.memberId, effect)
            setMembers(reversed)
            if (!isLanSlaveDevice()) persistMembers(reversed)
          }
        }
        // Kuota promo dihitung per transaksi: dilepas saat nota diretur penuh (sama seperti refund).
        if (plan.fully && sale.promoId) {
          const nextPromos = adjustPromoUsage(loadPromos(), sale.promoId, -1)
          setPromos(nextPromos)
          if (!isLanSlaveDevice()) persistPromos(nextPromos)
        }
        if (plan.fully && sale.issuedVoucherCode) {
          const voided = loadPromos().map((promo) =>
            promo.code === sale.issuedVoucherCode && promo.usedCount === 0 ? { ...promo, active: false } : promo,
          )
          setPromos(voided)
          if (!isLanSlaveDevice()) persistPromos(voided)
        }
        const restored = adjustStockForLines(
          plan.lines.map((l) => ({ productId: l.productId, sku: l.sku, name: l.name, quantity: l.quantity, unit: l.unit, baseQuantity: l.baseQuantity })),
          1,
        )
        recordAudit({
          action: "status-change",
          module: "Point of Sale",
          entity: `Penjualan ${sale.saleNo}`,
          details: `Retur ${plan.lines.map((l) => `${l.quantity} ${l.unit ?? ""} ${l.name}`).join(", ")} = ${plan.amount}${plan.fully ? " (nota diretur penuh)" : ""}. Stok dipulihkan ${restored} baris. Alasan: ${returnReason.trim()}${ctx.approverUsername ? ` · Disetujui ${ctx.approverUsername}` : ""}.`,
          metadata: { saleNo: sale.saleNo, returnId, amount: plan.amount, lines: plan.lines, approver: ctx.approverUsername, approvalSource: ctx.approvalSource },
        })
        if (refundMethod === "exchange") {
          setPendingExchange({ returnId, saleNo: sale.saleNo, amount: plan.amount })
          toast.success(
            `Tukar barang ${sale.saleNo}: potongan ${formatMoney(plan.amount, currencySettings)} untuk nota pengganti. Scan barang pengganti, pelanggan bayar selisihnya.`,
          )
        } else {
          toast.success(`Retur ${sale.saleNo}: ${formatMoney(plan.amount, currencySettings)}`)
        }
        setReturnTarget(null)
      },
    })
  }

  function holdCurrentCart() {
    if (!ensureShift()) return
    if (cart.length === 0) return
    const bill: PosHeldBill = {
      id: `HELD-${Date.now().toString(36).toUpperCase()}`,
      label: `Nota ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
      createdAt: new Date().toISOString(),
      cashierUsername: shift?.cashierUsername ?? actor.username,
      cashierName: shift?.cashierName ?? actor.name,
      lines: cart.map((l) => ({ ...l })),
      total,
      status: "held",
    }
    const next = [bill, ...heldBills]
    setHeldBills(next)
    saveHeldBills(next)
    setCart([])
    resetPromoMember()
    setCartOpen(false)
    recordAudit({
      action: "create",
      module: "Point of Sale",
      entity: `Nota simpan ${bill.id}`,
      details: `Nota disimpan (${bill.lines.reduce((s, l) => s + l.quantity, 0)} item, total ${bill.total}).`,
      metadata: { heldBillId: bill.id, total: bill.total },
    })
    toast.success("Nota disimpan")
  }

  function resumeHeldBill(bill: PosHeldBill) {
    const doResume = (ctx: { reason: string; approverUsername: string | null; approvalSource: ApprovalSource }) => {
      if (cart.length > 0) {
        toast.error("Simpan atau kosongkan cart aktif terlebih dahulu.")
        return
      }
      const next = heldBills.filter((b) => b.id !== bill.id)
      setHeldBills(next)
      saveHeldBills(next)
      setCart(
        normalizeCartLines(
          bill.lines.map((l) => ({
            productId: l.productId,
            quantity: l.quantity,
            unit: l.unit,
          })),
        ),
      )
      setHeldOpen(false)
      recordAudit({
        action: "status-change",
        module: "Point of Sale",
        entity: `Nota simpan ${bill.id}`,
        details: `Nota simpan dilanjutkan${ctx.approverUsername ? ` dengan persetujuan ${ctx.approverUsername}` : ""}. Alasan: ${ctx.reason || "-"}.`,
        metadata: { heldBillId: bill.id, approver: ctx.approverUsername, approvalSource: ctx.approvalSource },
      })
    }
    if (bill.cashierUsername !== actor.username) {
      guardAction({ kind: "resumeOtherHeldBill", targetId: bill.id, title: `Ambil alih nota ${bill.id}`, amount: bill.total, execute: doResume })
    } else {
      doResume({ reason: "", approverUsername: null, approvalSource: "self" })
    }
  }

  function discardHeldBill(bill: PosHeldBill) {
    guardAction({
      kind: "discardHeldBill",
      targetId: bill.id,
      title: `Hapus nota simpan ${bill.id}`,
      amount: bill.total,
      execute: (ctx) => {
        const next = heldBills.map((b) =>
          b.id === bill.id
            ? { ...b, status: "discarded" as const, discardedAt: new Date().toISOString(), discardReason: ctx.reason }
            : b,
        )
        setHeldBills(next)
        saveHeldBills(next)
        recordAudit({
          action: "delete",
          module: "Point of Sale",
          entity: `Nota simpan ${bill.id}`,
          details: `Nota simpan dihapus (soft delete). Alasan: ${ctx.reason || "-"}${ctx.approverUsername ? ` · Disetujui ${ctx.approverUsername}` : " · self-approved"}.`,
          metadata: { heldBillId: bill.id, total: bill.total, approver: ctx.approverUsername, approvalSource: ctx.approvalSource },
        })
        toast.message("Nota simpan dihapus dan tercatat di audit")
      },
    })
  }

  const countedCash =
    countedCashInput.trim() === ""
      ? null
      : parseNominalInput(countedCashInput, currencySettings)
  const expectedCash = shift ? expectedShiftCash(shift, movements) : 0
  const closeVariance = countedCash !== null && Number.isFinite(countedCash) ? countedCash - expectedCash : null
  /** Supervisor/owner boleh lihat ekspektasi & penjualan tunai; kasir blind count. */
  const canSeeCashExpectation = isPrivilegedRole(actor.role)
  const closeNeedsApproval =
    // r8: hanya bila owner mengatur toleransi selisih; default (kosong) = dicatat saja.
    varianceNeedsApproval(closeVariance, cashLimits) &&
    !policy.singleOperatorMode &&
    !isPrivilegedRole(actor.role)

  async function printSaleReceipt(sale: PosSaleRecord, copyLabel?: string) {
    const company = loadCompanyInfo()
    const receiptInfoLines = [
      ...(sale.promoName
        ? [`Promo: ${sale.promoName}${sale.promoCode ? ` (${sale.promoCode})` : ""} -${sale.promoDiscount ?? 0}`]
        : []),
      ...(sale.memberName
        ? [
            `Member: ${sale.memberName}${sale.memberTier ? ` (${sale.memberTier})` : ""}`,
            ...(sale.pointsRedeemed ? [`Poin ditukar: -${sale.pointsRedeemed}`] : []),
            ...(sale.pointsEarned ? [`Poin diperoleh: +${sale.pointsEarned}`] : []),
          ]
        : []),
      ...(sale.issuedVoucherCode
        ? [
            `Voucher berikutnya: ${sale.issuedVoucherCode}`,
            `Berlaku s/d ${sale.issuedVoucherExpiresAt ?? "-"}`,
          ]
        : []),
    ]
    try {
      const outcome = await printJob(
        {
          kind: "receipt",
          documentNo: sale.saleNo,
          copyLabel,
          storeName: company.name,
          headerLines: [company.address, company.phone].filter(Boolean),
          metaLines: [
            { label: "Kasir", value: sale.cashierName },
            { label: "Register", value: sale.registerCode },
            { label: "Shift", value: sale.shiftId ?? "-" },
            { label: "Tanggal", value: new Date(sale.completedAt).toLocaleString() },
          ],
          lines: sale.lines.map((l) => ({
            name: l.unit ? `${l.name} (${l.unit})` : l.name,
            qty: l.quantity,
            unitPrice: l.unitPrice,
            lineTotal: l.lineTotal,
          })),
          footerLines: receiptInfoLines.length > 0 ? receiptInfoLines : undefined,
          total: sale.total,
          payments: [{ method: sale.paymentMethod, amount: sale.tendered }],
          change: sale.change > 0 ? sale.change : undefined,
          openDrawer: sale.paymentMethod === "cash",
        },
        "receipt",
      )
      toast.success(
        outcome.mode === "printer"
          ? `Struk ${sale.saleNo} tercetak`
          : `Struk ${sale.saleNo} diunduh sebagai ${outcome.filename} (mode browser)`,
      )
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Gagal mencetak struk")
    }
  }

  /** Alasan otomatis "Setor ke <rekening>" — hanya menimpa alasan kosong atau alasan otomatis sebelumnya. */
  function isAutoTransferReason(reason: string): boolean {
    return reason.trim() === "" || reason.startsWith("Setor ke ")
  }

  function chooseCashMoveAccount(accountId: string) {
    setCashMoveAccountId(accountId)
    const account = cashLimits.cashOutTransferAccounts.find((a) => a.accountId === accountId)
    if (account && isAutoTransferReason(cashMoveReason)) setCashMoveReason(`Setor ke ${account.label}`)
  }

  function changeCashMoveMode(mode: "expense" | "transfer") {
    setCashMoveMode(mode)
    if (mode === "expense") {
      setCashMoveAccountId("")
      if (cashMoveReason.startsWith("Setor ke ")) setCashMoveReason("")
      return
    }
    // Hanya satu rekening diizinkan → langsung dipilih agar kasir tidak perlu klik lagi.
    const only = cashLimits.cashOutTransferAccounts.length === 1 ? cashLimits.cashOutTransferAccounts[0] : null
    if (only) chooseCashMoveAccount(only.accountId)
  }

  function submitCashMovement() {
    const owned = requireOwnedShift()
    if (!owned || !cashMoveKind) return
    const amount = parseNominalInput(cashMoveAmount, currencySettings)
    // Setor/transfer: rekening hanya dari daftar yang diizinkan pemilik (server memeriksa ulang).
    let destination: CashOutDestination | undefined
    if (cashMoveKind === "cash-out" && cashMoveMode === "transfer") {
      const account = cashLimits.cashOutTransferAccounts.find((a) => a.accountId === cashMoveAccountId)
      if (cashLimits.cashOutTransferAccounts.length === 0) {
        toast.error("Belum ada rekening setoran. Minta pemilik mengatur rekening setoran di Pengaturan POS.")
        return
      }
      if (!account) {
        toast.error("Pilih rekening tujuan setoran.")
        return
      }
      destination = { kind: "bank", accountId: account.accountId, accountLabel: account.label }
    }
    if (!cashMoveReason.trim()) {
      toast.error("Alasan pergerakan kas wajib diisi.")
      return
    }
    // E08: batas wajar, tidak melebihi isi laci, PIN di atas ambang (master menegakkan hal yang sama).
    const check = evaluateCashMovement({
      kind: cashMoveKind,
      amount,
      drawerCash: expectedShiftCash(owned, movements),
      limits: cashLimits,
    })
    if (!check.ok) {
      toast.error(check.error)
      return
    }
    if (check.warning) toast.warning(check.warning)
    // Direct mode: a retry after a timeout reuses the id (the server dedups by movement id).
    const cashKey = `${owned.id}|${cashMoveKind}|${amount}|${cashMoveReason.trim()}|${destination?.accountId ?? ""}`
    const priorCash = posWritesDirect() && directCashAttemptRef.current?.key === cashKey ? directCashAttemptRef.current : null
    const movement: PosCashMovement = {
      id: priorCash?.id ?? newCashMovementId(),
      shiftId: owned.id,
      kind: cashMoveKind,
      amount,
      reason: cashMoveReason.trim(),
      actorUsername: actor.username,
      at: priorCash?.at ?? new Date().toISOString(),
      ...(destination ? { destination } : {}),
    }
    if (posWritesDirect()) directCashAttemptRef.current = { key: cashKey, id: movement.id, at: movement.at }
    if (check.needsApproval) {
      const approvers = operators.filter((o) => isPrivilegedRole(o.role))
      setApproverUsername(
        approvers.find((o) => o.username === actor.username)?.username ?? approvers[0]?.username ?? "",
      )
      setApproverPin("")
      setActionReason(reasonOptionsFor("cashOut")[0] ?? "Lainnya")
      setCashMoveKind(null)
      setPendingAction({
        kind: "cashOut",
        title: `Kas keluar ${movement.id} (di atas ${formatMoney(cashLimits.cashOutApprovalThreshold ?? 0, currencySettings)})`,
        targetId: movement.id,
        amount,
        requirement: "supervisor",
        execute: (ctx) => commitCashMovement(owned, { ...movement, ...(ctx.approvalId ? { approvalId: ctx.approvalId } : {}) }, ctx.approverUsername),
      })
      return
    }
    void commitCashMovement(owned, movement, null)
  }

  async function commitCashMovement(owned: PosShiftRecord, movement: PosCashMovement & { approvalId?: string }, approver: string | null) {
    const shiftId = owned.id
    const { kind, amount } = movement
    const direct = posWritesDirect()
    if (direct) {
      // Master / browser: the server must accept the movement first; otherwise the drawer is not touched.
      if (!(await announceShiftDirect(owned))) return
      try {
        await commitPosAction({ kind: "cash-movement", movement })
      } catch (error) {
        if (error instanceof PosWriteError && error.kind === "rejected") directCashAttemptRef.current = null
        toast.error(`${error instanceof Error ? error.message : String(error)} Pergerakan kas belum tercatat — coba lagi.`)
        return
      }
      directCashAttemptRef.current = null
    }
    setMovements(appendCashMovement(movement))
    if (!direct && posMasterEnabled()) pushCashMovementToMaster(movement)
    const ledger =
      kind === "cash-in"
        ? postPosCashInToLedger({
            amount,
            reason: movement.reason,
            movementId: movement.id,
            shiftId,
          })
        : postPosCashOutToLedger({
            amount,
            reason: movement.reason,
            movementId: movement.id,
            shiftId,
            destination: movement.destination ?? null,
          })
    if (!ledger.ok) {
      toast.message(
        `Pergerakan kas tercatat di POS, tetapi Kas & Bank gagal: ${ledger.error}`,
      )
    }
    recordAudit({
      action: "create",
      module: "Point of Sale",
      entity: `Pergerakan kas ${movement.id}`,
      details: `${kind === "cash-in" ? "Kas masuk" : "Kas keluar"} ${amount} pada shift ${shiftId}.${movement.destination ? ` ${transferToLabel(movement.destination)} (${movement.destination.accountId}).` : ""} Alasan: ${movement.reason}.${approver ? ` Disetujui ${approver}.` : ""}${ledger.ok ? " · Posting Kas & Bank OK." : ` · Kas & Bank: ${ledger.error}`}`,
      metadata: {
        movementId: movement.id,
        kind,
        amount,
        approverUsername: approver,
        ledgerOk: ledger.ok,
        ...(movement.destination ? { destinationAccountId: movement.destination.accountId, destinationLabel: movement.destination.accountLabel } : {}),
      },
    })
    setCashMoveKind(null)
    setCashMoveAmount("")
    setCashMoveReason("")
    toast.success(
      ledger.ok
        ? movement.destination
          ? `Setoran ke ${movement.destination.accountLabel} tercatat di POS dan Kas & Bank`
          : "Pergerakan kas tercatat di POS dan Kas & Bank"
        : "Pergerakan kas tercatat di POS",
    )
  }

  async function closeShift() {
    const owned = requireOwnedShift()
    if (!owned) return
    if (cart.length > 0) {
      toast.error("Kosongkan atau simpan cart aktif sebelum tutup shift.")
      return
    }
    if (activeHeldBills.length > 0) {
      toast.error("Masih ada nota simpan aktif. Lanjutkan atau hapus terlebih dahulu.")
      return
    }
    if (policy.requireCloseCount && countedCash === null) {
      toast.error("Hitungan uang laci wajib diisi sesuai kebijakan POS.")
      return
    }
    {
      const b = drawerBreakdown(owned, movements)
      if (
        isSpuriousZeroCountAgainstOpening({
          openingCash: b.openingCash,
          cashSales: b.cashSales,
          cashRefunds: b.cashRefunds,
          cashIn: b.cashIn,
          cashOut: b.cashOut,
          countedCash,
        })
      ) {
        toast.error(
          `Hitungan 0 tidak valid: belum ada transaksi, ekspektasi masih modal ${formatMoney(b.openingCash, currencySettings)}. Isi hitungan laci (= modal) atau catat Kas Keluar jika modal sudah disetor.`,
        )
        return
      }
    }
    let pendingOut = posOutboxPendingCount()
    let deadOut = posOutboxDeadCount()
    if (shiftCloseBlockedByOutbox(pendingOut, deadOut)) {
      try {
        await flushPosOutbox()
      } catch {
        /* antrean tetap tertahan */
      }
      pendingOut = posOutboxPendingCount()
      deadOut = posOutboxDeadCount()
      setOutboxPending(pendingOut)
      setOutboxDead(deadOut)
    }
    let outboxException: OutboxCloseException | null = null
    if (shiftCloseBlockedByOutbox(pendingOut, deadOut)) {
      const owner = operators.find((o) => o.username === outboxApprover)
      if (!owner || !isOwnerRole(owner.role)) {
        toast.error(
          `Masih ada ${pendingOut} nota belum ke master${deadOut ? ` dan ${deadOut} gagal` : ""}. Tutup shift butuh PIN pemilik.`,
        )
        return
      }
      if (!outboxReason.trim()) {
        toast.error("Alasan pengecualian tutup shift wajib diisi.")
        return
      }
      const okOwner = await verifyPosPin(owner.username, outboxPin)
      if (!okOwner) {
        toast.error("PIN pemilik tidak valid.")
        return
      }
      outboxException = {
        id: `ox-${Date.now().toString(36)}`,
        at: new Date().toISOString(),
        shiftId: owned.id,
        pending: pendingOut,
        dead: deadOut,
        approverUsername: owner.username,
        reason: outboxReason.trim(),
      }
      recordOutboxCloseException(outboxException)
      try {
        await flushCriticalStorage()
      } catch {
        /* pengecualian tetap di memori; dicoba lagi saat boot */
      }
    }
    let varianceApprovalId: string | undefined
    let varianceOfflineApproval: { approverUsername: string; reason: string; approvedAt: string } | undefined
    if (closeNeedsApproval) {
      const operator = operators.find((o) => o.username === closeApprover)
      if (!operator || !isPrivilegedRole(operator.role)) {
        toast.error("Selisih kas di atas toleransi toko memerlukan persetujuan supervisor/manager.")
        return
      }
      // Diverifikasi master bila terjangkau (slave); master/offline → PIN lokal, ditandai di audit.
      const master = posMasterEnabled()
        ? await verifyApprovalOnMaster({
            action: "closeShiftVariance",
            targetId: owned.id,
            approverUsername: operator.username,
            pin: closePin,
            requestedByUsername: actor.username,
            reason: closeReason,
          })
        : ({ status: "disabled" } as const)
      if (master.status === "master") {
        varianceApprovalId = master.approvalId
      } else if (master.status === "rejected") {
        toast.error("Master menolak PIN penyetuju selisih kas.")
        return
      } else {
        const okPin = await verifyPosPin(operator.username, closePin)
        if (!okPin) {
          toast.error("PIN penyetuju selisih kas tidak valid.")
          return
        }
        if (master.status === "unreachable") {
          varianceOfflineApproval = { approverUsername: operator.username, reason: closeReason, approvedAt: new Date().toISOString() }
        }
      }
    }
    const ownCloseInput = {
      shiftId: owned.id,
      countedCash,
      expectedCash,
      variance: closeVariance,
      closedByUsername: actor.username,
      forceClose: false,
      ...(varianceApprovalId ? { varianceApprovalId } : {}),
      ...(varianceOfflineApproval ? { varianceOfflineApproval } : {}),
      ...(outboxException ? { ledgerIncomplete: true } : {}),
    }
    const directOwnClose = posWritesDirect()
    if (directOwnClose) {
      // Master / browser: the server must accept the close before the shift is closed locally.
      if (!(await announceShiftDirect(owned))) return
      try {
        await commitShiftClose(ownCloseInput)
      } catch (error) {
        if (!isShiftGoneOnMaster(error)) {
          toast.error(`${error instanceof Error ? error.message : String(error)} Shift tetap terbuka — coba lagi.`)
          return
        }
      }
    }
    appendShiftHistory({
      ...owned,
      closedAt: new Date().toISOString(),
      countedCash,
      expectedCash,
      variance: closeVariance,
      closedBy: actor.username,
    })
    if (!directOwnClose) pushShiftCloseToMaster(ownCloseInput)
    recordAudit({
      action: "status-change",
      module: "Point of Sale",
      entity: `Shift ${owned.id}`,
      details: `Shift ditutup. Ekspektasi kas ${expectedCash}, hitungan ${countedCash ?? "-"}, selisih ${closeVariance ?? "-"}. Alasan: ${closeReason}${closeNeedsApproval ? ` · Disetujui ${closeApprover}` : ""}${outboxException ? ` · Pengecualian antrean oleh ${outboxException.approverUsername}: ${outboxException.reason} (${outboxException.pending} tertunda, ${outboxException.dead} gagal).` : ""}.`,
      metadata: { shiftId: owned.id, expectedCash, countedCash, variance: closeVariance },
    })
    if (printShiftReport) {
      // E13: Z-report lengkap (format Rupiah, per metode bayar, void/refund/retur, penyetuju).
      const breakdown = drawerBreakdown(owned, movements)
      const { rows: shiftSales, truncated: salesTruncated } =
        collectShiftSalesForZReport(loadPosSales(), owned.id)
      const report = buildZReport({
        shift: { ...owned, registerCode: getRegisterCode() },
        // Soft-cap scan (Phase 5) — Z-report tetap ringkasan, tanpa daftar nota.
        sales: shiftSales,
        cashRefunds: breakdown.cashRefunds,
        cashIn: breakdown.cashIn,
        cashOut: breakdown.cashOut,
        cashOutTransfers: cashOutTransferBreakdown(movements, owned.id),
        expectedCash,
        countedCash,
        variance: closeVariance,
        closedAt: new Date().toISOString(),
        closedBy: actor.name || actor.username,
        approver: closeNeedsApproval ? closeApprover : null,
        formatMoney: (value) => formatMoney(value, currencySettings),
        blindDrawer: !canSeeCashExpectation,
        salesTruncated,
      })
      try {
        await printJob(
          { ...report, storeName: loadCompanyInfo().name },
          "receipt",
        )
      } catch {
        toast.message("Laporan shift gagal dicetak, tetapi shift sudah tertutup dan tercatat.")
      }
    }
    saveActiveShift(null)
    setShift(null)
    setForeignShift(null)
    setCloseOpen(false)
    setCountedCashInput("")
    setClosePin("")
    setOutboxPin("")
    setOutboxReason("")
    toast.success(outboxException ? "Shift ditutup dengan pengecualian pemilik" : "Shift ditutup")
  }

  function addToCart(productId: string, unit?: string) {
    if (!ensureShift()) return false
    if (blockedByForeignShift) {
      toast.error("Register ini masih dipakai shift kasir lain.")
      return false
    }
    const product = catalogIndex.byId.get(productId)
    if (!product) return false

    const units = sellableUnits(product)
    if (!unit && units.length > 1) {
      setUnitPickProduct(product)
      return false
    }
    const sellUnit = unit || product.unit
    const reserved = reservedBaseForProduct(productId, sellUnit)
    const onHand = maxQtyInUnit(product, sellUnit, reserved)
    const existing = cart.find(
      (line) => line.productId === productId && line.unit === sellUnit,
    )
    const nextQty = (existing?.quantity ?? 0) + 1
    // Soft warning saja — jual tetap boleh saat stok 0/kurang (GR belakangan).
    if (nextQty > onHand) {
      toast.message(
        tx(
          `${product.name}: stock ${onHand} ${sellUnit} (sale will go negative until GR).`,
          `${product.name}: stok ${onHand} ${sellUnit} (penjualan bisa minus sampai GR diinput).`,
        ),
      )
    }

    setCart((prev) => {
      const line = prev.find(
        (item) => item.productId === productId && item.unit === sellUnit,
      )
      if (line) {
        return prev.map((item) =>
          item.productId === productId && item.unit === sellUnit
            ? { ...item, quantity: item.quantity + 1 }
            : item,
        )
      }
      return [...prev, { productId, unit: sellUnit, quantity: 1 }]
    })
    toast.message(
      tx(
        `${product.name} (${sellUnit}) added to cart.`,
        `${product.name} (${sellUnit}) ditambahkan ke keranjang.`,
      ),
    )
    refocusCatalogSearch()
    return true
  }

  const addToCartRef = React.useRef(addToCart)
  addToCartRef.current = addToCart
  const addToCartStable = React.useCallback((productId: string) => {
    addToCartRef.current(productId)
  }, [])
  const showMoreProducts = React.useCallback(() => {
    setGridLimit((n) => n + POS_GRID_STEP * 2)
  }, [])

  // Klien server-only: katalog dibaca langsung dari master (pencarian & scan), bukan salinan 30k item.
  const remoteCatalog = readsCatalogFromMaster()
  const pendingRemoteScanRef = React.useRef<string | null>(null)
  React.useEffect(() => {
    if (!remoteCatalog) return
    const q = query.trim()
    let cancelled = false
    const timer = setTimeout(() => {
      if (!cancelled) void searchCatalogRemote(q)
    }, q ? 200 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [remoteCatalog, query])

  /** Scan/Enter yang belum dikenal lokal: tanya master, lalu tambahkan begitu item masuk katalog. */
  function resolveRemoteScan(code: string) {
    const trimmed = code.trim()
    pendingRemoteScanRef.current = trimmed
    void scanCatalogRemote(trimmed).then((item) => {
      if (pendingRemoteScanRef.current !== trimmed) return
      if (item === undefined) {
        pendingRemoteScanRef.current = null
        toast.error(`Produk dengan kode "${trimmed}" tidak ditemukan.`)
      } else if (item === null) {
        pendingRemoteScanRef.current = null
        toast.error("Master tidak terjangkau — coba lagi.")
      }
    })
  }
  React.useEffect(() => {
    const code = pendingRemoteScanRef.current
    if (!code) return
    const hit = findInventoryByScanCode(inventoryItems, code)
    const product = hit ? catalogIndex.byId.get(hit.item.id) : undefined
    if (!product || !hit) return
    pendingRemoteScanRef.current = null
    if (addToCart(product.id, hit.unit)) playScanBeep()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inventoryItems, catalogIndex])

  /**
   * Barcode scanner callback. Returns `true` on success so the scanner
   * closes immediately (single-scan mode for POS speed); `false` keeps it
   * open with the code prefilled for a retry.
   */
  function handleScan(code: string): boolean {
    const hit = findInventoryByScanCode(inventoryItems, code)
    const product =
      (hit ? catalogIndex.byId.get(hit.item.id) : undefined) ??
      findByCode(catalogIndex, code) ??
      findProductByScannedCode(code, catalog, inventoryItems)
    if (!product) {
      if (remoteCatalog) {
        resolveRemoteScan(code)
        return true
      }
      toast.error(`Produk dengan kode "${code.trim()}" tidak ditemukan.`)
      return false
    }
    if (product.stock <= 0) {
      toast.message(
        tx(
          `${product.name}: stock ${product.stock} (sale allowed; GR later).`,
          `${product.name}: stok ${product.stock} (tetap bisa dijual; input GR belakangan).`,
        ),
      )
    }
    // Barcode konversi → satuan jual yang cocok; SKU/barcode dasar → satuan dasar.
    const sellUnit = hit?.unit || product.unit
    const added = addToCart(product.id, sellUnit)
    if (added) playScanBeep()
    return added
  }

  /** Enter / wedge dari kotak cari — `raw` = teks terkini (bukan deferred). */
  function submitCatalogSearch(raw: string): boolean {
    const code = raw.trim()
    if (!code) return false

    // Scanner keyboard-wedge: barcode/SKU persis → keranjang (satuan dari barcode konversi bila ada).
    const scanHit = findInventoryByScanCode(inventoryItems, code)
    if (scanHit) {
      const product = catalogIndex.byId.get(scanHit.item.id)
      if (product) {
        const added = addToCart(product.id, scanHit.unit)
        if (added) playScanBeep()
        return added
      }
    }
    const exact = findByCode(catalogIndex, code)
    if (exact) {
      const added = addToCart(exact.id, exact.unit)
      if (added) playScanBeep()
      return added
    }
    const fresh = searchCatalog(catalogIndex, code, category, { limit: 2 }).items
    if (fresh.length === 0 && remoteCatalog) {
      // Item bisa saja belum ada di himpunan kerja: master yang memutuskan (kode tepat).
      resolveRemoteScan(code)
      return true
    }
    if (fresh.length === 1) {
      return addToCart(fresh[0].id)
    }
    if (fresh.length > 1) {
      toast.message("Pilih produk yang akan ditambahkan ke keranjang.")
      return false
    }
    toast.error("Produk tidak ditemukan.")
    return false
  }

  const onCatalogQueryChange = React.useCallback((next: string) => {
    setQuery(next)
  }, [])

  function updateQuantity(productId: string, unit: string, nextQuantity: number) {
    const product = catalogIndex.byId.get(productId)
    if (!product) return
    const sellUnit = unit || product.unit

    if (nextQuantity <= 0) {
      const line = cartDetails.find(
        (l) => l.productId === productId && l.unit === sellUnit,
      )
      guardAction({
        kind: "voidLine",
        targetId: cartLineKey(productId, sellUnit),
        title: `Hapus item ${product.name} (${sellUnit})`,
        amount: line?.lineTotal ?? priceForUnit(product, sellUnit),
        execute: (ctx) => {
          setCart((prev) =>
            prev.filter(
              (l) => !(l.productId === productId && l.unit === sellUnit),
            ),
          )
          recordAudit({
            action: "delete",
            module: "Point of Sale",
            entity: `Item cart ${product.name}`,
            details: `Item ${sellUnit} dihapus dari cart. Alasan: ${ctx.reason || "-"}${ctx.approverUsername ? ` · Disetujui ${ctx.approverUsername}` : " · self-approved/allow"}.`,
            metadata: {
              productId,
              unit: sellUnit,
              amount: line?.lineTotal ?? priceForUnit(product, sellUnit),
              approver: ctx.approverUsername,
              approvalSource: ctx.approvalSource,
            },
          })
        },
      })
      return
    }
    const reserved = reservedBaseForProduct(productId, sellUnit)
    const onHand = maxQtyInUnit(product, sellUnit, reserved)
    if (nextQuantity > onHand) {
      toast.message(
        tx(
          `Stock on hand ${onHand} ${sellUnit}; selling beyond stock is allowed.`,
          `Stok on-hand ${onHand} ${sellUnit}; jual melebihi stok diizinkan.`,
        ),
      )
    }
    setCart((prev) =>
      prev.map((line) =>
        line.productId === productId && line.unit === sellUnit
          ? { ...line, quantity: nextQuantity }
          : line,
      ),
    )
  }

  function changeCartLineUnit(productId: string, fromUnit: string, toUnit: string) {
    if (fromUnit === toUnit) return
    const product = catalogIndex.byId.get(productId)
    if (!product) return
    const source = cart.find(
      (l) => l.productId === productId && l.unit === fromUnit,
    )
    if (!source) return
    const reserved = reservedBaseForProduct(productId, fromUnit)
    const onHand = maxQtyInUnit(product, toUnit, reserved)
    const nextQty = source.quantity
    if (nextQty > onHand) {
      toast.message(
        tx(
          `Stock on hand ${onHand} ${toUnit}; converting anyway.`,
          `Stok on-hand ${onHand} ${toUnit}; konversi tetap dilanjutkan.`,
        ),
      )
    }
    setCart((prev) => {
      const withoutSource = prev.filter(
        (l) => !(l.productId === productId && l.unit === fromUnit),
      )
      const existingTarget = withoutSource.find(
        (l) => l.productId === productId && l.unit === toUnit,
      )
      if (existingTarget) {
        const merged = existingTarget.quantity + nextQty
        return withoutSource.map((l) =>
          l.productId === productId && l.unit === toUnit
            ? { ...l, quantity: merged, unitPrice: undefined }
            : l,
        )
      }
      return [
        ...withoutSource,
        { productId, unit: toUnit, quantity: nextQty },
      ]
    })
  }

  function clearCart() {
    guardAction({
      kind: "clearCart",
      targetId: shift?.id ?? "cart-aktif",
      title: tx("Clear cart", "Kosongkan Keranjang"),
      amount: total,
      execute: (ctx) => {
        setCart([])
        recordAudit({
          action: "delete",
          module: "Point of Sale",
          entity: "Cart POS aktif",
          details: `Seluruh cart dikosongkan. Alasan: ${ctx.reason || "-"}${ctx.approverUsername ? ` · Disetujui ${ctx.approverUsername}` : " · self-approved/allow"}.`,
          metadata: { amount: total, approver: ctx.approverUsername, approvalSource: ctx.approvalSource },
        })
        toast.message("Keranjang dikosongkan.")
      },
    })
  }

  async function openCheckout() {
    // Master / browser write straight to the server: do not start a payment the server cannot take.
    if (posWritesDirect() && !(await preflightDirectWrite())) {
      toast.error(
        "Server toko tidak menjawab — penjualan belum bisa disimpan. Periksa aplikasi server/koneksi, lalu coba lagi.",
      )
      return
    }
    setCartOpen(false)
    refreshPaymentOptions()
    setTendered("")
    setPaymentReference("")
    setCheckoutOpen(true)
  }

  function selectPaymentAccount(accountId: string) {
    setPaymentAccountId(accountId)
    setTendered("")
    const opt = resolvePosPaymentOption(accountId)
    if (opt?.kind === "cash") {
      setPaymentReference("")
    }
  }

  function refreshPaymentOptions() {
    ensurePosDrawerAccount()
    const next = listPosPaymentOptions()
    setPaymentOptions(next)
    if (!next.some((o) => o.accountId === paymentAccountId)) {
      setPaymentAccountId(next[0]?.accountId ?? "")
    }
  }

  // Kunci sinkron (ref, bukan state): dua klik dalam satu frame membaca closure lama yang sama.
  const completingSaleRef = React.useRef(false)
  // Direct mode: identity of the last sale whose send failed/timed out (kept for an idempotent retry).
  const directReturnAttemptRef = React.useRef<{ key: string; id: string } | null>(null)
  const directCashAttemptRef = React.useRef<{ key: string; id: string; at: string } | null>(null)
  const directSaleAttemptRef = React.useRef<{ key: string; id: string; saleNo: string; completedAt: string } | null>(null)
  async function completeSale() {
    if (completingSaleRef.current) return
    completingSaleRef.current = true
    setSaleSaving(true)
    try {
      await completeSaleOnce()
    } finally {
      // Tahan sebentar agar render berikut (keranjang kosong, dialog tutup) sempat berlaku.
      setTimeout(() => {
        completingSaleRef.current = false
        setSaleSaving(false)
      }, 1200)
    }
  }

  async function completeSaleOnce() {
    if (cartDetails.length === 0) {
      toast.error(tx("Add at least one item before charging.", "Tambahkan minimal satu item sebelum membayar."))
      return
    }
    if (!paymentOption) {
      toast.error(
        tx(
          "Create a Cash & Bank account before taking payments.",
          "Buat akun Kas & Bank sebelum menerima pembayaran.",
        ),
      )
      return
    }
    if (!tenderedFilled) {
      toast.error(tx("Enter the amount tendered before completing the sale.", "Isi nominal uang diterima sebelum menyelesaikan penjualan."))
      return
    }
    if (exchangeCredit > 0 && !isCashPayment) {
      toast.error("Tukar barang: selisih dibayar tunai dari laci. Pilih metode tunai, atau batalkan tukar barang.")
      return
    }
    if (isCashPayment && tenderedValue + exchangeCredit < total) {
      toast.error(tx("Cash tendered must cover the total.", "Uang tunai harus mencukupi total."))
      return
    }
    if (requiresReference && !referenceFilled) {
      toast.error(tx("Enter a payment reference number.", "Isi nomor referensi pembayaran."))
      return
    }
    const ownedShift = ensureShift()
    if (!ownedShift || !isShiftOwner(ownedShift, actor.username)) {
      toast.error("Penjualan hanya diizinkan pada shift milik akun yang login.")
      return
    }

    const refSuffix =
      requiresReference && referenceFilled
        ? ` · Ref ${paymentReference.trim()}`
        : ""
    const registerCode = getRegisterCode()
    // Master PC / browser: write straight to the server, wait for its OK, then apply local effects.
    const direct = posWritesDirect()
    if (direct && !(await announceShiftDirect(ownedShift))) return
    // A retry of the SAME sale after a timeout must reuse id + number: the server may have stored it
    // already and dedups by id (never a double receipt).
    const attemptKey = direct
      ? JSON.stringify({
          shift: ownedShift.id,
          account: paymentOption.accountId,
          total,
          tendered: tenderedValue + exchangeCredit,
          member: selectedMember?.id ?? null,
          promo: activePromo?.eligible ? activePromo.promo.id : null,
          discount: totalDiscount,
          redeem: redeemPoints,
          exchange: pendingExchange?.returnId ?? null,
          reference: referenceFilled ? paymentReference.trim() : null,
          lines: cartDetails.map((l) => [l.productId, l.unit, l.quantity, l.unitPrice]),
        })
      : ""
    const prior =
      direct && directSaleAttemptRef.current?.key === attemptKey ? directSaleAttemptRef.current : null
    const sale: PosSaleRecord = {
      id: prior?.id ?? newSaleId(),
      saleNo: prior?.saleNo ?? allocateSaleNo(registerCode),
      registerCode,
      shiftId: ownedShift.id,
      cashierUsername: ownedShift.cashierUsername,
      cashierName: ownedShift.cashierName,
      completedAt: prior?.completedAt ?? new Date().toISOString(),
      lines: cartDetails.map((l) => {
        // No cost snapshot here: HPP is the FIFO actual cost the master draws from the purchase
        // layers when it accepts the sale (owner policy); the average helper never feeds COGS.
        return {
          productId: l.productId,
          name: l.product.name,
          sku: l.product.sku,
          quantity: l.quantity,
          unit: l.unit,
          baseQuantity: l.baseQuantity,
          unitPrice: l.unitPrice,
          lineTotal: l.lineTotal,
          ...(l.unitPrice < l.catalogPrice
            ? { priceOverride: l.priceOverride ?? { approvalId: null, source: "local" } }
            : {}),
        }
      }),
      itemCount,
      subtotal,
      tax,
      total,
      paymentMethod,
      paymentAccountId: paymentOption.accountId,
      // Tukar barang: tendered = uang tunai + nilai retur (master memeriksa tendered >= total).
      tendered: tenderedValue + exchangeCredit,
      change: isCashPayment ? Math.max(0, change) : 0,
      ...(pendingExchange
        ? { exchangeReturnId: pendingExchange.returnId, exchangeFromSaleNo: pendingExchange.saleNo, exchangeCredit }
        : {}),
      paymentReference: referenceFilled ? paymentReference.trim() : null,
      status: "completed",
      promoId: activePromo?.eligible ? activePromo.promo.id : null,
      promoCode: activePromo?.eligible ? activePromo.promo.code || null : null,
      promoName: activePromo?.eligible ? activePromo.promo.name : null,
      promoDiscount,
      memberId: selectedMember?.id ?? null,
      memberName: selectedMember?.name ?? null,
      memberCode: selectedMember?.code ?? null,
      memberTier: selectedMember ? tierLabel(memberTier(selectedMember)) : null,
      pointsRedeemed: redeemPoints,
      pointsRedeemValue: redeemValue,
      discount: totalDiscount,
      discountApproval: promoDiscount === 0 && manualDiscountAmount > 0 ? discountApproval : null,
    }
    // Poin diperoleh dihitung dari tier member sebelum transaksi ini (murni: belum ada efek samping).
    let earnedPoints = 0
    let membersAfterSale: Member[] | null = null
    if (selectedMember) {
      const applied = applySaleToMember(members, selectedMember.id, {
        total,
        pointsRedeemed: redeemPoints,
      })
      earnedPoints = applied.pointsEarned
      sale.pointsEarned = earnedPoints
      membersAfterSale = applied.members
    }
    let promosAfterSale = promos
    if (activePromo?.eligible) {
      promosAfterSale = adjustPromoUsage(promosAfterSale, activePromo.promo.id, 1)
    }
    // Voucher belanja berikutnya: program ambang tertinggi yang tercapai.
    const voucherProgram = bestVoucherProgram(loadVoucherPrograms(), total)
    if (voucherProgram) {
      const issued = issueVoucher(voucherProgram, promosAfterSale)
      if (!("error" in issued)) {
        promosAfterSale = issued.promos
        sale.issuedVoucherCode = issued.voucher.code
        sale.issuedVoucherExpiresAt = issued.voucher.expiresAt
        // Klien jarak jauh: master menyimpan voucher dari payload nota (tidak lewat sync koleksi promo).
        sale.issuedVoucherPromo = issued.promos[0] as unknown as Record<string, unknown>
      }
    }
    if (direct) {
      directSaleAttemptRef.current = { key: attemptKey, id: sale.id, saleNo: sale.saleNo, completedAt: sale.completedAt }
      try {
        await commitPosAction({ kind: "sale", sale })
      } catch (error) {
        // Not stored: no local effect, the cart stays. A refusal is final for this attempt; a
        // timeout may still have been stored, so the retry keeps the same id.
        if (error instanceof PosWriteError && error.kind === "rejected") directSaleAttemptRef.current = null
        toast.error(
          `${error instanceof Error ? error.message : "Penjualan BELUM tersimpan."} Keranjang tidak berubah — coba lagi.`,
        )
        return
      }
      directSaleAttemptRef.current = null
    }
    // Klien jarak jauh: master yang menerapkan poin/voucher dari nota (sekali per nota); di sini hanya tampilan.
    const masterAppliesSaleEffects = isLanSlaveDevice()
    if (membersAfterSale) {
      setMembers(membersAfterSale)
      if (!masterAppliesSaleEffects) persistMembers(membersAfterSale)
    }
    if (promosAfterSale !== promos) {
      setPromos(promosAfterSale)
      if (!masterAppliesSaleEffects) persistPromos(promosAfterSale)
    }
    setSales(appendPosSale(sale).slice(0, POS_SALES_UI_WINDOW))
    if (!direct) pushSaleToMaster(sale)
    const deducted = adjustStockForLines(sale.lines, -1)
    const ledger = postPosSaleToLedger({
      accountId: paymentOption.accountId,
      amount: total,
      saleNo: sale.saleNo,
      paymentLabel: paymentOption.label,
      sale,
    })
    if (!ledger.ok) {
      toast.message(
        tx(
          `Sale saved, but Cash & Bank post failed: ${ledger.error}`,
          `Penjualan tersimpan, tetapi posting Kas & Bank gagal: ${ledger.error}`,
        ),
      )
    }
    // Nota + outbox wajib sudah di disk (SQLite lokal, fsync) sebelum dinyatakan selesai.
    try {
      await flushCriticalStorage()
    } catch (error) {
      toast.error(
        `Nota ${sale.saleNo} belum terkonfirmasi di disk (${error instanceof Error ? error.message : String(error)}). Nota tetap di PC ini — jangan dijual ulang dan jangan tutup aplikasi.`,
      )
    }
    setShift({
      ...ownedShift,
      transactionCount: ownedShift.transactionCount + 1,
      cashSalesTotal: ownedShift.cashSalesTotal + (isCashPayment ? total : 0),
    })
    recordAudit({
      action: "create",
      module: "Point of Sale",
      entity: `Penjualan POS ${sale.saleNo}`,
      details: `Penjualan selesai via ${paymentOption.label} (${paymentMethod}) sebesar ${total}. Stok terpotong untuk ${deducted} baris yang cocok dengan Item Master.${sale.promoName ? ` Promo ${sale.promoName} (-${promoDiscount}).` : ""}${sale.memberName ? ` Member ${sale.memberName}: +${earnedPoints} poin${redeemPoints ? `, tukar ${redeemPoints} poin` : ""}.` : ""}${refSuffix}`,
      metadata: {
        shiftId: ownedShift.id,
        saleNo: sale.saleNo,
        total,
        paymentMethod,
        paymentAccountId: paymentOption.accountId,
        stockDeductedLines: deducted,
        promoId: sale.promoId,
        promoCode: sale.promoCode,
        memberId: sale.memberId,
        pointsEarned: earnedPoints,
        pointsRedeemed: redeemPoints,
      },
    })
    setCart([])
    setDiscountInput("")
    setApprovedDiscountValue(0)
    setDiscountApproval(null)
    resetPromoMember()
    setPendingExchange(null)
    setCheckoutOpen(false)
    setTendered("")
    setPaymentReference("")
    refreshPaymentOptions()
    setPaymentSuccess({
      saleNo: sale.saleNo,
      total: sale.total,
      change: sale.change,
      tendered: sale.tendered,
      paymentLabel: paymentOption.label,
      isCash: isCashPayment,
      sale,
    })
    if (printReceipt) await printSaleReceipt(sale)
  }

  const cartDescription =
    itemCount === 0
      ? tx("Tap a product to start", "Ketuk produk untuk mulai")
      : `${itemCount} item ${tx("in cart", "di keranjang")}`

  function renderCartLines() {
    if (cartDetails.length === 0) {
      return (
        <div className="rounded-lg border border-dashed px-3 py-10 text-center text-sm text-muted-foreground">
          {tx("Cart is empty", "Keranjang kosong")}
        </div>
      )
    }
    return (
      <ul className="flex flex-col gap-3">
        {cartDetails.map((line) => (
          <li
            key={cartLineKey(line.productId, line.unit)}
            className="flex items-start justify-between gap-3"
          >
            <div className="flex min-w-0 flex-1 items-start gap-3">
              <ProductAvatar
                product={line.product}
                className="size-8 shrink-0 sm:size-10"
                fallbackClassName="text-xs"
              />
              <div className="min-w-0">
                <p
                  className="font-medium leading-snug break-words [overflow-wrap:anywhere]"
                  data-testid="cart-line-name"
                  title={line.product.name}
                >
                  {line.product.name}
                </p>
                {promoLineIds.has(line.productId) || shortStock.has(line.productId) ? (
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    {promoLineIds.has(line.productId) ? (
                      <Badge variant="secondary">Promo</Badge>
                    ) : null}
                    {shortStock.has(line.productId) ? (
                      <Badge
                        variant="outline"
                        data-testid="cart-line-short"
                        className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                        title={tx("Exceeds system stock — will be recorded as negative stock", "Melebihi stok sistem — akan tercatat stok minus")}
                      >
                        {tx("Low stock", "Stok kurang")} ({shortStock.get(line.productId)?.onHand})
                      </Badge>
                    ) : null}
                  </div>
                ) : null}
                {sellableUnits(line.product).length > 1 ? (
                  <Select
                    value={line.unit}
                    onValueChange={(nextUnit) =>
                      changeCartLineUnit(line.productId, line.unit, nextUnit)
                    }
                  >
                    <SelectTrigger
                      size="sm"
                      className="mt-1 h-7 w-auto min-w-20 gap-1 px-2 text-xs"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {sellableUnits(line.product).map((u) => (
                        <SelectItem key={u} value={u}>
                          {unitLabel(u)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    {unitLabel(line.unit)}
                  </p>
                )}
                <button
                  type="button"
                  className="text-left text-xs text-muted-foreground tabular-nums underline-offset-2 hover:underline"
                  title="Override harga (perlu persetujuan sesuai kebijakan)"
                  onClick={() =>
                    setOverrideLine({
                      productId: line.productId,
                      unit: line.unit,
                      name: `${line.product.name} (${unitLabel(line.unit)})`,
                      value: formatNominalDisplay(line.unitPrice, currencySettings),
                    })
                  }
                >
                  {formatMoney(line.unitPrice, currencySettings)} / {unitLabel(line.unit)}
                  {line.unitPrice !== line.catalogPrice ? "· harga diubah" : ""}
                </button>
              </div>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  onClick={() =>
                    updateQuantity(line.productId, line.unit, line.quantity - 1)
                  }
                  aria-label={`Kurangi ${line.product.name}`}
                >
                  <MinusIcon />
                </Button>
                <span className="min-w-7 text-center text-sm tabular-nums">
                  {line.quantity}
                </span>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="outline"
                  onClick={() =>
                    updateQuantity(line.productId, line.unit, line.quantity + 1)
                  }
                  aria-label={`Tambah ${line.product.name}`}
                >
                  <PlusIcon />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  className="text-destructive hover:text-destructive"
                  onClick={() => updateQuantity(line.productId, line.unit, 0)}
                  aria-label={`Hapus ${line.product.name}`}
                >
                  <Trash2Icon />
                </Button>
              </div>
              <span className="text-sm font-medium tabular-nums">
                {formatMoney(line.lineTotal, currencySettings)}
              </span>
            </div>
          </li>
        ))}
      </ul>
    )
  }

  function renderCartFooter() {
    return (
      <>
        <div className="space-y-1.5 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Subtotal</span>
            <span className="tabular-nums">
              {formatMoney(subtotal, currencySettings)}
            </span>
          </div>
          {promoDiscount > 0 && activePromo ? (
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                Promo {activePromo.promo.name}
                {activePromo.promo.code ? ` (${activePromo.promo.code})` : ""}
              </span>
              <span className="tabular-nums">−{formatMoney(promoDiscount, currencySettings)}</span>
            </div>
          ) : discountAmount > 0 ? (
            <div className="flex justify-between">
              <span className="text-muted-foreground">{manualDiscountLabel}</span>
              <span className="tabular-nums">−{formatMoney(discountAmount, currencySettings)}</span>
            </div>
          ) : null}
          {redeemValue > 0 ? (
            <div className="flex justify-between">
              <span className="text-muted-foreground">Tukar poin ({redeemPoints.toLocaleString()})</span>
              <span className="tabular-nums">−{formatMoney(redeemValue, currencySettings)}</span>
            </div>
          ) : null}
          {taxSettings.enabled ? (
            <div className="flex justify-between">
              <span className="text-muted-foreground">
                {formatTaxLineLabel(taxSettings)}
              </span>
              <span className="tabular-nums">
                {formatMoney(tax, currencySettings)}
              </span>
            </div>
          ) : null}
          <div className="flex justify-between text-base font-semibold">
            <span>Total</span>
            <span className="tabular-nums">
              {formatMoney(total, currencySettings)}
            </span>
          </div>
          {selectedMember || promoDiscount > 0 || discountAmount > 0 ? (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {selectedMember ? (
                <Badge variant="secondary" className="max-w-full truncate">
                  {selectedMember.name}
                </Badge>
              ) : null}
              {promoDiscount > 0 && activePromo ? (
                <Badge variant="outline">
                  Promo {activePromo.promo.code || activePromo.promo.name}
                </Badge>
              ) : discountAmount > 0 ? (
                <Badge variant="outline">{manualDiscountLabel}</Badge>
              ) : null}
            </div>
          ) : (
            <p className="text-muted-foreground text-xs">
              {tx(
                "Member, promo & discount are set when you pay.",
                "Member, promo & diskon diatur saat Bayar.",
              )}
            </p>
          )}
        </div>
        <div className="grid gap-2">
          <Button
            type="button"
            className="w-full"
            disabled={cartDetails.length === 0}
            onClick={openCheckout}
          >
            {tx("Charge", "Bayar")} {formatMoney(total, currencySettings)}
          </Button>
          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={cart.length === 0}
              onClick={holdCurrentCart}
            >
              <PauseIcon data-icon="inline-start" />
              {tx("Hold", "Simpan Nota")}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              disabled={cart.length === 0}
              onClick={clearCart}
            >
              {tx("Clear cart", "Kosongkan")}
            </Button>
          </div>
        </div>
      </>
    )
  }

  return (
    <ShellMainContent className="flex max-w-[1600px] min-h-0 flex-1 flex-col overflow-hidden py-4 md:py-6">
      {/* Desktop: 2 kolom — kiri header+produk (scroll produk), kanan cart stretch */}
      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row lg:items-stretch lg:gap-6">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
          <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-tight">
                  Kasir: {shift ? cashierName : sessionUser.name.trim() || actor.name || "—"}
                </h2>
                {foreignShift ? (
                  <Badge variant="destructive" className="gap-1">
                    <UserRoundIcon className="size-3" />
                    Shift {foreignShift.cashierName} aktif di perangkat ini
                  </Badge>
                ) : null}
                {outboxPending > 0 || outboxDead > 0 ? (
                  <Badge variant={outboxDead > 0 ? "destructive" : "secondary"} className="tabular-nums">
                    {outboxPending > 0 ? `${outboxPending} nota belum ke master` : "Nota gagal ke master"}
                    {outboxDead > 0 ? ` · ${outboxDead} gagal` : ""}
                  </Badge>
                ) : null}
                {shiftConflict ? (
                  <Badge variant="destructive" data-testid="pos-shift-conflict" title={`Shift lokal ${shiftConflict.localShiftId}`}>
                    Sync ditahan: shift {shiftConflict.activeShift.id} milik {shiftConflict.activeShift.cashierName} masih terbuka di master
                  </Badge>
                ) : null}
              </div>
              <p className="text-sm text-muted-foreground">
                {foreignShift
                  ? `Perangkat ini masih punya shift terbuka milik ${foreignShift.cashierName} (${foreignShift.id}). Akun Anda tidak dapat bertransaksi sampai shift itu ditutup.`
                  : shift
                  ? canSeeCashExpectation
                    ? `Shift ${shift.id}${shift.virtual ? " (virtual)" : ""} dibuka ${formatShiftOpenedAt(shift.openedAt)} · ${shift.transactionCount} transaksi · Modal ${formatMoney(shift.openingCash, currencySettings)} · Ekspektasi kas ${formatMoney(expectedCash, currencySettings)}`
                    : `Shift ${shift.id}${shift.virtual ? " (virtual)" : ""} dibuka ${formatShiftOpenedAt(shift.openedAt)} · ${shift.transactionCount} transaksi · Modal ${formatMoney(shift.openingCash, currencySettings)}`
                  : policy.shiftMode === "manual"
                    ? "Belum ada shift aktif di perangkat ini — buka shift untuk mulai bertransaksi"
                    : "Shift akan dibuka otomatis pada transaksi pertama"}
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {shift && !foreignShift ? (
                  <>
                    <Button type="button" size="sm" variant="outline" onClick={() => setHeldOpen(true)}>
                      <PauseIcon /> Nota Simpan ({activeHeldBills.length})
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setCashMoveKind("cash-in")}>
                      Kas Masuk
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setCashMoveKind("cash-out")}>
                      Kas Keluar
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setHistoryOpen(true)}>
                      Riwayat
                    </Button>
                    <Button type="button" size="sm" variant="outline" onClick={() => setCloseOpen(true)}>
                      Tutup Shift
                    </Button>
                  </>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setShortcutsHelpOpen(true)}
                  title="F1"
                >
                  <KeyboardIcon /> {tx("Shortcuts", "Pintasan")} (F1)
                </Button>
              </div>
            </div>
            <Sheet open={cartOpen} onOpenChange={setCartOpen}>
              <SheetTrigger asChild>
                <Button
                  ref={cartButtonRef}
                  type="button"
                  variant="outline"
                  className="relative shrink-0 lg:hidden"
                >
                  <ShoppingCartIcon />
                  Keranjang
                  {itemCount > 0 ? (
                    <Badge className="ms-1 tabular-nums">{itemCount}</Badge>
                  ) : null}
                </Button>
              </SheetTrigger>
              <SheetContent
                side="right"
                className="flex h-full w-full flex-col gap-0 p-0 sm:max-w-md lg:hidden"
              >
                <SheetHeader className="shrink-0 border-b p-4 pr-12 text-start">
                  <SheetTitle>{tx("Current sale", "Penjualan saat ini")}</SheetTitle>
                  <SheetDescription>{cartDescription}</SheetDescription>
                </SheetHeader>
                <div className="min-h-0 flex-1 overflow-y-auto p-4">{renderCartLines()}</div>
                <SheetFooter className="mt-auto shrink-0 gap-3 border-t p-4 sm:flex-col">
                  {renderCartFooter()}
                </SheetFooter>
              </SheetContent>
            </Sheet>
          </div>

          {foreignShift ? (
            <Card className="shrink-0 border-amber-500/50 bg-amber-500/5">
              <CardHeader className="gap-3">
                <div className="flex flex-wrap items-start gap-2">
                  <InfoIcon className="mt-0.5 size-5 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div className="min-w-0 flex-1 space-y-1">
                    <CardTitle className="text-base">
                      Shift aktif milik user lain di perangkat ini
                    </CardTitle>
                    <CardDescription>
                      Jangan buka shift baru. Transaksi, kas masuk/keluar, dan tutup shift hanya untuk
                      pemilik shift — kecuali supervisor menutup paksa dengan PIN.
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="grid gap-4">
                <dl className="grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-muted-foreground">Kasir pemilik</dt>
                    <dd className="font-medium">
                      {foreignShift.cashierName}{" "}
                      <span className="text-muted-foreground">({foreignShift.cashierUsername})</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">ID Shift</dt>
                    <dd className="font-mono text-xs sm:text-sm">{foreignShift.id}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Dibuka</dt>
                    <dd>{formatShiftOpenedAt(foreignShift.openedAt)}</dd>
                  </div>
                  <div>
                    <dt className="text-muted-foreground">Ringkasan</dt>
                    <dd>
                      {foreignShift.transactionCount} transaksi · Modal{" "}
                      {formatMoney(foreignShift.openingCash, currencySettings)}
                      {canSeeCashExpectation
                        ? ` · Ekspektasi ${formatMoney(expectedShiftCash(foreignShift, movements), currencySettings)}`
                        : ""}
                    </dd>
                  </div>
                </dl>
                {isPrivilegedRole(actor.role) ? (
                  <div className="grid gap-3 border-t pt-3 sm:grid-cols-[1fr_auto] sm:items-end">
                    <div className="grid gap-2">
                      <Label htmlFor="pos-takeover-pin">
                        PIN pemilik shift atau PIN supervisor (tutup paksa)
                      </Label>
                      <Input
                        id="pos-takeover-pin"
                        type="password"
                        autoComplete="off"
                        inputMode="numeric"
                        maxLength={6}
                        value={takeoverPin}
                        onChange={(e) => setTakeoverPin(e.target.value.replace(/\D/g, ""))}
                        placeholder="••••••"
                      />
                    </div>
                    <Button type="button" variant="destructive" onClick={() => void forceCloseForeignShift()}>
                      Tutup Shift Kasir Lain
                    </Button>
                  </div>
                ) : (
                  <p className="border-t pt-3 text-sm text-muted-foreground">
                    Minta {foreignShift.cashierName} login kembali untuk menutup shift, atau hubungi supervisor.
                  </p>
                )}
              </CardContent>
            </Card>
          ) : null}

          {!shift && !foreignShift && policy.shiftMode === "manual" ? (
            <Card className="shrink-0 overflow-visible">
              <CardHeader>
                <CardTitle>Buka Shift Kasir</CardTitle>
                <CardDescription>
                  Shift hanya atas nama akun yang sedang login. Kebijakan: preset {policy.preset}.
                </CardDescription>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_12rem_auto] sm:items-end">
                <div className="grid min-w-0 gap-2">
                  <Label htmlFor="pos-open-cashier">Kasir</Label>
                  <SearchableSelect
                    value={openCashier || actor.username || undefined}
                    onValueChange={setOpenCashier}
                    disabled
                    id="pos-open-cashier"
                    className="w-full"
                    placeholder={actor.name || sessionUser.name || "Kasir"}
                    options={(operators.some((op) => op.username === actor.username)
                        ? operators.filter((op) => op.username === actor.username)
                        : [
                            {
                              username: actor.username || "kasir",
                              name:
                                actor.name ||
                                sessionUser.name ||
                                actor.username ||
                                "Kasir",
                              role: actor.role ?? "—",
                            },
                          ]
                      ).map((op) => ({ value: op.username, label: `${op.name} (${op.role})` }))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pos-opening-cash">
                    Modal awal
                    {policy.requireOpeningCash ? " (wajib)" : " (opsional)"}
                  </Label>
                  <OpeningCashInput
                    id="pos-opening-cash"
                    valueRef={openingCashRef}
                    defaultValue={openingCashRef.current}
                    currencySettings={currencySettings}
                  />
                </div>
                <Button type="button" className="sm:self-end" onClick={() => void openShift()}>
                  <PlayIcon /> Buka Shift
                </Button>
              </CardContent>
            </Card>
          ) : null}

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <SearchableSelect
              value={category}
              onValueChange={(value) => setCategory(value as ProductCategory)}
              className="w-[8.5rem] shrink-0"
              aria-label="Saring per kategori"
              placeholder="Kategori"
              options={categoryOptions.map((item) => ({ value: item.value, label: item.label }))}
            />
            <PosCatalogSearch
              inputRef={searchInputRef}
              placeholder={tx(
                "Search name, SKU, or barcode…",
                "Cari nama, SKU, atau barcode…",
              )}
              onQueryChange={onCatalogQueryChange}
              onNavigate={navigateCatalogHighlight}
              gridNavActive={highlightIndex >= 0}
              onEnter={(raw) => {
                if (highlightIndex >= 0 && products[highlightIndex]) {
                  const added = addToCart(products[highlightIndex]!.id)
                  if (added) {
                    setHighlightIndex(-1)
                    setSearchEpoch((n) => n + 1)
                    setQuery("")
                  }
                  return
                }
                if (submitCatalogSearch(raw)) {
                  // Remount search agar kotak kosong tanpa setState sinkron berat.
                  setHighlightIndex(-1)
                  setSearchEpoch((n) => n + 1)
                  setQuery("")
                }
              }}
              key={searchEpoch}
            />
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="icon"
                  variant="outline"
                  className="shrink-0"
                  aria-label="Pindai barcode"
                  title="Pindai barcode"
                  onClick={() => setScannerOpen(true)}
                >
                  <ScanBarcodeIcon />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Pindai barcode</TooltipContent>
            </Tooltip>
          </div>

          <FadeScrollArea contentClassName="pb-3">
            <PosProductGrid
              products={products}
              currencySettings={currencySettings}
              onAdd={addToCartStable}
              shownCount={products.length}
              totalCount={catalogTotalCount}
              onShowMore={showMoreProducts}
              activeIndex={highlightIndex}
              onColumnsChange={onGridColumnsChange}
              catalogLoading={!catalogReady}
            />
          </FadeScrollArea>
        </div>

        <aside
          className="bg-card text-card-foreground hidden w-full shrink-0 flex-col overflow-hidden rounded-xl border shadow-sm lg:flex lg:min-h-0 lg:w-[22rem] lg:self-stretch xl:w-[24rem]"
          aria-label={tx("Current sale", "Penjualan saat ini")}
        >
          <div className="shrink-0 border-b p-4">
            <h3 className="font-semibold leading-none tracking-tight">
              {tx("Current sale", "Penjualan saat ini")}
            </h3>
            <p className="text-muted-foreground mt-1.5 text-sm">{cartDescription}</p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{renderCartLines()}</div>
          <div className="mt-auto shrink-0 space-y-3 border-t p-4">{renderCartFooter()}</div>
        </aside>
      </div>

      <BarcodeScannerDialog
        open={scannerOpen}
        onOpenChange={setScannerOpen}
        onScan={handleScan}
      />

      <Dialog open={checkoutOpen} onOpenChange={setCheckoutOpen}>
        {checkoutOpen ? (
        <DialogContent className="flex max-h-[90vh] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg">
          <DialogHeader className="shrink-0 border-b px-6 py-4 text-start">
            <DialogTitle>{tx("Complete sale", "Selesaikan Penjualan")}</DialogTitle>
            <DialogDescription>
              {tx(
                `Confirm payment for ${itemCount} item(s).`,
                `Konfirmasi pembayaran ${itemCount} item.`,
              )}
            </DialogDescription>
          </DialogHeader>
          <div
            className="mx-6 mt-4 rounded-xl border bg-muted/40 px-4 py-4 text-center"
            data-testid="checkout-total-hero"
          >
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {tx("Cart total", "Total belanja")}
            </p>
            <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">
              {formatMoney(total, currencySettings)}
            </p>
          </div>
          {shortStock.size > 0 ? (
            <div
              data-testid="checkout-short-stock"
              className="mx-6 mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300"
            >
              {tx("Selling beyond system stock:", "Jual melebihi stok sistem:")}{" "}
              {[...shortStock.values()]
                .map((s) => `${s.name} (${tx("stock", "stok")} ${s.onHand}, ${tx("sold", "dijual")} ${s.need} ${s.unit})`)
                .join("; ")}
              . {tx("Stock will go negative and be flagged for review.", "Stok akan tercatat minus dan masuk Pengecualian POS untuk dicek.")}
            </div>
          ) : null}

          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-4">
            <div className="grid gap-2 rounded-lg border p-3">
              <div className="flex items-center justify-between gap-2">
                <Label>Member</Label>
                {selectedMember ? (
                  <Button type="button" size="sm" variant="ghost" onClick={clearMember}>
                    Lepas
                  </Button>
                ) : (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setQuickMemberName("")
                      setQuickMemberPhone(memberQuery)
                      setQuickMemberOpen(true)
                    }}
                  >
                    + Member Baru
                  </Button>
                )}
              </div>
              {selectedMember ? (
                <div className="text-sm">
                  <p className="font-medium">
                    {selectedMember.name}{" "}
                    <Badge variant="secondary">{tierLabel(memberTier(selectedMember))}</Badge>
                  </p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {selectedMember.code} · {selectedMember.points.toLocaleString()} poin · transaksi ini +{pointsEarnedPreview} poin
                  </p>
                  {!loyaltyConfig.configured ? (
                    <p className="mt-2 text-xs text-muted-foreground" data-testid="pos-loyalty-unset">
                      Program loyalti belum diatur — poin belum diperoleh/ditukar. Owner dapat mengaturnya di halaman Member.
                    </p>
                  ) : (
                  <div className="mt-2 flex items-end gap-2">
                    <div className="grid flex-1 gap-1">
                      <Label htmlFor="pos-redeem-points">Tukar poin (1 poin = {formatMoney(loyaltyConfig.pointValue, currencySettings)})</Label>
                      <Input
                        id="pos-redeem-points"
                        type="number"
                        min={0}
                        max={selectedMember.points}
                        step={1}
                        value={redeemPointsInput}
                        onChange={(e) => setRedeemPointsInput(e.target.value)}
                        placeholder="0"
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => setRedeemPointsInput(String(selectedMember.points))}
                    >
                      Maks
                    </Button>
                  </div>
                  )}
                </div>
              ) : (
                <div className="grid gap-1.5">
                  <Input
                    value={memberQuery}
                    onChange={(e) => setMemberQuery(e.target.value)}
                    placeholder="Cari nama / kode / no. telepon member…"
                    aria-label="Cari member"
                  />
                  {memberQuery.trim() ? (
                    <div className="grid gap-1">
                      {searchMembers(members, memberQuery)
                        .filter((member) => member.status === "active")
                        .slice(0, 5)
                        .map((member) => (
                          <button
                            key={member.id}
                            type="button"
                            className="flex items-center justify-between rounded-md border px-2.5 py-1.5 text-left text-sm hover:bg-muted/50"
                            onClick={() => selectMember(member)}
                          >
                            <span className="min-w-0 truncate">
                              {member.name}{" "}
                              <span className="text-xs text-muted-foreground">{member.phone}</span>
                            </span>
                            <Badge variant="secondary">{tierLabel(memberTier(member))}</Badge>
                          </button>
                        ))}
                      {searchMembers(members, memberQuery).filter((m) => m.status === "active").length === 0 ? (
                        <p className="text-xs text-muted-foreground">
                          Member tidak ditemukan — gunakan + Member Baru untuk mendaftarkan.
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              )}
            </div>

            <div className="grid gap-2">
              <div className="flex items-end gap-2">
                <div className="grid flex-1 gap-1">
                  <Label htmlFor="pos-promo-code">Kode promo</Label>
                  <Input
                    id="pos-promo-code"
                    value={promoCodeInput}
                    onChange={(e) => setPromoCodeInput(e.target.value.toUpperCase())}
                    placeholder="HEMAT10"
                    className="font-mono"
                  />
                </div>
                <Button type="button" variant="outline" disabled={!promoCodeInput.trim() || cartDetails.length === 0} onClick={applyPromoCode}>
                  Pakai
                </Button>
                {appliedPromoId ? (
                  <Button type="button" variant="ghost" onClick={removeAppliedPromo}>
                    Hapus
                  </Button>
                ) : null}
              </div>
              {promoMessage ? (
                <p className={promoMessage.ok ? "text-xs text-emerald-600 dark:text-emerald-400" : "text-xs text-destructive"}>
                  {promoMessage.text}
                </p>
              ) : activePromo?.eligible && !appliedPromoId ? (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">
                  Promo otomatis: {activePromo.promo.name} −{formatMoney(activePromo.discount, currencySettings)}
                </p>
              ) : null}
              {promoDiscount > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Promo aktif menggantikan diskon manual pada transaksi ini.
                </p>
              ) : null}
              {promoOffers.map((offer) => {
                const reward = catalog.find((item) => item.id === offer.promo.redeemItemId)
                if (!reward) return null
                return (
                  <div
                    key={offer.promo.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-dashed border-emerald-600/40 bg-emerald-500/5 px-2.5 py-2"
                  >
                    <p className="min-w-0 text-xs">
                      <span className="font-medium">
                        {offer.promo.kind === "free-gift" ? "Hadiah gratis" : "Tebus murah"}:
                      </span>{" "}
                      {offer.promo.name} — tambahkan {reward.name}
                      {offer.promo.kind === "redeem-cheap"
                        ? ` seharga ${formatMoney(offer.promo.value, currencySettings)}`
                        : ""}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="shrink-0"
                      onClick={() => {
                        addToCart(offer.promo.redeemItemId)
                        setAppliedPromoId(offer.promo.id)
                        toast.success(`${reward.name} ditambahkan — promo diterapkan`)
                      }}
                    >
                      Tambah
                    </Button>
                  </div>
                )
              })}
            </div>

            <div className="flex items-end gap-2">
              <div className="grid flex-1 gap-1">
                <Label htmlFor="pos-discount">
                  Diskon manual ({discountMode === "percent" ? "%" : "Rp"})
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    id="pos-discount"
                    type="number"
                    min={0}
                    max={discountMode === "percent" ? 100 : undefined}
                    value={discountInput}
                    onChange={(e) => setDiscountInput(e.target.value)}
                    placeholder="0"
                    disabled={promoDiscount > 0}
                  />
                  <DiscountKindToggle
                    value={discountMode}
                    onChange={setDiscountMode}
                    disabled={promoDiscount > 0}
                  />
                </div>
              </div>
              <Button type="button" variant="outline" disabled={cartDetails.length === 0 || promoDiscount > 0} onClick={applyDiscount}>
                Terapkan
              </Button>
            </div>
            {promoDiscount === 0 && discountMode === "percent" && discountPreviewAmount > 0 ? (
              <p className="text-xs text-muted-foreground tabular-nums">
                Setara −{formatMoney(discountPreviewAmount, currencySettings)}
              </p>
            ) : null}
            {promoDiscount === 0 && discountAmount > 0 ? (
              <p className="text-xs text-muted-foreground tabular-nums">
                {manualDiscountLabel}: −{formatMoney(discountAmount, currencySettings)}
              </p>
            ) : discountPending ? (
              <p className="text-xs text-amber-600 dark:text-amber-400">
                Diskon belum diterapkan — tekan Terapkan sebelum checkout.
              </p>
            ) : null}

            <div className="grid gap-2">
              <Label id="payment-method-label">{tx("Payment method", "Metode pembayaran")}</Label>
              <p className="text-muted-foreground text-xs">
                {tx(
                  "From Cash & Bank accounts (Finance).",
                  "Dari akun Kas & Bank (Keuangan).",
                )}
              </p>
              <div
                role="group"
                aria-labelledby="payment-method-label"
                className="grid grid-cols-2 gap-2 sm:grid-cols-3"
              >
                {paymentOptions.length === 0 ? (
                  <p className="text-destructive col-span-full text-sm">
                    {tx(
                      "No active Cash & Bank account. Add one in Finance → Cash & Bank.",
                      "Belum ada akun Kas & Bank aktif. Tambahkan di Keuangan → Kas & Bank.",
                    )}
                  </p>
                ) : (
                  paymentOptions.map((method) => (
                    <Button
                      key={method.accountId}
                      type="button"
                      variant={
                        paymentAccountId === method.accountId ? "default" : "outline"
                      }
                      className="h-auto min-h-10 px-2 py-2.5 text-sm"
                      aria-pressed={paymentAccountId === method.accountId}
                      onClick={() => selectPaymentAccount(method.accountId)}
                    >
                      <span className="flex flex-col items-start gap-0.5 text-left">
                        <span>{method.label}</span>
                        <span className="text-[10px] font-normal opacity-80">
                          {method.kind === "cash"
                            ? tx("Cash", "Kas")
                            : tx("Bank / e-wallet", "Bank / e-wallet")}
                        </span>
                      </span>
                    </Button>
                  ))
                )}
              </div>
            </div>

            {pendingExchange ? (
              <div className="grid gap-1 rounded-lg border border-primary/40 bg-primary/5 p-2 text-sm" data-testid="pos-exchange-credit">
                <div className="flex items-center justify-between gap-2">
                  <span>
                    Tukar barang dari {pendingExchange.saleNo}: potongan {formatMoney(exchangeCredit, currencySettings)}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setPendingExchange(null)
                      toast.message(
                        `Tukar barang dibatalkan — nilai retur ${formatMoney(exchangeCredit, currencySettings)} dibayarkan tunai dari laci.`,
                      )
                    }}
                  >
                    Batalkan
                  </Button>
                </div>
                <span className="text-xs text-muted-foreground">
                  {total >= exchangeCredit
                    ? `Selisih dibayar tunai: ${formatMoney(total - exchangeCredit, currencySettings)}`
                    : `Nota pengganti lebih murah: kembalikan ${formatMoney(exchangeCredit - total, currencySettings)} dari laci`}
                </span>
              </div>
            ) : null}

            <div className="grid gap-2">
              <Label htmlFor="tendered">
                {isCashPayment
                  ? tx("Amount tendered", "Uang diterima")
                  : tx("Amount", "Nominal")}
              </Label>
              <AmountInput
                id="tendered"
                currencySettings={currencySettings}
                placeholder={formatAmountInput(total, currencySettings)}
                value={tendered}
                onValueChange={setTendered}
              />
              <div className="flex flex-wrap gap-1.5">
                {quickTenders.map((amount) => (
                  <Button
                    key={amount}
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 px-2.5 text-xs tabular-nums"
                    onClick={() =>
                      setTendered(formatAmountInput(amount, currencySettings))
                    }
                  >
                    {formatMoney(amount, currencySettings)}
                  </Button>
                ))}
              </div>
              {isCashPayment ? (
                <p
                  className={cn(
                    "text-sm tabular-nums",
                    change < 0
                      ? "text-destructive"
                      : change > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-muted-foreground",
                  )}
                >
                  {tx("Change due", "Kembalian")}: {formatMoney(change, currencySettings)}
                </p>
              ) : null}
            </div>

            {requiresReference ? (
              <div className="grid gap-2">
                <Label htmlFor="payment-reference">{tx("Reference number", "Nomor referensi")}</Label>
                <Input
                  id="payment-reference"
                  autoComplete="off"
                  placeholder="Auth / transaction ID"
                  value={paymentReference}
                  onChange={(event) =>
                    setPaymentReference(event.target.value)
                  }
                />
              </div>
            ) : null}

            <div className="rounded-lg border bg-muted/50 px-3 py-3">
              {promoDiscount > 0 && activePromo ? (
                <div className="text-muted-foreground mb-1 flex justify-between text-xs">
                  <span>Promo {activePromo.promo.name}</span>
                  <span className="tabular-nums">−{formatMoney(promoDiscount, currencySettings)}</span>
                </div>
              ) : discountAmount > 0 ? (
                <div className="text-muted-foreground mb-1 flex justify-between text-xs">
                  <span>{manualDiscountLabel}</span>
                  <span className="tabular-nums">−{formatMoney(discountAmount, currencySettings)}</span>
                </div>
              ) : null}
              {redeemValue > 0 ? (
                <div className="text-muted-foreground mb-1 flex justify-between text-xs">
                  <span>Tukar poin</span>
                  <span className="tabular-nums">−{formatMoney(redeemValue, currencySettings)}</span>
                </div>
              ) : null}
              <div className="flex items-end justify-between gap-3">
                <span className="text-sm font-medium">{tx("Amount due", "Total bayar")}</span>
                <span className="text-2xl font-bold tabular-nums sm:text-3xl">
                  {formatMoney(total, currencySettings)}
                </span>
              </div>
            </div>

            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="pos-print-receipt">{tx("Print receipt", "Cetak struk")}</Label>
                <p className="text-muted-foreground text-xs">
                  {tx("Receipt printer from Settings → Printing (browser downloads a .prn file).", "Printer struk dari Pengaturan → Pencetakan (di browser menjadi file .prn).")}
                </p>
              </div>
              <Switch id="pos-print-receipt" checked={printReceipt} onCheckedChange={setPrintReceipt} />
            </div>
          </div>

          <DialogFooter className="shrink-0 border-t px-6 py-4 sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setCheckoutOpen(false)}
            >
              {tx("Cancel", "Batal")}
            </Button>
            <Button
              type="button"
              disabled={!canCompleteSale}
              onClick={completeSale}
            >
              {tx("Complete sale", "Selesaikan Penjualan")}
            </Button>
          </DialogFooter>
        </DialogContent>
        ) : null}
      </Dialog>

      <Dialog
        open={paymentSuccess !== null}
        onOpenChange={(open) => {
          if (!open) setPaymentSuccess(null)
        }}
      >
        {paymentSuccess ? (
          <DialogContent
            className="sm:max-w-md"
            data-testid="payment-success-dialog"
          >
            <DialogHeader className="items-center text-center sm:text-center">
              <div className="bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 mb-2 flex size-14 items-center justify-center rounded-full">
                <CircleCheckIcon className="size-8" aria-hidden />
              </div>
              <DialogTitle className="text-xl">
                {tx("Payment successful", "Pembayaran berhasil")}
              </DialogTitle>
              <DialogDescription>
                {paymentSuccess.saleNo} · {paymentSuccess.paymentLabel}
              </DialogDescription>
            </DialogHeader>
            <div className="rounded-xl border bg-muted/40 px-4 py-5 text-center">
              <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                {tx("Cart total", "Total belanja")}
              </p>
              <p className="mt-1 text-3xl font-bold tracking-tight tabular-nums sm:text-4xl">
                {formatMoney(paymentSuccess.total, currencySettings)}
              </p>
              {paymentSuccess.isCash ? (
                <div className="text-muted-foreground mt-3 grid gap-1 text-sm tabular-nums">
                  <p>
                    {tx("Tendered", "Diterima")}:{" "}
                    {formatMoney(paymentSuccess.tendered, currencySettings)}
                  </p>
                  <p
                    className={cn(
                      "text-base font-semibold",
                      paymentSuccess.change > 0
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "",
                    )}
                  >
                    {tx("Change due", "Kembalian")}:{" "}
                    {formatMoney(paymentSuccess.change, currencySettings)}
                  </p>
                </div>
              ) : null}
            </div>
            <DialogFooter className="sm:justify-center">
              <Button
                type="button"
                variant="outline"
                onClick={() => void printSaleReceipt(paymentSuccess.sale)}
              >
                {tx("Print receipt", "Cetak struk")}
              </Button>
              <Button type="button" onClick={() => setPaymentSuccess(null)}>
                {tx("New sale", "Transaksi baru")}
              </Button>
            </DialogFooter>
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={heldOpen} onOpenChange={setHeldOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Nota Simpan</DialogTitle>
            <DialogDescription>
              Nota aktif pada register ini. Menghapus nota bersifat soft delete dan tercatat di audit.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            {activeHeldBills.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">Tidak ada nota simpan aktif.</p>
            ) : activeHeldBills.map((bill) => (
              <div key={bill.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{bill.label} · {bill.cashierName}</p>
                  <p className="text-xs text-muted-foreground">
                    {bill.lines.reduce((s, l) => s + l.quantity, 0)} item · {formatMoney(bill.total, currencySettings)} · {new Date(bill.createdAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button type="button" size="sm" variant="outline" onClick={() => resumeHeldBill(bill)}>Lanjutkan</Button>
                  <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => discardHeldBill(bill)}>Hapus</Button>
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={pendingAction !== null} onOpenChange={(open) => { if (!open) setPendingAction(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Konfirmasi Aksi POS</DialogTitle>
            <DialogDescription>
              {pendingAction?.title} · {pendingAction ? formatMoney(pendingAction.amount, currencySettings) : ""}
              {pendingAction?.requirement === "supervisor" || pendingAction?.requirement === "owner"
                ? ". Aksi ini memerlukan persetujuan dan PIN penyetuju."
                : ". Aksi ini memerlukan alasan dan akan tercatat di audit."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label>Alasan</Label>
              <div className="flex flex-wrap gap-1.5">
                {reasonOptionsFor(pendingAction?.kind).map((reason) => (
                  <Button
                    key={reason}
                    type="button"
                    size="sm"
                    variant={actionReason === reason ? "default" : "outline"}
                    onClick={() => setActionReason(reason)}
                  >
                    {reason}
                  </Button>
                ))}
              </div>
            </div>
            {pendingAction?.requirement === "supervisor" || pendingAction?.requirement === "owner" ? (
              <>
                <div className="grid gap-2">
                  <Label htmlFor="pos-approver">Disetujui oleh</Label>
                  <SearchableSelect
                    value={approverUsername}
                    onValueChange={setApproverUsername}
                    id="pos-approver"
                    options={operators
                        .filter((o) => (pendingAction.requirement === "owner" ? isOwnerRole(o.role) : isPrivilegedRole(o.role))).map((op) => ({ value: op.username, label: `${op.name} (${op.role})` }))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pos-approver-pin">PIN penyetuju</Label>
                  <Input type="password" autoComplete="off" id="pos-approver-pin" inputMode="numeric" maxLength={6} value={approverPin} onChange={(e) => setApproverPin(e.target.value.replace(/\D/g, ""))} placeholder="••••••" />
                  {pinAttempts > 0 ? <p className="text-xs text-destructive">PIN salah {pinAttempts}/5 percobaan.</p> : null}
                </div>
              </>
            ) : null}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPendingAction(null)}>Batal</Button>
            <Button type="button" onClick={() => void confirmPendingAction()}>Konfirmasi</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={closeOpen} onOpenChange={setCloseOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Tutup Shift</DialogTitle>
            <DialogDescription>
              {canSeeCashExpectation
                ? shift
                  ? (() => {
                      const b = drawerBreakdown(shift, movements)
                      return `Modal awal ${formatMoney(b.openingCash, currencySettings)} + penjualan tunai ${formatMoney(b.cashSales, currencySettings)} − retur/refund tunai ${formatMoney(b.cashRefunds, currencySettings)} + kas masuk ${formatMoney(b.cashIn, currencySettings)} − kas keluar ${formatMoney(b.cashOut, currencySettings)} = ekspektasi kas ${formatMoney(expectedCash, currencySettings)}.`
                    })()
                  : `Ekspektasi kas ${formatMoney(expectedCash, currencySettings)}.`
                : shift
                  ? `Hitung uang fisik di laci (blind count). Modal awal ${formatMoney(shift.openingCash, currencySettings)}. Penjualan tunai & ekspektasi kas disembunyikan untuk peran kasir.`
                  : "Hitung uang fisik di laci (blind count). Penjualan tunai & ekspektasi kas disembunyikan untuk peran kasir."}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="pos-counted-cash">Hitungan uang laci{policy.requireCloseCount ? " (wajib)" : " (opsional)"}</Label>
              <AmountInput
                id="pos-counted-cash"
                currencySettings={currencySettings}
                value={countedCashInput}
                onValueChange={setCountedCashInput}
                placeholder={tx("Physical drawer total", "Total uang fisik di laci")}
              />
              {closeVariance !== null && canSeeCashExpectation ? (
                <p className={cn("text-sm tabular-nums", varianceNeedsApproval(closeVariance, cashLimits) ? "text-destructive" : "text-muted-foreground")}>
                  Selisih: {formatMoney(closeVariance, currencySettings)}{" "}
                  {cashLimits.cashVarianceTolerance === null
                    ? "(dicatat di laporan shift — toleransi belum diatur)"
                    : `(toleransi ${formatMoney(cashLimits.cashVarianceTolerance, currencySettings)})`}
                </p>
              ) : null}
              {closeVariance !== null && !canSeeCashExpectation && closeNeedsApproval ? (
                <p className="text-sm text-amber-700 dark:text-amber-400">
                  Hitungan di luar toleransi — butuh PIN supervisor (nominal selisih tidak ditampilkan).
                </p>
              ) : null}
            </div>
            {closeNeedsApproval ? (
              <>
                <div className="grid gap-2">
                  <Label>Alasan selisih</Label>
                  <div className="flex flex-wrap gap-1.5">
                    {CLOSE_VARIANCE_REASONS.map((reason) => (
                      <Button
                        key={reason}
                        type="button"
                        size="sm"
                        variant={closeReason === reason ? "default" : "outline"}
                        onClick={() => setCloseReason(reason)}
                      >
                        {reason}
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pos-close-approver">Disetujui oleh</Label>
                  <SearchableSelect
                    value={closeApprover}
                    onValueChange={setCloseApprover}
                    id="pos-close-approver"
                    options={operators.filter((o) => isPrivilegedRole(o.role)).map((op) => ({ value: op.username, label: `${op.name} (${op.role})` }))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pos-close-pin">PIN penyetuju</Label>
                  <Input type="password" autoComplete="off" id="pos-close-pin" inputMode="numeric" maxLength={6} value={closePin} onChange={(e) => setClosePin(e.target.value.replace(/\D/g, ""))} placeholder="••••••" />
                </div>
              </>
            ) : null}
            {shiftCloseBlockedByOutbox(outboxPending, outboxDead) ? (
              <div className="grid gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 p-3">
                <p className="text-sm">
                  {outboxPending > 0 ? `${outboxPending} nota belum ke master` : "Tidak ada nota menunggu"}
                  {outboxDead > 0 ? ` · ${outboxDead} nota gagal` : ""}. Tutup shift diblokir sampai antrean kosong, atau pemilik mencatat pengecualian.
                </p>
                <div className="grid gap-2">
                  <Label htmlFor="pos-outbox-reason">Alasan pengecualian</Label>
                  <Input id="pos-outbox-reason" value={outboxReason} onChange={(e) => setOutboxReason(e.target.value)} placeholder="Mis. master mati seharian, nota dikirim besok" />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pos-outbox-owner">Pemilik</Label>
                  <SearchableSelect
                    value={outboxApprover}
                    onValueChange={setOutboxApprover}
                    id="pos-outbox-owner"
                    placeholder="Pilih pemilik"
                    options={operators.filter((o) => isOwnerRole(o.role)).map((op) => ({ value: op.username, label: `${op.name} (${op.role})` }))}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="pos-outbox-pin">PIN pemilik</Label>
                  <Input type="password" autoComplete="off" id="pos-outbox-pin" inputMode="numeric" maxLength={6} value={outboxPin} onChange={(e) => setOutboxPin(e.target.value.replace(/\D/g, ""))} placeholder="••••••" />
                </div>
              </div>
            ) : null}
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-0.5">
                <Label htmlFor="pos-print-shift-report">Cetak laporan tutup shift</Label>
                <p className="text-muted-foreground text-xs">
                  {canSeeCashExpectation
                    ? "Z-report: penjualan per metode bayar, void/refund/retur, kas masuk/keluar, ekspektasi, hitungan, selisih."
                    : "Laporan kasir (blind): tanpa penjualan tunai, ekspektasi, atau selisih — hanya hitungan fisik & ringkasan aman."}
                </p>
              </div>
              <Switch id="pos-print-shift-report" checked={printShiftReport} onCheckedChange={setPrintShiftReport} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCloseOpen(false)}>Batal</Button>
            <Button type="button" onClick={() => void closeShift()}>Tutup Shift</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={shortcutsHelpOpen} onOpenChange={setShortcutsHelpOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{tx("POS keyboard shortcuts", "Pintasan keyboard kasir")}</DialogTitle>
            <DialogDescription>
              {tx(
                "Speed up checkout without using the mouse. Same idea as classic retail POS F-keys.",
                "Percepat kasir tanpa mouse. Pola F-key kasir ritel klasik.",
              )}
            </DialogDescription>
          </DialogHeader>
          <ul className="grid gap-2 text-sm">
            {POS_SHORTCUTS.map((s) => (
              <li key={s.key} className="flex items-center justify-between gap-3 border-b border-border/60 py-1.5 last:border-0">
                <span className="text-muted-foreground">{tx(s.labelEn, s.labelId)}</span>
                <kbd className="rounded border bg-muted px-2 py-0.5 font-mono text-xs">{s.key}</kbd>
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setShortcutsHelpOpen(false)}>
              {tx("Close", "Tutup")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        {historyOpen ? (
        <DialogContent className="sm:max-w-3xl md:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Riwayat Penjualan POS</DialogTitle>
            <DialogDescription>Penjualan terbaru (ledger lokal), nota lama dimuat dari master. Gunakan Cetak Ulang untuk salinan struk.</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              value={historyQuery}
              onChange={(e) => setHistoryQuery(e.target.value)}
              placeholder="Cari nomor struk"
              aria-label="Cari nomor struk"
              className="pl-8"
              data-testid="pos-history-search"
            />
          </div>
          <div className="grid max-h-[60vh] gap-2 overflow-y-auto">
            {sales.length === 0 && olderSales.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">Belum ada penjualan tercatat.</p>
            ) : filteredHistorySales.length === 0 ? (
              <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">Tidak ada nota yang cocok dengan “{historyQuery.trim()}”.</p>
            ) : filteredHistorySales.slice(0, historyQuery.trim() ? undefined : historyShown).map((sale) => (
              <div key={sale.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="truncate text-sm font-medium">
                    {sale.saleNo} · {sale.cashierName}
                    {sale.status !== "completed" ? (
                      <Badge variant="destructive" className="ml-2">{sale.status}</Badge>
                    ) : null}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {sale.itemCount} item · {formatMoney(sale.total, currencySettings)} · {sale.paymentMethod} · {new Date(sale.completedAt).toLocaleString()}
                  </p>
                  {sale.returnedAmount ? (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      Diretur {formatMoney(sale.returnedAmount, currencySettings)}
                      {isFullyReturned(sale) ? " (penuh)" : " (sebagian)"}
                    </p>
                  ) : null}
                  {sale.reviewReasons?.length ? (
                    <ul className="mt-1 space-y-0.5 text-xs text-amber-700 dark:text-amber-300" data-testid="sale-review-reasons">
                      {describeReviewReasons(sale.reviewReasons, sale.lines).map((text) => (
                        <li key={text}>Perlu ditinjau: {text}</li>
                      ))}
                    </ul>
                  ) : null}
                  {sale.promoName || sale.memberName ? (
                    <p className="text-xs text-muted-foreground">
                      {sale.promoName ? `Promo ${sale.promoName}` : ""}
                      {sale.promoName && sale.memberName ? " · " : ""}
                      {sale.memberName ? `Member ${sale.memberName}${sale.pointsEarned ? ` +${sale.pointsEarned} poin` : ""}` : ""}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  <Button type="button" size="sm" variant="outline" onClick={() => void printSaleReceipt(sale, "COPY")}>
                    Cetak Ulang
                  </Button>
                  {sale.status === "completed" ? (
                    <Button type="button" size="sm" variant="ghost" onClick={() => openReturnDialog(sale)}>
                      Retur
                    </Button>
                  ) : null}
                  {sale.status === "completed" && sale.returnMode !== "lines" ? (
                    <>
                      <Button type="button" size="sm" variant="ghost" onClick={() => changeSaleStatus(sale, "refunded")}>
                        Refund
                      </Button>
                      {/* r8: void nota shift berjalan di register ini; nota lain hanya setelah shift asalnya
                          ditutup (dicek ke master saat diklik) dan tidak dalam mode ketat. */}
                      {shift && ((sale.shiftId === shift.id && sale.registerCode === getRegisterCode()) || !cashLimits.voidStrictOrigin) ? (
                        <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => changeSaleStatus(sale, "voided")}>
                          Void
                        </Button>
                      ) : null}
                    </>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {historyQuery.trim() ? (
            <p className="text-xs text-muted-foreground">
              {filteredHistorySales.length.toLocaleString("id-ID")} nota cocok · hapus kata kunci untuk memuat riwayat lama per halaman.
            </p>
          ) : (
            <LoadMoreFromMaster
              shown={Math.min(historyShown, historySales.length)}
              total={salesTotal}
              loading={historyLoading}
              error={historyError}
              onLoadMore={() => void loadMoreHistory()}
            />
          )}
        </DialogContent>
        ) : null}
      </Dialog>

      <Dialog open={returnTarget !== null} onOpenChange={(open) => { if (!open) setReturnTarget(null) }}>
        <DialogContent className="sm:max-w-lg" data-testid="pos-return-dialog">
          <DialogHeader>
            <DialogTitle>Retur Barang {returnTarget?.saleNo}</DialogTitle>
            <DialogDescription>
              Isi qty yang dikembalikan per baris (maks. sisa yang belum diretur). Uang retur dihitung proporsional
              termasuk diskon & pajak nota.{" "}
              {returnTarget?.paymentMethod === "cash"
                ? "Nota tunai: uang dibayar dari laci shift aktif."
                : "Pilih cara pengembalian uang di bawah."}
            </DialogDescription>
          </DialogHeader>
          {returnTarget ? (
            <div className="grid gap-1.5 rounded-lg border p-2" data-testid="pos-return-exchange">
              <Label>Jenis retur</Label>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant={returnRefundMethod !== "exchange" ? "default" : "outline"}
                  onClick={() => setReturnRefundMethod(returnTarget.paymentMethod === "cash" ? "cash" : "original")}
                >
                  Kembalikan uang
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant={returnRefundMethod === "exchange" ? "default" : "outline"}
                  onClick={() => setReturnRefundMethod("exchange")}
                >
                  Tukar barang
                </Button>
              </div>
              {returnRefundMethod === "exchange" ? (
                <p className="text-xs text-muted-foreground">
                  Uang tidak dikembalikan: nilai retur menjadi potongan nota pengganti, pelanggan membayar selisihnya tunai.
                  Di laporan tampil sebagai satu transaksi tukar barang.
                </p>
              ) : null}
            </div>
          ) : null}
          {returnTarget && returnTarget.paymentMethod !== "cash" && returnRefundMethod !== "exchange" ? (
            <div className="grid gap-1.5 rounded-lg border p-2" data-testid="pos-return-refund-method">
              <Label>Pengembalian uang (nota {returnTarget.paymentMethod})</Label>
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="sm" variant={returnRefundMethod === "original" ? "default" : "outline"} onClick={() => setReturnRefundMethod("original")}>
                  Ke metode asal (di luar laci)
                </Button>
                <Button type="button" size="sm" variant={returnRefundMethod === "cash" ? "default" : "outline"} onClick={() => setReturnRefundMethod("cash")}>
                  Tunai dari laci
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                {returnRefundMethod === "cash"
                  ? "Uang keluar dari laci shift aktif dan mengurangi ekspektasi kas tutup shift."
                  : "Laci tidak berubah; proses pengembalian di mesin EDC/QR."}
              </p>
            </div>
          ) : null}
          {returnTarget ? (
            <div className="grid max-h-[50vh] gap-2 overflow-y-auto">
              {returnTarget.lines.map((line, idx) => {
                const remaining = remainingReturnable(returnTarget, idx)
                return (
                  <div key={`${line.productId}-${idx}`} className="flex items-center justify-between gap-3 rounded-lg border p-2">
                    <div className="min-w-0 flex-1">
                      <p
                        className="text-sm font-medium leading-snug break-words [overflow-wrap:anywhere]"
                        data-testid={`return-line-name-${idx}`}
                        title={line.name}
                      >
                        {line.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Terjual {line.quantity} {line.unit ?? ""} · sisa bisa diretur {remaining}
                      </p>
                    </div>
                    <Input
                      aria-label={`Qty retur ${line.name}`}
                      data-testid={`return-qty-${idx}`}
                      className="w-20 shrink-0"
                      type="number"
                      min={0}
                      max={remaining}
                      step="any"
                      disabled={remaining <= 0}
                      value={returnQty[idx] ?? ""}
                      onChange={(e) => setReturnQty((prev) => ({ ...prev, [idx]: e.target.value }))}
                    />
                  </div>
                )
              })}
              <div className="grid gap-2">
                <Label htmlFor="pos-return-reason">Alasan (wajib)</Label>
                <Input id="pos-return-reason" value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="Mis. barang rusak / salah beli" />
              </div>
              {(() => {
                const plan = returnPlanFor(returnTarget)
                return (
                  <p className="text-sm" data-testid="pos-return-amount">
                    {plan.ok ? (
                      <>Uang retur: <span className="font-semibold">{formatMoney(plan.amount, currencySettings)}</span>{plan.fully ? " · nota diretur penuh" : ""}</>
                    ) : (
                      <span className="text-muted-foreground">{plan.error}</span>
                    )}
                  </p>
                )
              })()}
            </div>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setReturnTarget(null)}>Batal</Button>
            <Button type="button" onClick={submitSaleReturn} disabled={!returnTarget || !returnPlanFor(returnTarget).ok}>
              Proses Retur
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={cashMoveKind !== null} onOpenChange={(open) => { if (!open) setCashMoveKind(null) }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{cashMoveKind === "cash-in" ? "Kas Masuk" : "Kas Keluar"}</DialogTitle>
            <DialogDescription>
              Pergerakan kas di luar penjualan — tercatat di audit dan memengaruhi ekspektasi kas tutup shift.
              {cashLimits.cashMovementMax !== null ? ` Maks ${formatMoney(cashLimits.cashMovementMax, currencySettings)} per transaksi.` : ""}
              {cashMoveKind === "cash-out" && cashLimits.cashOutApprovalThreshold !== null
                ? ` Kas keluar di atas ${formatMoney(cashLimits.cashOutApprovalThreshold, currencySettings)} wajib PIN supervisor/owner.`
                : ""}
              {cashMoveKind === "cash-out"
                ? cashLimits.blockCashOutOverDrawer
                  ? " Tidak boleh melebihi isi laci."
                  : " Melebihi isi laci hanya diperingatkan."
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            {cashMoveKind === "cash-out" ? (
              <div className="grid gap-2" data-testid="pos-cash-move-mode">
                <Label>Tujuan uang</Label>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    type="button"
                    variant={cashMoveMode === "expense" ? "default" : "outline"}
                    onClick={() => changeCashMoveMode("expense")}
                  >
                    Pengeluaran tunai
                  </Button>
                  <Button
                    type="button"
                    variant={cashMoveMode === "transfer" ? "default" : "outline"}
                    onClick={() => changeCashMoveMode("transfer")}
                    data-testid="pos-cash-move-mode-transfer"
                  >
                    Setor/transfer ke rekening
                  </Button>
                </div>
                {cashMoveMode === "transfer" ? (
                  cashLimits.cashOutTransferAccounts.length === 0 ? (
                    <p className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
                      Minta pemilik mengatur rekening setoran di Pengaturan POS.
                    </p>
                  ) : (
                    <Select value={cashMoveAccountId} onValueChange={chooseCashMoveAccount}>
                      <SelectTrigger id="pos-cash-move-account" aria-label="Rekening tujuan">
                        <SelectValue placeholder="Pilih rekening tujuan" />
                      </SelectTrigger>
                      <SelectContent>
                        {cashLimits.cashOutTransferAccounts.map((account) => (
                          <SelectItem key={account.accountId} value={account.accountId}>
                            {account.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )
                ) : null}
              </div>
            ) : null}
            <div className="grid gap-2">
              <Label htmlFor="pos-cash-move-amount">Nominal</Label>
              <AmountInput
                id="pos-cash-move-amount"
                currencySettings={currencySettings}
                value={cashMoveAmount}
                onValueChange={setCashMoveAmount}
                placeholder="0"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pos-cash-move-reason">Alasan (wajib)</Label>
              <Input id="pos-cash-move-reason" value={cashMoveReason} onChange={(e) => setCashMoveReason(e.target.value)} placeholder={cashMoveMode === "transfer" ? "Mis. Setor ke BCA" : "Mis. tambah modal kecil / bayar kurir"} />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCashMoveKind(null)}>Batal</Button>
            <Button type="button" onClick={submitCashMovement}>Simpan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={overrideLine !== null} onOpenChange={(open) => { if (!open) setOverrideLine(null) }}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Override Harga</DialogTitle>
            <DialogDescription>
              {overrideLine?.name} — perubahan harga mengikuti aturan Diskon manual & override harga di POS Security.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <Label htmlFor="pos-override-price">Harga satuan baru</Label>
            <AmountInput
              id="pos-override-price"
              currencySettings={currencySettings}
              value={overrideLine?.value ?? ""}
              onValueChange={(display) =>
                setOverrideLine((prev) => (prev ? { ...prev, value: display } : prev))
              }
              placeholder="0"
            />
            {(() => {
              if (!overrideLine) return null
              const line = cartDetails.find(
                (l) => l.productId === overrideLine.productId && l.unit === overrideLine.unit,
              )
              const warning = line
                ? belowAverageCostWarning(
                    parseNominalInput(overrideLine.value, currencySettings) || 0,
                    lineAverageCost(line),
                    (n) => formatMoney(n, currencySettings),
                  )
                : null
              return warning ? (
                <p className="text-xs text-amber-700 dark:text-amber-300" data-testid="pos-below-average-cost">
                  {warning}
                </p>
              ) : null
            })()}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOverrideLine(null)}>Batal</Button>
            <Button type="button" onClick={applyPriceOverride}>Terapkan Harga</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PosUnitPickDialog
        product={unitPickProduct}
        currencySettings={currencySettings}
        reservedBase={
          unitPickProduct ? reservedBaseForProduct(unitPickProduct.id) : 0
        }
        onClose={() => setUnitPickProduct(null)}
        onPick={(productId, unit) => {
          setUnitPickProduct(null)
          addToCart(productId, unit)
        }}
      />

      <Dialog open={quickMemberOpen} onOpenChange={setQuickMemberOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Daftarkan Member</DialogTitle>
            <DialogDescription>
              Member baru langsung dipilih untuk transaksi ini. Kelola lengkapnya di menu Sales &amp; CRM → Members.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-3">
            <div className="grid gap-2">
              <Label htmlFor="pos-quick-member-name">Nama</Label>
              <Input id="pos-quick-member-name" value={quickMemberName} onChange={(e) => setQuickMemberName(e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pos-quick-member-phone">Nomor telepon</Label>
              <Input id="pos-quick-member-phone" inputMode="tel" value={quickMemberPhone} onChange={(e) => setQuickMemberPhone(e.target.value)} placeholder="+62812…" />
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setQuickMemberOpen(false)}>Batal</Button>
            <Button type="button" onClick={submitQuickMember}>Daftarkan &amp; Pilih</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AnimatePresence>
        {showFloatingCartBanner ? (
          <motion.div
            key="pos-floating-cart-banner"
            className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4 lg:hidden"
            initial={reducedMotion ? false : { opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 12 }}
            transition={motionTransition(0.22, reducedMotion)}
          >
            <Card
              size="sm"
              className="pointer-events-auto w-full max-w-md shadow-lg ring-foreground/15"
              role="status"
              aria-live="polite"
            >
              <CardContent className="flex items-center gap-3 py-0">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted">
                  <ShoppingCartIcon className="size-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {itemCount === 0
                      ? tx("Cart is empty", "Keranjang kosong")
                      : `${itemCount} item · ${formatMoney(total, currencySettings)}`}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {itemCount === 0
                      ? tx("Tap a product to start a sale", "Ketuk produk untuk mulai menjual")
                      : tx("Open cart to review or charge", "Buka keranjang untuk meninjau atau membayar")}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => setCartOpen(true)}
                >
                  {itemCount > 0 ? tx("Open cart", "Buka Keranjang") : tx("View cart", "Lihat Keranjang")}
                </Button>
              </CardContent>
            </Card>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </ShellMainContent>
  )
}
