/**
 * Pure POS posting planner (src/finance/pos-posting-rules.ts): fixture parity with the web UI,
 * balanced journals, deterministic ids, idempotent replays and edge cases.
 * The same fixture is run through the real UI code by apps/web/scripts/pos-posting-parity-self-check.ts.
 */
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const rules = require("../dist/finance/pos-posting-rules.js");
const fixture = JSON.parse(readFileSync(new URL("../fixtures/pos-posting-fixtures.json", import.meta.url), "utf8"));

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));

type Canon = { journals: any[]; movements: any[]; errors: string[] };
const canon = (plan: any): Canon => ({
  journals: plan.journals
    .map((j: any) => ({ number: j.number, date: j.date, memo: j.memo, status: j.status, lines: j.lines.map((l: any) => ({ accountId: l.accountId, debit: l.debit, credit: l.credit })) }))
    .sort((a: any, b: any) => a.number.localeCompare(b.number)),
  movements: plan.movements
    .map((m: any) => {
      const row: any = { accountId: m.accountId, type: m.type, amount: m.amount, memo: m.memo, date: m.date };
      if (m.counterpartyAccountId) row.counterpartyAccountId = m.counterpartyAccountId;
      return row;
    })
    .sort((a: any, b: any) => `${a.memo}|${a.type}`.localeCompare(`${b.memo}|${b.type}`)),
  errors: plan.errors.map((e: any) => e.error),
});
const sortedExpected = (e: Canon): Canon => ({
  journals: [...e.journals].sort((a, b) => a.number.localeCompare(b.number)),
  movements: [...e.movements].sort((a, b) => `${a.memo}|${a.type}`.localeCompare(`${b.memo}|${b.type}`)),
  errors: e.errors,
});
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const run = (kind: string, input: any, ctx: any, state?: any) =>
  kind === "sale"
    ? rules.planSalePosting(input, ctx, state)
    : kind === "cash-movement"
      ? rules.planCashMovementPosting(input, ctx, state)
      : rules.planShiftVariancePosting(input, ctx, state);

const baseCtx = { ...fixture.context, pkp: false };

// ── 1) fixture: planner == expected (taken from the UI), step by step ──
const allJournalIds = new Set<string>();
const allJournalNumbers = new Set<string>();
let stepCount = 0;
for (const testCase of fixture.cases) {
  const ctx = { ...baseCtx, pkp: testCase.pkp };
  let state = rules.emptyPostedState();
  testCase.steps.forEach((step: any, i: number) => {
    const label = `${testCase.name} #${i + 1}`;
    const plan = run(step.kind, step.input, ctx, state);
    check(`fixture ${label}`, same(canon(plan), sortedExpected(step.expected)), { got: canon(plan), want: sortedExpected(step.expected) });
    // deterministic: a second call (fresh objects) gives the identical plan, ids included
    const again = run(step.kind, JSON.parse(JSON.stringify(step.input)), JSON.parse(JSON.stringify(ctx)), JSON.parse(JSON.stringify(state)));
    check(`deterministic ${label}`, same(plan, again));
    for (const j of plan.journals) {
      check(`balanced ${j.number}`, rules.journalImbalance(j) === 0, j);
      check(`id derives from number ${j.number}`, j.id === `glj_${j.number.toLowerCase()}` && j.number === rules.autoJournalNumber(j.memo), j);
      check(`unique id ${j.id}`, !allJournalIds.has(j.id));
      check(`unique number ${j.number}`, !allJournalNumbers.has(j.number));
      allJournalIds.add(j.id);
      allJournalNumbers.add(j.number);
      check(`memo starts with tag ${j.number}`, j.memo.startsWith(`[${j.tag}]`), j.memo);
      check(`posted + dated ${j.number}`, j.status === "posted" && /^\d{4}-\d{2}-\d{2}$/.test(j.date), j);
      check(`lines positive, one side each ${j.number}`, j.lines.every((l: any) => (l.debit > 0) !== (l.credit > 0)), j);
    }
    for (const m of plan.movements) check(`movement amount > 0 ${m.id}`, m.amount > 0 && /^cbm_/.test(m.id), m);
    // replay after applying the plan emits nothing new (idempotent)
    state = rules.applyPlanToState(state, plan);
    const replay = run(step.kind, step.input, ctx, state);
    check(`idempotent replay ${label}`, replay.journals.length === 0 && replay.movements.length === 0, replay);
    stepCount += 1;
  });
}
check("fixture has steps", stepCount >= 30, stepCount);

// ── 2) tag / number / memo formats shared with the UI ──
{
  const sale = { saleNo: "S-7", total: 111000, tax: 11000, status: "completed", completedAt: "2026-12-18T03:00:00Z", paymentAccountId: "cba_bca", lines: [{ quantity: 1, unitCost: 50000 }] };
  const plan = rules.planSalePosting(sale, { ...baseCtx, pkp: true });
  const byTag: Record<string, any> = Object.fromEntries(plan.journals.map((j: any) => [j.tag, j]));
  check("tag POS-SALE", !!byTag["POS-SALE S-7"] && byTag["POS-SALE S-7"].number === "JE-POS-SALE-S-7" && byTag["POS-SALE S-7"].memo === "[POS-SALE S-7] Penjualan POS");
  check("tag POS-COGS", byTag["POS-COGS S-7"]?.memo === "[POS-COGS S-7] HPP penjualan POS");
  check("PKP sale: Dr Bank 111000, Cr Penjualan 100000, Cr PPN Keluaran 11000", same(byTag["POS-SALE S-7"].lines.map((l: any) => [l.accountKey, l.debit, l.credit]), [["bank", 111000, 0], ["sales", 0, 100000], ["vat_out", 0, 11000]]));
  check("deposit memo + account", plan.movements[0].memo === "POS penjualan S-7 · BCA 123" && plan.movements[0].accountId === "cba_bca" && plan.movements[0].type === "deposit");
  const refund = rules.planSalePosting({ ...sale, status: "voided", statusUpdatedAt: "2026-12-19T01:00:00Z" }, { ...baseCtx, pkp: true }, rules.applyPlanToState(rules.emptyPostedState(), plan));
  const rTags = refund.journals.map((j: any) => j.tag).sort();
  check("void emits cumulative refund tag + HPP reversal tag", same(rTags, ["POS-COGS-REV S-7 c5000000", "POS-REFUND S-7 c11100000"]), rTags);
  const refundJ = refund.journals.find((j: any) => j.kind === "pos-refund");
  check("refund reverses PPN: Dr Penjualan 100000, Dr PPN 11000, Cr Bank 111000", same(refundJ.lines.map((l: any) => [l.accountKey, l.debit, l.credit]), [["sales", 100000, 0], ["vat_out", 11000, 0], ["bank", 0, 111000]]));
  check("refund withdrawal memo + id", refund.movements.length === 1 && refund.movements[0].memo === "POS retur/refund S-7" && refund.movements[0].id === "cbm_pos-refund-s-7_c11100000");
}

// ── 3) edge cases ──
{
  // legacy single [POS-REFUND n] journal (10.000) then a cumulative step: only the difference is posted
  const sale = { saleNo: "S-8", total: 80000, status: "refunded", completedAt: "2026-12-18T03:00:00Z", statusUpdatedAt: "2026-12-18T05:00:00Z", paymentAccountId: "cba_pos_drawer", lines: [] };
  const state = { ...rules.emptyPostedState(), glTags: ["[pos-sale s-8]", "[pos-refund s-8]"], movementKeys: ["pos-sale:s-8"], refundGlAmount: { "S-8": 10000 }, refundCashAmount: { "S-8": 10000 } };
  const plan = rules.planSalePosting(sale, baseCtx, state);
  check("legacy refund: posts the 70.000 delta only", plan.journals.length === 1 && plan.journals[0].lines[0].debit === 70000 && plan.journals[0].tag === "POS-REFUND S-8 c8000000", plan.journals);
  check("legacy refund: cash delta 70.000", plan.movements.length === 1 && plan.movements[0].amount === 70000, plan.movements);
}
{
  // GL already there, Kas & Bank missing (and vice versa): only the missing half is planned
  const sale = { saleNo: "S-9", total: 50000, status: "completed", completedAt: "2026-12-18T03:00:00Z", paymentAccountId: "cba_pos_drawer", lines: [] };
  const glOnly = rules.planSalePosting(sale, baseCtx, { ...rules.emptyPostedState(), glTags: ["[pos-sale s-9]"] });
  check("GL done, cash missing → deposit only", glOnly.journals.length === 0 && glOnly.movements.length === 1);
  const cashOnly = rules.planSalePosting(sale, baseCtx, { ...rules.emptyPostedState(), movementKeys: ["pos-sale:s-9"] });
  check("cash done, GL missing → journal only", cashOnly.journals.length === 1 && cashOnly.movements.length === 0);
}
{
  // no active payment account → clear error, nothing planned
  const none = rules.planSalePosting({ saleNo: "S-10", total: 1000, status: "completed", lines: [] }, { ...baseCtx, accounts: [], paymentAccounts: [] });
  check("no payment account → error", none.journals.length === 0 && none.movements.length === 0 && none.errors[0]?.error === "Tidak ada akun Kas & Bank aktif", none);
}
{
  // dates: missing / invalid timestamps fall back to context.today, never the clock
  const base = { saleNo: "S-11", total: 1000, status: "completed", paymentAccountId: "cba_pos_drawer", lines: [] };
  const a = rules.planSalePosting(base, baseCtx);
  const b = rules.planSalePosting({ ...base, saleNo: "S-12", completedAt: "bukan tanggal" }, baseCtx);
  check("missing completedAt → context.today", a.journals[0].date === baseCtx.today && a.movements[0].date === baseCtx.today);
  check("invalid completedAt → context.today", b.journals[0].date === baseCtx.today);
  const edge = rules.planSalePosting({ ...base, saleNo: "S-13", completedAt: "2026-12-31T17:00:00Z" }, baseCtx);
  check("17:00Z is already the next day in WIB", edge.journals[0].date === "2027-01-01", edge.journals[0].date);
  const edge2 = rules.planSalePosting({ ...base, saleNo: "S-14", completedAt: "2026-12-31T16:59:59Z" }, baseCtx);
  check("16:59:59Z is still the same day in WIB", edge2.journals[0].date === "2026-12-31", edge2.journals[0].date);
}
{
  // PPN larger than the sale is clamped; PPN-only sale drops the empty Penjualan line but stays balanced
  const plan = rules.planSalePosting({ saleNo: "S-15", total: 1000, tax: 5000, status: "completed", completedAt: "2026-12-18T03:00:00Z", paymentAccountId: "cba_pos_drawer", lines: [] }, { ...baseCtx, pkp: true });
  const j = plan.journals[0];
  check("PPN clamped to the amount", j.lines.length === 2 && j.lines[1].accountKey === "vat_out" && j.lines[1].credit === 1000 && rules.journalImbalance(j) === 0, j);
  const nonPkp = rules.planSalePosting({ saleNo: "S-16", total: 1000, tax: 90, status: "completed", completedAt: "2026-12-18T03:00:00Z", paymentAccountId: "cba_pos_drawer", lines: [] }, baseCtx);
  check("non-PKP never splits PPN", nonPkp.journals[0].lines.length === 2 && nonPkp.journals[0].lines.every((l: any) => l.accountKey !== "vat_out"));
}
{
  // currency with decimals (2 digits): amounts and PPN proportion keep cents and stay balanced
  const ctx = { ...baseCtx, digits: 2, pkp: true };
  const sale = { saleNo: "S-17", total: 100.55, tax: 9.96, status: "completed", completedAt: "2026-12-18T03:00:00Z", paymentAccountId: "cba_pos_drawer", returnedAmount: 33.33, returnedQuantities: [1], updatedAt: "2026-12-19T03:00:00Z", lines: [{ quantity: 3, unitCost: 10.1 }] };
  const plan = rules.planSalePosting(sale, ctx);
  check("2-digit currency: all journals balanced", plan.journals.length >= 4 && plan.journals.every((j: any) => rules.journalImbalance(j) === 0), plan.journals);
  const refund = plan.journals.find((j: any) => j.kind === "pos-refund");
  check("2-digit currency: refund tag in cents", refund?.tag === "POS-REFUND S-17 c3333", refund?.tag);
  const cogs = plan.journals.find((j: any) => j.kind === "pos-cogs");
  check("HPP uses cents of qty × cost", cogs.lines[0].debit === 30.3, cogs.lines);
}
{
  // account map override ("peta akun GL") and shuffled account order do not change the shape
  const sale = { saleNo: "S-18", total: 5000, status: "completed", completedAt: "2026-12-18T03:00:00Z", paymentAccountId: "cba_pos_drawer", lines: [{ quantity: 1, unitCost: 3000 }] };
  const mapped = rules.planSalePosting(sale, { ...baseCtx, glAccounts: { cash: "acc-kas", sales: "acc-jual", cogs: "acc-hpp", inventory: "acc-stok" } });
  check("GL account map applied", mapped.journals.flatMap((j: any) => j.lines.map((l: any) => l.accountId)).sort().join() === "acc-hpp,acc-jual,acc-kas,acc-stok", mapped.journals);
  const shuffled = rules.planSalePosting(sale, { ...baseCtx, accounts: [...baseCtx.accounts].reverse() });
  check("account order does not matter", same(canon(shuffled), canon(rules.planSalePosting(sale, baseCtx))));
}
{
  // payment option resolution: unknown / closed account falls back by method; cash first, then by name
  const sale = (extra: any) => ({ saleNo: `S-${extra.n}`, total: 1000, status: "completed", completedAt: "2026-12-18T03:00:00Z", lines: [], ...extra });
  const acc = (s: any) => rules.planSalePosting(s, baseCtx).movements[0].accountId;
  check("card without account → first bank by name", acc(sale({ n: 20, paymentMethod: "card" })) === "cba_bca");
  check("unknown id + cash method → cash account", acc(sale({ n: 21, paymentAccountId: "ghost", paymentMethod: "cash" })) === "cba_pos_drawer");
  check("closed account → fallback, never the closed one", acc(sale({ n: 22, paymentAccountId: "cba_old", paymentMethod: "card" })) !== "cba_old");
  const custom = rules.planSalePosting(sale({ n: 23, paymentMethod: "card" }), { ...baseCtx, paymentAccounts: [baseCtx.accounts[0], baseCtx.accounts[2]] });
  check("paymentAccounts override limits the options", custom.movements[0].accountId === "cba_qris");
}
{
  // drawer movements: transfer to a CASH account debits Kas; missing movement half is completed alone
  const accounts = [...baseCtx.accounts, { id: "cba_safe", name: "Brankas", type: "cash", status: "active" }];
  const ctx = { ...baseCtx, accounts, paymentAccounts: baseCtx.accounts };
  const mv = { id: "T-1", shiftId: "SH-1", kind: "cash-out", amount: 30000, reason: "Pindah brankas", at: "2026-12-18T03:00:00Z", destination: { kind: "bank", accountId: "cba_safe", accountLabel: "Brankas" } };
  const plan = rules.planCashMovementPosting(mv, ctx);
  check("cash→cash transfer: Dr Kas / Cr Kas", plan.journals[0].lines.map((l: any) => l.accountKey).join() === "cash,cash" && rules.journalImbalance(plan.journals[0]) === 0, plan.journals);
  check("transfer movements: out + in, mirrored counterparties", plan.movements.length === 2 && plan.movements[0].counterpartyAccountId === "cba_safe" && plan.movements[1].counterpartyAccountId === "cba_pos_drawer" && plan.movements[0].id !== plan.movements[1].id, plan.movements);
  check("transfer memo carries both names", plan.movements[0].memo.endsWith("→ Brankas") && plan.movements[1].memo.endsWith("← Kas Laci POS"), plan.movements.map((m: any) => m.memo));
  const glMissing = rules.planCashMovementPosting(mv, ctx, { ...rules.emptyPostedState(), movementKeys: ["pos-cash-trf:t-1"] });
  check("transfer already in Kas & Bank → journal only", glMissing.movements.length === 0 && glMissing.journals.length === 1);
  const plainOut = rules.planCashMovementPosting({ ...mv, id: "O-1", destination: null }, ctx);
  check("cash-out without destination is an expense", plainOut.journals[0].lines[0].accountKey === "other_expense" && plainOut.movements.length === 1 && plainOut.movements[0].type === "withdrawal");
  const variance = rules.planCashMovementPosting({ ...mv, id: "O-2", destination: null, reason: "Selisih laci" }, ctx);
  check("reason 'selisih' goes to Beban Selisih Kas", variance.journals[0].lines[0].accountKey === "cash_variance");
  check("empty id → error", rules.planCashMovementPosting({ ...mv, id: "  " }, ctx).errors.length === 1);
  check("zero amount / unknown kind → nothing", rules.planCashMovementPosting({ ...mv, amount: 0 }, ctx).movements.length === 0 && rules.planCashMovementPosting({ ...mv, kind: "adjust" }, ctx).journals.length === 0);
  check("empty reason shows an em dash", rules.planCashMovementPosting({ ...mv, id: "O-3", destination: null, reason: "" }, ctx).movements[0].memo === "POS kas keluar · — · SH-1 · O-3");
}
{
  // shift variance: sign decides direction and accounts; reconciled shifts are skipped
  const shift = { id: "SH-90", status: "closed", closedAt: "2026-12-18T10:00:00Z" };
  const short = rules.planShiftVariancePosting({ ...shift, variance: -2500 }, baseCtx);
  check("short: withdrawal + Dr Beban Selisih Kas / Cr Kas", short.movements[0].type === "withdrawal" && short.movements[0].amount === 2500 && short.journals[0].lines[0].accountKey === "cash_variance" && short.journals[0].memo.endsWith("(kurang)"), short);
  const over = rules.planShiftVariancePosting({ ...shift, id: "SH-91", variance: 2500 }, baseCtx);
  check("over: deposit + Dr Kas / Cr Beban Selisih Kas", over.movements[0].type === "deposit" && over.journals[0].lines[0].accountKey === "cash" && over.journals[0].memo.endsWith("(lebih)"), over);
  check("variance posts to the cash account", short.movements[0].accountId === "cba_pos_drawer");
  check("string / NaN variance handled", rules.planShiftVariancePosting({ ...shift, variance: "abc" }, baseCtx).journals.length === 0 && rules.planShiftVariancePosting({ ...shift, id: "SH-92", variance: "-100" }, baseCtx).journals.length === 1);
  const done = rules.planShiftVariancePosting({ ...shift, variance: -2500 }, baseCtx, { ...rules.emptyPostedState(), movementKeys: ["pos-shift-var:sh-90"] });
  check("cash adjustment recorded, journal missing → journal only", done.movements.length === 0 && done.journals.length === 1);
}
{
  // purity: inputs and state are never mutated
  const deepFreeze = (o: any): any => (Object.values(o).forEach((v) => v && typeof v === "object" && deepFreeze(v)), Object.freeze(o));
  const ctx = deepFreeze(JSON.parse(JSON.stringify({ ...baseCtx, pkp: true })));
  const state = deepFreeze(rules.emptyPostedState());
  const sale = deepFreeze({ saleNo: "S-30", total: 111000, tax: 11000, status: "voided", completedAt: "2026-12-18T03:00:00Z", statusUpdatedAt: "2026-12-18T09:00:00Z", paymentAccountId: "cba_bca", lines: [{ quantity: 2, unitCost: 1234.5 }], fifoCorrections: [{ key: "K", amount: 10 }] });
  let threw = false;
  try {
    const plan = rules.planSalePosting(sale, ctx, state);
    rules.applyPlanToState(state, plan);
  } catch {
    threw = true;
  }
  check("planner does not mutate frozen input", !threw);
}

// ── 4) fuzz: random sales → always balanced, deterministic, replay-safe, refund never exceeds the sale ──
{
  let seed = 20261221;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const pick = <T,>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]!;
  let bad = 0;
  for (let i = 0; i < 300; i += 1) {
    const digits = pick([0, 0, 2]);
    const ctx = { ...baseCtx, digits, pkp: rnd() < 0.5 };
    const qtys = [1 + Math.floor(rnd() * 4), 1 + Math.floor(rnd() * 3)];
    const lines = qtys.map((q) => ({ quantity: q, unitCost: Math.round(rnd() * 5000000) / 100 }));
    const total = Math.round(rnd() * 20000000) / (digits === 0 ? 100 : 100);
    const sale: any = {
      saleNo: `F-${i}`,
      total: digits === 0 ? Math.round(total) : total,
      tax: Math.round(total * 0.099),
      status: rnd() < 0.3 ? "voided" : "completed",
      completedAt: new Date(Date.UTC(2026, 11, 1 + Math.floor(rnd() * 20), Math.floor(rnd() * 24))).toISOString(),
      statusUpdatedAt: "2026-12-21T01:00:00Z",
      paymentAccountId: pick(["cba_pos_drawer", "cba_bca", "cba_qris"]),
      lines,
      returnedQuantities: qtys.map((q) => Math.floor(rnd() * (q + 1))),
    };
    sale.returnedAmount = sale.status === "completed" ? Math.round(sale.total * rnd() * 100) / 100 : 0;
    let state = rules.emptyPostedState();
    const first = rules.planSalePosting(sale, ctx, state);
    state = rules.applyPlanToState(state, first);
    const replay = rules.planSalePosting(sale, ctx, state);
    const again = rules.planSalePosting(sale, ctx, rules.emptyPostedState());
    const refundCredits = first.journals.filter((j: any) => j.kind === "pos-refund").reduce((s: number, j: any) => s + j.lines.reduce((x: number, l: any) => x + l.credit, 0), 0);
    const unbalanced = first.journals.some((j: any) => rules.journalImbalance(j) !== 0);
    if (unbalanced || !same(first, again) || replay.journals.length || replay.movements.length || refundCredits > sale.total + 0.0001) {
      bad += 1;
      if (bad <= 3) console.log("  fuzz mismatch", JSON.stringify({ sale, ctxDigits: digits, unbalanced, replay: replay.journals.length, refundCredits }));
    }
  }
  check("fuzz: 300 random sales balanced, deterministic, idempotent, refund ≤ sale", bad === 0, bad);
}

// ── 5) numbering rule ──
check("autoJournalNumber slug", rules.autoJournalNumber("[POS-REFUND S-1 c1000] x") === "JE-POS-REFUND-S-1-C1000");
check("autoJournalNumber needs a leading tag", rules.autoJournalNumber("Penjualan [POS-SALE S-1]") === null);
check("autoJournalNumber max 60 chars", (rules.autoJournalNumber(`[POS-SALE ${"X".repeat(100)}]`) ?? "").length === 60);

console.log(`pos-posting-rules: ${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
