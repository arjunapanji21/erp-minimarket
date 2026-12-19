/**
 * Bridge operasional → Buku Besar (jurnal otomatis).
 * Hanya memakai akun sistem (ensure-on-use). Idempoten via memo unik.
 */

import {
  ensureSystemGlAccount,
  type SystemGlKey,
} from "@/lib/gl-standard-coa"
import {
  loadGlStore,
  nextJournalNumber,
  persistGlStore,
  upsertGlJournal,
  type GlStore,
} from "@/lib/gl-store"
import { businessDate } from "@/lib/business-day"
import { loadCurrencySettings, roundMoney } from "@/lib/currency-settings"

/** Index tag memo jurnal POS/ops — O(1) idempotency (Phase 1 perf). */
const GL_POSTED_TAGS_KEY = "starter.finance.gl-posted-tags"

let postedTagCache: Set<string> | null = null

function persistPostedTags(tags: Set<string>) {
  try {
    localStorage.setItem(
      GL_POSTED_TAGS_KEY,
      JSON.stringify({ tags: [...tags] }),
    )
  } catch {
    /* kuota — index hilang; rebuild saat load berikutnya */
  }
}

function rebuildPostedTagsFromJournals(store: GlStore): Set<string> {
  const tags = new Set<string>()
  for (const journal of store.journals) {
    const memo = (journal.memo ?? "").toLowerCase()
    const matches = memo.match(/\[[^\]]+\]/g)
    if (!matches) continue
    for (const match of matches) tags.add(match)
  }
  persistPostedTags(tags)
  return tags
}

function loadPostedTagSet(store?: GlStore): Set<string> {
  if (postedTagCache) return postedTagCache
  try {
    const raw = localStorage.getItem(GL_POSTED_TAGS_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { tags?: unknown }
      if (Array.isArray(parsed.tags)) {
        postedTagCache = new Set(
          parsed.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean),
        )
        return postedTagCache
      }
    }
  } catch {
    /* rebuild */
  }
  postedTagCache = rebuildPostedTagsFromJournals(store ?? loadGlStore())
  return postedTagCache
}

function markPostedTag(tag: string) {
  const normalized = tag.trim().toLowerCase()
  if (!normalized) return
  const tags = loadPostedTagSet()
  if (tags.has(normalized)) return
  tags.add(normalized)
  persistPostedTags(tags)
}

function today(): string {
  return businessDate(new Date())
}

function money(amount: number): number {
  return roundMoney(Math.abs(amount), { code: loadCurrencySettings().code, locale: "" })
}

function alreadyPosted(store: GlStore, memoTag: string): boolean {
  const tag = memoTag.trim().toLowerCase()
  const tags = loadPostedTagSet(store)
  if (tags.has(tag)) return true
  const found = store.journals.some((j) => (j.memo ?? "").toLowerCase().includes(tag))
  if (found) markPostedTag(tag)
  return found
}

/** Idempotency helpers — dipakai reconcile penjualan slave di master. */
export function isPosSalePostedToGl(saleNo: string): boolean {
  return alreadyPosted(loadGlStore(), `[POS-SALE ${saleNo}]`)
}

export function isGrPostedToGl(grNumber: string): boolean {
  return alreadyPosted(loadGlStore(), `[GRN-AP ${grNumber}]`)
}

/** True when a journal carrying this exact tag (e.g. `[GRN-AP-REV GRN-1]`) already exists. */
export function isGlTagPosted(tag: string): boolean {
  return alreadyPosted(loadGlStore(), tag)
}

export function isGrNoBillPostedToGl(grNumber: string): boolean {
  return alreadyPosted(loadGlStore(), `[GRN-NB ${grNumber}]`)
}

export function isPosRefundPostedToGl(saleNo: string): boolean {
  return alreadyPosted(loadGlStore(), `[POS-REFUND ${saleNo}]`)
}

/**
 * #191: automatic journals take their number from the idempotency tag in the memo
 * (`[POS-SALE S-12]` → `JE-POS-SALE-S-12`), so two devices can never issue the same number
 * for different journals. Manual entries keep the sequential `JE-n` numbers.
 */
export function autoJournalNumber(memo: string): string | null {
  const tag = /^\[([^\]]+)\]/.exec(memo.trim())?.[1]
  if (!tag) return null
  const slug = tag.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "")
  return slug ? `JE-${slug}`.slice(0, 60) : null
}

function postBalanced(
  store: GlStore,
  input: {
    memo: string
    debitKey: SystemGlKey
    creditKey: SystemGlKey
    amount: number
    date?: string
  },
): { store: GlStore; ok: true } | { store: GlStore; ok: false; error: string } {
  const amount = money(input.amount)
  if (amount <= 0) return { store, ok: false, error: "Nilai jurnal 0" }

  let next = store
  const debit = ensureSystemGlAccount(next, input.debitKey)
  next = debit.store
  const credit = ensureSystemGlAccount(next, input.creditKey)
  next = credit.store

  const result = upsertGlJournal(next, {
    number: autoJournalNumber(input.memo) ?? nextJournalNumber(next.journals),
    date: (input.date || today()).slice(0, 10),
    memo: input.memo,
    status: "posted",
    lines: [
      { accountId: debit.account.id, debit: amount, credit: 0 },
      { accountId: credit.account.id, debit: 0, credit: amount },
    ],
  })
  if ("error" in result) return { store: next, ok: false, error: result.error }
  return { store: result, ok: true }
}

type SplitLine = { key: SystemGlKey; debit?: number; credit?: number }

/**
 * Multi-line journal on system accounts (zero lines dropped). Used where one side is split,
 * e.g. #222 PPN Masukan / PPN Keluaran. Refuses an unbalanced or empty journal.
 */
function postSplit(
  store: GlStore,
  input: { memo: string; date?: string; lines: SplitLine[] },
): { store: GlStore; ok: true } | { store: GlStore; ok: false; error: string } {
  let next = store
  const lines: { accountId: string; debit: number; credit: number }[] = []
  for (const line of input.lines) {
    const debit = money(line.debit ?? 0)
    const credit = money(line.credit ?? 0)
    if (debit <= 0 && credit <= 0) continue
    const ensured = ensureSystemGlAccount(next, line.key)
    next = ensured.store
    lines.push({ accountId: ensured.account.id, debit, credit })
  }
  const dr = lines.reduce((s, l) => s + l.debit, 0)
  const cr = lines.reduce((s, l) => s + l.credit, 0)
  if (lines.length < 2 || dr <= 0) return { store, ok: false, error: "Nilai jurnal 0" }
  if (Math.abs(dr - cr) > 0.005) return { store, ok: false, error: "Jurnal tidak seimbang" }
  const result = upsertGlJournal(next, {
    number: autoJournalNumber(input.memo) ?? nextJournalNumber(next.journals),
    date: (input.date || today()).slice(0, 10),
    memo: input.memo,
    status: "posted",
    lines,
  })
  if ("error" in result) return { store: next, ok: false, error: result.error }
  return { store: result, ok: true }
}

/** Clamp a PPN portion to [0, amount] (rounded). */
function vatPart(amount: number, vat: number | undefined): number {
  const v = money(Math.max(0, Number(vat) || 0))
  return Math.min(v, money(amount))
}

/**
 * #222: debit/credit that the journal with `tag` booked on a system account (e.g. the PPN
 * Masukan of a GR), so a reversal mirrors what was actually posted.
 */
export function postedAmountOnSystemAccount(tag: string, key: SystemGlKey): number {
  const store = loadGlStore()
  const needle = tag.trim().toLowerCase()
  const journal = store.journals.find((j) => (j.memo ?? "").toLowerCase().includes(needle))
  if (!journal) return 0
  const account = ensureSystemGlAccount(store, key).account
  return journal.lines
    .filter((l) => l.accountId === account.id)
    .reduce((sum, l) => sum + (Number(l.debit) || 0) - (Number(l.credit) || 0), 0)
}

/** Penjualan POS → Dr Kas/Bank, Cr Penjualan (+ Cr PPN Keluaran bila toko PKP, #222). */
export function postPosSaleToGl(input: {
  saleNo: string
  amount: number
  paymentKind: "cash" | "bank"
  /** #222: PPN Keluaran included in `amount` (pass only when the store is PKP). */
  vatAmount?: number
  /** #253: business date of the sale (same day as its Kas & Bank entry); defaults to today. */
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[POS-SALE ${input.saleNo}]`
  let store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const vat = vatPart(input.amount, input.vatAmount)
  const posted = vat > 0
    ? postSplit(store, {
        memo: `${tag} Penjualan POS`,
        date: input.date,
        lines: [
          { key: input.paymentKind === "bank" ? "bank" : "cash", debit: money(input.amount) },
          { key: "sales", credit: money(input.amount) - vat },
          { key: "vat_out", credit: vat },
        ],
      })
    : postBalanced(store, {
        memo: `${tag} Penjualan POS`,
        debitKey: input.paymentKind === "bank" ? "bank" : "cash",
        creditKey: "sales",
        amount: input.amount,
        date: input.date,
      })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** Refund/void POS → balik penjualan. */
/**
 * Refund value already journaled for a sale: the legacy single `[POS-REFUND n]` journal plus the
 * cumulative `[POS-REFUND n c<cents>]` steps (sum of their credits).
 */
export function postedPosRefundAmount(saleNo: string): number {
  const exact = `[pos-refund ${saleNo.toLowerCase()}]`
  const step = `[pos-refund ${saleNo.toLowerCase()} c`
  let total = 0
  for (const journal of loadGlStore().journals) {
    const memo = (journal.memo ?? "").toLowerCase()
    if (!memo.includes(exact) && !memo.includes(step)) continue
    for (const line of journal.lines) total += Number(line.credit) || 0
  }
  return Math.round(total * 100) / 100
}

export function postPosRefundToGl(input: {
  saleNo: string
  amount: number
  paymentKind: "cash" | "bank"
  /** #222: PPN Keluaran included in the refunded amount (PKP only). */
  vatAmount?: number
  /**
   * Audit: total refunded for the sale so far (incl. this one). When given, only the part not
   * yet journaled is posted, so a second partial return is no longer skipped by the per-sale tag.
   * `vatAmount` then refers to this cumulative amount.
   */
  cumulativeAmount?: number
  /** Business date of the refund/return (default today). */
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  let store = loadGlStore()
  let tag = `[POS-REFUND ${input.saleNo}]`
  let amount = input.amount
  let vatAmount = input.vatAmount
  if (input.cumulativeAmount !== undefined) {
    const cumulative = money(input.cumulativeAmount)
    const delta = roundMoney(cumulative - postedPosRefundAmount(input.saleNo), { code: loadCurrencySettings().code, locale: "" })
    if (delta <= 0.005) return { ok: true, skipped: true }
    tag = `[POS-REFUND ${input.saleNo} c${Math.round(cumulative * 100)}]`
    amount = delta
    vatAmount = cumulative > 0 && input.vatAmount ? (input.vatAmount * delta) / cumulative : 0
  }
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  input = { ...input, amount, vatAmount }

  const vat = vatPart(input.amount, input.vatAmount)
  const posted = vat > 0
    ? postSplit(store, {
        memo: `${tag} Retur/refund POS`,
        date: input.date,
        lines: [
          { key: "sales", debit: money(input.amount) - vat },
          { key: "vat_out", debit: vat },
          { key: input.paymentKind === "bank" ? "bank" : "cash", credit: money(input.amount) },
        ],
      })
    : postBalanced(store, {
        memo: `${tag} Retur/refund POS`,
        date: input.date,
        debitKey: "sales",
        creditKey: input.paymentKind === "bank" ? "bank" : "cash",
        amount: input.amount,
      })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** #193: HPP penjualan POS → Dr Harga Pokok Penjualan, Cr Persediaan (idempoten per nota). */
export function postPosCogsToGl(input: {
  saleNo: string
  amount: number
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[POS-COGS ${input.saleNo}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const posted = postBalanced(store, {
    memo: `${tag} HPP penjualan POS`,
    debitKey: "cogs",
    creditKey: "inventory",
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * #226: highest cumulative returned cost (cents) already reversed for a sale, read from the GL
 * tags `[POS-COGS-REV <saleNo> c<cents>]` — the source of truth when the local cache is lost.
 */
export function postedCogsReturnCents(saleNo: string): number {
  const needle = `[pos-cogs-rev ${saleNo.toLowerCase()} c`
  let max = 0
  for (const journal of loadGlStore().journals) {
    const memo = (journal.memo ?? "").toLowerCase()
    const at = memo.indexOf(needle)
    if (at < 0) continue
    const cents = Number(/^(\d+)\]/.exec(memo.slice(at + needle.length))?.[1] ?? 0)
    if (cents > max) max = cents
  }
  return max
}

/**
 * Audit: a sales order delivered from stock → Dr Harga Pokok Penjualan / Cr Persediaan at cost
 * (POS sales already do this, #193). Revenue stays with the AR invoice. Idempotent per order.
 */
export function postSalesOrderCogsToGl(input: {
  orderId: string
  orderNumber: string
  amount: number
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[SO-COGS ${input.orderId}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  if (!(input.amount > 0)) return { ok: true, skipped: true }
  const posted = postBalanced(store, {
    memo: `${tag} HPP pesanan penjualan ${input.orderNumber}`,
    debitKey: "cogs",
    creditKey: "inventory",
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * #193: balikkan HPP untuk retur/void. `cumulativeCents` ikut ke tag sehingga retur parsial
 * berikutnya (kumulatif lebih besar) tetap diposting tepat sekali.
 */
export function postPosCogsReversalToGl(input: {
  saleNo: string
  amount: number
  cumulativeCents: number
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[POS-COGS-REV ${input.saleNo} c${input.cumulativeCents}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const posted = postBalanced(store, {
    memo: `${tag} Balik HPP retur POS`,
    debitKey: "inventory",
    creditKey: "cogs",
    amount: input.amount,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** Kas masuk laci (setoran) → Dr Kas, Cr Modal. */
export function postPosCashInToGl(input: {
  movementId: string
  amount: number
  reason: string
  /** Business date of the drawer movement (default today). */
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[POS-CASH-IN ${input.movementId}]`
  let store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const posted = postBalanced(store, {
    memo: `${tag} Kas masuk · ${input.reason}`,
    date: input.date,
    debitKey: "cash",
    creditKey: "equity",
    amount: input.amount,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** Kas keluar laci → Dr Beban lain / selisih, Cr Kas. */
export function postPosCashOutToGl(input: {
  movementId: string
  amount: number
  reason: string
  /** Business date of the drawer movement (default today). */
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[POS-CASH-OUT ${input.movementId}]`
  let store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const reasonLower = input.reason.toLowerCase()
  const expenseKey: SystemGlKey =
    /selisih|kurang|over|short|variance/.test(reasonLower) ? "cash_variance" : "other_expense"

  const posted = postBalanced(store, {
    memo: `${tag} Kas keluar · ${input.reason}`,
    date: input.date,
    debitKey: expenseKey,
    creditKey: "cash",
    amount: input.amount,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * Kas keluar laci yang disetor/ditransfer ke rekening pemilik → Dr Bank (atau Kas), Cr Kas laci.
 * BUKAN beban: uang hanya pindah tempat, laba rugi tidak berubah. Idempoten per movement id.
 */
export function postPosCashTransferToGl(input: {
  movementId: string
  amount: number
  reason: string
  /** Jenis akun tujuan di Kas & Bank; menentukan akun GL yang didebit. */
  destinationKind: "cash" | "bank"
  destinationLabel: string
  /** Business date of the drawer movement (default today). */
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[POS-CASH-TRF ${input.movementId}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const posted = postBalanced(store, {
    memo: `${tag} Setor/transfer ke ${input.destinationLabel} · ${input.reason}`,
    date: input.date,
    debitKey: input.destinationKind === "bank" ? "bank" : "cash",
    creditKey: "cash",
    amount: input.amount,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** GRN → AP: Dr Persediaan, Cr Utang. */
export function postGrInventoryApToGl(input: {
  grNumber: string
  amount: number
  /** #222: creditable PPN Masukan inside `amount` (PKP stores only). */
  vatAmount?: number
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[GRN-AP ${input.grNumber}]`
  let store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const vat = vatPart(input.amount, input.vatAmount)
  const posted = vat > 0
    ? postSplit(store, {
        memo: `${tag} Penerimaan barang → utang`,
        lines: [
          { key: "inventory", debit: money(input.amount) - vat },
          { key: "vat_in", debit: vat },
          { key: "ap", credit: money(input.amount) },
        ],
      })
    : postBalanced(store, {
        memo: `${tag} Penerimaan barang → utang`,
        debitKey: "inventory",
        creditKey: "ap",
        amount: input.amount,
      })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * #223: GR without an AP bill. cash → Dr Persediaan (+ PPN Masukan for PKP) / Cr Kas;
 * bonus → Dr Persediaan / Cr Pendapatan Lain-lain. Idempotent per GR number.
 */
export function postGrNoBillToGl(input: {
  grNumber: string
  amount: number
  treatment: "cash" | "bonus"
  vatAmount?: number
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[GRN-NB ${input.grNumber}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const amount = money(input.amount)
  const vat = input.treatment === "cash" ? vatPart(amount, input.vatAmount) : 0
  const posted = postSplit(store, {
    memo: `${tag} Penerimaan barang tanpa tagihan · ${input.treatment === "cash" ? "dibayar tunai" : "barang bonus"}`,
    date: input.date,
    lines: [
      { key: "inventory", debit: amount - vat },
      { key: "vat_in", debit: vat },
      { key: input.treatment === "cash" ? "cash" : "other_income", credit: amount },
    ],
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * #224: purchase return (nota debet). Cr Persediaan (+ Cr PPN Masukan for the creditable part),
 * Dr Utang Usaha for the part deducted from the open bill, Dr Kas for the part the supplier
 * refunds, Dr Pendapatan Lain-lain for returned bonus goods. Idempotent per return number.
 */
export function postPurchaseReturnToGl(input: {
  returnNumber: string
  grNumber: string
  amount: number
  apAmount: number
  cashAmount: number
  otherIncomeAmount: number
  vatAmount?: number
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[GR-RET ${input.returnNumber}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const amount = money(input.amount)
  const vat = vatPart(amount, input.vatAmount)
  const posted = postSplit(store, {
    memo: `${tag} Retur pembelian GR ${input.grNumber}`,
    date: input.date,
    lines: [
      { key: "ap", debit: input.apAmount },
      { key: "cash", debit: input.cashAmount },
      { key: "other_income", debit: input.otherIncomeAmount },
      { key: "inventory", credit: amount - vat },
      { key: "vat_in", credit: vat },
    ],
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * Mirror (swap debit/credit) the journal carrying `tag`, tagged `reversalTag`. No-op when the
 * original journal does not exist or the reversal was already posted.
 */
export function reverseTaggedJournalToGl(input: {
  tag: string
  reversalTag: string
  memo: string
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const store = loadGlStore()
  if (alreadyPosted(store, input.reversalTag)) return { ok: true, skipped: true }
  const needle = input.tag.trim().toLowerCase()
  const original = store.journals.find((j) => (j.memo ?? "").toLowerCase().includes(needle))
  if (!original) return { ok: true, skipped: true }
  const memo = `${input.reversalTag} ${input.memo}`
  const result = upsertGlJournal(store, {
    number: autoJournalNumber(memo) ?? nextJournalNumber(store.journals),
    date: (input.date || today()).slice(0, 10),
    memo,
    status: "posted",
    lines: original.lines.map((l) => ({ accountId: l.accountId, debit: Number(l.credit) || 0, credit: Number(l.debit) || 0 })),
  })
  if ("error" in result) return { ok: false, error: result.error }
  persistGlStore(result)
  markPostedTag(input.reversalTag)
  return { ok: true }
}

/**
 * Stock count (opname) or manual stock adjustment → Persediaan vs Selisih Persediaan at cost.
 * `valueDelta` > 0 = stock found (Dr Persediaan / Cr Selisih Persediaan); < 0 = shrinkage
 * (Dr Selisih Persediaan / Cr Persediaan). Idempotent per reference.
 */
/**
 * B4 (FIFO, owner policy): units sold below zero were charged to HPP at the last known cost. When
 * a later goods receipt fills that negative stock, the difference to its actual cost is posted as
 * a NEW journal (historical journals are never rewritten): + → Dr HPP / Cr Persediaan,
 * − → Dr Persediaan / Cr HPP. Idempotent per receipt.
 * The same applies when a POS void / refund / return puts units back that cover another sale's
 * negative stock (`source: "pos-return"`, ref = sale number, key = void/refund/return id).
 */
export function postFifoDeficitCorrectionToGl(input: {
  ref: string
  /** Unique per posting of the receipt (a GR can post stock more than once). */
  key?: string
  amount: number
  date?: string
  source?: "receipt" | "pos-return"
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = input.key ? `[FIFO-MINUS ${input.ref} ${input.key}]` : `[FIFO-MINUS ${input.ref}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  if (Math.abs(input.amount) < 0.005) return { ok: true, skipped: true }
  const more = input.amount > 0
  const posted = postBalanced(store, {
    memo:
      input.source === "pos-return"
        ? `${tag} Koreksi HPP stok minus (biaya aktual barang kembali dari void/retur ${input.ref})`
        : `${tag} Koreksi HPP stok minus (biaya aktual penerimaan ${input.ref})`,
    debitKey: more ? "cogs" : "inventory",
    creditKey: more ? "inventory" : "cogs",
    amount: Math.abs(input.amount),
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

export function postInventoryAdjustmentToGl(input: {
  ref: string
  valueDelta: number
  memo: string
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[STOCK-ADJ ${input.ref}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  if (Math.abs(input.valueDelta) < 0.005) return { ok: true, skipped: true }
  const gain = input.valueDelta > 0
  const posted = postBalanced(store, {
    memo: `${tag} ${input.memo}`,
    debitKey: gain ? "inventory" : "inventory_variance",
    creditKey: gain ? "inventory_variance" : "inventory",
    amount: Math.abs(input.valueDelta),
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** Counter account of a manual Kas & Bank deposit / withdrawal (Kas & Bank page). */
export type ManualCashCounter = "equity" | "other_income" | "other_expense"

/**
 * Manual deposit / withdrawal recorded in Kas & Bank → Dr/Cr Kas or Bank against the chosen
 * counter account (Modal Pemilik for owner top-ups / withdrawals, Pendapatan or Beban Lain-lain).
 * Previously these movements never reached the GL, so Kas/Bank in the GL drifted from the
 * Kas & Bank balances. Idempotent per movement id.
 */
export function postManualCashMovementToGl(input: {
  movementId: string
  kind: "cash" | "bank"
  direction: "in" | "out"
  counter: ManualCashCounter
  amount: number
  memo: string
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[CB-MAN ${input.movementId}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const money0: SystemGlKey = input.kind === "bank" ? "bank" : "cash"
  const posted = postBalanced(store, {
    memo: `${tag} ${input.memo || (input.direction === "in" ? "Setoran Kas & Bank" : "Penarikan Kas & Bank")}`,
    debitKey: input.direction === "in" ? money0 : input.counter,
    creditKey: input.direction === "in" ? input.counter : money0,
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * Audit: cash count difference at shift close (counted − expected, computed by the master).
 * Shortage → Dr Beban Selisih Kas / Cr Kas; overage → Dr Kas / Cr Beban Selisih Kas.
 * Idempotent per shift.
 */
export function postShiftVarianceToGl(input: {
  shiftId: string
  variance: number
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[POS-SHIFT-VAR ${input.shiftId}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  if (Math.abs(input.variance) < 0.005) return { ok: true, skipped: true }
  const short = input.variance < 0
  const posted = postBalanced(store, {
    memo: `${tag} Selisih kas tutup shift (${short ? "kurang" : "lebih"})`,
    debitKey: short ? "cash_variance" : "cash",
    creditKey: short ? "cash" : "cash_variance",
    amount: Math.abs(input.variance),
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** Transfer antar rekening Kas/Bank → Dr tujuan, Cr sumber (idempoten per pasangan mutasi). */
export function postCashTransferToGl(input: {
  transferOutMovementId: string
  amount: number
  fromKind: "cash" | "bank"
  toKind: "cash" | "bank"
  memo?: string
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[CASH-XFER ${input.transferOutMovementId}]`
  let store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const debitKey: SystemGlKey = input.toKind === "bank" ? "bank" : "cash"
  const creditKey: SystemGlKey = input.fromKind === "bank" ? "bank" : "cash"

  // Same GL account (cash→cash / bank→bank): still balanced; memo keeps audit trail.
  const posted = postBalanced(store, {
    memo: `${tag} Transfer · ${input.memo?.trim() || "Kas/Bank"}`,
    debitKey,
    creditKey,
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** Pengeluaran dibayar → Dr Beban lain, Cr Kas/Bank (idempoten per expense id). */
export function postExpensePaidToGl(input: {
  expenseId: string
  amount: number
  paidFromKind: "cash" | "bank"
  title?: string
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[EXPENSE-PAID ${input.expenseId}]`
  let store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const posted = postBalanced(store, {
    memo: `${tag} Biaya · ${input.title?.trim() || input.expenseId}`,
    debitKey: "other_expense",
    creditKey: input.paidFromKind === "bank" ? "bank" : "cash",
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** #194: bayar tagihan pemasok → Dr Utang Usaha, Cr Kas/Bank (idempoten per id pembayaran). */
export function postApPaymentToGl(input: {
  paymentId: string
  billNumber: string
  amount: number
  paidFromKind: "cash" | "bank"
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[AP-PAY ${input.paymentId}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const posted = postBalanced(store, {
    memo: `${tag} Pembayaran utang · ${input.billNumber}`,
    debitKey: "ap",
    creditKey: input.paidFromKind === "bank" ? "bank" : "cash",
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** #194: GR yang sudah dibayar saat diterima → Dr Utang Usaha, Cr Kas/Bank (melunasi jurnal [GRN-AP]). */
export function postGrPaidToGl(input: {
  grNumber: string
  amount: number
  paidFromKind: "cash" | "bank"
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[GRN-PAID ${input.grNumber}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }

  const posted = postBalanced(store, {
    memo: `${tag} Pembayaran GR ${input.grNumber}`,
    debitKey: "ap",
    creditKey: input.paidFromKind === "bank" ? "bank" : "cash",
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * #226: keep a document's journal equal to its current amount. The first call posts `baseTag`;
 * when the amount is edited later, an adjustment `[<adjPrefix> n<k> a<cents>]` books only the
 * difference (reversed direction when the amount shrinks, amount 0 = full reversal).
 * `trackSide` is the normal side of `trackKey` (Piutang: debit, Utang: credit).
 */
export function syncDocumentAmountToGl(input: {
  baseTag: string
  adjPrefix: string
  trackKey: SystemGlKey
  trackSide: "debit" | "credit"
  counterKey: SystemGlKey
  amount: number
  memo: string
  date?: string
}): { ok: true; delta: number } | { ok: false; error: string } {
  let store = loadGlStore()
  const base = input.baseTag.trim().toLowerCase()
  const adj = `[${input.adjPrefix.trim().toLowerCase()} `
  const track = ensureSystemGlAccount(store, input.trackKey)
  let posted = 0
  let adjustments = 0
  let baseFound = false
  for (const journal of store.journals) {
    const memo = (journal.memo ?? "").toLowerCase()
    const isBase = memo.includes(base)
    const isAdj = memo.includes(adj)
    if (!isBase && !isAdj) continue
    if (isBase) baseFound = true
    if (isAdj) adjustments += 1
    for (const line of journal.lines) {
      if (line.accountId === track.account.id) posted += (Number(line.debit) || 0) - (Number(line.credit) || 0)
    }
  }
  const target = (input.trackSide === "debit" ? 1 : -1) * money(Math.max(0, input.amount))
  const delta = roundMoney(target - posted, { code: loadCurrencySettings().code, locale: "" })
  if (Math.abs(delta) < 0.005) return { ok: true, delta: 0 }
  const cents = Math.round(Math.max(0, input.amount) * 100)
  const tag = baseFound ? `[${input.adjPrefix.trim()} n${adjustments + 1} a${cents}]` : input.baseTag.trim()
  if (alreadyPosted(store, tag)) return { ok: true, delta: 0 }
  const size = money(delta)
  const posted2 = postSplit(store, {
    memo: `${tag} ${baseFound ? "Koreksi nominal · " : ""}${input.memo}`,
    date: input.date,
    lines: delta > 0
      ? [{ key: input.trackKey, debit: size }, { key: input.counterKey, credit: size }]
      : [{ key: input.counterKey, debit: size }, { key: input.trackKey, credit: size }],
  })
  if (!posted2.ok) return { ok: false, error: posted2.error }
  store = posted2.store
  persistGlStore(store)
  markPostedTag(tag)
  return { ok: true, delta }
}

/** #226: AR invoice → Piutang / Penjualan at its current amount (draft = not recognised). */
export function syncArInvoiceToGl(invoice: {
  id: string
  number: string
  amount: number
  status: string
  issueDate?: string
}): { ok: true; delta: number } | { ok: false; error: string } {
  return syncDocumentAmountToGl({
    baseTag: `[AR-INV ${invoice.id}]`,
    adjPrefix: `AR-INV-ADJ ${invoice.id}`,
    trackKey: "ar",
    trackSide: "debit",
    counterKey: "sales",
    amount: invoice.status === "draft" ? 0 : invoice.amount,
    memo: `Faktur penjualan · ${invoice.number}`,
    date: invoice.issueDate,
  })
}

/** GR-generated bills are journaled by the GR (`[GRN-AP n]`) and adjusted by purchase returns. */
export function isGrLinkedApBill(bill: { memo?: string }): boolean {
  return /^dari grn /i.test((bill.memo ?? "").trim())
}

/**
 * #226: a manual AP bill (not from a GR) → Dr Beban Lain-lain / Cr Utang Usaha at its current
 * amount. Before this, manual bills had no journal and their payments drove Utang negative.
 */
export function syncApBillToGl(bill: {
  id: string
  number: string
  amount: number
  status: string
  issueDate?: string
  memo?: string
}): { ok: true; delta: number } | { ok: false; error: string } {
  if (isGrLinkedApBill(bill)) return { ok: true, delta: 0 }
  return syncDocumentAmountToGl({
    baseTag: `[AP-BILL ${bill.id}]`,
    adjPrefix: `AP-BILL-ADJ ${bill.id}`,
    trackKey: "ap",
    trackSide: "credit",
    counterKey: "other_expense",
    amount: bill.status === "draft" ? 0 : bill.amount,
    memo: `Tagihan pemasok · ${bill.number}`,
    date: bill.issueDate,
  })
}

/**
 * #194: faktur AR diterbitkan → Dr Piutang Usaha, Cr Penjualan (pengakuan akrual saat
 * faktur terbit, SAK EMKM/ETAP). Faktur AR bersifat manual (POS tidak punya penjualan
 * kredit), jadi tidak menghitung omzet ganda. Idempoten per id faktur.
 */
export function postArInvoiceToGl(input: {
  invoiceId: string
  number: string
  amount: number
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[AR-INV ${input.invoiceId}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const posted = postBalanced(store, {
    memo: `${tag} Faktur penjualan · ${input.number}`,
    debitKey: "ar",
    creditKey: "sales",
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/** #194: penerimaan piutang → Dr Kas/Bank, Cr Piutang Usaha (idempoten per id pembayaran). */
export function postArReceiptToGl(input: {
  paymentId: string
  invoiceNumber: string
  amount: number
  receivedInKind: "cash" | "bank"
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[AR-RCPT ${input.paymentId}]`
  const store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const posted = postBalanced(store, {
    memo: `${tag} Penerimaan piutang · ${input.invoiceNumber}`,
    debitKey: input.receivedInKind === "bank" ? "bank" : "cash",
    creditKey: "ar",
    amount: input.amount,
    date: input.date,
  })
  if (!posted.ok) return { ok: false, error: posted.error }
  persistGlStore(posted.store)
  markPostedTag(tag)
  return { ok: true }
}

/**
 * #219: a paid payroll run → Dr Beban Gaji (gross earned + employer BPJS, #220), Cr Kas/Bank (net pay),
 * Cr Beban Masih Harus Dibayar (PPh 21, employee + employer BPJS and other amounts still to be remitted).
 * Idempotent per run number.
 */
export function postPayrollRunToGl(input: {
  runNumber: string
  expense: number
  netPaid: number
  paidFromKind: "cash" | "bank"
  date?: string
}): { ok: true } | { ok: false; error: string } | { ok: true; skipped: true } {
  const tag = `[PAYROLL ${input.runNumber}]`
  let store = loadGlStore()
  if (alreadyPosted(store, tag)) return { ok: true, skipped: true }
  const expense = money(input.expense)
  const net = money(input.netPaid)
  // #220: a December PPh 21 refund can make net pay exceed the cost; the excess then reduces
  // the accrued withholding (debit) instead of being dropped.
  const withheldSigned = roundMoney(expense - net, { code: loadCurrencySettings().code, locale: "" })
  const withheld = money(withheldSigned)
  if (expense <= 0) return { ok: false, error: "Nilai jurnal 0" }

  const salary = ensureSystemGlAccount(store, "salary_expense")
  store = salary.store
  const pay = ensureSystemGlAccount(store, input.paidFromKind === "bank" ? "bank" : "cash")
  store = pay.store
  const accrued = ensureSystemGlAccount(store, "accrued")
  store = accrued.store

  const lines = [{ accountId: salary.account.id, debit: expense, credit: 0 }]
  if (net > 0) lines.push({ accountId: pay.account.id, debit: 0, credit: net })
  if (withheldSigned > 0) lines.push({ accountId: accrued.account.id, debit: 0, credit: withheld })
  if (withheldSigned < 0) lines.push({ accountId: accrued.account.id, debit: withheld, credit: 0 })
  const result = upsertGlJournal(store, {
    number: autoJournalNumber(`${tag}`) ?? nextJournalNumber(store.journals),
    date: (input.date || today()).slice(0, 10),
    memo: `${tag} Gaji ${input.runNumber}`,
    status: "posted",
    lines,
  })
  if ("error" in result) return { ok: false, error: result.error }
  persistGlStore(result)
  markPostedTag(tag)
  return { ok: true }
}
