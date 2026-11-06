import { readFileSync } from "node:fs";
import { normDate, num, text } from "./cells";
import type { LegacyModel } from "./model";
import type { DocSink } from "./software-minimarket";
import type { LegacyDoc, LegacyItem, LegacyLine, LegacyParty } from "./types";

export const PACK_FORMAT = "lunakeras-migration-pack";

export async function readLunakerasPack(filePath: string, model: LegacyModel, sink: DocSink = {}): Promise<void> {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    throw new Error("File JSON tidak valid.");
  }
  if (!raw || typeof raw !== "object") throw new Error("File JSON tidak valid.");
  const pack = raw as Record<string, unknown>;
  if (pack.format !== PACK_FORMAT || typeof pack.catalogCsv !== "string" || !Array.isArray(pack.vendors)) {
    throw new Error("Bukan pack LUNAKERAS (format lunakeras-migration-pack).");
  }
  if (Number(pack.version) > 1) throw new Error(`Versi pack ${pack.version} belum didukung.`);
  parseCatalog(String(pack.catalogCsv), model);
  for (const row of pack.vendors) mapVendor(model, row);
  const sales = [
    ...(Array.isArray(pack.historicalSales) ? pack.historicalSales : []),
    ...(Array.isArray(pack.offlineSales) ? pack.offlineSales : []),
  ];
  if (Array.isArray(pack.offlineSales) && pack.offlineSales.length > 0) {
    model.issue("pack", "Nota offline diarsipkan tanpa memotong stok hidup.");
  }
  for (const row of sales) await mapSale(model, row, sink);
  for (const row of Array.isArray(pack.purchaseOrders) ? pack.purchaseOrders : []) await mapPo(model, row, sink);
  for (const row of Array.isArray(pack.goodsReceipts) ? pack.goodsReceipts : []) await mapGr(model, row, sink);
  if (Array.isArray(pack.shifts) && pack.shifts.length > 0) {
    model.issue("pack", "Data shift tidak diimpor sebagai akun kasir.");
  }
}

function parseCatalog(csv: string, model: LegacyModel): void {
  const rows = parseCsv(csv);
  if (rows.length < 2) return;
  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const at = (name: string) => header.indexOf(name);
  const skuAt = at("sku");
  const nameAt = at("name");
  if (skuAt < 0 || nameAt < 0) {
    model.issue("katalog", "Header katalog pack tidak berisi sku dan name.");
    return;
  }
  for (const cells of rows.slice(1)) {
    const sku = text(cells[skuAt]).toUpperCase();
    const name = text(cells[nameAt]);
    if (!sku || !name) continue;
    let item = model.items.get(sku);
    const unit = text(cells[at("unit")]) || "pcs";
    const sell = num(cells[at("sell_price")]);
    const barcode = text(cells[at("barcode")]);
    const convUnit = text(cells[at("conversion_unit")]);
    const convFactor = num(cells[at("conversion_factor")]);
    const convSell = num(cells[at("conversion_sell_price")]);
    const convBarcode = text(cells[at("conversion_barcode")]);
    if (!item) {
      item = {
        sku,
        name,
        category: text(cells[at("category")]) || "supplies",
        brand: text(cells[at("brand")]),
        unit,
        barcode,
        extraBarcodes: [],
        conversions: [],
        sellPrice: sell,
        priceLevels: {},
        hpp: num(cells[at("hpp")]),
        quantity: num(cells[at("quantity")]),
        lowStock: num(cells[at("low_stock_threshold")]),
        archived: text(cells[at("status")]).toLowerCase() === "archived",
        description: text(cells[at("description")]).slice(0, 500),
      };
      model.items.set(sku, item);
    }
    if (convUnit && convFactor > 1 && convUnit.toLowerCase() !== item.unit.toLowerCase()) {
      if (!item.conversions.some((c) => c.unit.toLowerCase() === convUnit.toLowerCase())) {
        item.conversions.push({
          unit: convUnit,
          factorToBase: convFactor,
          ...(convSell > 0 ? { sellPrice: convSell } : {}),
          ...(convBarcode ? { barcode: convBarcode } : {}),
        });
      }
    }
  }
}

function mapVendor(model: LegacyModel, row: unknown): void {
  if (!row || typeof row !== "object") return;
  const o = row as Record<string, unknown>;
  const code = text(o.code as string);
  const name = text(o.name as string);
  if (!code && !name) return;
  const party: LegacyParty = {
    code: code || name,
    name: name || code,
    phone: text(o.phone as string),
    email: text(o.email as string),
    city: text(o.city as string),
    address: text(o.address as string),
    taxId: text(o.taxId as string),
    contact: text(o.contactPerson as string),
  };
  model.vendors.set(party.code.toUpperCase(), party);
}

async function mapSale(model: LegacyModel, row: unknown, sink: DocSink): Promise<void> {
  if (!row || typeof row !== "object") return;
  const o = row as Record<string, unknown>;
  const docNo = text(o.saleNo as string);
  if (!docNo) return;
  const doc: LegacyDoc = {
    docNo,
    date: normDate(text(o.completedAt as string)),
    partyCode: "",
    partyName: "",
    cashierName: text(o.cashierName as string),
    total: num(o.total as string),
    discount: num(o.discount as string),
    tax: num(o.tax as string),
    paid: num(o.tendered as string),
  };
  model.touchDate("sale", doc.date, doc.total);
  await sink.sale?.(doc);
  const lines = Array.isArray(o.lines) ? o.lines : [];
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const l = line as Record<string, unknown>;
    const sku = text(l.sku as string).toUpperCase();
    if (!sku) continue;
    const qty = num(l.quantity as string);
    const unitPrice = num(l.unitPrice as string);
    const cost = num(l.unitCost as string);
    const mapped: LegacyLine = {
      docNo,
      sku,
      name: text(l.name as string) || sku,
      qty,
      unit: text(l.unit as string) || "pcs",
      unitPrice,
      lineTotal: num(l.lineTotal as string) || unitPrice * qty,
      unitCost: cost > 0 ? cost : null,
    };
    await sink.saleLine?.(mapped);
  }
}

async function mapPo(model: LegacyModel, row: unknown, sink: DocSink): Promise<void> {
  if (!row || typeof row !== "object") return;
  const o = row as Record<string, unknown>;
  const docNo = text(o.number as string);
  if (!docNo) return;
  const lines = Array.isArray(o.lines) ? o.lines : [];
  let total = 0;
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const l = line as Record<string, unknown>;
    total += num(l.quantity as string) * num(l.unitPrice as string);
  }
  const doc: LegacyDoc = {
    docNo,
    date: normDate(text(o.date as string)),
    partyCode: text(o.vendorCode as string),
    partyName: text(o.vendor as string),
    cashierName: "",
    total,
    discount: 0,
    tax: 0,
    paid: 0,
  };
  model.touchDate("purchase", doc.date, doc.total);
  await sink.purchase?.(doc);
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const l = line as Record<string, unknown>;
    const sku = text((l.sku as string) || (l.description as string)).toUpperCase();
    if (!sku) continue;
    const qty = num(l.quantity as string);
    const unitPrice = num(l.unitPrice as string);
    await sink.purchaseLine?.({
      docNo,
      sku,
      name: text(l.description as string) || sku,
      qty,
      unit: text(l.unit as string) || "pcs",
      unitPrice,
      lineTotal: qty * unitPrice,
      unitCost: unitPrice > 0 ? unitPrice : null,
    });
  }
}

async function mapGr(model: LegacyModel, row: unknown, sink: DocSink): Promise<void> {
  if (!row || typeof row !== "object") return;
  const o = row as Record<string, unknown>;
  const docNo = text(o.number as string);
  if (!docNo) return;
  const lines = Array.isArray(o.lines) ? o.lines : [];
  let total = 0;
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const l = line as Record<string, unknown>;
    total += num(l.receivedQty as string) * num(l.unitCost as string);
  }
  const doc: LegacyDoc = {
    docNo,
    date: normDate(text(o.date as string)),
    partyCode: "",
    partyName: text(o.vendor as string),
    cashierName: "",
    total,
    discount: 0,
    tax: 0,
    paid: 0,
  };
  model.touchDate("purchase", doc.date, doc.total);
  await sink.purchase?.(doc);
  for (const line of lines) {
    if (!line || typeof line !== "object") continue;
    const l = line as Record<string, unknown>;
    const sku = text((l.sku as string) || (l.description as string)).toUpperCase();
    if (!sku) continue;
    const qty = num(l.receivedQty as string);
    const unitPrice = num(l.unitCost as string);
    await sink.purchaseLine?.({
      docNo,
      sku,
      name: text(l.description as string) || sku,
      qty,
      unit: text(l.unit as string) || "pcs",
      unitPrice,
      lineTotal: qty * unitPrice,
      unitCost: unitPrice > 0 ? unitPrice : null,
    });
  }
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quote = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else quote = false;
      } else field += c;
      continue;
    }
    if (c === '"') {
      quote = true;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      continue;
    }
    if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      row.push(field);
      if (row.some((cell) => cell.trim())) rows.push(row);
      row = [];
      field = "";
      continue;
    }
    field += c;
  }
  row.push(field);
  if (row.some((cell) => cell.trim())) rows.push(row);
  return rows;
}
