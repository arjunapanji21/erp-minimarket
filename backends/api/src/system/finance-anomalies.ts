/**
 * Detektor anomali keuangan (read-only) untuk paket support & menu Cek Sistem.
 *
 * Hanya MEMBACA database (tidak pernah menulis) dan hanya mengembalikan ringkasan: kode, judul,
 * tingkat, jumlah temuan, total nominal per detektor, dan maksimal 20 ID contoh. Tidak ada nama
 * pelanggan, telepon, alamat, PIN, token, atau isi memo — jadi aman dikirim ke tim support.
 *
 * Skema yang dibaca (sama dengan `pos-ledger-poster.ts` / `pos.service.ts`):
 *  - `gl`            `_kind: "journal"`  → number, memo (tag `[POS-SALE S-1]`), status, lines[{accountId,debit,credit}]
 *  - `cash_bank`     `_kind: "account"`  → id, type, balance, status (+ openingBalance bila ada)
 *                    `_kind: "movement"` → accountId, type (deposit|withdrawal|transfer_in|transfer_out), amount, memo, date
 *  - `pos_sales`     → saleNo, registerCode, status (completed|voided|refunded), total, returnedAmount
 *  - `pos_shifts`    → status, variance, ledgerIncomplete
 *  - `pos_cash_movements` → shiftId, kind, amount, reason, at
 *  - `inventory`     → quantity, status
 *  - `pos_server_settings` (id "default") → allowNegativeStock
 */
import type { DataStore, EntityRow } from "../database";
import { autoJournalNumber } from "../finance/pos-posting-rules";

export type AnomalySeverity = "info" | "peringatan" | "kritis";

export type AnomalyResult = {
  kode: string;
  judul: string;
  /** Tingkat dasar bila ada temuan; "info" bila tidak ada temuan. */
  tingkat: AnomalySeverity;
  jumlah: number;
  /** Total nominal terkait temuan (mutlak), dibulatkan 2 desimal. */
  nominal?: number;
  /** Maksimal 20 ID contoh (id baris / nomor jurnal / id akun) — tanpa nama atau memo. */
  contoh: string[];
  /** Rincian ringkas per baris (hanya id dan angka). */
  rincian?: Array<Record<string, string | number | boolean | null>>;
  catatan?: string;
  /** Terisi bila detektor ini gagal berjalan; detektor lain tetap jalan. */
  error?: string;
  dilewati?: boolean;
};

export type AnomalyReport = {
  dibuat: string;
  dipindai: Record<string, number>;
  hasil: AnomalyResult[];
  totalTemuan: number;
  tingkatTertinggi: AnomalySeverity;
  catatan: string[];
};

const EXAMPLE_LIMIT = 20;
const PAGE = 2000;
const MAX_ROWS = 500_000;
const EPS = 0.005;

const r2 = (value: number) => Math.round(value * 100) / 100;
const num = (value: unknown) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const text = (value: unknown) => (typeof value === "string" ? value : value === null || value === undefined ? "" : String(value));
const shortId = (value: string) => value.slice(0, 80);

type Scan = { rows: number; truncated: boolean };

/** Baca koleksi bertahap; `pick` mengecilkan tiap baris agar memori tetap kecil. */
async function load<T>(
  db: DataStore,
  collection: string,
  where: Record<string, string | number | boolean | null>,
  pick: (row: EntityRow) => T | null,
  scan: Record<string, Scan>,
): Promise<T[]> {
  const out: T[] = [];
  let offset = 0;
  let seen = 0;
  let truncated = false;
  for (;;) {
    const page = await db.find(collection, where, { limit: PAGE, offset });
    for (const row of page) {
      const slim = pick(row);
      if (slim) out.push(slim);
    }
    seen += page.length;
    if (page.length < PAGE) break;
    offset += PAGE;
    if (seen >= MAX_ROWS) {
      truncated = true;
      break;
    }
  }
  scan[`${collection}${where._kind ? `:${String(where._kind)}` : ""}`] = { rows: seen, truncated };
  return out;
}

type Journal = { id: string; number: string; tag: string; status: string; debit: number; credit: number };
type Sale = { id: string; saleNo: string; registerCode: string; status: string; total: number; returned: number };
type Shift = { id: string; status: string; variance: number | null; ledgerIncomplete: boolean };
type Account = { id: string; balance: number; opening: number | null };
type Movement = { id: string; accountId: string; type: string; amount: number; memo: string; date: string };

const TAG_RE = /^\s*\[([^\]]+)\]/;

function pickJournal(row: EntityRow): Journal | null {
  if (row._kind !== "journal") return null;
  const lines = Array.isArray(row.lines) ? (row.lines as Array<Record<string, unknown>>) : [];
  let debit = 0;
  let credit = 0;
  for (const line of lines) {
    debit += num(line.debit);
    credit += num(line.credit);
  }
  return {
    id: text(row.id),
    number: text(row.number),
    tag: (TAG_RE.exec(text(row.memo))?.[1] ?? "").trim().toLowerCase(),
    status: text(row.status),
    debit: r2(debit),
    credit: r2(credit),
  };
}

/** Nomor kanonik jurnal penjualan POS (dari tag memo, atau dari nomor bila tag hilang). */
function saleJournalKey(j: Journal): string | null {
  if (j.tag.startsWith("pos-sale ")) return autoJournalNumber(`[${j.tag}]`);
  const upper = j.number.toUpperCase();
  return upper.startsWith("JE-POS-SALE-") ? upper : null;
}

function result(
  kode: string,
  judul: string,
  declared: AnomalySeverity,
  ids: string[],
  extra: Partial<AnomalyResult> = {},
): AnomalyResult {
  return {
    kode,
    judul,
    tingkat: ids.length > 0 ? declared : "info",
    jumlah: ids.length,
    contoh: ids.slice(0, EXAMPLE_LIMIT).map(shortId),
    ...extra,
  };
}

const SEVERITY_ORDER: Record<AnomalySeverity, number> = { info: 0, peringatan: 1, kritis: 2 };

async function resolveAllowNegativeStock(db: DataStore): Promise<boolean> {
  // Sama dengan PosService.settings(): baris pengaturan menang, lalu env ALLOW_NEGATIVE_STOCK.
  const row = (await db.get("pos_server_settings", "default")) ?? {};
  if (typeof row.allowNegativeStock === "boolean") return row.allowNegativeStock;
  return process.env.ALLOW_NEGATIVE_STOCK !== "false";
}

export async function detectFinanceAnomalies(db: DataStore): Promise<AnomalyReport> {
  const scan: Record<string, Scan> = {};
  const hasil: AnomalyResult[] = [];
  const catatan: string[] = [];

  // Muat data sekali; kegagalan muat dilaporkan per detektor yang membutuhkannya.
  const settle = async <T>(fn: () => Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: string }> => {
    try {
      return { ok: true, value: await fn() };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  };

  const journalsP = await settle(() => load(db, "gl", { _kind: "journal" }, pickJournal, scan));
  const salesP = await settle(() =>
    load<Sale>(
      db,
      "pos_sales",
      {},
      (row) => ({
        id: text(row.id),
        saleNo: text(row.saleNo),
        registerCode: text(row.registerCode),
        status: text(row.status) || "completed",
        total: num(row.total),
        returned: num(row.returnedAmount),
      }),
      scan,
    ),
  );
  const shiftsP = await settle(() =>
    load<Shift>(
      db,
      "pos_shifts",
      {},
      (row) => ({
        id: text(row.id),
        status: text(row.status),
        variance: row.variance === null || row.variance === undefined || !Number.isFinite(Number(row.variance)) ? null : Number(row.variance),
        ledgerIncomplete: row.ledgerIncomplete === true,
      }),
      scan,
    ),
  );
  const accountsP = await settle(() =>
    load<Account>(
      db,
      "cash_bank",
      { _kind: "account" },
      (row) => {
        const opening = [row.openingBalance, row.initialBalance, row.saldoAwal].find((v) => v !== undefined && v !== null && Number.isFinite(Number(v)));
        return { id: text(row.id), balance: num(row.balance), opening: opening === undefined ? null : Number(opening) };
      },
      scan,
    ),
  );
  const movementsP = await settle(() =>
    load<Movement>(
      db,
      "cash_bank",
      { _kind: "movement" },
      (row) => ({
        id: text(row.id),
        accountId: text(row.accountId),
        type: text(row.type),
        amount: num(row.amount),
        memo: text(row.memo),
        date: text(row.date),
      }),
      scan,
    ),
  );

  const fail = (kode: string, judul: string, error: string) => hasil.push({ kode, judul, tingkat: "info", jumlah: 0, contoh: [], error });
  const guard = (kode: string, judul: string, fn: () => AnomalyResult | Promise<AnomalyResult>) =>
    Promise.resolve()
      .then(fn)
      .then((r) => void hasil.push(r))
      .catch((error) => fail(kode, judul, error instanceof Error ? error.message : String(error)));

  // a. Jurnal tidak seimbang
  await guard("gl-tidak-seimbang", "Jurnal Buku Besar tidak seimbang", () => {
    if (!journalsP.ok) throw new Error(journalsP.error);
    const bad = journalsP.value.filter((j) => j.status === "posted" && Math.abs(j.debit - j.credit) > EPS);
    return result("gl-tidak-seimbang", "Jurnal Buku Besar tidak seimbang", "kritis", bad.map((j) => j.number || j.id), {
      nominal: r2(bad.reduce((s, j) => s + Math.abs(j.debit - j.credit), 0)),
      catatan: "Hanya jurnal berstatus posted; nominal = total selisih debit−kredit.",
    });
  });

  // b. Nota tanpa jurnal penjualan
  await guard("nota-tanpa-jurnal", "Nota POS tanpa jurnal penjualan", () => {
    if (!journalsP.ok) throw new Error(journalsP.error);
    if (!salesP.ok) throw new Error(salesP.error);
    const posted = new Set<string>();
    for (const j of journalsP.value) {
      const key = saleJournalKey(j);
      if (key && j.status === "posted") posted.add(key);
    }
    const missing = salesP.value.filter((s) => s.saleNo && s.total > 0 && !posted.has(autoJournalNumber(`[POS-SALE ${s.saleNo}]`) ?? ""));
    return result("nota-tanpa-jurnal", "Nota POS tanpa jurnal penjualan", "peringatan", missing.map((s) => s.id), {
      nominal: r2(missing.reduce((s, x) => s + x.total, 0)),
      catatan:
        "Nota bernilai > 0 (semua status) yang tidak punya jurnal JE-POS-SALE-<nomor nota>. Wajar bila posting otomatis ke Buku Besar belum aktif/dijalankan.",
    });
  });

  // c. Jurnal penjualan ganda
  await guard("jurnal-penjualan-ganda", "Jurnal penjualan ganda untuk nota yang sama", () => {
    if (!journalsP.ok) throw new Error(journalsP.error);
    const count = new Map<string, number>();
    for (const j of journalsP.value) {
      const key = saleJournalKey(j);
      if (key) count.set(key, (count.get(key) ?? 0) + 1);
    }
    const dup = [...count.entries()].filter(([, n]) => n > 1).map(([key]) => key);
    return result("jurnal-penjualan-ganda", "Jurnal penjualan ganda untuk nota yang sama", "kritis", dup, {
      catatan: "Contoh = nomor jurnal; tiap nomor punya lebih dari satu jurnal (termasuk draft).",
    });
  });

  // d. Saldo akun kas/bank vs saldo awal + mutasi
  await guard("saldo-kas-bank", "Saldo akun Kas & Bank tidak sama dengan saldo awal + mutasi", () => {
    if (!accountsP.ok) throw new Error(accountsP.error);
    if (!movementsP.ok) throw new Error(movementsP.error);
    const net = new Map<string, number>();
    for (const m of movementsP.value) {
      const sign = m.type === "deposit" || m.type === "transfer_in" ? 1 : m.type === "withdrawal" || m.type === "transfer_out" ? -1 : 0;
      if (sign !== 0) net.set(m.accountId, r2((net.get(m.accountId) ?? 0) + sign * m.amount));
    }
    const rincian: NonNullable<AnomalyResult["rincian"]> = [];
    const ids: string[] = [];
    let nominal = 0;
    let withoutOpening = 0;
    let explicitMismatch = false;
    for (const account of accountsP.value) {
      if (account.opening === null) withoutOpening += 1;
      const expected = r2((account.opening ?? 0) + (net.get(account.id) ?? 0));
      const diff = r2(account.balance - expected);
      if (Math.abs(diff) <= EPS) continue;
      ids.push(account.id);
      nominal += Math.abs(diff);
      if (account.opening !== null) explicitMismatch = true;
      if (rincian.length < EXAMPLE_LIMIT) {
        rincian.push({ akun: shortId(account.id), saldoTercatat: account.balance, saldoHitung: expected, selisih: diff, saldoAwalTercatat: account.opening !== null });
      }
    }
    const notes = [
      withoutOpening > 0
        ? `${withoutOpening} akun tidak punya saldo awal tercatat; dianggap 0. Selisih pada akun tsb bisa sekadar saldo awal saat akun dibuat — periksa manual.`
        : null,
      "Mutasi lama bisa sudah dipangkas (batas retensi), dan posting server ke Kas & Bank belum mengubah saldo akun.",
    ].filter((n): n is string => Boolean(n));
    return result("saldo-kas-bank", "Saldo akun Kas & Bank tidak sama dengan saldo awal + mutasi", explicitMismatch ? "peringatan" : "info", ids, {
      nominal: r2(nominal),
      rincian,
      catatan: notes.join(" "),
    });
  });

  // e. Void/refund tanpa pembalik jurnal
  await guard("void-tanpa-pembalik", "Nota void/refund tanpa jurnal pembalik", () => {
    if (!journalsP.ok) throw new Error(journalsP.error);
    if (!salesP.ok) throw new Error(salesP.error);
    const refunded = new Set<string>();
    for (const j of journalsP.value) {
      if (j.status !== "posted") continue;
      const m = /^pos-refund (.+?)(?: c\d+)?$/.exec(j.tag);
      if (m) refunded.add(m[1]);
    }
    const missing = salesP.value.filter((s) => {
      if (!s.saleNo) return false;
      const full = (s.status === "voided" || s.status === "refunded") && s.total > 0;
      return (full || s.returned > 0) && !refunded.has(s.saleNo.toLowerCase());
    });
    return result("void-tanpa-pembalik", "Nota void/refund tanpa jurnal pembalik", "peringatan", missing.map((s) => s.id), {
      nominal: r2(missing.reduce((s, x) => s + (x.status === "completed" ? x.returned : x.total), 0)),
      catatan: "Void/refund penuh atau retur sebagian tanpa jurnal [POS-REFUND <nomor nota>].",
    });
  });

  // f. Tutup shift berselisih tanpa jurnal selisih
  await guard("shift-selisih-tanpa-jurnal", "Tutup shift berselisih tanpa jurnal selisih kas", () => {
    if (!journalsP.ok) throw new Error(journalsP.error);
    if (!shiftsP.ok) throw new Error(shiftsP.error);
    const tags = new Set(journalsP.value.filter((j) => j.status === "posted" && j.tag.startsWith("pos-shift-var ")).map((j) => j.tag));
    const missing = shiftsP.value.filter(
      (s) => s.status === "closed" && !s.ledgerIncomplete && s.variance !== null && Math.abs(s.variance) >= EPS && !tags.has(`pos-shift-var ${s.id.toLowerCase()}`),
    );
    return result("shift-selisih-tanpa-jurnal", "Tutup shift berselisih tanpa jurnal selisih kas", "peringatan", missing.map((s) => s.id), {
      nominal: r2(missing.reduce((sum, s) => sum + Math.abs(s.variance ?? 0), 0)),
      catatan: "Shift yang ditutup dengan ledgerIncomplete dilewati (memang tidak diposting).",
    });
  });

  // g. Stok negatif
  await guard("stok-negatif", "Stok barang negatif", async () => {
    if (await resolveAllowNegativeStock(db)) {
      return { ...result("stok-negatif", "Stok barang negatif", "peringatan", []), dilewati: true, catatan: "Dilewati: stok minus diizinkan (ALLOW_NEGATIVE_STOCK / pengaturan POS)." };
    }
    const rows = await load<{ id: string; qty: number }>(
      db,
      "inventory",
      {},
      (row) => (row.status !== "archived" && num(row.quantity) < 0 ? { id: text(row.id), qty: num(row.quantity) } : null),
      scan,
    );
    return result("stok-negatif", "Stok barang negatif", "peringatan", rows.map((r) => r.id), {
      nominal: r2(rows.reduce((s, r) => s + Math.abs(r.qty), 0)),
      catatan: "Nominal = total unit negatif (bukan rupiah). Stok per lokasi tidak diperiksa.",
    });
  });

  // h. Duplikat nota / mutasi kas
  await guard("duplikat", "Nota atau mutasi kas ganda", async () => {
    if (!salesP.ok) throw new Error(salesP.error);
    const dupIds: string[] = [];
    const group = <T>(rows: T[], keyOf: (row: T) => string | null, idOf: (row: T) => string) => {
      const seen = new Map<string, string[]>();
      for (const row of rows) {
        const key = keyOf(row);
        if (key === null) continue;
        const list = seen.get(key) ?? [];
        list.push(idOf(row));
        seen.set(key, list);
      }
      let n = 0;
      for (const list of seen.values()) {
        if (list.length > 1) {
          n += 1;
          dupIds.push(...list);
        }
      }
      return n;
    };
    const salesDup = group(salesP.value, (s) => (s.saleNo ? `${s.registerCode}|${s.saleNo}` : null), (s) => s.id);
    const cashRows = await load<{ id: string; key: string }>(
      db,
      "pos_cash_movements",
      {},
      (row) => ({ id: text(row.id), key: [row.shiftId, row.kind, row.amount, row.reason, row.at].map(text).join("|") }),
      scan,
    );
    const cashDup = group(cashRows, (r) => r.key, (r) => r.id);
    let ledgerDup = 0;
    if (movementsP.ok) {
      ledgerDup = group(
        movementsP.value,
        (m) => (m.memo.startsWith("POS ") && !m.memo.startsWith("POS retur/refund") ? [m.accountId, m.type, m.amount, m.date, m.memo].join("|") : null),
        (m) => m.id,
      );
    }
    return result("duplikat", "Nota atau mutasi kas ganda", "kritis", dupIds, {
      rincian: [{ notaGanda: salesDup, mutasiLaciGanda: cashDup, mutasiKasBankGanda: ledgerDup }],
      catatan: "ID baris unik per koleksi, jadi yang dicek: nota dengan register+nomor sama, mutasi laci dengan isi identik, dan mutasi Kas & Bank otomatis POS dengan isi identik.",
    });
  });

  for (const [name, s] of Object.entries(scan)) {
    if (s.truncated) catatan.push(`Koleksi ${name} dipotong di ${MAX_ROWS.toLocaleString("en-US")} baris; hasil bisa tidak lengkap.`);
  }
  const totalTemuan = hasil.reduce((s, r) => s + r.jumlah, 0);
  const tingkatTertinggi = hasil.reduce<AnomalySeverity>((top, r) => (SEVERITY_ORDER[r.tingkat] > SEVERITY_ORDER[top] ? r.tingkat : top), "info");
  return {
    dibuat: new Date().toISOString(),
    dipindai: Object.fromEntries(Object.entries(scan).map(([k, v]) => [k, v.rows])),
    hasil,
    totalTemuan,
    tingkatTertinggi,
    catatan,
  };
}
