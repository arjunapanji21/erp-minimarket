import { randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, NotFoundException } from "@nestjs/common";
import { inTransaction, putAndLog, type DataStore, type EntityRow } from "../database";

/**
 * Stok opname dari banyak perangkat (HP via tunnel / LAN, PC kasir, master): setiap hitungan
 * adalah EVENT kecil dengan id sekali pakai. Master menerapkannya ke `lines` sesi di dalam satu
 * transaksi, mencatat id-nya di `_stock_count_events` (idempoten: kirim ulang = tidak mengubah
 * qty) dan menulis sesi sekali lewat `putAndLog` (satu entri sync_log per permintaan). Dua HP
 * yang menghitung sesi yang sama tidak lagi saling menimpa seluruh `lines`.
 */
export const STOCK_TAKING = "stock_taking";
/** Koleksi internal (awalan "_" = tidak terjangkau REST generik): satu baris per event yang sudah diterapkan. */
export const STOCK_COUNT_EVENTS = "_stock_count_events";
export const STOCK_COUNT_MAX_EVENTS = 200;
/** Sama dengan `STOCK_TAKING_MAX_LINES` di klien. */
export const STOCK_COUNT_MAX_LINES = 2_000;

export type StockCountMode = "set" | "add" | "remove";

export type StockCountItemSnapshot = {
  sku?: unknown;
  name?: unknown;
  unit?: unknown;
  /** Qty buku saat baris dibuat (systemQty). */
  quantity?: unknown;
};

export type StockCountEventInput = {
  id?: unknown;
  itemId?: unknown;
  mode?: unknown;
  qty?: unknown;
  unitCost?: unknown;
  notes?: unknown;
  item?: StockCountItemSnapshot | null;
  countedAt?: unknown;
  countedBy?: unknown;
};

export type StockCountLine = {
  id: string;
  itemId: string;
  sku: string;
  name: string;
  unit: string;
  imageUrl: string;
  systemQty: number;
  countedQty: number | null;
  unitCost: number;
  notes?: string;
};

export type StockCountResult = {
  applied: number;
  duplicates: number;
  rejected: Array<{ id: string; reason: string }>;
  version: number;
  updatedAt: string;
  status: string;
  /** Keadaan baris yang disentuh permintaan ini (null = baris dihapus) — klien menyelaraskan cache tanpa mengunduh sesi. */
  touched: Array<{ itemId: string; line: StockCountLine | null }>;
};

const EDITABLE = new Set(["draft", "counting"]);

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function finite(value: unknown): number | null {
  if (typeof value === "string" && value.trim() === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** Id baris baru diturunkan dari id event: klien dan server membentuk baris yang sama. */
export function lineIdForEvent(eventId: string): string {
  return `stl_${eventId.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)}`;
}

function normalizeLine(raw: unknown): StockCountLine | null {
  if (!raw || typeof raw !== "object") return null;
  const l = raw as Record<string, unknown>;
  const itemId = text(l.itemId, 200);
  if (!itemId) return null;
  return { ...l, itemId } as unknown as StockCountLine;
}

/**
 * Terapkan satu event ke daftar baris (mutasi in-place). Mengembalikan alasan penolakan atau null.
 * Murni — dipakai server; klien memakai hasil `touched` dari respons.
 */
export function applyCountEvent(lines: StockCountLine[], event: StockCountEventInput): string | null {
  const mode = event.mode;
  const itemId = text(event.itemId, 200);
  if (!itemId) return "item-required";
  if (mode !== "set" && mode !== "add" && mode !== "remove") return "invalid-mode";
  const index = lines.findIndex((l) => l.itemId === itemId);
  if (mode === "remove") {
    if (index >= 0) lines.splice(index, 1);
    return null;
  }
  const qty = finite(event.qty);
  if (qty === null) return "invalid-qty";
  const unitCostRaw = event.unitCost === undefined || event.unitCost === null ? null : finite(event.unitCost);
  if (event.unitCost !== undefined && event.unitCost !== null && unitCostRaw === null) return "invalid-unit-cost";
  const unitCost = unitCostRaw === null ? null : Math.max(0, unitCostRaw);
  const notes = text(event.notes, 200);
  const snapshot = event.item && typeof event.item === "object" ? event.item : null;
  const snapshotQty = snapshot ? finite(snapshot.quantity) : null;

  if (index >= 0) {
    const line = lines[index]!;
    const current = typeof line.countedQty === "number" && Number.isFinite(line.countedQty) ? line.countedQty : 0;
    const next = mode === "add" ? Math.max(0, current + qty) : Math.max(0, qty);
    lines[index] = {
      ...line,
      countedQty: next,
      // Sama dengan hitung dari satu perangkat: qty buku disegarkan saat barang discan lagi.
      systemQty: snapshotQty !== null ? snapshotQty : line.systemQty,
      unitCost: unitCost !== null ? unitCost : line.unitCost,
      ...(notes ? { notes } : {}),
    };
    return null;
  }

  if (lines.length >= STOCK_COUNT_MAX_LINES) return "line-limit";
  const sku = snapshot ? text(snapshot.sku, 120) : "";
  const name = snapshot ? text(snapshot.name, 300) : "";
  if (!snapshot || !sku || !name) return "item-required";
  const eventId = text(event.id, 200);
  const line: StockCountLine = {
    id: lineIdForEvent(eventId),
    itemId,
    sku,
    name,
    unit: text(snapshot.unit, 40) || "pcs",
    imageUrl: "",
    systemQty: snapshotQty ?? 0,
    countedQty: Math.max(0, qty),
    unitCost: unitCost ?? 0,
    ...(notes ? { notes } : {}),
  };
  lines.unshift(line);
  return null;
}

/**
 * Terapkan paket event ke sesi stok opname dalam SATU transaksi.
 * 404 sesi tidak ada · 409 status bukan draf/sedang dihitung · 400 paket tidak valid.
 */
export async function applyStockCountEvents(
  db: DataStore,
  sessionId: string,
  events: unknown,
  deviceId: string,
): Promise<StockCountResult> {
  if (!Array.isArray(events) || events.length === 0) throw new BadRequestException("events wajib diisi");
  if (events.length > STOCK_COUNT_MAX_EVENTS) {
    throw new BadRequestException(`Maks. ${STOCK_COUNT_MAX_EVENTS} event per permintaan`);
  }
  const id = text(sessionId, 200);
  if (!id) throw new BadRequestException("sessionId wajib diisi");

  return inTransaction(db, async () => {
    // Dibaca DI DALAM transaksi: permintaan lain menunggu, jadi tidak ada update yang hilang.
    const session = await db.get(STOCK_TAKING, id);
    if (!session || session.deletedAt) throw new NotFoundException("Sesi stok opname tidak ditemukan");
    const status = String(session.status ?? "");
    if (!EDITABLE.has(status)) {
      throw new ConflictException(`Sesi sudah ${status === "completed" ? "selesai" : status === "cancelled" ? "dibatalkan" : status} — hitungan tidak bisa ditambah`);
    }

    const lines = (Array.isArray(session.lines) ? session.lines : [])
      .map(normalizeLine)
      .filter((l): l is StockCountLine => l !== null);
    const now = new Date().toISOString();
    const rejected: Array<{ id: string; reason: string }> = [];
    const seen = new Set<string>();
    const touchedItems = new Set<string>();
    let applied = 0;
    let duplicates = 0;

    for (const raw of events) {
      const event = (raw && typeof raw === "object" ? raw : {}) as StockCountEventInput;
      const eventId = text(event.id, 200);
      if (!eventId) {
        rejected.push({ id: "", reason: "id-required" });
        continue;
      }
      const prior = seen.has(eventId) ? ({ sessionId: id } as EntityRow) : await db.get(STOCK_COUNT_EVENTS, eventId);
      if (prior) {
        if (prior.sessionId === id) {
          duplicates += 1;
          // Klien mungkin belum sempat menyimpan efeknya: kirim keadaan baris saat ini.
          touchedItems.add(text(event.itemId, 200));
        } else rejected.push({ id: eventId, reason: "event-id-reused" });
        continue;
      }
      const reason = applyCountEvent(lines, event);
      if (reason) {
        rejected.push({ id: eventId, reason });
        continue;
      }
      seen.add(eventId);
      touchedItems.add(text(event.itemId, 200));
      applied += 1;
      await db.put(STOCK_COUNT_EVENTS, {
        id: eventId,
        createdAt: now,
        updatedAt: now,
        version: 1,
        deletedAt: null,
        originDeviceId: deviceId,
        sessionId: id,
        itemId: text(event.itemId, 200),
        mode: String(event.mode),
        countedAt: typeof event.countedAt === "string" ? event.countedAt.slice(0, 40) : now,
        countedBy: text(event.countedBy, 120),
      });
    }

    const touched = [...touchedItems].map((itemId) => ({
      itemId,
      line: lines.find((l) => l.itemId === itemId) ?? null,
    }));
    if (applied === 0) {
      return {
        applied,
        duplicates,
        rejected,
        version: Number(session.version) || 1,
        updatedAt: String(session.updatedAt ?? now),
        status,
        touched,
      };
    }

    const next: EntityRow = {
      ...session,
      status: status === "draft" ? "counting" : status,
      lines,
      updatedAt: now,
      version: (Number(session.version) || 0) + 1,
      originDeviceId: deviceId,
    };
    await putAndLog(db, STOCK_TAKING, next, {
      changeId: `srv-${randomUUID()}`,
      collection: STOCK_TAKING,
      entityId: id,
      operation: "update",
      payload: next,
      version: next.version as number,
      originDeviceId: deviceId,
      changedAt: now,
    });
    return { applied, duplicates, rejected, version: next.version as number, updatedAt: now, status: String(next.status), touched };
  });
}
