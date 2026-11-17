import { createHash, randomUUID } from "node:crypto";
import { closeSync, createReadStream, openSync, readSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { businessDate } from "../business-day";
import type { ChangeInput, DataStore, EntityRow } from "../database";
import { inTransaction, putAndLog } from "../database";
import { STOCK_LEDGER, STOCK_MOVEMENTS } from "../inventory/stock-ledger";
import { readIpos5 } from "./ipos5";
import { readLunakerasPack } from "./lunakeras-pack";
import { docKey, LegacyModel } from "./model";
import { readSoftwareMinimarket, type DocSink } from "./software-minimarket";
import type {
  LegacyApplyResult,
  LegacyImportMode,
  LegacyIssue,
  LegacyItem,
  LegacyPreview,
  LegacySource,
} from "./types";

const ORIGIN = "legacy-import";
const DEFAULT_STORE_LOCATION_ID = "loc-toko";

function readHead(filePath: string, bytes: number): string {
  const fd = openSync(filePath, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const n = readSync(fd, buf, 0, bytes, 0);
    return buf.subarray(0, n).toString("utf8");
  } finally {
    closeSync(fd);
  }
}

export function detectLegacySource(filePath: string): LegacySource | null {
  const ext = filePath.toLowerCase();
  const head = readHead(filePath, ext.endsWith(".sql") ? 250_000 : 4096);
  if (head.startsWith("PGDMP") || ext.endsWith(".i5bu")) return "ipos5";
  if (ext.endsWith(".json")) {
    if (head.includes("lunakeras-migration-pack")) return "lunakeras-pack";
    return null;
  }
  if (ext.endsWith(".sql")) {
    const sample = head.toLowerCase();
    if (sample.includes("create table `barang`") || sample.includes("create table barang") || sample.includes("insert into barang") || sample.includes("insert into `barang`")) {
      return "software-minimarket";
    }
  }
  return null;
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  const stream = createReadStream(filePath);
  for await (const chunk of stream) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

async function loadSource(
  source: LegacySource,
  filePath: string,
  model: LegacyModel,
  sink: DocSink,
  onBytes?: (read: number, size: number) => void,
): Promise<void> {
  if (source === "software-minimarket") await readSoftwareMinimarket(filePath, model, sink, onBytes);
  else if (source === "ipos5") await readIpos5(filePath, model, sink, (read) => onBytes?.(read, statSync(filePath).size));
  else await readLunakerasPack(filePath, model, sink);
}

function finalize(model: LegacyModel, source: LegacySource, kantorIds: string[] | null): void {
  if (source === "ipos5") model.applyKantorStock(kantorIds);
  model.applyLookups();
}

export async function previewLegacyFile(
  db: DataStore,
  filePath: string,
  source: LegacySource,
  kantorIds: string[] | null,
  onProgress?: (percent: number, detail: string) => void,
): Promise<LegacyPreview> {
  const model = new LegacyModel();
  const size = statSync(filePath).size;
  onProgress?.(5, "Membaca file…");
  await loadSource(source, filePath, model, {}, (read, total) => {
    const pct = total > 0 ? Math.min(80, Math.round((read / total) * 80)) : 40;
    onProgress?.(pct, "Mengurai data…");
  });
  finalize(model, source, kantorIds);
  onProgress?.(90, "Membandingkan dengan data yang ada…");
  const existing = await loadExistingIndex(db);
  return toPreview(model, source, filePath, size, kantorIds, existing);
}

type SkuRow = { id: string; version: number; quantity: number; barcodes: string[] };

async function loadExistingIndex(db: DataStore): Promise<{
  items: Map<string, SkuRow>;
  barcodes: Map<string, string>;
  vendors: Map<string, { id: string; version: number }>;
  customers: Map<string, { id: string; version: number }>;
  members: Map<string, { id: string; version: number }>;
  costs: Record<string, number>;
  valuationVersion: number;
}> {
  const items = new Map<string, SkuRow>();
  const barcodes = new Map<string, string>();
  for (const row of await db.all("inventory")) {
    if (row.deletedAt) continue;
    const sku = String(row.sku ?? "").trim().toUpperCase();
    if (!sku) continue;
    const codes: string[] = [];
    const add = (value: unknown) => {
      const code = String(value ?? "").trim();
      if (!code) return;
      codes.push(code);
      const prev = barcodes.get(code.toUpperCase());
      if (!prev) barcodes.set(code.toUpperCase(), sku);
    };
    add(row.barcode);
    if (Array.isArray(row.extraBarcodes)) for (const code of row.extraBarcodes) add(code);
    if (Array.isArray(row.conversions)) {
      for (const conv of row.conversions) {
        if (conv && typeof conv === "object") add((conv as { barcode?: unknown }).barcode);
      }
    }
    items.set(sku, {
      id: String(row.id),
      version: Number(row.version ?? 1),
      quantity: Number(row.quantity ?? 0) || 0,
      barcodes: codes,
    });
  }
  const vendors = indexByCode(await db.all("vendors"));
  const customers = indexByCode(await db.all("customers"));
  const members = new Map<string, { id: string; version: number }>();
  for (const row of await db.all("members")) {
    if (row.deletedAt) continue;
    const code = String(row.code ?? row.phone ?? "").trim().toUpperCase();
    if (code) members.set(code, { id: String(row.id), version: Number(row.version ?? 1) });
  }
  const valuation = await db.get("valuations", "valuation_current");
  const costs = (valuation?.costs && typeof valuation.costs === "object" ? valuation.costs : {}) as Record<string, number>;
  return {
    items,
    barcodes,
    vendors,
    customers,
    members,
    costs,
    valuationVersion: Number(valuation?.version ?? 1),
  };
}

function indexByCode(rows: EntityRow[]): Map<string, { id: string; version: number }> {
  const map = new Map<string, { id: string; version: number }>();
  for (const row of rows) {
    if (row.deletedAt) continue;
    const code = String(row.code ?? "").trim().toUpperCase();
    if (code) map.set(code, { id: String(row.id), version: Number(row.version ?? 1) });
  }
  return map;
}

function toPreview(
  model: LegacyModel,
  source: LegacySource,
  filePath: string,
  fileBytes: number,
  kantorIds: string[] | null,
  existing: Awaited<ReturnType<typeof loadExistingIndex>>,
): LegacyPreview {
  let hppZero = 0;
  let emptyBarcode = 0;
  let skuConflicts = 0;
  let barcodeConflicts = 0;
  const skuSamples: string[] = [];
  const barcodeSamples: string[] = [];
  for (const item of model.items.values()) {
    if (!(item.hpp > 0)) hppZero += 1;
    if (!item.barcode) emptyBarcode += 1;
    if (existing.items.has(item.sku)) {
      skuConflicts += 1;
      if (skuSamples.length < 25) skuSamples.push(item.sku);
    }
    for (const code of [item.barcode, ...item.extraBarcodes, ...item.conversions.map((c) => c.barcode ?? "")]) {
      if (!code) continue;
      const owner = existing.barcodes.get(code.toUpperCase());
      if (owner && owner !== item.sku) {
        barcodeConflicts += 1;
        if (barcodeSamples.length < 25) barcodeSamples.push(`${code} → ${owner}`);
        break;
      }
    }
  }
  const notes: string[] = [];
  const warnings = model.issues.map((issue) => `${issue.scope}: ${issue.message}`);
  if (source === "software-minimarket") {
    notes.push("Stok awal = toko + gudang.");
    if (model.otherStoreQty > 0) notes.push("Stok toko2–toko15 tidak digabung.");
  }
  if (source === "ipos5") {
    notes.push("Stok diambil dari tbl_itemstok untuk kantor yang dipilih. Kolom stok di master barang diabaikan.");
    notes.push("Akun tbl_user tidak diimpor.");
  }
  notes.push("Penjualan dan pembelian masuk arsip laporan, tidak ke kasir, stok, atau buku besar.");
  notes.push("Nama kasir disimpan sebagai teks pada arsip, bukan sebagai login.");
  return {
    source,
    fileName: basename(filePath),
    fileBytes,
    items: model.items.size,
    vendors: model.vendors.size,
    customers: model.customers.size,
    members: model.members.size,
    hppZero,
    emptyBarcode,
    sales: { docs: model.salesDocs, from: model.salesFrom, to: model.salesTo, total: roundMoney(model.salesTotal) },
    purchases: { docs: model.purchaseDocs, from: model.purchaseFrom, to: model.purchaseTo, total: roundMoney(model.purchaseTotal) },
    kantor: model.kantorOptions(),
    kantorSelection: kantorIds && kantorIds.length ? kantorIds : ["*"],
    conflicts: { sku: skuConflicts, barcode: barcodeConflicts, samples: { sku: skuSamples, barcode: barcodeSamples } },
    warnings: warnings.slice(0, 30),
    notes,
  };
}

function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

function priceNote(description: string, levels: Record<string, number>): string {
  const base = description.replace(/\n?\[harga-lain\][^\n]*/g, "").trim();
  const parts = Object.entries(levels)
    .filter(([, value]) => value > 0)
    .map(([key, value]) => `${key} ${value}`);
  if (!parts.length) return base;
  return `${base}${base ? "\n" : ""}[harga-lain] ${parts.join("; ")}`.slice(0, 2000);
}

export async function applyAfterBackup(
  db: DataStore,
  input: {
    filePath: string;
    source: LegacySource;
    mode: LegacyImportMode;
    kantorIds: string[] | null;
    actor: string;
    onProgress?: (percent: number, detail: string) => void;
  },
  backup: () => Promise<string>,
): Promise<LegacyApplyResult> {
  let backupName = "";
  try {
    backupName = await backup();
    if (!backupName) throw new Error("nama backup kosong");
  } catch (error) {
    const detail = error instanceof Error ? error.message : "";
    throw new Error(`Backup database gagal — impor dibatalkan.${detail ? ` ${detail}` : ""}`);
  }
  return applyLegacyFile(db, { ...input, backupName });
}

export async function applyLegacyFile(
  db: DataStore,
  input: {
    filePath: string;
    source: LegacySource;
    mode: LegacyImportMode;
    kantorIds: string[] | null;
    actor: string;
    backupName: string;
    onProgress?: (percent: number, detail: string) => void;
  },
): Promise<LegacyApplyResult> {
  const started = Date.now();
  if (!db.exec || !db.query || !db.runInTransaction || !db.putMany) {
    throw new Error("Database ini tidak mendukung arsip impor.");
  }
  const fileHash = await sha256File(input.filePath);
  input.onProgress?.(8, "Mengurai file…");
  const model = new LegacyModel();
  const salesBefore = await countDocs(db, input.source, "sale");
  const purchasesBefore = await countDocs(db, input.source, "purchase");
  const archive = new ArchiveBuffer(db, input.source);
  const sink: DocSink = {
    sale: (doc) => archive.doc("sale", doc),
    saleLine: (line) => archive.line("sale", line),
    purchase: (doc) => archive.doc("purchase", doc),
    purchaseLine: (line) => archive.line("purchase", line),
  };
  await loadSource(input.source, input.filePath, model, sink, (read, total) => {
    const pct = total > 0 ? 8 + Math.min(50, Math.round((read / total) * 50)) : 30;
    input.onProgress?.(pct, "Mengarsipkan transaksi…");
  });
  await archive.flush();
  const salesAfter = await countDocs(db, input.source, "sale");
  const purchasesAfter = await countDocs(db, input.source, "purchase");
  archive.salesInserted = salesAfter - salesBefore;
  archive.purchasesInserted = purchasesAfter - purchasesBefore;
  archive.salesSkipped = Math.max(0, archive.saleAttempts - archive.salesInserted);
  archive.purchasesSkipped = Math.max(0, archive.purchaseAttempts - archive.purchasesInserted);
  finalize(model, input.source, input.kantorIds);
  input.onProgress?.(70, "Menulis master barang…");
  const existing = await loadExistingIndex(db);
  const counts = await writeMasters(db, model, existing, input);
  await archive.patchNames(db, model);
  await db.exec("DELETE FROM legacy_archive_stage_lines WHERE source = ?", [input.source]);
  const importedAt = new Date().toISOString();
  const result: LegacyApplyResult = {
    ok: true,
    source: input.source,
    backupName: input.backupName,
    fileHash,
    importedAt,
    mode: input.mode,
    ...counts,
    salesArchived: archive.salesInserted,
    salesSkipped: archive.salesSkipped,
    purchasesArchived: archive.purchasesInserted,
    purchasesSkipped: archive.purchasesSkipped,
    errorCount: model.issueCount,
    errors: model.issues,
    errorReportPath: writeErrorReport(db, {
      source: input.source,
      fileName: basename(input.filePath),
      fileHash,
      importedAt,
      mode: input.mode,
      errorCount: model.issueCount,
      errors: model.issues,
    }),
    ms: Date.now() - started,
  };
  await db.exec(
    `INSERT INTO legacy_import_runs (id, source, file_name, file_hash, imported_at, actor, mode, summary_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `run-${randomUUID()}`,
      input.source,
      basename(input.filePath),
      fileHash,
      importedAt,
      input.actor,
      input.mode,
      JSON.stringify({
        itemsCreated: result.itemsCreated,
        itemsUpdated: result.itemsUpdated,
        salesArchived: result.salesArchived,
        purchasesArchived: result.purchasesArchived,
      }),
    ],
  );
  input.onProgress?.(100, "Selesai");
  return result;
}

function writeErrorReport(
  db: DataStore,
  report: { source: string; fileName: string; fileHash: string; importedAt: string; mode: string; errorCount: number; errors: LegacyIssue[] },
): string | null {
  const file = db.filePath?.();
  if (!file) return null;
  const path = join(dirname(file), "legacy-import-errors.json");
  writeFileSync(path, JSON.stringify(report, null, 2));
  return path;
}

async function countDocs(db: DataStore, source: string, kind: string): Promise<number> {
  const rows = await db.query!("SELECT COUNT(*) AS n FROM legacy_archive_docs WHERE source = ? AND kind = ?", [source, kind]);
  return Number(rows[0]?.n ?? 0);
}

class ArchiveBuffer {
  private docs: Array<{ sql: string; params: Array<string | number | null> }> = [];
  private lines: Array<{ sql: string; params: Array<string | number | null> }> = [];
  salesInserted = 0;
  salesSkipped = 0;
  purchasesInserted = 0;
  purchasesSkipped = 0;
  saleAttempts = 0;
  purchaseAttempts = 0;
  constructor(
    private readonly db: DataStore,
    private readonly source: string,
  ) {}

  async doc(kind: "sale" | "purchase", doc: { docNo: string; date: string; partyCode: string; partyName: string; cashierName: string; total: number; discount: number; tax: number; paid: number }): Promise<void> {
    if (kind === "sale") this.saleAttempts += 1;
    else this.purchaseAttempts += 1;
    this.docs.push({
      sql: `INSERT INTO legacy_archive_docs
        (id, source, kind, doc_no, doc_date, party_name, party_code, cashier_name, total, discount, tax, paid)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (source, kind, doc_no) DO NOTHING`,
      params: [
        `la-${docKey(this.source, kind, doc.docNo)}`,
        this.source,
        kind,
        doc.docNo,
        doc.date,
        doc.partyName,
        doc.partyCode,
        doc.cashierName,
        doc.total,
        doc.discount,
        doc.tax,
        doc.paid,
      ],
    });
    if (this.docs.length >= 400) await this.flushDocs();
  }

  async line(kind: "sale" | "purchase", line: { docNo: string; sku: string; name: string; qty: number; unit: string; unitPrice: number; lineTotal: number; unitCost: number | null }): Promise<void> {
    this.lines.push({
      sql: `INSERT INTO legacy_archive_stage_lines
        (source, kind, doc_no, sku, name, qty, unit, unit_price, line_total, unit_cost)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [this.source, kind, line.docNo, line.sku, line.name, line.qty, line.unit, line.unitPrice, line.lineTotal, line.unitCost],
    });
    if (this.lines.length >= 400) await this.flushLines();
  }

  private async flushDocs(): Promise<void> {
    if (!this.docs.length) return;
    const chunk = this.docs.splice(0, this.docs.length);
    await this.db.runInTransaction!(chunk);
  }

  private async flushLines(): Promise<void> {
    if (!this.lines.length) return;
    const chunk = this.lines.splice(0, this.lines.length);
    await this.db.runInTransaction!(chunk);
  }

  async flush(): Promise<void> {
    await this.flushDocs();
    await this.flushLines();
    await this.db.exec!(
      `INSERT INTO legacy_archive_lines (doc_id, sku, name, qty, unit, unit_price, line_total, unit_cost)
       SELECT d.id, s.sku, s.name, s.qty, s.unit, s.unit_price, s.line_total, s.unit_cost
       FROM legacy_archive_stage_lines s
       JOIN legacy_archive_docs d ON d.source = s.source AND d.kind = s.kind AND d.doc_no = s.doc_no
       WHERE s.source = ?
         AND NOT EXISTS (SELECT 1 FROM legacy_archive_lines l WHERE l.doc_id = d.id)`,
      [this.source],
    );
  }

  async patchNames(db: DataStore, model: LegacyModel): Promise<void> {
    await patchLookup(
      db,
      "legacy_cashier_patch",
      model.cashiers,
      `UPDATE legacy_archive_docs SET cashier_name = (
         SELECT p.name FROM legacy_cashier_patch p WHERE p.code = legacy_archive_docs.cashier_name
       )
       WHERE source = ? AND kind = 'sale' AND cashier_name IN (SELECT code FROM legacy_cashier_patch)`,
      [this.source],
    );
    const parties = new Map<string, string>();
    for (const party of [...model.vendors.values(), ...model.customers.values()]) {
      if (party.code && party.name) parties.set(party.code, party.name);
    }
    await patchLookup(
      db,
      "legacy_party_patch",
      parties,
      `UPDATE legacy_archive_docs SET party_name = (
         SELECT p.name FROM legacy_party_patch p WHERE p.code = legacy_archive_docs.party_code
       )
       WHERE source = ? AND party_name = '' AND party_code IN (SELECT code FROM legacy_party_patch)`,
      [this.source],
    );
    const names = new Map<string, string>();
    for (const item of model.items.values()) {
      if (item.sku && item.name) names.set(item.sku, item.name);
    }
    await patchLookup(
      db,
      "legacy_name_patch",
      names,
      `UPDATE legacy_archive_lines SET name = (
         SELECT p.name FROM legacy_name_patch p WHERE p.code = legacy_archive_lines.sku
       )
       WHERE name = ''
         AND sku IN (SELECT code FROM legacy_name_patch)
         AND doc_id IN (SELECT id FROM legacy_archive_docs WHERE source = ?)`,
      [this.source],
    );
  }
}

async function patchLookup(
  db: DataStore,
  table: string,
  rows: Map<string, string>,
  updateSql: string,
  updateParams: Array<string | number | null>,
): Promise<void> {
  if (!rows.size) return;
  await db.exec!(`CREATE TEMP TABLE IF NOT EXISTS ${table} (code TEXT PRIMARY KEY, name TEXT NOT NULL)`);
  await db.exec!(`DELETE FROM ${table}`);
  const steps: Array<{ sql: string; params: Array<string | number | null> }> = [];
  const insert = `INSERT INTO ${table} (code, name) VALUES (?, ?) ON CONFLICT(code) DO UPDATE SET name = excluded.name`;
  for (const [code, name] of rows) {
    if (!code || !name) continue;
    steps.push({ sql: insert, params: [code, name] });
    if (steps.length >= 500) {
      await db.runInTransaction!(steps.splice(0, steps.length));
    }
  }
  if (steps.length) await db.runInTransaction!(steps);
  await db.exec!(updateSql, updateParams);
  await db.exec!(`DROP TABLE ${table}`);
}

async function writeMasters(
  db: DataStore,
  model: LegacyModel,
  existing: Awaited<ReturnType<typeof loadExistingIndex>>,
  input: { source: LegacySource; mode: LegacyImportMode },
): Promise<Pick<LegacyApplyResult, "itemsCreated" | "itemsUpdated" | "itemsSkipped" | "vendorsCreated" | "vendorsUpdated" | "vendorsSkipped" | "customersCreated" | "customersUpdated" | "customersSkipped" | "membersCreated" | "membersUpdated" | "membersSkipped" | "hppUpdated">> {
  const now = new Date().toISOString();
  const counts = {
    itemsCreated: 0,
    itemsUpdated: 0,
    itemsSkipped: 0,
    vendorsCreated: 0,
    vendorsUpdated: 0,
    vendorsSkipped: 0,
    customersCreated: 0,
    customersUpdated: 0,
    customersSkipped: 0,
    membersCreated: 0,
    membersUpdated: 0,
    membersSkipped: 0,
    hppUpdated: 0,
  };
  const batch: Array<{ collection: string; entity: EntityRow; change: ChangeInput }> = [];
  const costs = { ...existing.costs };
  /** P2 #26: item baru / overwrite qty → jejak mutasi (saldo awal / penyesuaian impor). */
  const stockTraces: Array<{
    kind: "opening" | "adjustment";
    entity: EntityRow;
    before: number;
    after: number;
  }> = [];
  const flush = async () => {
    if (!batch.length) return;
    await db.putMany!(batch.splice(0, batch.length));
  };
  const push = (collection: string, entity: EntityRow) => {
    batch.push({
      collection,
      entity,
      change: {
        changeId: `leg-${randomUUID()}`,
        collection,
        entityId: String(entity.id),
        operation: "upsert",
        payload: entity,
        version: Number(entity.version ?? 1),
        originDeviceId: ORIGIN,
        changedAt: now,
      },
    });
  };
  for (const item of model.items.values()) {
    const prev = existing.items.get(item.sku);
    if (prev && input.mode === "skip") {
      counts.itemsSkipped += 1;
      continue;
    }
    const id = prev?.id ?? `leg-${input.source.slice(0, 4)}-${docKey(input.source, "item", item.sku)}`;
    const entity = itemEntity(item, id, Number(prev?.version ?? 0) + 1, now);
    push("inventory", entity);
    if (prev) {
      counts.itemsUpdated += 1;
      const before = Number(prev.quantity ?? 0) || 0;
      const after = Number(entity.quantity ?? 0) || 0;
      if (before !== after) stockTraces.push({ kind: "adjustment", entity, before, after });
    } else {
      counts.itemsCreated += 1;
      const after = Number(entity.quantity ?? 0) || 0;
      if (after !== 0) stockTraces.push({ kind: "opening", entity, before: 0, after });
    }
    if (item.hpp > 0) {
      costs[id] = item.hpp;
      counts.hppUpdated += 1;
    }
    if (batch.length >= 200) await flush();
  }
  for (const party of model.vendors.values()) {
    const key = party.code.toUpperCase();
    const prev = existing.vendors.get(key);
    if (prev && input.mode === "skip") {
      counts.vendorsSkipped += 1;
      continue;
    }
    const id = prev?.id ?? `leg-vnd-${docKey(input.source, "vnd", key)}`;
    push("vendors", partyEntity(party, id, Number(prev?.version ?? 0) + 1, now));
    if (prev) counts.vendorsUpdated += 1;
    else counts.vendorsCreated += 1;
  }
  for (const party of model.customers.values()) {
    const key = party.code.toUpperCase();
    const prev = existing.customers.get(key);
    if (prev && input.mode === "skip") {
      counts.customersSkipped += 1;
      continue;
    }
    const id = prev?.id ?? `leg-cus-${docKey(input.source, "cus", key)}`;
    push("customers", customerEntity(party, id, Number(prev?.version ?? 0) + 1, now));
    if (prev) counts.customersUpdated += 1;
    else counts.customersCreated += 1;
  }
  for (const member of model.members.values()) {
    if (!member.phone) {
      model.issue("member", `Member ${member.code} tanpa telepon dilewati.`);
      counts.membersSkipped += 1;
      continue;
    }
    const key = member.code.toUpperCase();
    const prev = existing.members.get(key);
    if (prev && input.mode === "skip") {
      counts.membersSkipped += 1;
      continue;
    }
    const id = prev?.id ?? `leg-mem-${docKey(input.source, "mem", key)}`;
    push("members", memberEntity(member, id, Number(prev?.version ?? 0) + 1, now));
    if (prev) counts.membersUpdated += 1;
    else counts.membersCreated += 1;
  }
  await flush();
  await writeImportStockTraces(db, stockTraces, now);
  if (counts.hppUpdated > 0) {
    const valuation = {
      id: "valuation_current",
      method: "average",
      costs,
      updatedAt: now,
      version: existing.valuationVersion + 1,
      originDeviceId: ORIGIN,
      deletedAt: null,
    };
    await putAndLog(db, "valuations", valuation, {
      changeId: `leg-${randomUUID()}`,
      collection: "valuations",
      entityId: "valuation_current",
      operation: "upsert",
      payload: valuation,
      version: valuation.version,
      originDeviceId: ORIGIN,
      changedAt: now,
    });
  }
  return counts;
}

/**
 * P2 #26: jejak kartu stok untuk impor SQL.
 * - Item baru: `opening_balance` (informatif, tidak mengubah qty lagi).
 * - Item lama ditimpa: mutasi informatif bertipe `import_adjustment` (bukan di DIRECTION).
 * Idempoten per id tetap; replay impor tidak menggandakan baris.
 */
async function writeImportStockTraces(
  db: DataStore,
  traces: Array<{ kind: "opening" | "adjustment"; entity: EntityRow; before: number; after: number }>,
  now: string,
): Promise<void> {
  if (!traces.length) return;
  // #187: one transaction per chunk (one fsync instead of one per row).
  const CHUNK = 500;
  for (let offset = 0; offset < traces.length; offset += CHUNK) {
    const chunk = traces.slice(offset, offset + CHUNK);
    await inTransaction(db, async () => {
      for (const trace of chunk) {
        const itemId = String(trace.entity.id);
        const qty = trace.after - trace.before;
        if (!Number.isFinite(qty) || qty === 0) continue;
        const opening = trace.kind === "opening";
        const id = opening ? `opening-${itemId}` : `import-adj-${itemId}-${Math.abs(qty)}-${trace.before}`;
        if (await db.get(STOCK_MOVEMENTS, id)) continue;
        const movement: EntityRow = {
          id,
          createdAt: now,
          updatedAt: now,
          version: 1,
          deletedAt: null,
          originDeviceId: ORIGIN,
          _kind: "movement",
          date: businessDate(now),
          type: opening ? "opening_balance" : "import_adjustment",
          itemId,
          sku: String(trace.entity.sku ?? ""),
          name: String(trace.entity.name ?? ""),
          unit: String(trace.entity.unit ?? "pcs"),
          quantity: opening ? trace.after : qty,
          fromLocationId: "",
          toLocationId: DEFAULT_STORE_LOCATION_ID,
          locationId: DEFAULT_STORE_LOCATION_ID,
          refNumber: opening ? "SALDO-AWAL" : `IMPOR-${inputSafe(String(trace.entity.sku ?? itemId))}`,
          transferId: "",
          notes: opening
            ? "Saldo awal dari impor data lama"
            : `Penyesuaian stok impor (${trace.before} → ${trace.after})`,
          source: opening ? "opening" : "legacy-import",
        };
        await putAndLog(db, STOCK_MOVEMENTS, movement, {
          changeId: `leg-${randomUUID()}`,
          collection: STOCK_MOVEMENTS,
          entityId: id,
          operation: "insert",
          payload: movement,
          version: 1,
          originDeviceId: ORIGIN,
          changedAt: now,
        });
        await db.put(STOCK_LEDGER, {
          id,
          createdAt: now,
          updatedAt: now,
          version: 1,
          deletedAt: null,
          originDeviceId: ORIGIN,
          itemId,
          type: movement.type,
          delta: opening ? trace.after : qty,
          refNumber: movement.refNumber,
          status: opening ? "opening-balance" : "import-adjustment",
          before: trace.before,
          after: trace.after,
        });
      }
    });
  }
}

function inputSafe(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40) || "item";
}

function itemEntity(item: LegacyItem, id: string, version: number, now: string): EntityRow {
  const quantity = item.quantity;
  const low = item.lowStock;
  const status = item.archived ? "archived" : quantity <= 0 ? "out_of_stock" : quantity <= low ? "low_stock" : "in_stock";
  return {
    id,
    name: item.name,
    sku: item.sku,
    category: item.category || "supplies",
    quantity,
    sellPrice: item.sellPrice,
    unit: item.unit || "pcs",
    conversions: item.conversions,
    lowStockThreshold: low,
    status,
    updatedAt: now,
    imageUrl: "",
    images: [],
    showOnPublic: false,
    barcode: item.barcode,
    ...(item.extraBarcodes.length ? { extraBarcodes: item.extraBarcodes } : {}),
    ...(Object.keys(item.priceLevels).length ? { priceLevels: item.priceLevels } : {}),
    brand: item.brand,
    description: priceNote(item.description, item.priceLevels),
    version,
    originDeviceId: ORIGIN,
    deletedAt: null,
  };
}

function partyEntity(party: { code: string; name: string; phone: string; email: string; city: string; address: string; taxId: string; contact: string }, id: string, version: number, now: string): EntityRow {
  return {
    id,
    code: party.code,
    name: party.name,
    category: "General Trading",
    contactPerson: party.contact,
    email: party.email,
    phone: party.phone,
    city: party.city,
    address: party.address,
    taxId: party.taxId,
    paymentTerms: "COD",
    status: "active",
    rating: 0,
    tags: ["impor-aplikasi-lama"],
    updatedAt: now,
    version,
    originDeviceId: ORIGIN,
    deletedAt: null,
  };
}

function customerEntity(party: { code: string; name: string; phone: string; email: string; city: string; address: string; taxId: string }, id: string, version: number, now: string): EntityRow {
  return {
    id,
    code: party.code,
    name: party.name,
    type: "retail",
    contactPerson: "",
    email: party.email,
    phone: party.phone,
    city: party.city,
    address: party.address,
    taxId: party.taxId,
    paymentTerms: "COD",
    creditLimit: 0,
    status: "active",
    tags: ["impor-aplikasi-lama"],
    updatedAt: now,
    version,
    originDeviceId: ORIGIN,
    deletedAt: null,
  };
}

function memberEntity(member: { code: string; name: string; phone: string; email: string; points: number }, id: string, version: number, now: string): EntityRow {
  return {
    id,
    code: member.code,
    name: member.name,
    phone: member.phone,
    email: member.email,
    points: member.points,
    lifetimePointsEarned: member.points,
    lifetimeSpend: 0,
    visits: 0,
    joinedAt: now.slice(0, 10),
    status: "active",
    updatedAt: now,
    version,
    originDeviceId: ORIGIN,
    deletedAt: null,
  };
}
