/**
 * Pure planner for POS → Kas & Bank + Buku Besar postings (no I/O, no clock, no randomness).
 *
 * MIRROR of the web UI bridges — keep in step with:
 *   apps/web/src/lib/ops-gl-bridge.ts       (journals, tags, PPN split, cumulative refunds, HPP)
 *   apps/web/src/lib/pos-finance-bridge.ts  (Kas & Bank movements, account resolution, reconcile flow)
 * The API is commonjs and the web is ESM, so this is a copy, not an import. Parity is guarded by
 * backends/api/fixtures/pos-posting-fixtures.json (checked by scripts/pos-posting-rules-test.mts and
 * apps/web/scripts/pos-posting-parity-self-check.ts, which runs the real UI code on the same fixture).
 *
 * This file must stay dependency-free and use erasable TypeScript only (no enums/namespaces), because
 * the web self-check loads it directly.
 *
 * Deterministic output: journal ids/numbers and movement ids derive from the idempotency tag
 * (`[POS-SALE S-1]` → number `JE-POS-SALE-S-1`, id `glj_je-pos-sale-s-1`); dates come from event
 * timestamps in the Asia/Jakarta business day, falling back to `context.today` (never the clock).
 *
 * Known, intentional differences from the UI:
 *  - the HPP reversal journal (`[POS-COGS-REV …]`) is dated on the refund/return event day; the UI
 *    posts it on the day the reconcile happens to run.
 *  - a refund cash remainder that rounds to 0 in the store currency is not posted; the UI records a
 *    zero-amount withdrawal for it on every reconcile.
 */

export type GlKey =
  | "cash"
  | "bank"
  | "sales"
  | "vat_out"
  | "cogs"
  | "inventory"
  | "equity"
  | "cash_variance"
  | "other_expense";

/** Standard system account ids (apps/web/src/lib/gl-standard-coa.ts). */
export const DEFAULT_GL_ACCOUNTS: Record<GlKey, string> = {
  cash: "gla_sys_cash",
  bank: "gla_sys_bank",
  sales: "gla_sys_sales",
  vat_out: "gla_sys_vat_out",
  cogs: "gla_sys_cogs",
  inventory: "gla_sys_inventory",
  equity: "gla_sys_equity",
  cash_variance: "gla_sys_cash_variance",
  other_expense: "gla_sys_other_expense",
};

export type PostingAccount = {
  id: string;
  name: string;
  type: "cash" | "bank";
  status: "active" | "closed";
};

export type PostingContext = {
  /** Store is a Pengusaha Kena Pajak: PPN Keluaran is split out of sales and refunds. */
  pkp: boolean;
  /** Fraction digits of the store currency (IDR = 0). */
  digits: number;
  /** Business date (YYYY-MM-DD) used when an event has no usable timestamp. */
  today: string;
  /** Kas & Bank account of the POS cash drawer (source of cash-in/out, variance fallback). */
  drawerAccountId: string;
  /** All Kas & Bank accounts (names are needed for transfer memos, status for destinations). */
  accounts: PostingAccount[];
  /** Accounts offered as payment methods; defaults to the active `accounts`. */
  paymentAccounts?: PostingAccount[];
  /** System GL account map; missing keys fall back to DEFAULT_GL_ACCOUNTS. */
  glAccounts?: Partial<Record<GlKey, string>>;
};

export type PostingSale = {
  saleNo: string;
  total: number;
  tax?: number;
  status: "completed" | "voided" | "refunded";
  completedAt?: string | null;
  statusUpdatedAt?: string | null;
  updatedAt?: string | null;
  paymentAccountId?: string | null;
  paymentMethod?: string;
  returnedAmount?: number;
  returnedQuantities?: number[];
  lines: Array<{ quantity: number; unitCost?: number }>;
  fifoCorrections?: Array<{ key: string; amount: number; date?: string }>;
};

export type PostingCashMovement = {
  id: string;
  shiftId: string;
  kind: string;
  amount: number;
  reason: string;
  at?: string | null;
  destination?: { kind?: string; accountId?: string; accountLabel?: string } | null;
};

export type PostingShift = {
  id?: unknown;
  status?: unknown;
  variance?: unknown;
  closedAt?: unknown;
  ledgerIncomplete?: unknown;
};

export type JournalKind =
  | "pos-sale"
  | "pos-refund"
  | "pos-cogs"
  | "pos-cogs-rev"
  | "fifo-minus"
  | "pos-cash-in"
  | "pos-cash-out"
  | "pos-cash-trf"
  | "pos-shift-var";

export type PlannedJournalLine = {
  accountKey: GlKey;
  accountId: string;
  debit: number;
  credit: number;
};

export type PlannedJournal = {
  id: string;
  number: string;
  /** Idempotency tag without brackets, e.g. `POS-SALE S-1`. */
  tag: string;
  kind: JournalKind;
  /** Sale number / movement id / shift id the journal belongs to. */
  ref: string;
  date: string;
  memo: string;
  status: "posted";
  lines: PlannedJournalLine[];
};

export type MovementKind = "pos-sale" | "pos-refund" | "pos-cash-in" | "pos-cash-out" | "pos-cash-trf" | "pos-shift-var";

export type PlannedMovement = {
  id: string;
  /** Idempotency key, e.g. `pos-sale:S-1`. */
  key: string;
  kind: MovementKind;
  ref: string;
  accountId: string;
  type: "deposit" | "withdrawal" | "transfer_out" | "transfer_in";
  amount: number;
  memo: string;
  date: string;
  counterpartyAccountId?: string;
};

export type PlanError = { ref: string; tag: string; error: string };

export type PostingPlan = {
  journals: PlannedJournal[];
  movements: PlannedMovement[];
  /** First failure of the flow (the UI stops at the first error too); items before it are kept. */
  errors: PlanError[];
};

/** What is already posted — lets the planner emit only the missing part (idempotency). */
export type PostedState = {
  /** Lower-cased bracket tags found in journal memos, e.g. `[pos-sale s-1]`. */
  glTags: string[];
  /** Movement idempotency keys (see PlannedMovement.key). */
  movementKeys: string[];
  /** Σ credits of the `[POS-REFUND n …]` journals per sale. */
  refundGlAmount: Record<string, number>;
  /** Σ refund withdrawals recorded in Kas & Bank per sale. */
  refundCashAmount: Record<string, number>;
  /** Highest cumulative returned cost (cents) already reversed per sale. */
  cogsReturnedCents: Record<string, number>;
};

export function emptyPostedState(): PostedState {
  return { glTags: [], movementKeys: [], refundGlAmount: {}, refundCashAmount: {}, cogsReturnedCents: {} };
}

// ───────────────────────── helpers (mirror of the UI) ─────────────────────────

const BUSINESS_TIME_ZONE = "Asia/Jakarta";
let dateFormatter: Intl.DateTimeFormat | null = null;

/** "YYYY-MM-DD" in the business time zone; "" for an invalid value (apps/web/src/lib/business-day.ts). */
export function businessDate(value: Date | string | number): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  dateFormatter ??= new Intl.DateTimeFormat("en-CA", {
    timeZone: BUSINESS_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = dateFormatter.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Number of an automatic journal from its tag: `[POS-SALE S-12]` → `JE-POS-SALE-S-12`. */
export function autoJournalNumber(memo: string): string | null {
  const tag = /^\[([^\]]+)\]/.exec(memo.trim())?.[1];
  if (!tag) return null;
  const slug = tag.toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug ? `JE-${slug}`.slice(0, 60) : null;
}

type Ctx = {
  c: PostingContext;
  factor: number;
};

function ctxOf(c: PostingContext): Ctx {
  return { c, factor: 10 ** c.digits };
}

/** |amount| rounded to the currency digits (UI `money`). */
function money(x: Ctx, amount: number): number {
  return Math.round(Math.abs(amount) * x.factor) / x.factor;
}

/** Signed rounding to the currency digits (UI `roundMoney`). */
function roundMoney(x: Ctx, amount: number): number {
  return Math.round(amount * x.factor) / x.factor;
}

function eventDate(x: Ctx, at: string | null | undefined): string {
  return (at ? businessDate(at) : "") || x.c.today;
}

function glAccountId(x: Ctx, key: GlKey): string {
  return x.c.glAccounts?.[key] ?? DEFAULT_GL_ACCOUNTS[key];
}

type PayOption = { accountId: string; label: string; kind: "cash" | "bank" };

/** Payment options in the order the UI lists them: cash first, then by name. */
function paymentOptions(x: Ctx): PayOption[] {
  const source = x.c.paymentAccounts ?? x.c.accounts.filter((a) => a.status === "active");
  return source
    .filter((a) => a.status === "active")
    .map((a) => ({ accountId: a.id, label: a.name, kind: a.type === "cash" ? ("cash" as const) : ("bank" as const) }))
    .sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "cash" ? -1 : 1;
      return a.label.localeCompare(b.label);
    });
}

/** UI `resolveAccountForHydratedSale`. */
function resolvePaymentOption(
  x: Ctx,
  sale: { paymentAccountId?: string | null; paymentMethod?: string },
): PayOption | null {
  const options = paymentOptions(x);
  const byId = (sale.paymentAccountId ? options.find((o) => o.accountId === sale.paymentAccountId) : undefined) ?? options[0];
  if (sale.paymentAccountId && byId && byId.accountId === sale.paymentAccountId) return byId;
  const method = String(sale.paymentMethod ?? "cash").toLowerCase();
  if (method === "cash" || method === "tunai") return options.find((o) => o.kind === "cash") ?? byId ?? options[0] ?? null;
  return options.find((o) => o.kind === "bank") ?? byId ?? options[0] ?? null;
}

/** UI `posVatPortion`: PPN Keluaran inside `amount` of a sale (PKP only). */
function vatPortion(x: Ctx, amount: number, sale: { tax?: number; total?: number }): number {
  if (!x.c.pkp) return 0;
  const tax = Math.max(0, Number(sale.tax) || 0);
  const total = Math.max(0, Number(sale.total) || 0);
  if (tax <= 0 || total <= 0 || amount <= 0) return 0;
  if (Math.abs(amount - total) < 0.005) return tax;
  return roundMoney(x, (amount * tax) / total);
}

/** UI `vatPart`: clamp a PPN portion to [0, amount]. */
function vatPart(x: Ctx, amount: number, vat: number | undefined): number {
  const v = money(x, Math.max(0, Number(vat) || 0));
  return Math.min(v, money(x, amount));
}

/** UI `saleCostCents`. */
function saleCostCents(sale: PostingSale, mode: "sold" | "returned"): number {
  let total = 0;
  sale.lines.forEach((line, i) => {
    const unitCost = Number(line.unitCost) || 0;
    if (unitCost <= 0) return;
    const qty = Number(line.quantity) || 0;
    const returned = Number(sale.returnedQuantities?.[i]) || 0;
    const q = mode === "sold" ? qty : sale.status === "voided" || sale.status === "refunded" ? qty : Math.min(qty, returned);
    total += Math.round(unitCost * q * 100);
  });
  return total;
}

type Line = { key: GlKey; debit?: number; credit?: number };
type Built = { ok: true; journal: PlannedJournal } | { ok: false; error: string };

/** UI `postSplit` / `postBalanced`: zero lines dropped; refuses empty or unbalanced journals. */
function buildJournal(
  x: Ctx,
  input: { kind: JournalKind; ref: string; tag: string; memo: string; date: string; lines: Line[] },
): Built {
  const lines: PlannedJournalLine[] = [];
  for (const line of input.lines) {
    const debit = money(x, line.debit ?? 0);
    const credit = money(x, line.credit ?? 0);
    if (debit <= 0 && credit <= 0) continue;
    lines.push({ accountKey: line.key, accountId: glAccountId(x, line.key), debit, credit });
  }
  const dr = lines.reduce((s, l) => s + l.debit, 0);
  const cr = lines.reduce((s, l) => s + l.credit, 0);
  if (lines.length < 2 || dr <= 0) return { ok: false, error: "Nilai jurnal 0" };
  if (Math.abs(dr - cr) > 0.005) return { ok: false, error: "Jurnal tidak seimbang" };
  const memo = input.memo.trim();
  const number = autoJournalNumber(memo) ?? `JE-${input.tag}`;
  return {
    ok: true,
    journal: {
      id: `glj_${number.toLowerCase()}`,
      number,
      tag: input.tag,
      kind: input.kind,
      ref: input.ref,
      date: input.date.slice(0, 10),
      memo,
      status: "posted",
      lines,
    },
  };
}

function balanced(
  x: Ctx,
  input: { kind: JournalKind; ref: string; tag: string; memo: string; date: string; debitKey: GlKey; creditKey: GlKey; amount: number },
): Built {
  const amount = money(x, input.amount);
  return buildJournal(x, {
    kind: input.kind,
    ref: input.ref,
    tag: input.tag,
    memo: input.memo,
    date: input.date,
    lines: [
      { key: input.debitKey, debit: amount },
      { key: input.creditKey, credit: amount },
    ],
  });
}

function tagOf(tag: string): string {
  return `[${tag}]`;
}

function movementId(key: string, suffix = ""): string {
  return `cbm_${key.replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase()}${suffix}`;
}

type Run = {
  x: Ctx;
  state: PostedState;
  tags: Set<string>;
  keys: Set<string>;
  plan: PostingPlan;
  failed: boolean;
};

function newRun(context: PostingContext, already?: PostedState): Run {
  const state = already ?? emptyPostedState();
  return {
    x: ctxOf(context),
    state,
    tags: new Set(state.glTags.map((t) => t.trim().toLowerCase())),
    keys: new Set(state.movementKeys.map((k) => k.trim().toLowerCase())),
    plan: { journals: [], movements: [], errors: [] },
    failed: false,
  };
}

function hasTag(run: Run, tag: string): boolean {
  return run.tags.has(tagOf(tag).toLowerCase());
}

function hasKey(run: Run, key: string): boolean {
  return run.keys.has(key.toLowerCase());
}

function fail(run: Run, ref: string, tag: string, error: string) {
  run.plan.errors.push({ ref, tag, error });
  run.failed = true;
}

/** Add a journal unless its tag is posted already (mirrors `alreadyPosted`). */
function addJournal(run: Run, built: Built, ref: string, tag: string): boolean {
  if (!built.ok) {
    fail(run, ref, tag, built.error);
    return false;
  }
  run.plan.journals.push(built.journal);
  run.tags.add(tagOf(tag).toLowerCase());
  return true;
}

function addMovement(run: Run, m: PlannedMovement) {
  run.plan.movements.push(m);
  run.keys.add(m.key.toLowerCase());
}

// ───────────────────────── sale lifecycle ─────────────────────────

/** Sale journal + cash deposit (UI `postPosSaleToGl` / reconcile). */
function planSaleBooking(run: Run, sale: PostingSale, option: PayOption, amount: number): void {
  const { x } = run;
  const saleDate = eventDate(x, sale.completedAt);
  const saleKey = `pos-sale:${sale.saleNo}`;
  const needCash = amount > 0 && !hasKey(run, saleKey);
  const tag = `POS-SALE ${sale.saleNo}`;
  const needGl = amount > 0 && !hasTag(run, tag);
  if (needCash) {
    const rounded = money(x, amount);
    if (rounded <= 0) return fail(run, sale.saleNo, tag, "Nominal harus lebih dari nol");
    addMovement(run, {
      id: movementId(saleKey),
      key: saleKey,
      kind: "pos-sale",
      ref: sale.saleNo,
      accountId: option.accountId,
      type: "deposit",
      amount: rounded,
      memo: `POS penjualan ${sale.saleNo} · ${option.label}`.trim(),
      date: saleDate,
    });
  }
  if (needGl) {
    const vat = vatPart(x, amount, vatPortion(x, amount, sale));
    const payKey: GlKey = option.kind === "bank" ? "bank" : "cash";
    const memo = `${tagOf(tag)} Penjualan POS`;
    const built =
      vat > 0
        ? buildJournal(x, {
            kind: "pos-sale",
            ref: sale.saleNo,
            tag,
            memo,
            date: saleDate,
            lines: [
              { key: payKey, debit: money(x, amount) },
              { key: "sales", credit: money(x, amount) - vat },
              { key: "vat_out", credit: vat },
            ],
          })
        : balanced(x, { kind: "pos-sale", ref: sale.saleNo, tag, memo, date: saleDate, debitKey: payKey, creditKey: "sales", amount });
    addJournal(run, built, sale.saleNo, tag);
  }
}

/** Refund/void: cash withdrawal for the part not yet recorded + cumulative refund journal. */
function planRefund(run: Run, sale: PostingSale, option: PayOption, amount: number): void {
  const { x } = run;
  const refundAmount =
    sale.status === "voided" || sale.status === "refunded" ? amount : Math.max(0, Number(sale.returnedAmount) || 0);
  if (!(refundAmount > 0)) return;
  const refundAt =
    sale.status === "voided" || sale.status === "refunded"
      ? sale.statusUpdatedAt || sale.updatedAt || undefined
      : sale.updatedAt || undefined;
  const date = eventDate(x, refundAt);

  const cashDone = run.state.refundCashAmount[sale.saleNo] ?? 0;
  const cashDelta = Math.round((refundAmount - cashDone) * 100) / 100;
  // Difference to the UI: a remainder that rounds to 0 in the store currency (fractional refund on a
  // 0-digit currency) is skipped; the UI would post a zero-amount withdrawal on every reconcile.
  if (cashDelta > 0.005 && money(x, cashDelta) > 0) {
    const rounded = money(x, cashDelta);
    const key = `pos-refund:${sale.saleNo}`;
    addMovement(run, {
      id: movementId(key, `_c${Math.round((cashDone + rounded) * 100)}`),
      key,
      kind: "pos-refund",
      ref: sale.saleNo,
      accountId: option.accountId,
      type: "withdrawal",
      amount: rounded,
      memo: `POS retur/refund ${sale.saleNo}`,
      date,
    });
    run.state = { ...run.state, refundCashAmount: { ...run.state.refundCashAmount, [sale.saleNo]: Math.round((cashDone + rounded) * 100) / 100 } };
  }

  const cumulative = money(x, refundAmount);
  const posted = Math.round((run.state.refundGlAmount[sale.saleNo] ?? 0) * 100) / 100;
  const delta = roundMoney(x, cumulative - posted);
  if (delta <= 0.005) return;
  const tag = `POS-REFUND ${sale.saleNo} c${Math.round(cumulative * 100)}`;
  if (hasTag(run, tag)) return;
  const vatInput = vatPortion(x, refundAmount, sale);
  const vat = vatPart(x, delta, cumulative > 0 && vatInput ? (vatInput * delta) / cumulative : 0);
  const payKey: GlKey = option.kind === "bank" ? "bank" : "cash";
  const memo = `${tagOf(tag)} Retur/refund POS`;
  const built =
    vat > 0
      ? buildJournal(x, {
          kind: "pos-refund",
          ref: sale.saleNo,
          tag,
          memo,
          date,
          lines: [
            { key: "sales", debit: money(x, delta) - vat },
            { key: "vat_out", debit: vat },
            { key: payKey, credit: money(x, delta) },
          ],
        })
      : balanced(x, { kind: "pos-refund", ref: sale.saleNo, tag, memo, date, debitKey: "sales", creditKey: payKey, amount: delta });
  if (addJournal(run, built, sale.saleNo, tag) && built.ok) {
    const credits = built.journal.lines.reduce((s, l) => s + l.credit, 0);
    run.state = {
      ...run.state,
      refundGlAmount: { ...run.state.refundGlAmount, [sale.saleNo]: Math.round((posted + credits) * 100) / 100 },
    };
  }
}

/** HPP on sale, HPP reversal on returns, FIFO deficit corrections. */
function planCogs(run: Run, sale: PostingSale): void {
  const { x } = run;
  const saleDate = eventDate(x, sale.completedAt);
  const soldCents = saleCostCents(sale, "sold");
  if (soldCents > 0) {
    const tag = `POS-COGS ${sale.saleNo}`;
    if (!hasTag(run, tag)) {
      const built = balanced(x, {
        kind: "pos-cogs",
        ref: sale.saleNo,
        tag,
        memo: `${tagOf(tag)} HPP penjualan POS`,
        date: saleDate,
        debitKey: "cogs",
        creditKey: "inventory",
        amount: soldCents / 100,
      });
      if (!addJournal(run, built, sale.saleNo, tag)) return;
    }
  }
  const returnedCents = Math.min(soldCents, saleCostCents(sale, "returned"));
  if (returnedCents > 0) {
    const already = run.state.cogsReturnedCents[sale.saleNo] ?? 0;
    const delta = returnedCents - already;
    if (delta > 0) {
      const tag = `POS-COGS-REV ${sale.saleNo} c${returnedCents}`;
      if (!hasTag(run, tag)) {
        const refundAt =
          sale.status === "voided" || sale.status === "refunded"
            ? sale.statusUpdatedAt || sale.updatedAt || undefined
            : sale.updatedAt || undefined;
        const built = balanced(x, {
          kind: "pos-cogs-rev",
          ref: sale.saleNo,
          tag,
          memo: `${tagOf(tag)} Balik HPP retur POS`,
          date: eventDate(x, refundAt),
          debitKey: "inventory",
          creditKey: "cogs",
          amount: delta / 100,
        });
        if (!addJournal(run, built, sale.saleNo, tag)) return;
      }
      run.state = { ...run.state, cogsReturnedCents: { ...run.state.cogsReturnedCents, [sale.saleNo]: returnedCents } };
    }
  }
  for (const correction of sale.fifoCorrections ?? []) {
    const tag = correction.key ? `FIFO-MINUS ${sale.saleNo} ${correction.key}` : `FIFO-MINUS ${sale.saleNo}`;
    if (hasTag(run, tag)) continue;
    if (Math.abs(correction.amount) < 0.005) continue;
    const more = correction.amount > 0;
    const built = balanced(x, {
      kind: "fifo-minus",
      ref: sale.saleNo,
      tag,
      memo: `${tagOf(tag)} Koreksi HPP stok minus (biaya aktual barang kembali dari void/retur ${sale.saleNo})`,
      date:
        correction.date || businessDate(sale.statusUpdatedAt || sale.updatedAt || x.c.today) || x.c.today,
      debitKey: more ? "cogs" : "inventory",
      creditKey: more ? "inventory" : "cogs",
      amount: Math.abs(correction.amount),
    });
    if (!addJournal(run, built, sale.saleNo, tag)) return;
  }
}

/**
 * Everything one POS sale needs in Kas & Bank + GL: sale deposit and journal, refund/void
 * (cumulative, partial returns), HPP, HPP reversal and FIFO corrections. Mirrors the UI's
 * `reconcilePosSaleToLedger`; emits only what `already` does not cover.
 */
export function planSalePosting(sale: PostingSale, context: PostingContext, already?: PostedState): PostingPlan {
  const run = newRun(context, already);
  const amount = Math.max(0, Number(sale.total) || 0);
  if (amount <= 0 && !(Number(sale.returnedAmount) > 0)) return run.plan;
  const option = resolvePaymentOption(run.x, sale);
  if (!option) {
    fail(run, sale.saleNo, `POS-SALE ${sale.saleNo}`, "Tidak ada akun Kas & Bank aktif");
    return run.plan;
  }
  planSaleBooking(run, sale, option, amount);
  if (run.failed) return run.plan;
  planRefund(run, sale, option, amount);
  if (run.failed) return run.plan;
  planCogs(run, sale);
  return run.plan;
}

// ───────────────────────── drawer cash movements ─────────────────────────

/**
 * Cash-in / cash-out of the drawer, including cash-out to a bank account (transfer, not an expense).
 * Mirrors `reconcilePosCashMovementToLedger`.
 */
export function planCashMovementPosting(
  movement: PostingCashMovement,
  context: PostingContext,
  already?: PostedState,
): PostingPlan {
  const run = newRun(context, already);
  const { x } = run;
  const id = String(movement.id ?? "").trim();
  if (!id) {
    fail(run, "", "POS-CASH", "ID pergerakan kas kosong");
    return run.plan;
  }
  const amount = Math.max(0, Number(movement.amount) || 0);
  if (!(amount > 0)) return run.plan;
  const kind = String(movement.kind ?? "").toLowerCase();
  const reason = String(movement.reason ?? "").trim() || "—";
  const shiftId = String(movement.shiftId ?? "").trim() || "—";
  const date = eventDate(x, movement.at);
  const drawerId = x.c.drawerAccountId;
  const rounded = money(x, amount);

  if (kind === "cash-in" || kind === "in") {
    const key = `pos-cash-in:${id}`;
    if (hasKey(run, key)) return run.plan;
    if (rounded <= 0) {
      fail(run, id, `POS-CASH-IN ${id}`, "Nominal harus lebih dari nol");
      return run.plan;
    }
    addMovement(run, {
      id: movementId(key),
      key,
      kind: "pos-cash-in",
      ref: id,
      accountId: drawerId,
      type: "deposit",
      amount: rounded,
      memo: `POS kas masuk · ${reason} · ${shiftId} · ${id}`.trim(),
      date,
    });
    const tag = `POS-CASH-IN ${id}`;
    if (!hasTag(run, tag)) {
      addJournal(
        run,
        balanced(x, { kind: "pos-cash-in", ref: id, tag, memo: `${tagOf(tag)} Kas masuk · ${reason}`, date, debitKey: "cash", creditKey: "equity", amount }),
        id,
        tag,
      );
    }
    return run.plan;
  }

  if (kind === "cash-out" || kind === "out") {
    const destination = movement.destination?.accountId ? movement.destination : null;
    const trfKey = `pos-cash-trf:${id}`;
    const outKey = `pos-cash-out:${id}`;
    const trfTag = `POS-CASH-TRF ${id}`;
    if (destination) {
      if ((hasKey(run, trfKey) || hasKey(run, outKey)) && hasTag(run, trfTag)) return run.plan;
      const dest = x.c.accounts.find((a) => a.id === destination.accountId);
      if (!dest || dest.status !== "active") {
        fail(
          run,
          id,
          trfTag,
          `Rekening tujuan "${destination.accountLabel ?? ""}" tidak ditemukan atau sudah ditutup di Kas & Bank`,
        );
        return run.plan;
      }
      if (!hasKey(run, trfKey) && !hasKey(run, outKey)) {
        if (rounded <= 0) {
          fail(run, id, trfTag, "Nominal harus lebih dari nol");
          return run.plan;
        }
        const drawer = x.c.accounts.find((a) => a.id === drawerId);
        const memo = `POS setor/transfer · ${reason} · ${shiftId} · ${id}`.trim();
        addMovement(run, {
          id: movementId(trfKey, "_out"),
          key: trfKey,
          kind: "pos-cash-trf",
          ref: id,
          accountId: drawerId,
          type: "transfer_out",
          amount: rounded,
          memo: `${memo} → ${dest.name}`,
          date,
          counterpartyAccountId: dest.id,
        });
        addMovement(run, {
          id: movementId(trfKey, "_in"),
          key: trfKey,
          kind: "pos-cash-trf",
          ref: id,
          accountId: dest.id,
          type: "transfer_in",
          amount: rounded,
          memo: `${memo} ← ${drawer?.name ?? drawerId}`,
          date,
          counterpartyAccountId: drawerId,
        });
      }
      if (!hasTag(run, trfTag)) {
        addJournal(
          run,
          balanced(x, {
            kind: "pos-cash-trf",
            ref: id,
            tag: trfTag,
            memo: `${tagOf(trfTag)} Setor/transfer ke ${dest.name} · ${reason}`,
            date,
            debitKey: dest.type === "bank" ? "bank" : "cash",
            creditKey: "cash",
            amount,
          }),
          id,
          trfTag,
        );
      }
      return run.plan;
    }
    if (hasKey(run, outKey)) return run.plan;
    if (rounded <= 0) {
      fail(run, id, `POS-CASH-OUT ${id}`, "Nominal harus lebih dari nol");
      return run.plan;
    }
    addMovement(run, {
      id: movementId(outKey),
      key: outKey,
      kind: "pos-cash-out",
      ref: id,
      accountId: drawerId,
      type: "withdrawal",
      amount: rounded,
      memo: `POS kas keluar · ${reason} · ${shiftId} · ${id}`.trim(),
      date,
    });
    const tag = `POS-CASH-OUT ${id}`;
    if (!hasTag(run, tag)) {
      const expenseKey: GlKey = /selisih|kurang|over|short|variance/.test(reason.toLowerCase()) ? "cash_variance" : "other_expense";
      addJournal(
        run,
        balanced(x, { kind: "pos-cash-out", ref: id, tag, memo: `${tagOf(tag)} Kas keluar · ${reason}`, date, debitKey: expenseKey, creditKey: "cash", amount }),
        id,
        tag,
      );
    }
    return run.plan;
  }
  return run.plan;
}

// ───────────────────────── shift variance ─────────────────────────

/**
 * Closed shift cash-count difference → Kas & Bank adjustment on the cash account + Beban Selisih Kas.
 * Mirrors `reconcilePosShiftVarianceToLedger` (shifts closed with an incomplete ledger are skipped).
 */
export function planShiftVariancePosting(shift: PostingShift, context: PostingContext, already?: PostedState): PostingPlan {
  const run = newRun(context, already);
  const { x } = run;
  const id = String(shift.id ?? "").trim();
  if (!id || shift.status !== "closed" || shift.ledgerIncomplete === true) return run.plan;
  const variance = Number(shift.variance);
  if (!Number.isFinite(variance) || Math.abs(variance) < 0.005) return run.plan;
  const date = businessDate(String(shift.closedAt ?? "") || x.c.today) || x.c.today;
  const key = `pos-shift-var:${id}`;
  const tag = `POS-SHIFT-VAR ${id}`;
  if (!hasKey(run, key)) {
    const option = resolvePaymentOption(x, { paymentMethod: "cash" });
    if (!option) {
      fail(run, id, tag, "Tidak ada akun Kas & Bank aktif");
      return run.plan;
    }
    const rounded = money(x, variance);
    if (rounded <= 0) {
      fail(run, id, tag, "Nominal harus lebih dari nol");
      return run.plan;
    }
    addMovement(run, {
      id: movementId(key),
      key,
      kind: "pos-shift-var",
      ref: id,
      accountId: option.accountId,
      type: variance > 0 ? "deposit" : "withdrawal",
      amount: rounded,
      memo: `Selisih kas tutup shift ${id} · pos-shift-var:${id}`,
      date,
    });
  }
  if (!hasTag(run, tag)) {
    const short = variance < 0;
    addJournal(
      run,
      balanced(x, {
        kind: "pos-shift-var",
        ref: id,
        tag,
        memo: `${tagOf(tag)} Selisih kas tutup shift (${short ? "kurang" : "lebih"})`,
        date,
        debitKey: short ? "cash_variance" : "cash",
        creditKey: short ? "cash" : "cash_variance",
        amount: Math.abs(variance),
      }),
      id,
      tag,
    );
  }
  return run.plan;
}

// ───────────────────────── plan utilities ─────────────────────────

/** Fold a plan into the posted state so the next call only emits what is still missing. */
export function applyPlanToState(state: PostedState, plan: PostingPlan): PostedState {
  const next: PostedState = {
    glTags: [...state.glTags],
    movementKeys: [...state.movementKeys],
    refundGlAmount: { ...state.refundGlAmount },
    refundCashAmount: { ...state.refundCashAmount },
    cogsReturnedCents: { ...state.cogsReturnedCents },
  };
  for (const j of plan.journals) {
    next.glTags.push(tagOf(j.tag).toLowerCase());
    if (j.kind === "pos-refund") {
      const credits = j.lines.reduce((s, l) => s + l.credit, 0);
      next.refundGlAmount[j.ref] = Math.round(((next.refundGlAmount[j.ref] ?? 0) + credits) * 100) / 100;
    }
    if (j.kind === "pos-cogs-rev") {
      const cents = Number(/ c(\d+)$/.exec(j.tag)?.[1] ?? 0);
      next.cogsReturnedCents[j.ref] = Math.max(next.cogsReturnedCents[j.ref] ?? 0, cents);
    }
  }
  for (const m of plan.movements) {
    if (!next.movementKeys.includes(m.key.toLowerCase())) next.movementKeys.push(m.key.toLowerCase());
    if (m.kind === "pos-refund") {
      next.refundCashAmount[m.ref] = Math.round(((next.refundCashAmount[m.ref] ?? 0) + m.amount) * 100) / 100;
    }
  }
  return next;
}

/** Σ debit − Σ credit per journal; 0 for every balanced journal. */
export function journalImbalance(journal: PlannedJournal): number {
  const dr = journal.lines.reduce((s, l) => s + l.debit, 0);
  const cr = journal.lines.reduce((s, l) => s + l.credit, 0);
  return Math.round((dr - cr) * 1e6) / 1e6;
}
