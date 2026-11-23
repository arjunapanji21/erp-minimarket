"use client"

import { formatTanggal } from "@/lib/format-date"
import { useEffect, useMemo, useState, type FormEvent } from "react"
import {
  BookOpenIcon,
  CheckCircle2Icon,
  EllipsisVerticalIcon,
  FileTextIcon,
  LandmarkIcon,
  PauseCircleIcon,
  PlusIcon,
  ScaleIcon,
  SendIcon,
  SparklesIcon,
  Trash2Icon,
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
import { GlAccountPicker } from "@/components/gl-account-picker"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { LoadMoreFromMaster, useMasterHistoryPages } from "@/components/load-more-from-master"
import { pageSlice } from "@/lib/table-page"
import { mergeById } from "@/lib/master-history"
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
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
  addGlAccount,
  buildAccountRows,
  buildTrialBalance,
  coerceGlJournalFromRow,
  deleteGlAccount,
  deleteGlJournal,
  formatGlMoney,
  GL_ACCOUNT_STATUSES,
  GL_ACCOUNT_TYPES,
  GL_JOURNAL_RETENTION,
  GL_JOURNAL_STATUSES,
  GL_STORAGE_KEY,
  GL_UPDATED_EVENT,
  journalLineTotals,
  journalStatusLabel,
  loadGlStore,
  nextJournalNumber,
  persistGlStore,
  postGlJournal,
  sortJournalsNewestFirst,
  summarizeLedger,
  updateGlAccount,
  upsertGlJournal,
  type GlAccount,
  type GlAccountRow,
  type GlAccountStatus,
  type GlAccountType,
  type GlJournalEntry,
  type GlJournalStatus,
  type GlStore,
  type GlTrialBalanceRow,
} from "@/lib/gl-store"
import {
  ensureStandardCoaIfEmpty,
  seedAndPersistStandardChartOfAccounts,
} from "@/lib/gl-standard-coa"
import {
  CURRENCY_SETTINGS_EVENT,
  CURRENCY_SETTINGS_KEY,
  formatMoney,
  loadCurrencySettings,
  type CurrencySettings,
} from "@/lib/currency-settings"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"
import { useLatestHandlers } from "@/lib/use-latest-handlers"
import { RowDetailButton } from "@/components/row-detail-button"

const accountColumnHelper = createResourceColumnHelper<GlAccountRow>()
const journalColumnHelper = createResourceColumnHelper<GlJournalEntry>()
const trialColumnHelper = createResourceColumnHelper<GlTrialBalanceRow>()

type AccountFormState = {
  code: string
  name: string
  type: GlAccountType
  status: GlAccountStatus
}

const EMPTY_ACCOUNT_FORM: AccountFormState = {
  code: "",
  name: "",
  type: "asset",
  status: "active",
}

type JournalLineForm = {
  key: string
  accountId: string
  debit: string
  credit: string
}

type JournalFormState = {
  number: string
  date: string
  memo: string
  status: GlJournalStatus
  lines: JournalLineForm[]
}

function lineKey(): string {
  return `line_${Math.random().toString(36).slice(2, 10)}`
}

function emptyLine(accountId = ""): JournalLineForm {
  return { key: lineKey(), accountId, debit: "", credit: "" }
}

function emptyJournalForm(number = ""): JournalFormState {
  return {
    number,
    date: businessDate(new Date()),
    memo: "",
    status: "draft",
    lines: [emptyLine(), emptyLine()],
  }
}

function AccountStatusBadge({ status }: { status: GlAccountStatus }) {
  if (status === "active") {
    return (
      <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
        <CheckCircle2Icon className="size-3.5 text-primary" />
        {accountStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
      <PauseCircleIcon className="size-3.5" />
      {accountStatusLabel(status)}
    </Badge>
  )
}

function AccountTypeBadge({ type }: { type: GlAccountType }) {
  return (
    <Badge variant="secondary" className="px-1.5">
      {accountTypeLabel(type)}
    </Badge>
  )
}

function JournalStatusBadge({ status }: { status: GlJournalStatus }) {
  if (status === "posted") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {journalStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="outline" className="gap-1 px-1.5 text-muted-foreground">
      <FileTextIcon className="size-3.5" />
      {journalStatusLabel(status)}
    </Badge>
  )
}

export function GeneralLedgerPage() {
  const [store, setStore] = useState<GlStore>({
    accounts: [],
    journals: [],
  })
  const [currencySettings, setCurrencySettings] = useState<CurrencySettings>(
    () => loadCurrencySettings(),
  )
  const [activeTab, setActiveTab] = useState("accounts")

  const [accountQuery, setAccountQuery] = useState("")
  const [accountTypeFilters, setAccountTypeFilters] = useState<string[]>([])
  const [accountStatusFilters, setAccountStatusFilters] = useState<string[]>(
    [],
  )
  const [journalQuery, setJournalQuery] = useState("")
  const [journalStatusFilters, setJournalStatusFilters] = useState<string[]>(
    [],
  )
  const [trialQuery, setTrialQuery] = useState("")
  const [accountPagination, setAccountPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })
  const [journalPagination, setJournalPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })
  const [trialPagination, setTrialPagination] = useState({
    pageIndex: 0,
    pageSize: 25,
  })

  const [accountSheetOpen, setAccountSheetOpen] = useState(false)
  const [editingAccountId, setEditingAccountId] = useState<string | null>(null)
  const [accountForm, setAccountForm] =
    useState<AccountFormState>(EMPTY_ACCOUNT_FORM)

  const [journalSheetOpen, setJournalSheetOpen] = useState(false)
  const [editingJournalId, setEditingJournalId] = useState<string | null>(null)
  const [journalForm, setJournalForm] = useState<JournalFormState>(() =>
    emptyJournalForm(),
  )

  useEffect(() => {
    // Instalasi lama / blank: siapkan COA standard sekali agar POS & pembelian bisa jurnal.
    const seeded = ensureStandardCoaIfEmpty()
    setStore(seeded.added > 0 ? seeded.store : loadGlStore())
    setCurrencySettings(loadCurrencySettings())
    if (seeded.added > 0) {
      toast.success(
        `Bagan akun standard disiapkan (${seeded.added} akun). Siap terhubung ke penjualan & pembelian.`,
      )
    }
  }, [])

  function seedStandardCoa(mode: "if-empty" | "merge-missing") {
    const result = seedAndPersistStandardChartOfAccounts(mode)
    setStore(result.store)
    if (result.added === 0) {
      toast.message(
        mode === "if-empty"
          ? "Bagan akun sudah terisi — tidak ada yang ditambahkan."
          : "Semua akun standard sudah ada.",
      )
      return
    }
    toast.success(
      mode === "if-empty"
        ? `Bagan akun standard dibuat (${result.added} akun).`
        : `${result.added} akun standard ditambahkan (yang sudah ada tidak diubah).`,
    )
  }

  useEffect(() => {
    const refreshCurrency = () => setCurrencySettings(loadCurrencySettings())
    const refreshStore = () => setStore(loadGlStore())
    const onStorage = (event: StorageEvent) => {
      if (event.key === CURRENCY_SETTINGS_KEY || event.key === null) refreshCurrency()
      if (event.key === GL_STORAGE_KEY || event.key === null) refreshStore()
    }
    window.addEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
    window.addEventListener(GL_UPDATED_EVENT, refreshStore)
    window.addEventListener("storage", onStorage)
    return () => {
      window.removeEventListener(CURRENCY_SETTINGS_EVENT, refreshCurrency)
      window.removeEventListener(GL_UPDATED_EVENT, refreshStore)
      window.removeEventListener("storage", onStorage)
    }
  }, [])

  const accountById = useMemo(() => {
    const map = new Map<string, GlAccount>()
    for (const account of store.accounts) map.set(account.id, account)
    return map
  }, [store.accounts])

  const summary = useMemo(
    () => summarizeLedger(store, currencySettings.code),
    [store, currencySettings.code],
  )

  const accountRows = useMemo(
    () => buildAccountRows(store, currencySettings.code),
    [store, currencySettings.code],
  )

  const accountQueryFiltered = useMemo(() => {
    const q = accountQuery.trim().toLowerCase()
    if (!q) return accountRows
    return accountRows.filter(
      (account) =>
        account.code.toLowerCase().includes(q) ||
        account.name.toLowerCase().includes(q) ||
        accountTypeLabel(account.type).toLowerCase().includes(q),
    )
  }, [accountRows, accountQuery])

  const accountTypeFacets = useMemo(
    () => computeFacetCounts(accountQueryFiltered, (account) => account.type),
    [accountQueryFiltered],
  )

  const accountStatusFacets = useMemo(
    () =>
      computeFacetCounts(accountQueryFiltered, (account) => account.status),
    [accountQueryFiltered],
  )

  const filteredAccounts = useMemo(
    () =>
      accountQueryFiltered.filter((account) => {
        if (
          accountTypeFilters.length > 0 &&
          !accountTypeFilters.includes(account.type)
        ) {
          return false
        }
        if (
          accountStatusFilters.length > 0 &&
          !accountStatusFilters.includes(account.status)
        ) {
          return false
        }
        return true
      }),
    [accountQueryFiltered, accountTypeFilters, accountStatusFilters],
  )

  const accountsFiltered =
    accountQuery.trim().length > 0 ||
    accountTypeFilters.length > 0 ||
    accountStatusFilters.length > 0

  // Wave 3: jurnal di luar retensi lokal — paging master dengan kind=journal.
  const olderJournals = useMasterHistoryPages<GlJournalEntry>({
    collection: "gl",
    startOffset: Math.max(store.journals.length, GL_JOURNAL_RETENTION),
    query: { kind: "journal" },
    normalize: (row) => coerceGlJournalFromRow(row, currencySettings.code),
  })

  const journalBase = useMemo(
    () => sortJournalsNewestFirst(mergeById(store.journals, olderJournals.rows)),
    [store.journals, olderJournals.rows],
  )

  const journalQueryFiltered = useMemo(() => {
    const q = journalQuery.trim().toLowerCase()
    if (!q) return journalBase
    return journalBase.filter((journal) => {
      const lineHit = journal.lines.some((line) => {
        const account = accountById.get(line.accountId)
        return (
          account?.code.toLowerCase().includes(q) ||
          account?.name.toLowerCase().includes(q)
        )
      })
      return (
        journal.number.toLowerCase().includes(q) ||
        (journal.memo?.toLowerCase().includes(q) ?? false) ||
        journalStatusLabel(journal.status).toLowerCase().includes(q) ||
        lineHit
      )
    })
  }, [journalBase, journalQuery, accountById])

  const journalStatusFacets = useMemo(
    () =>
      computeFacetCounts(journalQueryFiltered, (journal) => journal.status),
    [journalQueryFiltered],
  )

  const filteredJournals = useMemo(
    () =>
      journalQueryFiltered.filter((journal) => {
        if (journalStatusFilters.length === 0) return true
        return journalStatusFilters.includes(journal.status)
      }),
    [journalQueryFiltered, journalStatusFilters],
  )

  const journalsFiltered =
    journalQuery.trim().length > 0 || journalStatusFilters.length > 0

  const trialRows = useMemo(
    () => buildTrialBalance(store, currencySettings.code),
    [store, currencySettings.code],
  )

  const filteredTrial = useMemo(() => {
    const q = trialQuery.trim().toLowerCase()
    if (!q) return trialRows
    return trialRows.filter(
      (row) =>
        row.code.toLowerCase().includes(q) ||
        row.name.toLowerCase().includes(q) ||
        accountTypeLabel(row.type).toLowerCase().includes(q),
    )
  }, [trialRows, trialQuery])

  const accountPageRows = useMemo(
    () => pageSlice(filteredAccounts, accountPagination),
    [filteredAccounts, accountPagination],
  )
  const journalPageRows = useMemo(
    () => pageSlice(filteredJournals, journalPagination),
    [filteredJournals, journalPagination],
  )
  const trialPageRows = useMemo(
    () => pageSlice(filteredTrial, trialPagination),
    [filteredTrial, trialPagination],
  )

  const journalFormTotals = useMemo(() => {
    let debit = 0
    let credit = 0
    for (const line of journalForm.lines) {
      debit += Number(line.debit) || 0
      credit += Number(line.credit) || 0
    }
    return { debit, credit, diff: debit - credit }
  }, [journalForm.lines])

  const activeAccounts = useMemo(
    () => store.accounts.filter((account) => account.status === "active"),
    [store.accounts],
  )

  function commitStore(next: GlStore) {
    setStore(next)
    persistGlStore(next)
  }

  function resetAccountForm() {
    setAccountForm(EMPTY_ACCOUNT_FORM)
    setEditingAccountId(null)
  }

  function onAccountSheetOpenChange(open: boolean) {
    setAccountSheetOpen(open)
    if (!open) resetAccountForm()
  }

  function openCreateAccount() {
    resetAccountForm()
    setAccountSheetOpen(true)
  }

  function openEditAccount(account: GlAccount) {
    setEditingAccountId(account.id)
    setAccountForm({
      code: account.code,
      name: account.name,
      type: account.type,
      status: account.status,
    })
    setAccountSheetOpen(true)
  }

  function resetJournalForm() {
    setJournalForm(emptyJournalForm(nextJournalNumber(store.journals)))
    setEditingJournalId(null)
  }

  function onJournalSheetOpenChange(open: boolean) {
    setJournalSheetOpen(open)
    if (!open) resetJournalForm()
  }

  function openCreateJournal() {
    setEditingJournalId(null)
    setJournalForm(emptyJournalForm(nextJournalNumber(store.journals)))
    setJournalSheetOpen(true)
  }

  function openEditJournal(journal: GlJournalEntry) {
    if (journal.status === "posted") {
      toast.error("Jurnal terposting tidak bisa diubah")
      return
    }
    setEditingJournalId(journal.id)
    setJournalForm({
      number: journal.number,
      date: journal.date,
      memo: journal.memo ?? "",
      status: journal.status,
      lines: journal.lines.map((line) => ({
        key: lineKey(),
        accountId: line.accountId,
        debit: line.debit > 0 ? String(line.debit) : "",
        credit: line.credit > 0 ? String(line.credit) : "",
      })),
    })
    setJournalSheetOpen(true)
  }

  function onSaveAccount(event: FormEvent) {
    event.preventDefault()
    if (!accountForm.code.trim()) {
      toast.error("Kode wajib diisi")
      return
    }
    if (!accountForm.name.trim()) {
      toast.error("Nama wajib diisi")
      return
    }

    if (editingAccountId) {
      const result = updateGlAccount(store, editingAccountId, accountForm)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Akun diperbarui")
    } else {
      const result = addGlAccount(store, accountForm)
      if ("error" in result) {
        toast.error(result.error)
        return
      }
      commitStore(result)
      toast.success("Akun ditambahkan")
    }
    setAccountSheetOpen(false)
    resetAccountForm()
  }

  function onDeleteAccount(id: string) {
    const result = deleteGlAccount(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Akun dihapus")
  }

  function onBulkDeleteAccounts(ids: string[]) {
    let next = store
    let deleted = 0
    for (const id of ids) {
      const result = deleteGlAccount(next, id)
      if ("error" in result) continue
      next = result
      deleted += 1
    }
    if (deleted === 0) {
      toast.error("Tidak ada akun yang bisa dihapus (dipakai atau tidak ditemukan)")
      return
    }
    commitStore(next)
    toast.success(
      deleted === 1 ? "Akun dihapus" : `${deleted} akun dihapus`,
    )
  }

  function onSaveJournal(event: FormEvent) {
    event.preventDefault()
    const result = upsertGlJournal(store, {
      id: editingJournalId ?? undefined,
      number: journalForm.number,
      date: journalForm.date,
      memo: journalForm.memo,
      status: journalForm.status,
      lines: journalForm.lines.map((line) => ({
        accountId: line.accountId,
        debit: Number(line.debit) || 0,
        credit: Number(line.credit) || 0,
      })),
    })
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success(
      editingJournalId ? "Jurnal diperbarui" : "Jurnal dibuat",
    )
    setJournalSheetOpen(false)
    resetJournalForm()
  }

  function onPostJournal(id: string) {
    const result = postGlJournal(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Jurnal diposting")
  }

  function onDeleteJournal(id: string) {
    const result = deleteGlJournal(store, id)
    if ("error" in result) {
      toast.error(result.error)
      return
    }
    commitStore(result)
    toast.success("Jurnal dihapus")
  }

  function onBulkDeleteJournals(ids: string[]) {
    let next = store
    let deleted = 0
    for (const id of ids) {
      const result = deleteGlJournal(next, id)
      if ("error" in result) continue
      next = result
      deleted += 1
    }
    if (deleted === 0) {
      toast.error("Hanya jurnal draf yang bisa dihapus")
      return
    }
    commitStore(next)
    toast.success(
      deleted === 1
        ? "Jurnal dihapus"
        : `${deleted} jurnal draf dihapus`,
    )
  }

  function updateJournalLine(
    key: string,
    patch: Partial<Omit<JournalLineForm, "key">>,
  ) {
    setJournalForm((prev) => ({
      ...prev,
      lines: prev.lines.map((line) => {
        if (line.key !== key) return line
        const next = { ...line, ...patch }
        if (patch.debit !== undefined && (Number(patch.debit) || 0) > 0) {
          next.credit = ""
        }
        if (patch.credit !== undefined && (Number(patch.credit) || 0) > 0) {
          next.debit = ""
        }
        return next
      }),
    }))
  }

  const rowActions2 = useLatestHandlers({ onDeleteAccount })
  const accountColumns = useMemo(
    () =>
      accountColumnHelper.columns([
        ...resourceBaseColumns<GlAccountRow>(),
        accountColumnHelper.accessor("code", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kode" />
          ),
          cell: ({ row }) => (
            <RowDetailButton className="font-medium tabular-nums" onOpen={() => openEditAccount(row.original)}>
              {row.original.code}
            </RowDetailButton>
          ),
          enableHiding: false,
        }),
        accountColumnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Akun" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="text-left font-medium hover:underline"
              onClick={() => openEditAccount(row.original)}
            >
              {row.original.name}
            </button>
          ),
        }),
        accountColumnHelper.accessor("type", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jenis" />
          ),
          cell: ({ row }) => <AccountTypeBadge type={row.original.type} />,
        }),
        accountColumnHelper.accessor("balance", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Saldo" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-medium">
              {formatGlMoney(row.original.balance, currencySettings.code)}
            </span>
          ),
        }),
        accountColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <AccountStatusBadge status={row.original.status} />
          ),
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
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem
                  onClick={() => openEditAccount(row.original)}
                >
                  Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => rowActions2.onDeleteAccount(row.original.id)}
                >
                  Hapus
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [currencySettings.code, store, rowActions2],
  )

  const rowActions = useLatestHandlers({ onDeleteJournal, onPostJournal })
  const journalColumns = useMemo(
    () =>
      journalColumnHelper.columns([
        ...resourceBaseColumns<GlJournalEntry>(),
        journalColumnHelper.accessor("date", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Tanggal" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatTanggal(row.original.date)}
            </span>
          ),
        }),
        journalColumnHelper.accessor("number", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Nomor" />
          ),
          cell: ({ row }) => (
            <button
              type="button"
              className="font-medium hover:underline"
              onClick={() => {
                if (row.original.status === "draft") {
                  openEditJournal(row.original)
                }
              }}
            >
              {row.original.number}
            </button>
          ),
          enableHiding: false,
        }),
        journalColumnHelper.accessor("memo", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Memo" />
          ),
          cell: ({ row }) => (
            <span className="max-w-[220px] truncate text-muted-foreground">
              {row.original.memo || "—"}
            </span>
          ),
        }),
        journalColumnHelper.display({
          id: "lines",
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Baris" />
          ),
          cell: ({ row }) => {
            const totals = journalLineTotals(row.original.lines)
            return (
              <div className="flex flex-col gap-0.5">
                <span className="text-sm tabular-nums">
                  {row.original.lines.length} ·{" "}
                  {formatGlMoney(totals.debit, currencySettings.code)}
                </span>
                <span className="text-xs text-muted-foreground">
                  {row.original.lines
                    .slice(0, 2)
                    .map((line) => {
                      const account = accountById.get(line.accountId)
                      return account?.code ?? "?"
                    })
                    .join(", ")}
                  {row.original.lines.length > 2 ? "…" : ""}
                </span>
              </div>
            )
          },
        }),
        journalColumnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <JournalStatusBadge status={row.original.status} />
          ),
        }),
        journalColumnHelper.display({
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
                {row.original.status === "draft" ? (
                  <>
                    <DropdownMenuItem
                      onClick={() => openEditJournal(row.original)}
                    >
                      Edit
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={() => rowActions.onPostJournal(row.original.id)}
                    >
                      <SendIcon className="size-3.5" />
                      Posting jurnal
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      variant="destructive"
                      onClick={() => rowActions.onDeleteJournal(row.original.id)}
                    >
                      Hapus
                    </DropdownMenuItem>
                  </>
                ) : (
                  <DropdownMenuItem disabled>
                    Terposting — hanya-baca
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [accountById, currencySettings.code, store, rowActions],
  )

  const trialColumns = useMemo(
    () =>
      trialColumnHelper.columns([
        trialColumnHelper.accessor("code", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kode" />
          ),
          cell: ({ row }) => (
            <span className="font-medium tabular-nums">{row.original.code}</span>
          ),
          enableHiding: false,
        }),
        trialColumnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Akun" />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.name}</span>
          ),
        }),
        trialColumnHelper.accessor("type", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Jenis" />
          ),
          cell: ({ row }) => <AccountTypeBadge type={row.original.type} />,
        }),
        trialColumnHelper.accessor("debit", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Debit" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">
              {row.original.debit > 0
                ? formatGlMoney(row.original.debit, currencySettings.code)
                : "—"}
            </span>
          ),
        }),
        trialColumnHelper.accessor("credit", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Kredit" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums">
              {row.original.credit > 0
                ? formatGlMoney(row.original.credit, currencySettings.code)
                : "—"}
            </span>
          ),
        }),
      ]),
    [currencySettings.code],
  )

  return (
    <div className="flex flex-1 flex-col">
      <ShellMainContent className="@container/main flex flex-1 flex-col gap-2">
        <div className="flex flex-col gap-4 py-4 md:gap-6 md:py-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold tracking-tight">
                Buku Besar
              </h2>
              <p className="text-sm text-muted-foreground">
                Bagan akun, jurnal, dan neraca saldo.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {store.accounts.length === 0 ? (
                <Button
                  variant="default"
                  size="sm"
                  data-testid="gl-seed-standard-coa"
                  onClick={() => seedStandardCoa("if-empty")}
                >
                  <SparklesIcon />
                  Seed bagan akun standard
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="gl-seed-missing-coa"
                  onClick={() => seedStandardCoa("merge-missing")}
                  title="Tambah akun standard yang belum ada (akun lama tidak diubah)"
                >
                  <SparklesIcon />
                  Lengkapi akun standard
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => openCreateAccount()}
              >
                <BookOpenIcon />
                Tambah akun
              </Button>
              <Button size="sm" onClick={() => openCreateJournal()}>
                <PlusIcon />
                Jurnal baru
              </Button>
            </div>
          </div>

          {store.accounts.length === 0 ? (
            <div
              className="rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 px-4 py-4 sm:px-5"
              data-testid="gl-empty-coa-banner"
            >
              <p className="text-sm font-medium">Bagan akun masih kosong</p>
              <p className="text-muted-foreground mt-1 text-sm leading-relaxed">
                Tanpa bagan akun, penjualan POS dan pembelian tidak bisa menjurnal ke buku besar.
                Pakai bagan akun standard minimarket (Kas, Bank, Persediaan, Penjualan, HPP, Utang, Modal, …)
                — akun sistem dibuat otomatis juga saat transaksi operasional bila belum ada.
              </p>
              <Button
                className="mt-3"
                size="sm"
                data-testid="gl-seed-standard-coa-banner"
                onClick={() => seedStandardCoa("if-empty")}
              >
                <SparklesIcon />
                Seed bagan akun standard sekarang
              </Button>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 @xl/main:grid-cols-4">
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <WalletIcon className="size-3.5" />
                  Total aset
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.totalAssets, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="secondary">
                  {summary.accountCount} akun · {summary.currency}
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <LandmarkIcon className="size-3.5" />
                  Liabilities
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.totalLiabilities, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">Saldo kredit</Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <BookOpenIcon className="size-3.5" />
                  Ekuitas
                </CardDescription>
                <CardTitle className="text-2xl tabular-nums">
                  {formatMoney(summary.totalEquity, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge variant="outline">
                  {summary.postedJournalCount} terposting ·{" "}
                  {summary.draftJournalCount} draft
                </Badge>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2">
                <CardDescription className="flex items-center gap-1.5">
                  <ScaleIcon className="size-3.5" />
                  Neraca saldo
                </CardDescription>
                <CardTitle
                  className={cn(
                    "text-2xl tabular-nums",
                    summary.isBalanced
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-destructive",
                  )}
                >
                  {summary.isBalanced ? "Seimbang" : "Tidak seimbang"}
                </CardTitle>
              </CardHeader>
              <CardContent>
                <Badge
                  variant="outline"
                  className={
                    summary.isBalanced
                      ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                      : "border-destructive/30 text-destructive"
                  }
                >
                  Dr{" "}
                  {formatMoney(summary.totalDebits, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}{" "}
                  = Cr{" "}
                  {formatMoney(summary.totalCredits, {
                    code: summary.currency,
                    locale: currencySettings.locale,
                  })}
                </Badge>
              </CardContent>
            </Card>
          </div>

          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            className="min-w-0 gap-4"
          >
            <TabsList variant="line" className="w-full justify-start">
              <TabsTrigger value="accounts">
                Bagan Akun
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredAccounts.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="journals">
                Journal Entries
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredJournals.length}
                </Badge>
              </TabsTrigger>
              <TabsTrigger value="trial">
                Neraca Saldo
                <Badge
                  variant="secondary"
                  className="ms-1 h-5 px-1.5 text-[10px]"
                >
                  {filteredTrial.length}
                </Badge>
              </TabsTrigger>
            </TabsList>

            <TabsContent value="accounts" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Bagan Akun
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Saldo akun dari jurnal terposting dalam mata uang toko ({currencySettings.code}).
                  </p>
                </div>
                <ResourceDataTable
                  data={accountPageRows}
                  columns={accountColumns}
                  searchValue={accountQuery}
                  onSearchChange={setAccountQuery}
                  searchPlaceholder="Cari kode, nama, jenis…"
                  batchEntityName="akun"
                  onBatchDelete={onBulkDeleteAccounts}
                  addLabel="Tambah akun"
                  onAddClick={openCreateAccount}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredAccounts.length}
                  pagination={accountPagination}
                  onPaginationChange={setAccountPagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Jenis"
                        options={GL_ACCOUNT_TYPES}
                        value={accountTypeFilters}
                        onValueChange={setAccountTypeFilters}
                        facets={accountTypeFacets}
                      />
                      <DataTableFacetedFilter
                        title="Status"
                        options={GL_ACCOUNT_STATUSES}
                        value={accountStatusFilters}
                        onValueChange={setAccountStatusFilters}
                        facets={accountStatusFacets}
                      />
                      {accountsFiltered ? (
                        <DataTableToolbarReset
                          onReset={() => {
                            setAccountQuery("")
                            setAccountTypeFilters([])
                            setAccountStatusFilters([])
                          }}
                        />
                      ) : null}
                    </div>
                  }
                />
              </div>
            </TabsContent>

            <TabsContent value="journals" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div>
                  <h3 className="text-base font-semibold tracking-tight">
                    Journal Entries
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    Baris debit/kredit seimbang. Posting draf untuk memperbarui saldo akun.
                  </p>
                </div>
                <ResourceDataTable
                  data={journalPageRows}
                  columns={journalColumns}
                  searchValue={journalQuery}
                  onSearchChange={setJournalQuery}
                  searchPlaceholder="Cari nomor, memo, akun…"
                  batchEntityName="jurnal"
                  onBatchDelete={onBulkDeleteJournals}
                  addLabel="Jurnal baru"
                  onAddClick={openCreateJournal}
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredJournals.length}
                  pagination={journalPagination}
                  onPaginationChange={setJournalPagination}
                  filterSlot={
                    <div className="flex flex-wrap items-center gap-2">
                      <DataTableFacetedFilter
                        title="Status"
                        options={GL_JOURNAL_STATUSES}
                        value={journalStatusFilters}
                        onValueChange={setJournalStatusFilters}
                        facets={journalStatusFacets}
                      />
                      {journalsFiltered ? (
                        <DataTableToolbarReset
                          onReset={() => {
                            setJournalQuery("")
                            setJournalStatusFilters([])
                          }}
                        />
                      ) : null}
                    </div>
                  }
                />
                <LoadMoreFromMaster
                  shown={journalBase.length}
                  total={olderJournals.total}
                  loading={olderJournals.loading}
                  error={olderJournals.error}
                  onLoadMore={() => void olderJournals.loadMore()}
                />
              </div>
            </TabsContent>

            <TabsContent value="trial" className="min-w-0 outline-none">
              <div className="flex flex-col gap-3">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <h3 className="text-base font-semibold tracking-tight">
                      Neraca Saldo
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      Tampilan hanya-baca saldo bersih akun terposting. Total debit harus sama dengan kredit.
                    </p>
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      summary.isBalanced
                        ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-400"
                        : "border-destructive/30 text-destructive"
                    }
                  >
                    {summary.isBalanced ? "Seimbang" : "Tidak seimbang"}
                  </Badge>
                </div>
                <ResourceDataTable
                  data={trialPageRows}
                  columns={trialColumns}
                  searchValue={trialQuery}
                  onSearchChange={setTrialQuery}
                  searchPlaceholder="Cari kode, nama…"
                  initialPageSize={25}
                  pageSizes={[10, 25, 50, 100]}
                  manualPagination
                  rowCount={filteredTrial.length}
                  pagination={trialPagination}
                  onPaginationChange={setTrialPagination}
                />
                <div className="flex flex-wrap items-center justify-end gap-4 rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                  <span className="tabular-nums">
                    Total debit{" "}
                    <span className="font-medium">
                      {formatMoney(summary.totalDebits, {
                        code: summary.currency,
                        locale: currencySettings.locale,
                      })}
                    </span>
                  </span>
                  <span className="tabular-nums">
                    Total kredit{" "}
                    <span className="font-medium">
                      {formatMoney(summary.totalCredits, {
                        code: summary.currency,
                        locale: currencySettings.locale,
                      })}
                    </span>
                  </span>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </ShellMainContent>

      <CreateSheet
        open={accountSheetOpen}
        onOpenChange={onAccountSheetOpenChange}
        title={editingAccountId ? "Ubah akun" : "Akun baru"}
        description="Entri bagan akun. Saldo berasal dari jurnal terposting."
        footer={
          <CreateSheetSubmit form="gl-account-form">
            <PlusIcon />
            {editingAccountId ? "Simpan perubahan" : "Tambah akun"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="gl-account-form"
          className="grid gap-4"
          onSubmit={onSaveAccount}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="gl-account-code">Kode</Label>
              <Input
                id="gl-account-code"
                value={accountForm.code}
                onChange={(e) =>
                  setAccountForm((prev) => ({ ...prev, code: e.target.value }))
                }
                placeholder="e.g. 1400"
              />
            </div>
            <div className="grid gap-2">
              <Label>Jenis</Label>
              <Select
                value={accountForm.type}
                onValueChange={(value) =>
                  setAccountForm((prev) => ({
                    ...prev,
                    type: value as GlAccountType,
                  }))
                }
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Jenis" />
                </SelectTrigger>
                <SelectContent>
                  {GL_ACCOUNT_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value}>
                      {type.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="gl-account-name">Nama</Label>
            <Input
              id="gl-account-name"
              value={accountForm.name}
              onChange={(e) =>
                setAccountForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g. Prepaid Expenses"
            />
          </div>
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={accountForm.status}
              onValueChange={(value) =>
                setAccountForm((prev) => ({
                  ...prev,
                  status: value as GlAccountStatus,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {GL_ACCOUNT_STATUSES.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </form>
      </CreateSheet>

      <CreateSheet
        open={journalSheetOpen}
        onOpenChange={onJournalSheetOpenChange}
        title={editingJournalId ? "Ubah jurnal" : "Jurnal baru"}
        description="Debit harus sama dengan kredit. Simpan sebagai draf atau langsung posting."
        footer={
          <CreateSheetSubmit form="gl-journal-form">
            <PlusIcon />
            {editingJournalId ? "Simpan perubahan" : "Buat jurnal"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="gl-journal-form"
          className="grid gap-4"
          onSubmit={onSaveJournal}
        >
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-2">
              <Label htmlFor="gl-je-number">Nomor</Label>
              <Input
                id="gl-je-number"
                value={journalForm.number}
                onChange={(e) =>
                  setJournalForm((prev) => ({
                    ...prev,
                    number: e.target.value,
                  }))
                }
                placeholder="JE-1006"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="gl-je-date">Tanggal</Label>
              <Input
                id="gl-je-date"
                type="date"
                value={journalForm.date}
                onChange={(e) =>
                  setJournalForm((prev) => ({
                    ...prev,
                    date: e.target.value,
                  }))
                }
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={journalForm.status}
              onValueChange={(value) =>
                setJournalForm((prev) => ({
                  ...prev,
                  status: value as GlJournalStatus,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {GL_JOURNAL_STATUSES.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="gl-je-memo">Memo</Label>
            <Textarea
              id="gl-je-memo"
              value={journalForm.memo}
              onChange={(e) =>
                setJournalForm((prev) => ({ ...prev, memo: e.target.value }))
              }
              placeholder="Keterangan opsional"
              rows={2}
            />
          </div>

          <div className="grid gap-3">
            <div className="flex items-center justify-between">
              <Label>Baris</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setJournalForm((prev) => ({
                    ...prev,
                    lines: [...prev.lines, emptyLine()],
                  }))
                }
              >
                <PlusIcon />
                Tambah baris
              </Button>
            </div>
            {journalForm.lines.map((line, index) => (
              <div
                key={line.key}
                className="grid gap-2 rounded-lg border p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    Baris {index + 1}
                  </span>
                  {journalForm.lines.length > 2 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-7 text-muted-foreground"
                      onClick={() =>
                        setJournalForm((prev) => ({
                          ...prev,
                          lines: prev.lines.filter(
                            (item) => item.key !== line.key,
                          ),
                        }))
                      }
                    >
                      <Trash2Icon className="size-3.5" />
                      <span className="sr-only">Hapus baris</span>
                    </Button>
                  ) : null}
                </div>
                <div className="grid gap-2">
                  <Label className="sr-only">Akun</Label>
                  <GlAccountPicker
                    value={line.accountId}
                    onValueChange={(accountId) =>
                      updateJournalLine(line.key, { accountId })
                    }
                    accounts={
                      activeAccounts.length > 0 ? activeAccounts : store.accounts
                    }
                    activeOnly={activeAccounts.length > 0}
                    placeholder="Cari kode / nama akun…"
                    emptyText="Akun tidak ditemukan"
                    limit={40}
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Debit</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.debit}
                      onChange={(e) =>
                        updateJournalLine(line.key, { debit: e.target.value })
                      }
                      placeholder="0"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label className="text-xs">Kredit</Label>
                    <Input
                      type="number"
                      min={0}
                      step="any"
                      inputMode="decimal"
                      value={line.credit}
                      onChange={(e) =>
                        updateJournalLine(line.key, { credit: e.target.value })
                      }
                      placeholder="0"
                    />
                  </div>
                </div>
              </div>
            ))}
            <div
              className={cn(
                "rounded-lg border px-3 py-2 text-sm",
                Math.abs(journalFormTotals.diff) < 0.000_001
                  ? "border-emerald-500/30 bg-emerald-500/5"
                  : "border-amber-500/30 bg-amber-500/5",
              )}
            >
              <div className="flex justify-between tabular-nums">
                <span className="text-muted-foreground">Debit</span>
                <span>
                  {formatGlMoney(
                    journalFormTotals.debit,
                    currencySettings.code,
                  )}
                </span>
              </div>
              <div className="flex justify-between tabular-nums">
                <span className="text-muted-foreground">Kredit</span>
                <span>
                  {formatGlMoney(
                    journalFormTotals.credit,
                    currencySettings.code,
                  )}
                </span>
              </div>
              {Math.abs(journalFormTotals.diff) >= 0.000_001 ? (
                <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                  Selisih{" "}
                  {formatGlMoney(
                    Math.abs(journalFormTotals.diff),
                    currencySettings.code,
                  )}
                </p>
              ) : (
                <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-400">
                  Jurnal seimbang
                </p>
              )}
            </div>
          </div>
        </form>
      </CreateSheet>
    </div>
  )
}
