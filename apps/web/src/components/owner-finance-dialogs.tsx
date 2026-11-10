"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { toast } from "sonner"
import { ArrowLeftRightIcon, WalletIcon } from "lucide-react"
import { Button } from "@starter/ui/button"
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import { Textarea } from "@starter/ui/textarea"
import { AmountInput, parseNominalInput } from "@/components/amount-input"
import { businessDate } from "@/lib/business-day"
import {
  EXPENSE_CATEGORIES,
  type ExpenseCategory,
} from "@/lib/budgeting-store"
import {
  CASH_BANK_STORAGE_KEY,
  loadCashBankStore,
  type CashBankAccount,
} from "@/lib/cash-bank-store"
import {
  recordOwnerExpensePaid,
  transferBetweenAccounts,
} from "@/lib/owner-finance-bridge"
import { useTx } from "@/lib/i18n"

type OwnerFinanceDialogsProps = {
  actorName: string
  onChanged?: () => void
}

function activeAccounts(): CashBankAccount[] {
  return loadCashBankStore().accounts.filter((a) => a.status === "active")
}

export function OwnerFinanceActions({
  actorName,
  onChanged,
}: OwnerFinanceDialogsProps) {
  const tx = useTx()
  const [accounts, setAccounts] = useState<CashBankAccount[]>(() => activeAccounts())
  const [transferOpen, setTransferOpen] = useState(false)
  const [expenseOpen, setExpenseOpen] = useState(false)

  useEffect(() => {
    const refresh = () => setAccounts(activeAccounts())
    const onStorage = (e: StorageEvent) => {
      if (e.key === CASH_BANK_STORAGE_KEY || e.key === null) refresh()
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [])

  const accountOptions = useMemo(
    () =>
      accounts.map((a) => ({
        id: a.id,
        label: `${a.name} · ${a.type === "bank" ? "Bank" : "Kas"}`,
      })),
    [accounts],
  )

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setAccounts(activeAccounts())
            setTransferOpen(true)
          }}
          disabled={accountOptions.length < 2}
        >
          <ArrowLeftRightIcon />
          {tx("Transfer", "Transfer")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setAccounts(activeAccounts())
            setExpenseOpen(true)
          }}
          disabled={accountOptions.length < 1}
        >
          <WalletIcon />
          {tx("Record expense", "Catat biaya")}
        </Button>
      </div>

      <TransferDialog
        open={transferOpen}
        onOpenChange={setTransferOpen}
        accounts={accounts}
        onDone={() => {
          setAccounts(activeAccounts())
          onChanged?.()
        }}
      />
      <ExpenseDialog
        open={expenseOpen}
        onOpenChange={setExpenseOpen}
        accounts={accounts}
        actorName={actorName}
        onDone={() => {
          setAccounts(activeAccounts())
          onChanged?.()
        }}
      />
    </>
  )
}

function TransferDialog({
  open,
  onOpenChange,
  accounts,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  accounts: CashBankAccount[]
  onDone: () => void
}) {
  const tx = useTx()
  const [fromId, setFromId] = useState("")
  const [toId, setToId] = useState("")
  const [amount, setAmount] = useState("")
  const [memo, setMemo] = useState("")
  const [date, setDate] = useState(() => businessDate(new Date()))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setFromId(accounts[0]?.id ?? "")
    setToId(accounts[1]?.id ?? accounts[0]?.id ?? "")
    setAmount("")
    setMemo("")
    setDate(businessDate(new Date()))
  }, [open, accounts])

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    const value = parseNominalInput(amount)
    if (!Number.isFinite(value) || value <= 0) {
      toast.error(tx("Enter a valid amount", "Masukkan nominal yang valid"))
      return
    }
    setBusy(true)
    const result = transferBetweenAccounts({
      fromAccountId: fromId,
      toAccountId: toId,
      amount: value,
      memo: memo.trim() || "Transfer dashboard",
      date,
    })
    setBusy(false)
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    toast.success(tx("Transfer recorded", "Transfer dicatat"))
    onOpenChange(false)
    onDone()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tx("Transfer between accounts", "Transfer antar rekening")}</DialogTitle>
          <DialogDescription>
            {tx(
              "Moves cash/bank balances, posts a balanced GL entry, and writes an audit log. No void in v1 — reverse with another transfer.",
              "Memindahkan saldo kas/bank, membuat jurnal GL seimbang, dan menulis audit. Tanpa void di v1 — balikkan dengan transfer lain.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={onSubmit}>
          <div className="grid gap-2">
            <Label>{tx("From", "Dari")}</Label>
            <Select value={fromId} onValueChange={setFromId}>
              <SelectTrigger>
                <SelectValue placeholder={tx("Account", "Akun")} />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name} ({a.type})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>{tx("To", "Ke")}</Label>
            <Select value={toId} onValueChange={setToId}>
              <SelectTrigger>
                <SelectValue placeholder={tx("Account", "Akun")} />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name} ({a.type})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>{tx("Amount", "Nominal")}</Label>
            <AmountInput value={amount} onValueChange={setAmount} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="xfer-date">{tx("Date", "Tanggal")}</Label>
            <Input
              id="xfer-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="xfer-memo">{tx("Memo", "Catatan")}</Label>
            <Input
              id="xfer-memo"
              value={memo}
              onChange={(e) => setMemo(e.target.value)}
              placeholder={tx("Optional", "Opsional")}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {tx("Cancel", "Batal")}
            </Button>
            <Button type="submit" disabled={busy}>
              {tx("Transfer", "Transfer")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function ExpenseDialog({
  open,
  onOpenChange,
  accounts,
  actorName,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  accounts: CashBankAccount[]
  actorName: string
  onDone: () => void
}) {
  const tx = useTx()
  const [title, setTitle] = useState("")
  const [category, setCategory] = useState<ExpenseCategory>("Utilities")
  const [accountId, setAccountId] = useState("")
  const [amount, setAmount] = useState("")
  const [vendor, setVendor] = useState("")
  const [notes, setNotes] = useState("")
  const [date, setDate] = useState(() => businessDate(new Date()))
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setTitle("")
    setCategory("Utilities")
    setAccountId(accounts[0]?.id ?? "")
    setAmount("")
    setVendor("")
    setNotes("")
    setDate(businessDate(new Date()))
  }, [open, accounts])

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    const value = parseNominalInput(amount)
    if (!title.trim()) {
      toast.error(tx("Title is required", "Judul wajib diisi"))
      return
    }
    if (!Number.isFinite(value) || value <= 0) {
      toast.error(tx("Enter a valid amount", "Masukkan nominal yang valid"))
      return
    }
    setBusy(true)
    const result = recordOwnerExpensePaid({
      title,
      category,
      amount: value,
      accountId,
      vendor,
      submittedBy: actorName,
      date,
      notes,
    })
    setBusy(false)
    if (!result.ok) {
      toast.error(result.error)
      return
    }
    toast.success(tx("Expense recorded as paid", "Biaya dicatat sebagai dibayar"))
    onOpenChange(false)
    onDone()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tx("Record expense", "Catat biaya")}</DialogTitle>
          <DialogDescription>
            {tx(
              "Quick paid expense: withdraws from Cash & Bank, posts GL, and updates the budget category. No separate void in v1.",
              "Biaya cepat (langsung dibayar): menarik dari Kas & Bank, jurnal GL, dan memperbarui kategori anggaran. Tanpa void terpisah di v1.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form className="grid gap-3" onSubmit={onSubmit}>
          <div className="grid gap-2">
            <Label htmlFor="exp-title">{tx("Title", "Judul")}</Label>
            <Input
              id="exp-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tx("e.g. Electricity", "mis. Listrik")}
            />
          </div>
          <div className="grid gap-2">
            <Label>{tx("Category", "Kategori")}</Label>
            <Select
              value={category}
              onValueChange={(v) => setCategory(v as ExpenseCategory)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {EXPENSE_CATEGORIES.map((c) => (
                  <SelectItem key={c} value={c}>
                    {c}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>{tx("Pay from", "Bayar dari")}</Label>
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger>
                <SelectValue placeholder={tx("Account", "Akun")} />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((a) => (
                  <SelectItem key={a.id} value={a.id}>
                    {a.name} ({a.type})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>{tx("Amount", "Nominal")}</Label>
            <AmountInput value={amount} onValueChange={setAmount} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="exp-date">{tx("Date", "Tanggal")}</Label>
            <Input
              id="exp-date"
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="exp-vendor">{tx("Vendor", "Vendor")}</Label>
            <Input
              id="exp-vendor"
              value={vendor}
              onChange={(e) => setVendor(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="exp-notes">{tx("Notes", "Catatan")}</Label>
            <Textarea
              id="exp-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              {tx("Cancel", "Batal")}
            </Button>
            <Button type="submit" disabled={busy}>
              {tx("Save & pay", "Simpan & bayar")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
