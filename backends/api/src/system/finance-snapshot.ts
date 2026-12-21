/**
 * Snapshot data keuangan untuk paket support (opsional, hanya bila pengguna memilih).
 *
 * Bukan database penuh dan bukan file backup: hanya baris transaksi keuangan dalam rentang tanggal,
 * ditulis sebagai JSON. Aturan keamanan:
 *  - DAFTAR PUTIH per koleksi — hanya field yang tercantum di bawah yang pernah ditulis; field lain
 *    (nama, telepon, alamat, email, nomor identitas, catatan bebas, dst.) tidak dibawa sama sekali.
 *  - Username kasir/penyetuju/anggota diganti kode samaran acak per snapshot (tetap bisa dikelompokkan).
 *  - Memo/alasan bebas dikosongkan; memo otomatis POS hanya menyisakan tag `[POS-SALE S-1]`.
 *  - Hasil akhir tetap melewati `redactValue` (kunci rahasia/pribadi + pola email/telepon/token/lisensi).
 *  - Daftar field yang disertakan/disamarkan/dikosongkan dicantumkan di header agar bisa diaudit.
 *
 * Skema dibaca dari kode nyata: `pos.service.ts` (pos_sales, pos_returns, pos_cash_movements, pos_shifts,
 * pos_exceptions, pos_server_settings), `pos-ledger-poster.ts` / `pos-posting-rules.ts` (gl journal,
 * cash_bank account & movement, pos_payment_accounts, tax_settings), `finance-anomalies.ts`.
 */
import { createHash, randomBytes } from "node:crypto";
import { BadRequestException } from "@nestjs/common";
import { businessDate, businessDayKey } from "../business-day";
import type { DataStore, EntityRow, WhereClause } from "../database";
import { redactionKeyPatterns, redactText, redactValue, type RedactExtra } from "./redact";
import type { ZipEntry } from "./zip";

/* ───────────────────────── rentang tanggal ───────────────────────── */

export const SNAPSHOT_DEFAULT_DAYS = 90;
export const SNAPSHOT_MAX_DAYS = 366;
/** Batas aman total isi (tidak terkompresi) satu paket support. */
export const BUNDLE_MAX_BYTES = 50 * 1024 * 1024;

export type SnapshotRange = { from: string; to: string };
export type SnapshotOptions = { includeFinanceSnapshot?: unknown; dateFrom?: unknown; dateTo?: unknown };

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseDay(value: string): number | null {
  if (!DATE_RE.test(value)) return null;
  const t = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(t)) return null;
  return new Date(t).toISOString().slice(0, 10) === value ? t : null; // tolak 2026-02-31
}

const dayString = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Validasi rentang. Default: 90 hari terakhir (termasuk hari ini, menurut tanggal server/WIB).
 * Tolak format salah, `dateFrom` setelah `dateTo`, dan rentang lebih dari 366 hari.
 */
export function resolveSnapshotRange(input: { dateFrom?: unknown; dateTo?: unknown }, now: Date = new Date()): SnapshotRange {
  const clean = (v: unknown, label: string): string | null => {
    if (v === undefined || v === null || v === "") return null;
    if (typeof v !== "string") throw new BadRequestException(`${label} harus berformat YYYY-MM-DD`);
    return v.trim();
  };
  const rawFrom = clean(input.dateFrom, "Tanggal dari");
  const rawTo = clean(input.dateTo, "Tanggal sampai");
  let toT: number;
  if (rawTo) {
    const t = parseDay(rawTo);
    if (t === null) throw new BadRequestException("Tanggal sampai harus berformat YYYY-MM-DD dan tanggal yang valid");
    toT = t;
  } else {
    toT = parseDay(businessDate(now)) ?? Date.now();
  }
  let fromT: number;
  if (rawFrom) {
    const t = parseDay(rawFrom);
    if (t === null) throw new BadRequestException("Tanggal dari harus berformat YYYY-MM-DD dan tanggal yang valid");
    fromT = t;
  } else {
    fromT = toT - (SNAPSHOT_DEFAULT_DAYS - 1) * DAY_MS;
  }
  if (fromT > toT) throw new BadRequestException("Tanggal dari tidak boleh setelah tanggal sampai");
  const days = Math.round((toT - fromT) / DAY_MS) + 1;
  if (days > SNAPSHOT_MAX_DAYS) throw new BadRequestException(`Rentang tanggal terlalu panjang (${days} hari); maksimal ${SNAPSHOT_MAX_DAYS} hari`);
  return { from: dayString(fromT), to: dayString(toT) };
}

/* ───────────────────────── definisi koleksi ───────────────────────── */

type Spec = {
  /** Field skalar (atau larik skalar) yang disertakan apa adanya. */
  keys: string[];
  /** Field teks → kode samaran: sumber → nama keluaran. */
  alias?: Record<string, { out: string; prefix: string }>;
  /** Field memo bebas: hanya tag otomatis POS yang tersisa. */
  memo?: string[];
  /** Field teks pendek buatan server (pesan exception), disaring pola teks. */
  text?: string[];
  /** Objek/larik objek bersarang dengan daftar putihnya sendiri. */
  nested?: Record<string, Spec>;
  /** Field yang SENGAJA dibuang dan perlu dinyatakan di header (nama pelanggan, alasan bebas, dst.). */
  dropped: string[];
};

type Source = {
  name: string;
  collection: string;
  where: WhereClause;
  /** Tanggal transaksi: field pertama yang terisi menentukan hari; `also` menambah bila hari-nya masuk rentang. */
  date?: { primary: string[]; also?: string[] };
  spec: Spec;
  note?: string;
};

const SALE_LINE: Spec = {
  keys: ["productId", "sku", "quantity", "unit", "baseQuantity", "unitPrice", "lineTotal", "unitCost", "stockDeducted"],
  dropped: ["name", "priceOverride"],
};
const RETURN_LINE: Spec = {
  keys: ["lineIndex", "productId", "sku", "unit", "quantity", "baseQuantity", "amount", "cost", "costReversed", "costFifoRestored", "costEstimatedReversed", "costEstimatedBaseQty"],
  dropped: ["name"],
};

const SOURCES: Source[] = [
  {
    name: "pos_server_settings",
    collection: "pos_server_settings",
    where: {},
    spec: {
      keys: [
        "id", "allowNegativeStock", "currencyFractionDigits", "cashOutApprovalThreshold", "cashMovementMax", "cashVarianceTolerance",
        "blockCashOutOverDrawer", "voidStrictOrigin", "requireApprovalVoidRefund", "policyRevision", "updatedAt",
      ],
      nested: { cashOutTransferAccounts: { keys: ["accountId"], dropped: ["accountLabel", "label", "name"] } },
      dropped: ["pin", "token", "semua field lain di luar daftar"],
    },
    note: "Pengaturan POS yang memengaruhi saldo kas dan stok negatif.",
  },
  {
    name: "tax_settings",
    collection: "tax_settings",
    where: {},
    spec: { keys: ["id", "pkp", "rate", "taxRate", "vatRate", "updatedAt"], dropped: ["npwp", "nama usaha", "alamat"] },
  },
  {
    name: "cash_bank_accounts",
    collection: "cash_bank",
    where: { _kind: "account" },
    spec: {
      keys: ["id", "type", "status", "balance", "openingBalance", "initialBalance", "saldoAwal", "accountRef", "currency", "createdAt", "updatedAt"],
      dropped: ["name", "accountNumber", "bankName", "holder", "nomor rekening", "catatan"],
    },
    note: "Daftar akun Kas & Bank tanpa nama dan nomor rekening.",
  },
  {
    name: "pos_payment_accounts",
    collection: "pos_payment_accounts",
    where: {},
    spec: { keys: ["id", "type", "status", "updatedAt"], dropped: ["name", "label"] },
  },
  {
    name: "pos_shifts",
    collection: "pos_shifts",
    where: {},
    date: { primary: ["openedAt"], also: ["closedAt"] },
    spec: {
      keys: [
        "id", "registerCode", "deviceId", "status", "openingCash", "openedAt", "openReceivedAt", "closedAt", "serverClosedAt", "needsCount",
        "countedCash", "expectedCash", "variance", "serverCashSales", "serverCashRefunds", "serverCashIn", "serverCashOut",
        "clientExpectedCash", "clientVariance", "closedByDeviceId", "ledgerIncomplete", "forceClose", "reviewRequired", "late",
        "localShiftId", "originShiftId", "autoCreated", "createdAt", "updatedAt", "version",
      ],
      alias: {
        cashierUsername: { out: "kasirRef", prefix: "kasir" },
        closedByUsername: { out: "ditutupOlehRef", prefix: "kasir" },
      },
      nested: { serverCashOutTransfers: { keys: ["accountId", "amount"], dropped: ["accountLabel"] } },
      dropped: ["cashierName", "cashierUsername (diganti kode samaran)", "closedByUsername (diganti kode samaran)"],
    },
  },
  {
    name: "pos_cash_movements",
    collection: "pos_cash_movements",
    where: {},
    date: { primary: ["at", "createdAt"] },
    spec: {
      keys: [
        "id", "shiftId", "registerCode", "kind", "amount", "approvalId", "overDrawer", "late", "lateAfterShiftClose", "originShiftId",
        "shiftClosedAt", "localShiftId", "reviewRequired", "at", "deviceId", "serverReceivedAt", "createdAt", "updatedAt", "version",
      ],
      alias: {
        actorUsername: { out: "pelakuRef", prefix: "kasir" },
        approverUsername: { out: "penyetujuRef", prefix: "kasir" },
      },
      nested: { destination: { keys: ["kind", "accountId"], dropped: ["accountLabel"] } },
      dropped: ["reason (alasan bebas)", "actorUsername (diganti kode samaran)", "approverUsername (diganti kode samaran)"],
    },
  },
  {
    name: "pos_exceptions",
    collection: "pos_exceptions",
    where: {},
    date: { primary: ["createdAt"] },
    spec: {
      keys: [
        "id", "type", "status", "deviceId", "shiftId", "incomingShiftId", "localShiftId", "saleId", "saleNo", "assignedSaleNo", "movementId",
        "returnId", "registerCode", "amount", "label", "completedAt", "createdAt", "updatedAt", "version",
      ],
      alias: { cashierUsername: { out: "kasirRef", prefix: "kasir" } },
      nested: {
        existing: { keys: ["shiftId", "kind", "amount", "deviceId", "total"], dropped: [] },
        incoming: { keys: ["shiftId", "kind", "amount", "deviceId", "total"], dropped: [] },
      },
      dropped: ["message (teks bebas; jenis, id, dan nominal tetap ada)", "catatan penyelesaian", "cashierUsername (diganti kode samaran)"],
    },
  },
  {
    name: "pos_returns",
    collection: "pos_returns",
    where: {},
    date: { primary: ["createdAt"] },
    spec: {
      keys: [
        "id", "saleId", "saleNo", "registerCode", "saleShiftId", "shiftId", "requestedShiftId", "paymentMethod", "refundMethod", "amount",
        "approvalId", "deviceId", "fifoDeficitCorrection", "lateAfterShiftClose", "createdAt", "updatedAt", "version",
      ],
      alias: { cashierUsername: { out: "kasirRef", prefix: "kasir" } },
      nested: { lines: RETURN_LINE },
      dropped: ["reason (alasan bebas)", "lines[].name", "cashierUsername (diganti kode samaran)"],
    },
  },
  {
    name: "cash_bank_movements",
    collection: "cash_bank",
    where: { _kind: "movement" },
    date: { primary: ["date"] },
    spec: {
      keys: [
        "id", "accountId", "counterpartyAccountId", "type", "amount", "date", "kind", "key", "ref", "status", "createdAt", "updatedAt", "version",
      ],
      memo: ["memo"],
      dropped: ["memo bebas (hanya tag otomatis POS yang tersisa)", "nama rekening tujuan/asal"],
    },
  },
  {
    name: "gl_journals",
    collection: "gl",
    where: { _kind: "journal" },
    date: { primary: ["date"] },
    spec: {
      keys: ["id", "number", "date", "status", "kind", "tag", "ref", "createdAt", "updatedAt", "version"],
      memo: ["memo"],
      nested: { lines: { keys: ["accountKey", "accountId", "debit", "credit"], dropped: ["memo baris", "description"] } },
      dropped: ["memo bebas (hanya tag otomatis POS yang tersisa)", "lines[].memo"],
    },
  },
  {
    name: "pos_sales",
    collection: "pos_sales",
    where: {},
    date: { primary: ["completedAt", "businessDate"], also: ["statusUpdatedAt"] },
    spec: {
      keys: [
        "id", "saleNo", "originalSaleNo", "registerCode", "shiftId", "completedAt", "businessDate", "itemCount", "subtotal", "discount", "tax",
        "total", "paymentMethod", "paymentAccountId", "tendered", "change", "status", "statusUpdatedAt", "statusUpdatedByDeviceId",
        "refundMethod", "refundedInShiftId", "promoId", "promoDiscount", "pointsEarned", "pointsRedeemed", "pointsRedeemValue", "returnMode",
        "returnedQuantities", "returnedAmount", "returnIds", "exchangeReturnId", "exchangeFromSaleNo", "exchangeCredit", "reviewRequired",
        "reviewReasons", "late", "lateAfterShiftClose", "originShiftId", "deviceId", "serverReceivedAt", "createdAt", "updatedAt", "version",
      ],
      alias: {
        cashierUsername: { out: "kasirRef", prefix: "kasir" },
        memberId: { out: "memberRef", prefix: "member" },
      },
      nested: {
        lines: SALE_LINE,
        returnEvents: {
          keys: ["id", "at", "amount", "shiftId", "refundMethod"],
          nested: { lines: RETURN_LINE },
          dropped: [],
        },
        fifoCorrections: { keys: ["key", "amount", "date"], dropped: [] },
      },
      dropped: [
        "cashierName", "cashierUsername (diganti kode samaran)", "memberName", "memberCode", "memberTier", "memberId (diganti kode samaran)",
        "paymentReference", "customerName", "customerPhone", "customerAddress", "customerEmail", "promoCode", "promoName",
        "issuedVoucherCode", "discountApproval", "lines[].name", "lines[].priceOverride",
      ],
    },
  },
];

/** Kunci tambahan khusus koleksi keuangan (di atas SECRET_KEY/PII_KEY bawaan redact.ts). */
const FINANCE_PII_KEY =
  /^(name|nama|fullName|customer\w*|pelanggan\w*|member(Name|Code|Phone|Email|Tier)|cashierName|paymentReference|reference|notes?|catatan|reason|alasan|description|keterangan|accountLabel|accountNumber|noRek\w*|nomorRekening|rekening|holder|npwp|nik|ktp|promoCode|promoName|issuedVoucherCode)$/i;
/** Kunci identitas sistem: nilainya tidak boleh dirusak pola token (id panjang). */
const FINANCE_PLAIN_KEY =
  /^(id|number|key|ref|tag|kind|type|status|saleNo|originalSaleNo|exchangeFromSaleNo|assignedSaleNo|accountKey|registerCode|paymentMethod|refundMethod|reviewReasons|returnIds|sku|[a-zA-Z]*Id)$/;
const REDACT_EXTRA: RedactExtra = { piiKeys: FINANCE_PII_KEY, plainKeys: FINANCE_PLAIN_KEY };

const ALWAYS_DROPPED = [
  "nama, telepon, alamat, email pelanggan dan anggota",
  "nomor identitas (NIK/KTP/NPWP)",
  "PIN, token, kata sandi, kode pairing, kunci lisensi",
  "memo/alasan/catatan bebas (hanya tag otomatis POS seperti [POS-SALE S-1] yang tersisa)",
  "nama akun dan nomor rekening Kas & Bank",
  "referensi pembayaran (nomor kartu/QRIS)",
];

/* ───────────────────────── proyeksi baris ───────────────────────── */

type Ctx = { alias(prefix: string, value: string): string };

const isScalar = (v: unknown): v is string | number | boolean | null => v === null || ["string", "number", "boolean"].includes(typeof v);

/** Memo otomatis: hanya `[TAG ...]`, atau segmen pertama memo `POS ...`/`Selisih kas ...`; selain itu kosong. */
export function safeMemo(value: unknown): string {
  const memo = typeof value === "string" ? value.trim() : "";
  if (!memo) return "";
  const tag = /^(\[[^\]]{1,80}\])/.exec(memo);
  if (tag) return tag[1];
  if (/^(POS |Selisih kas )/.test(memo)) {
    const head = memo.split(" · ")[0].split(" → ")[0].split(" ← ")[0].trim();
    return head.slice(0, 80);
  }
  return "";
}

function project(row: Record<string, unknown>, spec: Spec, ctx: Ctx, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of spec.keys) {
    const v = row[key];
    if (v === undefined) continue;
    if (isScalar(v)) out[key] = typeof v === "string" ? v.slice(0, 200) : v;
    else if (Array.isArray(v) && v.length <= 500 && v.every(isScalar)) out[key] = v;
  }
  for (const [src, { out: name, prefix }] of Object.entries(spec.alias ?? {})) {
    const v = row[src];
    if (typeof v === "string" && v.trim()) out[name] = ctx.alias(prefix, v.trim().toLowerCase());
  }
  for (const key of spec.memo ?? []) {
    if (row[key] !== undefined) out[key] = safeMemo(row[key]);
  }
  for (const key of spec.text ?? []) {
    const v = row[key];
    if (typeof v === "string") out[key] = redactText(v).slice(0, 300);
  }
  if (depth < 4) {
    for (const [key, sub] of Object.entries(spec.nested ?? {})) {
      const v = row[key];
      if (Array.isArray(v)) {
        out[key] = v
          .slice(0, 500)
          .filter((item): item is Record<string, unknown> => !!item && typeof item === "object" && !Array.isArray(item))
          .map((item) => project(item, sub, ctx, depth + 1));
      } else if (v && typeof v === "object") {
        out[key] = project(v as Record<string, unknown>, sub, ctx, depth + 1);
      }
    }
  }
  return out;
}

/** Hari transaksi baris ini ada di dalam rentang? */
function inRange(row: EntityRow, date: NonNullable<Source["date"]>, range: SnapshotRange): boolean {
  const within = (day: string) => day.length === 10 && day >= range.from && day <= range.to;
  const first = date.primary.map((f) => row[f]).find((v) => typeof v === "string" && v !== "");
  if (first !== undefined && within(businessDayKey(first))) return true;
  for (const f of date.also ?? []) {
    const v = row[f];
    if (typeof v === "string" && v !== "" && within(businessDayKey(v))) return true;
  }
  return false;
}

/* ───────────────────────── pembentukan snapshot ───────────────────────── */

const PAGE = 1000;
const MAX_SCAN_ROWS = 500_000;
const SINGLE_FILE_MAX_BYTES = 8 * 1024 * 1024;
const HEADER_RESERVE = 32 * 1024;

type Collected = { rows: string[]; bytes: number; truncated: boolean; error?: string };

async function collect(db: DataStore, source: Source, range: SnapshotRange, cap: number, ctx: Ctx): Promise<Collected> {
  const out: Collected = { rows: [], bytes: 0, truncated: false };
  const seen = new Set<string>();
  const fields = source.date ? [...source.date.primary, ...(source.date.also ?? [])] : [null];
  let scanned = 0;
  try {
    for (const field of fields) {
      for (let offset = 0; ; offset += PAGE) {
        const page = await db.find(source.collection, source.where, {
          includeDeleted: false,
          order: "asc",
          limit: PAGE,
          offset,
          ...(field ? { dateField: field, dateFrom: range.from, dateTo: range.to } : {}),
        });
        for (const row of page) {
          const id = String(row.id ?? "");
          if (id && seen.has(id)) continue;
          if (id) seen.add(id);
          if (source.date && !inRange(row, source.date, range)) continue;
          const safe = redactValue(project(row, source.spec, ctx), 0, REDACT_EXTRA);
          const text = JSON.stringify(safe);
          const size = Buffer.byteLength(text) + 2;
          if (out.bytes + size > cap) {
            out.truncated = true;
            return out;
          }
          out.rows.push(text);
          out.bytes += size;
        }
        scanned += page.length;
        if (scanned >= MAX_SCAN_ROWS) {
          out.truncated = true;
          return out;
        }
        if (page.length < PAGE) break;
      }
    }
  } catch (error) {
    out.error = error instanceof Error ? error.message : String(error);
  }
  return out;
}

function describeRedaction() {
  const patterns = redactionKeyPatterns();
  const perKoleksi: Record<string, unknown> = {};
  const describe = (spec: Spec): Record<string, unknown> => ({
    disertakan: [...spec.keys, ...(spec.memo ?? []).map((k) => `${k} (hanya tag otomatis)`), ...(spec.text ?? []).map((k) => `${k} (disaring)`)],
    ...(spec.alias ? { kodeSamaran: Object.fromEntries(Object.entries(spec.alias).map(([src, v]) => [src, v.out])) } : {}),
    ...(spec.nested ? { bersarang: Object.fromEntries(Object.entries(spec.nested).map(([k, sub]) => [k, describe(sub)])) } : {}),
    dibuang: spec.dropped,
  });
  for (const source of SOURCES) perKoleksi[source.name] = describe(source.spec);
  return {
    metode:
      "Daftar putih per koleksi: hanya field di 'disertakan' yang ditulis, field lain tidak pernah masuk berkas. Seluruh hasil lalu disaring redactValue (kunci rahasia/pribadi dan pola email, telepon, token, kunci lisensi).",
    selaluDibuang: ALWAYS_DROPPED,
    kunciDisensorBawaan: patterns,
    kunciTambahanKeuangan: FINANCE_PII_KEY.source,
    kodeSamaran: "Username diganti kode acak per snapshot (mis. kasir_1a2b3c4d); kode berbeda di snapshot lain.",
    perKoleksi,
  };
}

export type FinanceSnapshotSummary = {
  from: string;
  to: string;
  rows: Record<string, number>;
  totalRows: number;
  truncated: boolean;
  truncatedCollections: string[];
  files: string[];
};

/**
 * Bangun berkas snapshot. Tidak pernah melempar karena data: kegagalan satu koleksi dicatat di header
 * (`galat`) dan koleksi lain tetap jalan; melewati `maxBytes` memotong per koleksi (`terpotong`).
 */
export async function buildFinanceSnapshot(
  db: DataStore,
  range: SnapshotRange,
  maxBytes: number = BUNDLE_MAX_BYTES,
  singleFileMaxBytes: number = SINGLE_FILE_MAX_BYTES,
): Promise<{ entries: ZipEntry[]; summary: FinanceSnapshotSummary }> {
  const salt = randomBytes(16);
  const ctx: Ctx = { alias: (prefix, value) => `${prefix}_${createHash("sha256").update(salt).update(value).digest("hex").slice(0, 8)}` };
  let remaining = Math.max(0, maxBytes - HEADER_RESERVE);
  const collected = new Map<string, Collected>();
  for (let i = 0; i < SOURCES.length; i += 1) {
    const source = SOURCES[i];
    const cap = Math.floor(remaining / (SOURCES.length - i));
    const result = await collect(db, source, range, cap, ctx);
    remaining = Math.max(0, remaining - result.bytes);
    collected.set(source.name, result);
  }
  const rows: Record<string, number> = {};
  const truncatedCollections: string[] = [];
  const galat: Record<string, string> = {};
  let totalBytes = 0;
  let totalRows = 0;
  for (const source of SOURCES) {
    const c = collected.get(source.name)!;
    rows[source.name] = c.rows.length;
    totalRows += c.rows.length;
    totalBytes += c.bytes;
    if (c.truncated) truncatedCollections.push(source.name);
    if (c.error) galat[source.name] = c.error.slice(0, 200);
  }
  const split = totalBytes > singleFileMaxBytes;
  const files = split ? ["snapshot-keuangan.json", ...SOURCES.map((s) => `snapshot-keuangan/${s.name}.json`)] : ["snapshot-keuangan.json"];
  const header = {
    jenis: "snapshot-keuangan",
    versi: 1,
    dibuat: new Date().toISOString(),
    rentangTanggal: { dari: range.from, sampai: range.to, dasarTanggal: "hari bisnis WIB (UTC+7) dari tanggal transaksi" },
    jumlahBaris: rows,
    totalBaris: totalRows,
    terpotong: truncatedCollections.length > 0,
    koleksiTerpotong: truncatedCollections,
    batasUkuranByte: maxBytes,
    ...(Object.keys(galat).length ? { galat } : {}),
    berkas: files,
    catatan: Object.fromEntries(SOURCES.filter((s) => s.note).map((s) => [s.name, s.note])),
    redaksi: describeRedaction(),
  };
  const array = (name: string) => `[${collected.get(name)!.rows.join(",\n")}]`;
  const entries: ZipEntry[] = [];
  if (split) {
    entries.push({ name: "snapshot-keuangan.json", data: JSON.stringify({ header }, null, 2) });
    for (const source of SOURCES) entries.push({ name: `snapshot-keuangan/${source.name}.json`, data: array(source.name) });
  } else {
    const headerJson = JSON.stringify(header, null, 2);
    const data = SOURCES.map((s) => `${JSON.stringify(s.name)}: ${array(s.name)}`).join(",\n");
    entries.push({ name: "snapshot-keuangan.json", data: `{"header": ${headerJson},\n"data": {\n${data}\n}}` });
  }
  return {
    entries,
    summary: { from: range.from, to: range.to, rows, totalRows, truncated: truncatedCollections.length > 0, truncatedCollections, files },
  };
}

/** Parse opsi permintaan: hanya `includeFinanceSnapshot === true` yang mengaktifkan; rentang divalidasi bila aktif. */
export function parseSnapshotOptions(options: SnapshotOptions | null | undefined, now: Date = new Date()): SnapshotRange | null {
  if (!options || options.includeFinanceSnapshot !== true) return null;
  return resolveSnapshotRange({ dateFrom: options.dateFrom, dateTo: options.dateTo }, now);
}
