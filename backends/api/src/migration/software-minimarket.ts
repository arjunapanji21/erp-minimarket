import { cell, normDate, num, pushBarcode, text } from "./cells";
import { forEachMysqlInsert } from "./mysql-dump";
import type { LegacyModel } from "./model";
import type { LegacyDoc, LegacyItem, LegacyLine } from "./types";

const WANTED = new Set([
  "barang",
  "kode_barcode_sat_1",
  "supplier",
  "pelanggan",
  "member",
  "penjualan",
  "itempenjualan",
  "pembelian",
  "itempembelian",
  "kasir",
]);

export type DocSink = {
  sale?: (doc: LegacyDoc) => void | Promise<void>;
  saleLine?: (line: LegacyLine) => void | Promise<void>;
  purchase?: (doc: LegacyDoc) => void | Promise<void>;
  purchaseLine?: (line: LegacyLine) => void | Promise<void>;
};

const B = {
  kode: 0,
  nama: 1,
  kategori: 2,
  satuan: 7,
  satuan2: 8,
  satuan3: 9,
  satuan4: 10,
  isi2: 12,
  isi3: 13,
  isi4: 14,
  toko: 21,
  gudang: 22,
  hpp: 23,
  hargaToko: 24,
  hargaToko2: 25,
  hargaToko3: 26,
  hargaToko4: 27,
  hargaPartai: 28,
  hargaCabang: 32,
  stokmin: 41,
  barcode: 53,
  barcode2: 54,
  barcode3: 55,
  barcode4: 56,
  merk: 86,
};

const OTHER_TOKO = [119, 120, 121, 122, 126, 127, 128, 129, 130, 131, 132, 133, 134, 135];

export async function readSoftwareMinimarket(
  filePath: string,
  model: LegacyModel,
  sink: DocSink = {},
  onBytes?: (read: number, size: number) => void,
): Promise<void> {
  await forEachMysqlInsert(filePath, WANTED, async (table, values) => {
    if (table === "barang") mapBarang(model, values);
    else if (table === "kode_barcode_sat_1") mapSideBarcode(model, values);
    else if (table === "supplier") mapSupplier(model, values);
    else if (table === "pelanggan") mapPelanggan(model, values);
    else if (table === "member") mapMember(model, values);
    else if (table === "kasir") mapKasir(model, values);
    else if (table === "penjualan") await mapSale(model, values, sink);
    else if (table === "itempenjualan") await mapSaleLine(values, sink);
    else if (table === "pembelian") await mapPurchase(model, values, sink);
    else if (table === "itempembelian") await mapPurchaseLine(values, sink);
  }, onBytes);
}

function mapBarang(model: LegacyModel, values: Array<string | null>): void {
  const sku = text(cell(values, B.kode)).toUpperCase();
  if (!sku) {
    model.issue("barang", "Baris barang tanpa kode dilewati.");
    return;
  }
  const barcodes: string[] = [];
  for (const i of [B.barcode, B.barcode2, B.barcode3, B.barcode4]) pushBarcode(barcodes, cell(values, i));
  const unit = text(cell(values, B.satuan)) || "pcs";
  const conversions = conversionsOf(unit, values);
  const priceLevels: Record<string, number> = {};
  for (const [key, index] of [
    ["toko2", B.hargaToko2],
    ["toko3", B.hargaToko3],
    ["toko4", B.hargaToko4],
    ["partai", B.hargaPartai],
    ["cabang", B.hargaCabang],
  ] as const) {
    const n = num(cell(values, index));
    if (n > 0) priceLevels[key] = n;
  }
  let other = 0;
  for (const index of OTHER_TOKO) other += num(cell(values, index));
  model.otherStoreQty += other;
  const item: LegacyItem = {
    sku,
    name: text(cell(values, B.nama)) || sku,
    category: text(cell(values, B.kategori)) || "supplies",
    brand: text(cell(values, B.merk)),
    unit,
    barcode: barcodes[0] ?? "",
    extraBarcodes: barcodes.slice(1),
    conversions,
    sellPrice: num(cell(values, B.hargaToko)),
    priceLevels,
    hpp: num(cell(values, B.hpp)),
    quantity: num(cell(values, B.toko)) + num(cell(values, B.gudang)),
    lowStock: num(cell(values, B.stokmin)),
    archived: false,
    description: "",
  };
  model.items.set(sku, item);
}

function conversionsOf(base: string, values: Array<string | null>) {
  const out: LegacyItem["conversions"] = [];
  const pairs: Array<[number, number]> = [
    [B.satuan2, B.isi2],
    [B.satuan3, B.isi3],
    [B.satuan4, B.isi4],
  ];
  const seen = new Set<string>([base.toLowerCase()]);
  for (const [unitAt, factorAt] of pairs) {
    const unit = text(cell(values, unitAt));
    const factor = num(cell(values, factorAt));
    if (!unit || seen.has(unit.toLowerCase()) || !(factor > 1)) continue;
    seen.add(unit.toLowerCase());
    out.push({ unit, factorToBase: factor });
  }
  return out;
}

function mapSideBarcode(model: LegacyModel, values: Array<string | null>): void {
  const sku = text(cell(values, 0)).toUpperCase();
  const code = text(cell(values, 1));
  if (!sku || !code) return;
  const list = model.sideBarcodes.get(sku) ?? [];
  pushBarcode(list, code);
  model.sideBarcodes.set(sku, list);
}

function mapSupplier(model: LegacyModel, values: Array<string | null>): void {
  const code = text(cell(values, 0));
  const name = text(cell(values, 1));
  if (!code && !name) return;
  model.vendors.set((code || name).toUpperCase(), {
    code: code || name,
    name: name || code,
    phone: text(cell(values, 6)),
    email: text(cell(values, 8)),
    city: text(cell(values, 12)),
    address: text(cell(values, 2)),
    taxId: "",
    contact: text(cell(values, 14)),
  });
}

function mapPelanggan(model: LegacyModel, values: Array<string | null>): void {
  // Indeks 5 adalah password akun lama — tidak dibaca.
  const code = text(cell(values, 0));
  const name = text(cell(values, 1));
  if (!code && !name) return;
  model.customers.set((code || name).toUpperCase(), {
    code: code || name,
    name: name || code,
    phone: text(cell(values, 11)),
    email: text(cell(values, 9)),
    city: text(cell(values, 15)),
    address: text(cell(values, 2)),
    taxId: "",
    contact: "",
  });
}

function mapMember(model: LegacyModel, values: Array<string | null>): void {
  const name = text(cell(values, 0));
  const phone = text(cell(values, 7));
  const card = text(cell(values, 9)) || text(cell(values, 8));
  if (!name && !phone && !card) return;
  const code = card || phone || name;
  model.members.set(code.toUpperCase(), {
    code,
    name: name || code,
    phone,
    email: text(cell(values, 16)),
    points: num(cell(values, 12)),
  });
}

function mapKasir(model: LegacyModel, values: Array<string | null>): void {
  const code = text(cell(values, 0));
  const name = text(cell(values, 1));
  if (code && name) model.cashiers.set(code, name);
}

async function mapSale(model: LegacyModel, values: Array<string | null>, sink: DocSink): Promise<void> {
  const docNo = text(cell(values, 0));
  if (!docNo) {
    model.issue("penjualan", "Nota tanpa nomor dilewati.");
    return;
  }
  const cashierRaw = text(cell(values, 31)) || text(cell(values, 17));
  const doc: LegacyDoc = {
    docNo,
    date: normDate(cell(values, 1)),
    partyCode: text(cell(values, 2)),
    partyName: text(cell(values, 3)),
    cashierName: cashierRaw,
    total: num(cell(values, 14)),
    discount: num(cell(values, 10)) || num(cell(values, 9)),
    tax: num(cell(values, 12)) || num(cell(values, 11)),
    paid: num(cell(values, 15)),
  };
  model.touchDate("sale", doc.date, doc.total);
  await sink.sale?.(doc);
}

async function mapSaleLine(values: Array<string | null>, sink: DocSink): Promise<void> {
  const docNo = text(cell(values, 1));
  const sku = text(cell(values, 2)).toUpperCase();
  if (!docNo || !sku) return;
  const qty = num(cell(values, 6));
  const unitPrice = num(cell(values, 7));
  const hpp = num(cell(values, 15));
  const line: LegacyLine = {
    docNo,
    sku,
    name: text(cell(values, 4)) || sku,
    qty,
    unit: text(cell(values, 5)) || "pcs",
    unitPrice,
    lineTotal: num(cell(values, 9)) || unitPrice * qty,
    unitCost: hpp > 0 ? hpp : null,
  };
  await sink.saleLine?.(line);
}

async function mapPurchase(model: LegacyModel, values: Array<string | null>, sink: DocSink): Promise<void> {
  const docNo = text(cell(values, 0));
  if (!docNo) {
    model.issue("pembelian", "Faktur beli tanpa nomor dilewati.");
    return;
  }
  const code = text(cell(values, 2));
  const doc: LegacyDoc = {
    docNo,
    date: normDate(cell(values, 1)),
    partyCode: code,
    partyName: code,
    cashierName: "",
    total: num(cell(values, 7)),
    discount: num(cell(values, 5)),
    tax: num(cell(values, 6)),
    paid: 0,
  };
  model.touchDate("purchase", doc.date, doc.total);
  await sink.purchase?.(doc);
}

async function mapPurchaseLine(values: Array<string | null>, sink: DocSink): Promise<void> {
  const docNo = text(cell(values, 0));
  const sku = text(cell(values, 1)).toUpperCase();
  if (!docNo || !sku) return;
  const qty = num(cell(values, 4));
  const unitPrice = num(cell(values, 5));
  const line: LegacyLine = {
    docNo,
    sku,
    name: text(cell(values, 2)) || sku,
    qty,
    unit: text(cell(values, 3)) || "pcs",
    unitPrice,
    lineTotal: num(cell(values, 9)) || unitPrice * qty,
    unitCost: unitPrice > 0 ? unitPrice : null,
  };
  await sink.purchaseLine?.(line);
}
