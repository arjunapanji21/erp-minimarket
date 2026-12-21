/**
 * Server-side POS → Kas & Bank + Buku Besar poster (ADR-018 step 2).
 *
 * Runs the pure planner (`pos-posting-rules.ts`) inside the SAME DB transaction as the POS event and
 * writes the planned journals (`gl`, `_kind: "journal"`) and Kas & Bank movements (`cash_bank`,
 * `_kind: "movement"`) through the caller's `save()` (= putAndLog → sync_log / replica log).
 *
 * Switch: env `POS_SERVER_LEDGER_POSTING=true`. Default OFF; OFF means this module is never entered
 * and the API behaves exactly as before (nothing is read or written).
 *
 * Failure policy:
 *  - A planner error (no active account, missing GL account, unbalanced journal …) never rejects the
 *    already-paid receipt: the whole plan of that event is skipped (all-or-nothing, so a later
 *    backfill re-plans from storage) and the caller records a `finance-posting-pending` exception.
 *  - A storage (I/O) error is NOT caught here: it propagates and rolls back the surrounding
 *    transaction, receipt included.
 *
 * Not done here (step 3): account balances (`cash_bank` accounts `balance`) are not touched.
 */
import { Logger } from "@nestjs/common";
import type { DataStore, EntityRow } from "../database";
import { businessDate } from "../business-day";
import {
  planCashMovementPosting,
  planSalePosting,
  planShiftVariancePosting,
  emptyPostedState,
  type PlannedJournal,
  type PlannedMovement,
  type PostedState,
  type PostingAccount,
  type PostingCashMovement,
  type PostingContext,
  type PostingPlan,
  type PostingSale,
  type PostingShift,
} from "./pos-posting-rules";

const GL = "gl";
const CASH_BANK = "cash_bank";
const TAX_SETTINGS = "tax_settings";
const PAYMENT_ACCOUNTS = "pos_payment_accounts";
const DRAWER_ACCOUNT_ID = "cba_pos_drawer";
const DRAWER_ACCOUNT_REF = "POS-CASH";

const logger = new Logger("PosLedgerPoster");

/** True when the owner/operator switched server-side posting on. Read per call (tests toggle it). */
export function posLedgerPostingEnabled(): boolean {
  return String(process.env.POS_SERVER_LEDGER_POSTING ?? "").trim().toLowerCase() === "true";
}

export type PosterDeps = {
  db: DataStore;
  save: (collection: string, row: EntityRow, operation: "insert" | "update") => Promise<void>;
  originDeviceId: string;
  /** `currencyFractionDigits` of the POS server settings. */
  digits: number;
};

export type PostingOutcome = {
  journals: number;
  movements: number;
  /** Non-empty ⇒ nothing of this event was written; the caller must record a pending exception. */
  errors: string[];
};

// ───────────────────────── context & posted state ─────────────────────────

function asAccount(row: EntityRow): PostingAccount | null {
  const type = row.type === "cash" || row.type === "bank" ? row.type : null;
  const id = String(row.id ?? "").trim();
  if (!type || !id) return null;
  return { id, name: String(row.name ?? id), type, status: row.status === "active" ? "active" : "closed" };
}

async function loadContext(deps: PosterDeps): Promise<PostingContext> {
  const { db } = deps;
  const tax = await db.get(TAX_SETTINGS, "tax");
  const accountRows = await db.find(CASH_BANK, { _kind: "account" });
  const accounts = accountRows.flatMap((r) => {
    const a = asAccount(r);
    return a ? [a] : [];
  });
  const activeCash = accountRows.filter((r) => r.type === "cash" && r.status === "active");
  // Same choice as the UI's ensurePosDrawerAccount: the POS drawer account, else any active cash account.
  const drawer =
    activeCash.find((r) => r.id === DRAWER_ACCOUNT_ID || r.accountRef === DRAWER_ACCOUNT_REF) ?? activeCash[0];
  // Payment buttons come from the synced subset when the owner published one (UI listPosPaymentOptions).
  const paymentRows = await db.find(PAYMENT_ACCOUNTS);
  const paymentAccounts = paymentRows.flatMap((r) => {
    const a = asAccount(r);
    return a ? [a] : [];
  });
  return {
    pkp: tax?.pkp === true,
    digits: deps.digits,
    today: businessDate(new Date()),
    drawerAccountId: drawer ? String(drawer.id) : "",
    accounts,
    ...(paymentAccounts.length > 0 ? { paymentAccounts } : {}),
  };
}

const TAG_RE = /\[[^\]]+\]/g;

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Posted state of one reference (sale number / movement id / shift id), read from storage. */
async function loadPostedState(deps: PosterDeps, ref: string): Promise<{ state: PostedState; numbers: Set<string> }> {
  const { db } = deps;
  const state = emptyPostedState();
  const tags = new Set<string>();
  const refundTag = new RegExp(`^\\[pos-refund ${escapeRe(ref.toLowerCase())} c\\d+\\]$`);
  const cogsRevTag = new RegExp(`^\\[pos-cogs-rev ${escapeRe(ref.toLowerCase())} c(\\d+)\\]$`);

  const numbers = new Set<string>();
  const journals = await db.find(GL, { _kind: "journal" }, { search: ref });
  for (const journal of journals) {
    if (journal.number) numbers.add(String(journal.number));
    const memo = String(journal.memo ?? "").toLowerCase();
    for (const tag of memo.match(TAG_RE) ?? []) {
      tags.add(tag);
      if (refundTag.test(tag)) {
        const lines = Array.isArray(journal.lines) ? (journal.lines as Array<{ credit?: unknown }>) : [];
        const credits = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
        state.refundGlAmount[ref] = Math.round(((state.refundGlAmount[ref] ?? 0) + credits) * 100) / 100;
      }
      const rev = cogsRevTag.exec(tag);
      if (rev) state.cogsReturnedCents[ref] = Math.max(state.cogsReturnedCents[ref] ?? 0, Number(rev[1]));
    }
  }
  state.glTags = [...tags];

  const keys = new Set<string>();
  const movements = await db.find(CASH_BANK, { _kind: "movement" }, { search: ref });
  for (const movement of movements) {
    const memo = String(movement.memo ?? "");
    if (memo.startsWith(`POS penjualan ${ref} ·`)) keys.add(`pos-sale:${ref}`.toLowerCase());
    else if (memo.startsWith("POS kas masuk ·") && memo.endsWith(` · ${ref}`)) keys.add(`pos-cash-in:${ref}`.toLowerCase());
    else if (memo.startsWith("POS kas keluar ·") && memo.endsWith(` · ${ref}`)) keys.add(`pos-cash-out:${ref}`.toLowerCase());
    else if (memo.startsWith("POS setor/transfer ·") && memo.includes(` · ${ref} `)) keys.add(`pos-cash-trf:${ref}`.toLowerCase());
    else if (memo.includes(`pos-shift-var:${ref}`)) keys.add(`pos-shift-var:${ref}`.toLowerCase());
    // Batas kata: refund "S-10" tidak boleh ikut dihitung untuk "S-1" (sama dengan pos-finance-bridge di UI).
    else if ((memo === `POS retur/refund ${ref}` || memo.startsWith(`POS retur/refund ${ref} `)) && movement.type === "withdrawal") {
      state.refundCashAmount[ref] = Math.round(((state.refundCashAmount[ref] ?? 0) + (Number(movement.amount) || 0)) * 100) / 100;
    }
  }
  state.movementKeys = [...keys];
  return { state, numbers };
}

// ───────────────────────── writing ─────────────────────────

/** GL accounts a plan refers to must exist (the standard COA is seeded by the master UI). */
async function missingGlAccounts(deps: PosterDeps, journals: PlannedJournal[]): Promise<string[]> {
  const missing = new Set<string>();
  const checked = new Set<string>();
  for (const journal of journals) {
    for (const line of journal.lines) {
      if (checked.has(line.accountId)) continue;
      checked.add(line.accountId);
      const row = await deps.db.get(GL, line.accountId);
      if (!row || row.deletedAt || row._kind !== "account") missing.add(line.accountId);
    }
  }
  return [...missing];
}

function baseRow(deps: PosterDeps, id: string, at: string): EntityRow {
  return { id, version: 1, deletedAt: null, createdAt: at, updatedAt: at, originDeviceId: deps.originDeviceId };
}

async function writeJournal(deps: PosterDeps, j: PlannedJournal, at: string, numbers: Set<string>): Promise<boolean> {
  // A UI-made journal with a random id but the same number (or an earlier server write) wins.
  if (numbers.has(j.number) || (await deps.db.get(GL, j.id))) return false;
  await deps.save(
    GL,
    {
      ...baseRow(deps, j.id, at),
      _kind: "journal",
      number: j.number,
      date: j.date,
      memo: j.memo,
      status: j.status,
      source: "pos-server",
      lines: j.lines.map((l, i) => ({ id: `${j.id}_l${i + 1}`, accountId: l.accountId, debit: l.debit, credit: l.credit })),
    },
    "insert",
  );
  return true;
}

async function writeMovement(deps: PosterDeps, m: PlannedMovement, at: string): Promise<boolean> {
  if (await deps.db.get(CASH_BANK, m.id)) return false;
  await deps.save(
    CASH_BANK,
    {
      ...baseRow(deps, m.id, at),
      _kind: "movement",
      accountId: m.accountId,
      type: m.type,
      amount: m.amount,
      memo: m.memo,
      date: m.date,
      source: "pos-server",
      ...(m.counterpartyAccountId ? { counterpartyAccountId: m.counterpartyAccountId } : {}),
    },
    "insert",
  );
  return true;
}

async function commitPlan(
  deps: PosterDeps,
  plan: PostingPlan,
  numbers: Set<string>,
  extraErrors: string[] = [],
): Promise<PostingOutcome> {
  const errors = [...plan.errors.map((e) => `${e.tag}: ${e.error}`), ...extraErrors];
  if (errors.length > 0) return { journals: 0, movements: 0, errors };
  const missing = await missingGlAccounts(deps, plan.journals);
  if (missing.length > 0) {
    return { journals: 0, movements: 0, errors: [`Akun Buku Besar tidak ditemukan: ${missing.join(", ")}`] };
  }
  const at = new Date().toISOString();
  let journals = 0;
  let movements = 0;
  for (const m of plan.movements) if (await writeMovement(deps, m, at)) movements += 1;
  for (const j of plan.journals) if (await writeJournal(deps, j, at, numbers)) journals += 1;
  return { journals, movements, errors: [] };
}

async function run(
  deps: PosterDeps,
  ref: string,
  plan: (ctx: PostingContext, state: PostedState) => PostingPlan,
  needsDrawer: boolean,
): Promise<PostingOutcome> {
  const ctx = await loadContext(deps);
  const { state, numbers } = await loadPostedState(deps, ref);
  let planned: PostingPlan;
  try {
    planned = plan(ctx, state);
  } catch (error) {
    // A planner bug must not reject a paid receipt; it is surfaced as a pending exception + log.
    const message = `Perencana posting gagal: ${(error as Error).message}`;
    logger.error(`${ref}: ${message}`);
    return { journals: 0, movements: 0, errors: [message] };
  }
  const extra =
    needsDrawer && !ctx.drawerAccountId && (planned.journals.length > 0 || planned.movements.length > 0)
      ? ["Akun kas laci POS tidak ditemukan di Kas & Bank"]
      : [];
  const outcome = await commitPlan(deps, planned, numbers, extra);
  if (outcome.errors.length > 0) logger.warn(`${ref}: posting ditunda — ${outcome.errors.join("; ")}`);
  return outcome;
}

// ───────────────────────── entry points ─────────────────────────

function num(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function str(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/** Map a stored `pos_sales` row to the planner's input. */
export function toPostingSale(row: EntityRow): PostingSale {
  const status = row.status === "voided" || row.status === "refunded" ? row.status : "completed";
  const lines = Array.isArray(row.lines) ? (row.lines as Array<Record<string, unknown>>) : [];
  const corrections = Array.isArray(row.fifoCorrections) ? (row.fifoCorrections as Array<Record<string, unknown>>) : [];
  return {
    saleNo: String(row.saleNo ?? ""),
    total: Number(row.total) || 0,
    tax: num(row.tax),
    status,
    completedAt: str(row.completedAt),
    statusUpdatedAt: str(row.statusUpdatedAt),
    updatedAt: str(row.updatedAt),
    paymentAccountId: str(row.paymentAccountId),
    paymentMethod: typeof row.paymentMethod === "string" ? row.paymentMethod : undefined,
    returnedAmount: num(row.returnedAmount),
    returnedQuantities: Array.isArray(row.returnedQuantities) ? (row.returnedQuantities as unknown[]).map((q) => Number(q) || 0) : undefined,
    lines: lines.map((l) => ({ quantity: Number(l.quantity) || 0, unitCost: num(l.unitCost) })),
    fifoCorrections: corrections.map((c) => ({
      key: String(c.key ?? ""),
      amount: Number(c.amount) || 0,
      ...(typeof c.date === "string" ? { date: c.date } : {}),
    })),
  };
}

/** Sale / void / refund / return: everything the sale row currently implies, minus what is posted. */
export async function postSaleToLedger(deps: PosterDeps, sale: EntityRow): Promise<PostingOutcome> {
  const input = toPostingSale(sale);
  if (!input.saleNo) return { journals: 0, movements: 0, errors: ["Nomor nota kosong"] };
  return run(deps, input.saleNo, (ctx, state) => planSalePosting(input, ctx, state), false);
}

/** Cash-in / cash-out / transfer to a bank account. */
export async function postCashMovementToLedger(deps: PosterDeps, movement: EntityRow): Promise<PostingOutcome> {
  const input: PostingCashMovement = {
    id: String(movement.id ?? ""),
    shiftId: String(movement.shiftId ?? ""),
    kind: String(movement.kind ?? ""),
    amount: Number(movement.amount) || 0,
    reason: String(movement.reason ?? ""),
    at: str(movement.at),
    destination: (movement.destination as PostingCashMovement["destination"]) ?? null,
  };
  return run(deps, input.id, (ctx, state) => planCashMovementPosting(input, ctx, state), true);
}

/** Closed shift cash-count difference. */
export async function postShiftVarianceToLedger(deps: PosterDeps, shift: EntityRow): Promise<PostingOutcome> {
  const input: PostingShift = {
    id: shift.id,
    status: shift.status,
    variance: shift.variance,
    closedAt: shift.closedAt,
    ledgerIncomplete: shift.ledgerIncomplete,
  };
  return run(deps, String(shift.id ?? ""), (ctx, state) => planShiftVariancePosting(input, ctx, state), true);
}
