import type { Readable } from "node:stream";
import { byName, normDate, num, pushBarcode, text, truthy } from "./cells";
import type { LegacyModel } from "./model";
import { forEachPgCopy } from "./pg-copy";
import { restoreIposCopy } from "./pg-restore";
import type { DocSink } from "./software-minimarket";
import type { LegacyDoc, LegacyItem, LegacyLine } from "./types";

const TABLES = new Set([
  "tbl_item",
  "tbl_itemsatuanjml",
  "tbl_itemstok",
  "tbl_itemhj",
  "tbl_itemjenis",
  "tbl_itemmerek",
  "tbl_supel",
  "tbl_kantor",
  "tbl_ikhd",
  "tbl_ikdt",
  "tbl_imhd",
  "tbl_imdt",
]);

export async function consumeIposCopy(
  input: Readable,
  model: LegacyModel,
  sink: DocSink = {},
  onBytes?: (read: number) => void,
): Promise<void> {
  await forEachPgCopy(input, async (table, columns, values) => {
    if (!TABLES.has(table)) return;
    if (table === "tbl_kantor") {
      const code = text(byName(columns, values, "kodekantor"));
      const name = text(byName(columns, values, "namakantor"));
      if (code) model.kantor.set(code, name || code);
      return;
    }
    if (table === "tbl_itemjenis") {
      const code = text(byName(columns, values, "jenis"));
      const name = text(byName(columns, values, "ketjenis"));
      if (code && name) model.jenis.set(code, name);
      return;
    }
    if (table === "tbl_itemmerek") {
      const code = text(byName(columns, values, "merek"));
      const name = text(byName(columns, values, "ketmerek"));
      if (code && name) model.merek.set(code, name);
      return;
    }
    if (table === "tbl_item") {
      mapItem(model, columns, values);
      return;
    }
    if (table === "tbl_itemsatuanjml") {
      mapUnit(model, columns, values);
      return;
    }
    if (table === "tbl_itemhj") {
      mapPrice(model, columns, values);
      return;
    }
    if (table === "tbl_itemstok") {
      const sku = text(byName(columns, values, "kodeitem")).toUpperCase();
      const kantor = text(byName(columns, values, "kantor"));
      if (!sku || !kantor) return;
      model.addStock(sku, kantor, num(byName(columns, values, "stok")), num(byName(columns, values, "hppdasar")));
      return;
    }
    if (table === "tbl_supel") {
      mapParty(model, columns, values);
      return;
    }
    if (table === "tbl_ikhd") {
      await mapHeader(model, columns, values, "sale", sink);
      return;
    }
    if (table === "tbl_ikdt") {
      await mapDetail(columns, values, sink.saleLine);
      return;
    }
    if (table === "tbl_imhd") {
      await mapHeader(model, columns, values, "purchase", sink);
      return;
    }
    if (table === "tbl_imdt") {
      await mapDetail(columns, values, sink.purchaseLine);
    }
  }, onBytes);
}

export async function readIpos5(
  filePath: string,
  model: LegacyModel,
  sink: DocSink = {},
  onBytes?: (read: number) => void,
): Promise<void> {
  const restored = restoreIposCopy(filePath);
  await Promise.all([consumeIposCopy(restored.stdout, model, sink, onBytes), restored.done]);
}

function ensureItem(model: LegacyModel, sku: string): LegacyItem {
  const key = sku.toUpperCase();
  let item = model.items.get(key);
  if (!item) {
    item = {
      sku: key,
      name: key,
      category: "supplies",
      brand: "",
      unit: "pcs",
      barcode: "",
      extraBarcodes: [],
      conversions: [],
      sellPrice: 0,
      priceLevels: {},
      hpp: 0,
      quantity: 0,
      lowStock: 0,
      archived: false,
      description: "",
    };
    model.items.set(key, item);
  }
  return item;
}

function mapItem(model: LegacyModel, columns: string[], values: Array<string | null>): void {
  const sku = text(byName(columns, values, "kodeitem")).toUpperCase();
  if (!sku) {
    model.issue("item", "Baris barang tanpa kode dilewati.");
    return;
  }
  const item = ensureItem(model, sku);
  item.name = text(byName(columns, values, "namaitem")) || sku;
  item.category = text(byName(columns, values, "jenis")) || item.category;
  item.brand = text(byName(columns, values, "merek"));
  item.unit = text(byName(columns, values, "satuan")) || "pcs";
  item.sellPrice = num(byName(columns, values, "hargajual1"));
  item.hpp = num(byName(columns, values, "hargapokok"));
  item.lowStock = num(byName(columns, values, "stokmin"));
  item.archived = truthy(byName(columns, values, "statushapus"));
  item.description = text(byName(columns, values, "keterangan")).slice(0, 500);
  // tbl_item.stok diabaikan — stok nyata ada di tbl_itemstok.
}

function mapUnit(model: LegacyModel, columns: string[], values: Array<string | null>): void {
  const sku = text(byName(columns, values, "kodeitem")).toUpperCase();
  if (!sku) return;
  const item = ensureItem(model, sku);
  const unit = text(byName(columns, values, "satuan"));
  const factor = num(byName(columns, values, "jumlahkonv"));
  const barcode = text(byName(columns, values, "kodebarcode"));
  if (!unit) {
    if (barcode) pushBarcode(item.extraBarcodes, barcode);
    return;
  }
  if (unit.toLowerCase() === item.unit.toLowerCase() || !(factor > 1)) {
    if (!item.barcode && barcode) item.barcode = barcode;
    else if (barcode && item.barcode.toUpperCase() !== barcode.toUpperCase()) pushBarcode(item.extraBarcodes, barcode);
    return;
  }
  if (!item.conversions.some((c) => c.unit.toLowerCase() === unit.toLowerCase())) {
    item.conversions.push({
      unit,
      factorToBase: factor,
      ...(barcode ? { barcode } : {}),
    });
  }
}

function mapPrice(model: LegacyModel, columns: string[], values: Array<string | null>): void {
  const sku = text(byName(columns, values, "kodeitem")).toUpperCase();
  const price = num(byName(columns, values, "hargajual"));
  if (!sku || !(price > 0)) return;
  const item = ensureItem(model, sku);
  const level = text(byName(columns, values, "level")) || text(byName(columns, values, "tipehj")) || "lain";
  const key = `hj${level}`.slice(0, 24);
  if (item.priceLevels[key] == null) item.priceLevels[key] = price;
}

function mapParty(model: LegacyModel, columns: string[], values: Array<string | null>): void {
  const code = text(byName(columns, values, "kode"));
  const name = text(byName(columns, values, "nama"));
  const tipe = text(byName(columns, values, "tipe")).toUpperCase();
  if (!code && !name) return;
  const party = {
    code: code || name,
    name: name || code,
    phone: text(byName(columns, values, "telepon")),
    email: text(byName(columns, values, "email")),
    city: text(byName(columns, values, "kota")),
    address: text(byName(columns, values, "alamat")),
    taxId: text(byName(columns, values, "npwp")),
    contact: text(byName(columns, values, "kontak")),
  };
  const key = party.code.toUpperCase();
  if (tipe === "SU") model.vendors.set(key, party);
  else if (tipe === "PL") model.customers.set(key, party);
}

async function mapHeader(
  model: LegacyModel,
  columns: string[],
  values: Array<string | null>,
  kind: "sale" | "purchase",
  sink: DocSink,
): Promise<void> {
  const docNo = text(byName(columns, values, "notransaksi"));
  if (!docNo) {
    model.issue(kind, "Dokumen tanpa nomor dilewati.");
    return;
  }
  const doc: LegacyDoc = {
    docNo,
    date: normDate(byName(columns, values, "tanggal")),
    partyCode: text(byName(columns, values, "kodesupel")),
    partyName: "",
    cashierName: text(byName(columns, values, "user1")),
    total: num(byName(columns, values, "totalakhir")),
    discount: num(byName(columns, values, "potfaktur")),
    tax: num(byName(columns, values, "pajak")),
    paid: num(byName(columns, values, "jmltunai")),
  };
  model.touchDate(kind, doc.date, doc.total);
  if (kind === "sale") await sink.sale?.(doc);
  else await sink.purchase?.(doc);
}

async function mapDetail(
  columns: string[],
  values: Array<string | null>,
  emit?: (line: LegacyLine) => void | Promise<void>,
): Promise<void> {
  const docNo = text(byName(columns, values, "notransaksi"));
  const sku = text(byName(columns, values, "kodeitem")).toUpperCase();
  if (!docNo || !sku || !emit) return;
  const qty = num(byName(columns, values, "jumlah"));
  const unitPrice = num(byName(columns, values, "harga"));
  const hpp = num(byName(columns, values, "hppdasar"));
  await emit({
    docNo,
    sku,
    name: "",
    qty,
    unit: text(byName(columns, values, "satuan")) || "pcs",
    unitPrice,
    lineTotal: num(byName(columns, values, "total")) || unitPrice * qty,
    unitCost: hpp > 0 ? hpp : null,
  });
}
