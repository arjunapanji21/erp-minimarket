import { createHash } from "node:crypto";
import type { KantorOption, LegacyIssue, LegacyItem, LegacyMember, LegacyParty } from "./types";

const ISSUE_CAP = 200;

export class LegacyModel {
  items = new Map<string, LegacyItem>();
  vendors = new Map<string, LegacyParty>();
  customers = new Map<string, LegacyParty>();
  members = new Map<string, LegacyMember>();
  /** kode kasir → nama. Bukan akun login. */
  cashiers = new Map<string, string>();
  kantor = new Map<string, string>();
  /** sku → kantor → {qty, hpp} */
  stock = new Map<string, Map<string, { qty: number; hpp: number }>>();
  jenis = new Map<string, string>();
  merek = new Map<string, string>();
  sideBarcodes = new Map<string, string[]>();
  salesDocs = 0;
  salesTotal = 0;
  salesFrom: string | null = null;
  salesTo: string | null = null;
  purchaseDocs = 0;
  purchaseTotal = 0;
  purchaseFrom: string | null = null;
  purchaseTo: string | null = null;
  otherStoreQty = 0;
  issues: LegacyIssue[] = [];
  issueCount = 0;

  issue(scope: string, message: string): void {
    this.issueCount += 1;
    if (this.issues.length < ISSUE_CAP) this.issues.push({ scope, message: message.slice(0, 240) });
  }

  touchDate(kind: "sale" | "purchase", date: string, total: number): void {
    if (kind === "sale") {
      this.salesDocs += 1;
      this.salesTotal += total;
      if (!this.salesFrom || date < this.salesFrom) this.salesFrom = date;
      if (!this.salesTo || date > this.salesTo) this.salesTo = date;
    } else {
      this.purchaseDocs += 1;
      this.purchaseTotal += total;
      if (!this.purchaseFrom || date < this.purchaseFrom) this.purchaseFrom = date;
      if (!this.purchaseTo || date > this.purchaseTo) this.purchaseTo = date;
    }
  }

  addStock(sku: string, kantor: string, qty: number, hpp: number): void {
    const key = sku.toUpperCase();
    let per = this.stock.get(key);
    if (!per) {
      per = new Map();
      this.stock.set(key, per);
    }
    const prev = per.get(kantor) ?? { qty: 0, hpp: 0 };
    prev.qty += qty;
    if (hpp > 0) prev.hpp = hpp;
    per.set(kantor, prev);
  }

  kantorOptions(): KantorOption[] {
    const codes = new Set<string>(this.kantor.keys());
    for (const per of this.stock.values()) for (const code of per.keys()) codes.add(code);
    const out: KantorOption[] = [];
    for (const code of codes) {
      let stockQty = 0;
      let skuCount = 0;
      for (const per of this.stock.values()) {
        const row = per.get(code);
        if (!row) continue;
        skuCount += 1;
        stockQty += row.qty;
      }
      out.push({
        code,
        name: this.kantor.get(code) || code,
        stockQty,
        skuCount,
      });
    }
    return out.sort((a, b) => a.code.localeCompare(b.code));
  }

  /** iPOS: qty = jumlah stok kantor terpilih. `null` = semua. */
  applyKantorStock(selected: string[] | null): void {
    const all = !selected || selected.length === 0 || selected.includes("*");
    const allow = all ? null : new Set(selected);
    for (const item of this.items.values()) {
      const per = this.stock.get(item.sku.toUpperCase());
      let qty = 0;
      let hpp = item.hpp;
      if (per) {
        for (const [code, row] of per) {
          if (allow && !allow.has(code)) continue;
          qty += row.qty;
          if (!(hpp > 0) && row.hpp > 0) hpp = row.hpp;
        }
      }
      item.quantity = Math.round(qty * 1000) / 1000;
      item.hpp = hpp;
    }
  }

  applyLookups(): void {
    for (const item of this.items.values()) {
      const jenis = this.jenis.get(item.category);
      if (jenis) item.category = jenis;
      const merek = this.merek.get(item.brand);
      if (merek) item.brand = merek;
      const extra = this.sideBarcodes.get(item.sku.toUpperCase()) ?? [];
      for (const code of extra) {
        if (!item.barcode) item.barcode = code;
        else if (item.barcode.toUpperCase() !== code.toUpperCase() && !item.extraBarcodes.some((b) => b.toUpperCase() === code.toUpperCase())) {
          item.extraBarcodes.push(code);
        }
      }
    }
  }
}

export function docKey(source: string, kind: string, docNo: string): string {
  return createHash("sha1").update(`${source}|${kind}|${docNo}`).digest("hex").slice(0, 20);
}
