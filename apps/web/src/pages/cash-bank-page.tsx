"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  ArrowDownLeftIcon,
  ArrowLeftRightIcon,
  ArrowUpRightIcon,
  BanknoteIcon,
  Building2Icon,
  CheckCircle2Icon,
  CircleOffIcon,
  EllipsisVerticalIcon,
  PauseCircleIcon,
  PlusIcon,
  WalletIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  CreateSheet,
  CreateSheetSubmit,
} from "@/components/create-sheet"
import {
  computeFacetCounts,
  DataTableFacetedFilter,
} from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { ShellMainContent } from "@/components/shell-main-content"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import {
  AmountInput,
  parseNominalInput,
} from "@/components/amount-input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Textarea } from "@starter/ui/textarea"
import {
  accountStatusLabel,
  accountTypeLabel,
  CASH_BANK_ACCOUNT_STATUSES,
  CASH_BANK_ACCOUNT_TYPES,
  CASH_BANK_STORAGE_KEY,
  CASH_BANK_UPDATED_EVENT,
  createCashBankAccount,
  deleteCashBankAccount,
  formatAccountMoney,
  isInboundMovement,
  loadCashBankStore,
  movementSignedAmount,
  movementTypeLabel,
  persistCashBankStore,
  recordDeposit,
  recordWithdrawal,
  sortMovementsNewestFirst,
  summarizeLiquidity,
  updateCashBankAccount,
  type CashBankAccount,
  type CashBankAccountStatus,
  type CashBankAccountType,
  type CashBankMovement,
  type CashBankStore,
} from "@/lib/cash-bank-store"
import { transferBetweenAccounts } from "@/lib/owner-finance-bridge"
import { postManualCashMovementToGl, type ManualCashCounter } from "@/lib/ops-gl-bridge"
import {
  CURRENCY_OPTIONS,
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  formatMoney,
  loadCurrencySettings,
  type CurrencyCode,
  type CurrencySettings,
} from "@/lib/currency-settings"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"
import { pageSlice } from "@/lib/table-page"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const accountColumnHelper = createResourceColumnHelper<CashBankAccount>()
const movementColumnHelper = createResourceColumnHelper<CashBankMovement>()

type AccountFormState = {
  name: string
  type: CashBankAccountType
  currency: CurrencyCode
  balance: string
  status: CashBankAccountStatus
  institution: string
  accountRef: string
}

const EMPTY_ACCOUNT_FORM: AccountFormState = {
  name: "",
  type: "bank",
  currency: "USD",
  balance: "",
  status: "active",
  institution: "",
  accountRef: "",
}

type MovementDialogMode = "deposit" | "withdrawal" | "transfer" | null

type MovementCounter = ManualCashCounter | "none"

type MovementFormState = {
  accountId: string
  toAccountId: string
  amount: string
  memo: string
  date: string
  /** GL counter account for deposits / withdrawals ("none" = already journaled elsewhere). */
  counter: MovementCounter
}

const MOVEMENT_COUNTERS: { value: MovementCounter; label: string }[] = [
  { value: "equity", label: "Modal pemilik (setoran / prive)" },
  { value: "other_income", label: "Pendapatan lain-lain" },
  { value: "other_expense", label: "Beban lain-lain" },
  { value: "none", label: "Tanpa jurnal (sudah dicatat di modul lain)" },
]

function emptyMovementForm(accountId = "", mode: MovementDialogMode = "deposit"): MovementFormState {
  return {
    accountId,
    toAccountId: "",
    amount: "",
    memo: "",
    date: businessDate(new Date()),
    counter: mode === "withdrawal" ? "other_expense" : "equity",
  }
}

function StatusBadge({ status }: { status: CashBankAccountStatus }) {
  if (status === "active") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <CheckCircle2Icon className="size-3.5 text-primary" />
        {accountStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "inactive") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <PauseCircleIcon className="size-3.5" />
        {accountStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge
      variant="outline"
      className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
    >
      <CircleOffIcon className="size-3.5" />
      {accountStatusLabel(status)}
    </Badge>
  )
}

function TypeBadge({ type }: { type: CashBankAccountType }) {
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      {type === "cash" ? (
        <BanknoteIcon className="size-3.5" />
      ) : (
        <Building2Icon className="size-3.5" />
      )}
      {accountTypeLabel(type)}
    </Badge>
  )
}

export function CashBankPage() {
  const [store, setStore] = useState<CashBankStore>({
    accounts: [],
    movements: [],
  })
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [query, setQuery] = useState("")
  const [typeFilters, setTypeFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(
    null,
  )
  const [activeTab, setActiveTab] = useState("accounts")
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<AccountFormState>(EMPTY_ACCOUNT_FORM)
  const [movementMode, setMovementMode] = useState<MovementDialogMode>(null)
  const [movementForm, setMovementForm] = useState<MovementFormState>(
    emptyMovementForm(),
  )
  const [movementQuery, setMovementQuery] = useState("")
  const [movementPagination, setMovementPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })

  useEffect(() => {
    const loaded = loadCashBankStore()
    setStore(loaded)
    setCurrencySettings(loadCurrencySettings())
    const firstActive =
      loaded.accounts.find((account) => account.status === "active") ??
      loaded.accounts[0]
    if (firstActive) setSelectedAccountId(firstActive.id)
  }, [])

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshStore = () => setStore(loadCashBankStore())
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) refreshCurrency()
      if (event.key === CASH_BANK_STORAGE_KEY || event.key === null) refreshStore()
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener(CASH_BANK_UPDATED_EVENT, refreshStore)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener(CASH_BANK_UPDATED_EVENT, refreshStore)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const selectedAccount = useMemo(
    () =>
      store.accounts.find((account) => account.id === selectedAccountId) ??
      null,
    [store.accounts, selectedAccountId],
  )

  const liquidity = useMemo(
    () => summarizeLiquidity(store.accounts, currencySettings.code),
    [store.accounts, currencySettings.code],
  )

  const accountById = useMemo(() => {
    const map = new Map<string, CashBankAccount>()
    for (const account of store.accounts) map.set(account.id, account)
    return map
  }, [store.accounts])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return store.accounts
    return store.accounts.filter(
      (account) =>
        account.name.toLowerCase().includes(q) ||
        accountTypeLabel(account.type).toLowerCase().includes(q) ||
        account.currency.toLowerCase().includes(q) ||
        (account.institution?.toLowerCase().includes(q) ?? false) ||
        (account.accountRef?.toLowerCase().includes(q) ?? false),
    )
  }, [store.accounts, query])

  const typeFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (account) => account.type),
    [queryFiltered],
  )

  const statusFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (account) => account.status),
    [queryFiltered],
  )

  const filteredAccounts = useMemo(
    () =>
      queryFiltered.filter((account) => {
        if (typeFilters.length > 0 && !typeFilters.includes(account.type)) {
          return false
        }
        if (
          statusFilters.length > 0 &&
          !statusFilters.includes(account.status)
        ) {
          return false
        }
        return true
      }),
    [queryFiltered, typeFilters, statusFilters],
  )

  const isFiltered =
    query.trim().length > 0 ||
    typeFilters.length > 0 ||
    statusFilters.length > 0

  function resetFilters() {
    setQuery("")
    setTypeFilters([])
    setStatusFilters([])
  }

  const filteredMovements = useMemo(() => {
    const base = sortMovementsNewestFirst(
      selectedAccountId
        ? store.movements.filter(
            (movement) => movement.accountId === selectedAccountId,
          )
        : store.movements,
    )
    const q = movementQuery.trim().toLowerCase()
    if (!q) return base
    return base.filter((movement) => {
      const account = accountById.get(movement.accountId)
      return (
        movement.memo.toLowerCase().includes(q) ||
        movementTypeLabel(movement.type).toLowerCase().includes(q) ||
        (account?.name.toLowerCase().includes(q) ?? false)
      )
    })
  }, [store.movements, selectedAccountId, movementQuery, accountById])

  useEffect(() => {
    setMovementPagination((prev) =>
      prev.pageIndex === 0 ? prev : { ...prev, pageIndex: 0 },
    )
  }, [selectedAccountId, movementQuery])

  const movementPageRows = useMemo(
    () => pageSlice(filteredMovements, movementPagination),
    [filteredMovements, movementPagination],
  )

  function commitStore(next: CashBankStore) {
    setStore(next)
    persistCashBankStore(next)
  }

  function selectAccount(
    id: string | null,
    options?: { switchToMovements?: boolean },
  ) {
    setSelectedAccountId(id)
    if (options?.switchToMovements && id) {
      setActiveTab("movements")
    }
  }

  function resetAccountForm() {
    setForm({
      ...EMPTY_ACCOUNT_FORM,
      currency: currencySettings.code,
    })
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetAccountForm()
  }

  function openCreate() {
    resetAccountForm()
    setSheetOpen(true)
  }

  function openEdit(account: CashBankAccount) {
    setEditingId(account.id)
    setForm({
      name: account.name,
      type: account.type,
      currency: account.currency,
      balance: String(account.balance),
      status: account.status,
      institution: account.institution ?? "",
      accountRef: account.accountRef ?? "",
    })
    setSheetOpen(true)
  }

  function openMovement(
    mode: Exclude<MovementDialogMode, null>,
    accountId?: string,
  ) {
    const targetId =
      accountId ??
      selectedAccountId ??
      store.accounts.find((account) => account.status === "active")?.id ??
      ""
    setMovementMode(mode)
    setMovementForm(emptyMovementForm(targetId, mode))
  }

  function onSaveAccount(event: FormEvent) {
    event.preventDefault()
    if (!form.name.trim()) {
      toast.error("Nama wajib diisi")
      return
    }

    if (editingId) {
      const result = updateCashBankAccount(store, editingId, {
        name: form.name,
        type: form.type,
        currency: form.currency,
        status: form.status,
        institution: form.institution,
        accountRef: form.accountRef,
      })
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Akun diperbarui")
    } else {
      const balance = Math.max(0, parseNominalInput(form.balance) || 0)
      const account = createCashBankAccount({
        name: form.name,
        type: form.type,
        currency: form.currency,
        balance,
        status: form.status,
        institution: form.institution,
        accountRef: form.accountRef,
      })
      commitStore({
        ...store,
        accounts: [account, ...store.accounts],
      })
      setSelectedAccountId(account.id)
      toast.success("Akun ditambahkan")
    }

    setSheetOpen(false)
    resetAccountForm()
  }

  function onDeleteAccount(id: string) {
    const result = deleteCashBankAccount(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    if (selectedAccountId === id) {
      setSelectedAccountId(result.accounts[0]?.id ?? null)
    }
    toast.success("Akun dihapus")
  }

  function onBulkDeleteAccounts(ids: string[]) {
    let next = store
    for (const id of ids) {
      const result = deleteCashBankAccount(next, id)
      if ("error" in result) continue
      next = result
    }
    commitStore(next)
    if (selectedAccountId && ids.includes(selectedAccountId)) {
      setSelectedAccountId(next.accounts[0]?.id ?? null)
    }
    toast.success(
      `${ids.length} akun dihapus`,
    )
  }

  function onConfirmMovement(event: FormEvent) {
    event.preventDefault()
    if (!movementMode) return

    const amount = parseNominalInput(movementForm.amount)
    if (!Number.isFinite(amount) || amount <= 0) {
      toast.error("Masukkan nominal yang valid")
      return
    }

    let result: CashBankStore | { error: string }
    if (movementMode === "deposit") {
      result = recordDeposit(store, {
        accountId: movementForm.accountId,
        amount,
        memo: movementForm.memo,
        date: movementForm.date,
      })
    } else if (movementMode === "withdrawal") {
      result = recordWithdrawal(store, {
        accountId: movementForm.accountId,
        amount,
        memo: movementForm.memo,
        date: movementForm.date,
      })
    } else {
      const xfer = transferBetweenAccounts({
        fromAccountId: movementForm.accountId,
        toAccountId: movementForm.toAccountId,
        amount,
        memo: movementForm.memo,
        date: movementForm.date,
      })
      if (!xfer.ok) {
        toast.error(xfer.error)
        return
      }
      setStore(loadCashBankStore())
      setMovementMode(null)
      toast.success("Transfer dicatat")
      return
    }

    if ("error" in result) {
      toast.error(result.error)
      return
    }

    commitStore(result)
    // Audit: the movement also reaches the GL (Kas/Bank vs the chosen counter account).
    const movement = result.movements[0]
    const account = result.accounts.find((a) => a.id === movementForm.accountId)
    if (movement && account && movementForm.counter !== "none") {
      const gl = postManualCashMovementToGl({
        movementId: movement.id,
        kind: account.type === "bank" ? "bank" : "cash",
        direction: movementMode === "deposit" ? "in" : "out",
        counter: movementForm.counter,
        amount: movement.amount,
        memo: movement.memo,
        date: movement.date,
      })
      if (!gl.ok) toast.error(`Mutasi dicatat, tetapi jurnal GL gagal: ${gl.error}`)
    }
    setMovementMode(null)
    toast.success(
      movementMode === "deposit"
        ? "Setoran dicatat"
        : "Penarikan dicatat",
    )
  }

  const rowActions = useLatestHandlers({ openMovement, onDeleteAccount })
  const accountColumns = useMemo(
    () =>
      accountColumnHelper.columns([
        ...resourceBaseColumns<CashBankAccount>(),
        accountColumnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Akun" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="flex min-w-0 flex-col gap-0.5 text-left"
              onClick={() =>
                selectAccount(row.original.id, { switchToMovements: true })
              }
            >
              <span className="font-medium">{row.original.name}</span>
              <span className="text-xs text-muted-foreground">
                {[row.original.institution, row.original.accountRef]
                  .filter(Boolean)
                  .join(" · ") || accountTypeLabel(row.original.type)}
              </span>
            </button>
          ),
          enableHiding: false,
        }),
        accountColumnHelper.accessor("type", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jenis" />
          ),
          cell: ({ row }) => <TypeBadge type={row.original.type} />,
        }),
        accountColumnHelper.accessor("currency", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Mata uang" />
          ),
          cell: ({ row }) => (
            <span className="font-mono text-sm text-muted-foreground">
              {row.original.currency}
            </span>
          ),
        }),
        accountColumnHelper.accessor("balance", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Saldo" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatAccountMoney(
                row.original.balance,
                row.original.currency,
              )}
            </span>
          ),
        }),
        accountColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => <StatusBadge status={row.original.status} />,
        }),
        accountColumnHelper.display({
          id: "actions",
          cell: ({ row }) => (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="flex size-8 text-muted-foreground data-[state=open]:bg-muted"
                  size="icon"
                  onClick={(event) => event.stopPropagation()}
                >
                  <EllipsisVerticalIcon />
                  <span className="sr-only">Buka menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuItem
                  onClick={() =>
                    selectAccount(row.original.id, { switchToMovements: true })
                  }
                >
                  Lihat mutasi
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => openEdit(row.original)}>
                  Edit
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => rowActions.openMovement("deposit", row.original.id)}
                >
                  Setor
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => rowActions.openMovement("withdrawal", row.original.id)}
                >
                  Tarik
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => rowActions.openMovement("transfer", row.original.id)}
                >
                  Transfer
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => rowActions.onDeleteAccount(row.original.id)}
                >
                  Hapus
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [store.accounts, rowActions],
  )

  const movementColumns = useMemo(
    () =>
      movementColumnHelper.columns([
        movementColumnHelper.accessor("date", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tanggal" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.date)}
            </span>
          ),
        }),
        movementColumnHelper.accessor("accountId", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Akun" />
          ),
          cell: ({ row }) => {
            const account = accountById.get(row.original.accountId)
            return (
              <span className="font-medium">
                {account?.name ?? "Akun tidak dikenal"}
              </span>
            )
          },
        }),
        movementColumnHelper.accessor("type", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jenis" />
          ),
          cell: ({ row }) => {
            const inbound = isInboundMovement(row.original.type)
            return (
              <Badge
                variant="outline"
                className={cn(
                  "gap-1 px-1.5",
                  inbound
                    ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                    : "border-destructive/25 bg-destructive/10 text-destructive",
                )}
              >
                {inbound ? (
                  <ArrowDownLeftIcon className="size-3.5" />
                ) : (
                  <ArrowUpRightIcon className="size-3.5" />
                )}
                {movementTypeLabel(row.original.type)}
              </Badge>
            )
          },
        }),
        movementColumnHelper.accessor("memo", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Memo" />
          ),
          cell: ({ row }) => (
            <span className="max-w-[20rem] truncate text-muted-foreground">
              {row.original.memo || "—"}
            </span>
          ),
        }),
        movementColumnHelper.accessor("amount", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Nominal" />
          ),
          cell: ({ row }) => {
            const account = accountById.get(row.original.accountId)
            const signed = movementSignedAmount(row.original)
            const inbound = signed >= 0
            return (
              <span
                className={cn(
                  "tabular-nums font-medium",
                  inbound
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-destructive",
                )}
              >
                {inbound ? "+" : "−"}
                {formatAccountMoney(
                  Math.abs(signed),
                  account?.currency ?? currencySettings.code,
                )}
              </span>
            )
          },
        }),
      ]),
    [accountById, currencySettings.code],
  )

  const transferableAccounts = store.accounts.filter(
    (account) =>
      account.status !== "closed" &&
      account.id !== movementForm.accountId &&
      (!movementForm.accountId ||
        account.currency ===
          accountById.get(movementForm.accountId)?.currency),
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Kas &amp; Bank
              </h2>
              <p className="text-sm text-muted-foreground">
                Liquidity accounts, deposits, withdrawals, and transfers —
                stored offline in localStorage.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => openMovement("deposit")}
              >
                <ArrowDownLeftIcon />
                Setor
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openMovement("withdrawal")}
              >
                <ArrowUpRightIcon />
                Tarik
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => openMovement("transfer")}
              >
                <ArrowLeftRightIcon />
                Transfer
              </Button>
              <Button size="sm" onClick={openCreate}>
                <PlusIcon />
                Tambah akun
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-3">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <BanknoteIcon className="size-3.5" />
                  Total kas
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(liquidity.cashTotal, {
                    code: liquidity.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  Kas aktif · {liquidity.currency}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <Building2Icon className="size-3.5" />
                  Total bank
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(liquidity.bankTotal, {
                    code: liquidity.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">
                  Bank aktif · {liquidity.currency}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <WalletIcon className="size-3.5" />
                  Total likuiditas
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(liquidity.combinedTotal, {
                    code: liquidity.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  {liquidity.activeAccounts} aktif
                  {liquidity.otherCurrencyCount > 0
                    ? ` · ${liquidity.otherCurrencyCount} other FX`
                    : ""}
                </Badge>
              </CardContent>
            </Card>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 @3xl/main:grid-cols-3 @5xl/main:grid-cols-5">
            {store.accounts.map((account) => {
              const selected = account.id === selectedAccountId
              return (
                <button
                  key={account.id}
                  type="button"
                  onClick={() =>
                    selectAccount(account.id, { switchToMovements: true })
                  }
                  className={cn(
                    "rounded-xl border p-4 text-left transition-colors",
                    selected
                      ? "border-primary bg-primary/5 shadow-sm"
                      : "border-border bg-card hover:bg-muted/40",
                    account.status !== "active" && "opacity-70",
                  )}
                >
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <TypeBadge type={account.type} />
                    <StatusBadge status={account.status} />
                  </div>
                  <p className="truncate font-medium">{account.name}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {[account.institution, account.accountRef]
                      .filter(Boolean)
                      .join(" · ") || account.currency}
                  </p>
                  <p className="mt-3 text-lg font-semibold tabular-nums tracking-tight">
                    {formatAccountMoney(account.balance, account.currency)}
                  </p>
                </button>
              )
            })}
          </div>

          {selectedAccount ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 px-3 py-2">
              <span className="text-sm text-muted-foreground">
                Dipilih:
              </span>
              <span className="text-sm font-medium">
                {selectedAccount.name}
              </span>
              <span className="text-sm tabular-nums text-muted-foreground">
                {formatAccountMoney(
                  selectedAccount.balance,
                  selectedAccount.currency,
                )}
              </span>
              <div className="ml-auto flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openMovement("deposit", selectedAccount.id)}
                  disabled={selectedAccount.status === "closed"}
                >
                  <ArrowDownLeftIcon />
                  Setor
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    openMovement("withdrawal", selectedAccount.id)
                  }
                  disabled={selectedAccount.status === "closed"}
                >
                  <ArrowUpRightIcon />
                  Tarik
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openMovement("transfer", selectedAccount.id)}
                  disabled={selectedAccount.status === "closed"}
                >
                  <ArrowLeftRightIcon />
                  Transfer
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => openEdit(selectedAccount)}
                >
                  Edit
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => selectAccount(null)}
                >
                  Bersihkan
                </Button>
              </div>
            </div>
          ) : null}

          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="min-w-0 gap-4"
          >
            <TabsList
              variant="line"
              className="w-full justify-start"
            >
              <TabsTrigger value="accounts">
                Akun
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredAccounts.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="movements">
                Mutasi
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredMovements.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="accounts" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Akun
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Laci kas dan rekening bank beserta saldo per mata uang.
                  </p>
                </div>
                <ResourceDataTable
                  data={filteredAccounts}
                  columns={accountColumns}
                  searchValue={query}
                  onSearchChange={setQuery}
                  searchPlaceholder="Cari nama, bank, mata uang…"
                  batchEntityName="akun"
                  onBatchDelete={onBulkDeleteAccounts}
                  addLabel="Tambah akun"
                  onAddClick={openCreate}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Jenis"
                        options={CASH_BANK_ACCOUNT_TYPES}
                        value={typeFilters}
                        onValueChange={setTypeFilters}
                        facets={typeFacets}
                      />
                      <DataTableFacetedFilter
                        title="Status"
                        options={CASH_BANK_ACCOUNT_STATUSES}
                        value={statusFilters}
                        onValueChange={setStatusFilters}
                        facets={statusFacets}
                      />
                      {isFiltered ? (
                        <DataTableToolbarReset onReset={resetFilters} />
                      ) : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="movements" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="text-base font-semibold tracking-tight">
                      Mutasi terbaru
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      {selectedAccount
                        ? `Buku untuk ${selectedAccount.name}.`
                        : "Semua aktivitas akun."}
                    </p>
                  </div>
                  {selectedAccountId ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => selectAccount(null)}
                    >
                      Tampilkan semua akun
                    </Button>
                  ) : null}
                </div>
                <ResourceDataTable
                  data={movementPageRows}
                  columns={movementColumns}
                  searchValue={movementQuery}
                  onSearchChange={setMovementQuery}
                  searchPlaceholder="Cari memo atau jenis…"
                  getRowId={(row) => row.id}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredMovements.length}
                  pagination={movementPagination}
                  onPaginationChange={setMovementPagination}
                />
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? "Ubah akun" : "Akun baru"}
        description={
          editingId
            ? "Ubah detail akun. Saldo berubah lewat setoran, penarikan, atau transfer."
            : "Tambah laci kas atau rekening bank ke buku kas."
        }
        footer={
          <CreateSheetSubmit form="cash-bank-account-form">
            <PlusIcon />
            {editingId ? "Simpan perubahan" : "Tambah akun"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="cash-bank-account-form"
          className="grid gap-4"
          onSubmit={onSaveAccount}
        >
          <div className="grid gap-2">
            <Label htmlFor="cba-name">Nama</Label>
            <Input
              id="cba-name"
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="mis. Rekening Operasional BCA"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label>Jenis</Label>
              <Select
                value={form.type}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    type: value as CashBankAccountType,
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Jenis" />
                </SelectTrigger>
                <SelectContent>
                  {CASH_BANK_ACCOUNT_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label>Mata uang</Label>
              <Select
                value={form.currency}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    currency: value as CurrencyCode,
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Mata uang" />
                </SelectTrigger>
                <SelectContent>
                  {CURRENCY_OPTIONS.map((option) => (
                    <SelectItem key={option.code} value={option.code}>
                      {option.code}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          {!editingId ? (
            <div className="grid gap-2">
              <Label htmlFor="cba-balance">Saldo awal</Label>
              <AmountInput
                id="cba-balance"
                value={form.balance}
                onValueChange={(balance) =>
                  setForm((prev) => ({ ...prev, balance }))
                }
                placeholder="0"
              />
            </div>
          ) : null}
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={form.status}
              onValueChange={(value) =>
                setForm((prev) => ({
                  ...prev,
                  status: value as CashBankAccountStatus,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {CASH_BANK_ACCOUNT_STATUSES.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cba-institution">Bank / lembaga</Label>
            <Input
              id="cba-institution"
              value={form.institution}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  institution: e.target.value,
                }))
              }
              placeholder="mis. Bank BCA"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cba-ref">Nomor rekening / referensi</Label>
            <Input
              id="cba-ref"
              value={form.accountRef}
              onChange={(e) =>
                setForm((prev) => ({
                  ...prev,
                  accountRef: e.target.value,
                }))
              }
              placeholder="e.g. •••• 4421"
            />
          </div>
        </form>
      </CreateSheet>

      <Dialog
        open={movementMode !== null}
        onOpenChange={(open) => {
          if (!open) setMovementMode(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {movementMode === "deposit"
                ? "Catat setoran"
                : movementMode === "withdrawal"
                  ? "Catat penarikan"
                  : "Catat transfer"}
            </DialogTitle>
            <DialogDescription>
              {movementMode === "transfer"
                ? "Pindahkan dana antar dua akun dengan mata uang yang sama."
                : "Memperbarui saldo akun dan menambah baris mutasi."}
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={onConfirmMovement}>
            <div className="grid gap-2">
              <Label>
                {movementMode === "transfer" ? "Dari akun" : "Akun"}
              </Label>
              <Select
                value={movementForm.accountId}
                onValueChange={(value) =>
                  setMovementForm((prev) => ({
                    ...prev,
                    accountId: value,
                    toAccountId:
                      prev.toAccountId === value ? "" : prev.toAccountId,
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Pilih akun" />
                </SelectTrigger>
                <SelectContent>
                  {store.accounts
                    .filter((account) => account.status !== "closed")
                    .map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.name} ({account.currency})
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            {movementMode === "transfer" ? (
              <div className="grid gap-2">
                <Label>Ke akun</Label>
                <Select
                  value={movementForm.toAccountId}
                  onValueChange={(value) =>
                    setMovementForm((prev) => ({
                      ...prev,
                      toAccountId: value,
                    }))
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Pilih tujuan" />
                  </SelectTrigger>
                  <SelectContent>
                    {transferableAccounts.map((account) => (
                      <SelectItem key={account.id} value={account.id}>
                        {account.name} ({account.currency})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-2">
                <Label htmlFor="cbm-amount">Nominal</Label>
                <AmountInput
                  id="cbm-amount"
                  value={movementForm.amount}
                  onValueChange={(amount) =>
                    setMovementForm((prev) => ({
                      ...prev,
                      amount,
                    }))
                  }
                  placeholder="0"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="cbm-date">Tanggal</Label>
                <Input
                  id="cbm-date"
                  type="date"
                  value={movementForm.date}
                  onChange={(e) =>
                    setMovementForm((prev) => ({
                      ...prev,
                      date: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
            {movementMode !== "transfer" ? (
              <div className="grid gap-2">
                <Label>Akun lawan (Buku Besar)</Label>
                <Select
                  value={movementForm.counter}
                  onValueChange={(value) =>
                    setMovementForm((prev) => ({
                      ...prev,
                      counter: value as MovementCounter,
                    }))
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {MOVEMENT_COUNTERS.map((c) => (
                      <SelectItem key={c.value} value={c.value}>
                        {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            ) : null}
            <div className="grid gap-2">
              <Label htmlFor="cbm-memo">Memo</Label>
              <Textarea
                id="cbm-memo"
                value={movementForm.memo}
                onChange={(e) =>
                  setMovementForm((prev) => ({
                    ...prev,
                    memo: e.target.value,
                  }))
                }
                placeholder="Catatan opsional"
                rows={3}
              />
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setMovementMode(null)}
              >
                Batal
              </Button>
              <Button type="submit">
                {movementMode === "deposit"
                  ? "Setor"
                  : movementMode === "withdrawal"
                    ? "Tarik"
                    : "Transfer"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
