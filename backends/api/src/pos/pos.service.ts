import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { DATA_STORE, type DataStore, type EntityRow } from "../database";

/**
 * POS master service: penegakan server-side untuk topologi LAN master–slave.
 * - PIN user disimpan sebagai hash scrypt + salt (tidak pernah plaintext).
 * - Approval supervisor: sekali pakai, terikat aksi+target, kedaluwarsa 60 dtk.
 * - Shift: maksimal satu shift terbuka per registerCode.
 * - Penjualan: unik pada (registerCode, saleNo) — nomor struk TRX-<register>-…
 *   dari slave tidak pernah bentrok di master.
 */

const USERS = "pos_users";
const SHIFTS = "pos_shifts";
const SALES = "pos_sales";
const APPROVALS = "pos_approvals";
/** Koleksi Item Master yang di-dual-write dari web (`starter.inventory`). */
const INVENTORY = "inventory";

const PRIVILEGED = ["superadmin", "admin", "manager", "owner"];
/** Role yang boleh dibuat lewat POST /pos/users (larang elevasi superadmin dari slave). */
const REGISTERABLE_ROLES = new Set(["cashier", "supervisor", "manager"]);
const APPROVAL_TTL_MS = 60_000;
const MAX_PIN_ATTEMPTS = 5;
const PIN_LOCK_MS = 60_000;

function hashPin(pin: string, salt: string): string {
  return scryptSync(pin, salt, 32).toString("hex");
}

function baseFields(originDeviceId = "pos-master"): EntityRow {
  const now = new Date().toISOString();
  return {
    id: randomUUID(),
    createdAt: now,
    updatedAt: now,
    version: 1,
    deletedAt: null,
    originDeviceId,
  };
}

type SaleLine = {
  productId?: string;
  sku?: string;
  name?: string;
  quantity?: number;
  unit?: string;
  baseQuantity?: number;
};

function factorToBase(item: EntityRow, unit: string): number {
  const baseUnit = String(item.unit ?? "").trim().toLowerCase();
  const needle = unit.trim().toLowerCase();
  if (!needle || needle === baseUnit) return 1;
  const conversions = Array.isArray(item.conversions) ? item.conversions : [];
  for (const raw of conversions) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as { unit?: string; factorToBase?: number };
    if (String(row.unit ?? "").trim().toLowerCase() !== needle) continue;
    const factor = Number(row.factorToBase);
    if (Number.isFinite(factor) && factor > 0) return factor;
  }
  return 1;
}

function lineBaseQty(item: EntityRow, line: SaleLine): number {
  if (typeof line.baseQuantity === "number" && line.baseQuantity > 0) {
    return line.baseQuantity;
  }
  const qty = Number(line.quantity ?? 0);
  if (!(qty > 0)) return 0;
  const unit = String(line.unit ?? item.unit ?? "").trim() || String(item.unit ?? "");
  return qty * factorToBase(item, unit);
}

@Injectable()
export class PosService {
  private readonly attempts = new Map<string, { count: number; lockedUntil: number }>();

  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  async registerUser(input: { username: string; name: string; role: string; pin: string }): Promise<{ username: string; name: string; role: string }> {
    if (!input.username?.trim() || !/^\d{4,6}$/.test(input.pin ?? "")) {
      throw new BadRequestException("username wajib dan PIN harus 4–6 digit");
    }
    const role = (input.role?.trim().toLowerCase() || "cashier");
    if (!REGISTERABLE_ROLES.has(role)) {
      throw new BadRequestException(
        `Role "${role}" tidak diizinkan lewat API — gunakan cashier, supervisor, atau manager`,
      );
    }
    const salt = randomBytes(16).toString("hex");
    const user: EntityRow = {
      ...baseFields(),
      id: input.username.trim().toLowerCase(),
      username: input.username.trim().toLowerCase(),
      name: input.name?.trim() || input.username,
      role,
      pinSalt: salt,
      pinHash: hashPin(input.pin, salt),
    };
    await this.db.put(USERS, user);
    return { username: user.username as string, name: user.name as string, role: user.role as string };
  }

  async verifyPin(username: string, pin: string): Promise<boolean> {
    const key = username?.trim().toLowerCase() ?? "";
    const state = this.attempts.get(key);
    if (state && state.lockedUntil > Date.now()) {
      throw new UnauthorizedException("PIN terkunci sementara akibat terlalu banyak percobaan");
    }
    const user = await this.db.get(USERS, key);
    if (!user || !/^\d{4,6}$/.test(pin ?? "")) return false;
    const candidate = Buffer.from(hashPin(pin, user.pinSalt as string), "hex");
    const stored = Buffer.from(user.pinHash as string, "hex");
    const ok = candidate.length === stored.length && timingSafeEqual(candidate, stored);
    if (!ok) {
      const count = (state?.count ?? 0) + 1;
      this.attempts.set(key, {
        count,
        lockedUntil: count >= MAX_PIN_ATTEMPTS ? Date.now() + PIN_LOCK_MS : 0,
      });
      return false;
    }
    this.attempts.delete(key);
    return true;
  }

  async verifyApproval(input: {
    action: string;
    targetId: string;
    approverUsername: string;
    pin: string;
    requestedByUsername: string;
    reason?: string;
  }): Promise<{ approvalId: string; approverUsername: string; expiresAt: string }> {
    const approver = await this.db.get(USERS, input.approverUsername?.trim().toLowerCase() ?? "");
    if (!approver) throw new NotFoundException("Penyetuju tidak terdaftar di master");
    const role = String(approver.role ?? "");
    if (!PRIVILEGED.includes(role) && !role.includes("supervisor")) {
      throw new UnauthorizedException("Pengguna ini tidak berhak menyetujui aksi POS");
    }
    const ok = await this.verifyPin(input.approverUsername, input.pin);
    if (!ok) throw new UnauthorizedException("PIN penyetuju tidak valid");
    const approval: EntityRow = {
      ...baseFields(),
      action: input.action,
      targetId: input.targetId,
      approverUsername: approver.username,
      requestedByUsername: input.requestedByUsername,
      reason: input.reason ?? "",
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS).toISOString(),
      consumedAt: null,
    };
    await this.db.put(APPROVALS, approval);
    return {
      approvalId: approval.id as string,
      approverUsername: approver.username as string,
      expiresAt: approval.expiresAt as string,
    };
  }

  /** Konsumsi approval tepat sekali; gagal bila kedaluwarsa/sudah dipakai/tidak cocok. */
  async consumeApproval(approvalId: string, action: string, targetId: string): Promise<EntityRow> {
    const approval = await this.db.get(APPROVALS, approvalId);
    if (!approval) throw new NotFoundException("Approval tidak ditemukan di master");
    if (approval.consumedAt) throw new ConflictException("Approval sudah pernah digunakan");
    if (String(approval.expiresAt) < new Date().toISOString()) {
      throw new UnauthorizedException("Approval sudah kedaluwarsa");
    }
    if (approval.action !== action || approval.targetId !== targetId) {
      throw new BadRequestException("Approval tidak cocok dengan aksi/target ini");
    }
    const consumed = { ...approval, consumedAt: new Date().toISOString(), version: Number(approval.version ?? 1) + 1, updatedAt: new Date().toISOString() };
    await this.db.put(APPROVALS, consumed);
    return consumed;
  }

  async openShift(input: {
    id?: string;
    registerCode: string;
    cashierUsername: string;
    cashierName: string;
    openingCash: number;
  }): Promise<EntityRow> {
    if (!input.registerCode?.trim()) throw new BadRequestException("registerCode wajib");
    const shifts = await this.db.all(SHIFTS);
    const active = shifts.find(
      (s) => s.registerCode === input.registerCode && s.status === "open" && !s.deletedAt,
    );
    if (active) {
      throw new ConflictException(`Register ${input.registerCode} masih mempunyai shift terbuka (${String(active.id)})`);
    }
    const shift: EntityRow = {
      ...baseFields(),
      ...(input.id ? { id: input.id } : {}),
      registerCode: input.registerCode,
      cashierUsername: input.cashierUsername,
      cashierName: input.cashierName,
      openingCash: Number(input.openingCash) || 0,
      status: "open",
      openedAt: new Date().toISOString(),
    };
    await this.db.put(SHIFTS, shift);
    return shift;
  }

  async closeShift(
    id: string,
    input: {
      countedCash?: number;
      expectedCash?: number;
      variance?: number;
      approvalId?: string;
      closedByUsername?: string;
      forceClose?: boolean;
      forceClosePin?: string;
    },
  ): Promise<EntityRow> {
    const shift = await this.db.get(SHIFTS, id);
    if (!shift) throw new NotFoundException("Shift tidak ditemukan");
    if (shift.status !== "open") throw new ConflictException("Shift sudah tertutup");
    const owner = String(shift.cashierUsername ?? "")
      .trim()
      .toLowerCase();
    const closer = String(input.closedByUsername ?? "")
      .trim()
      .toLowerCase();
    // Fail-closed: closer must be the shift owner unless explicit forceClose (supervisor takeover).
    if (closer && owner && closer !== owner && !input.forceClose) {
      throw new ConflictException(
        `Shift milik ${String(shift.cashierUsername)} hanya bisa ditutup oleh pemiliknya (atau forceClose supervisor)`,
      );
    }
    if (input.forceClose && closer && owner && closer !== owner) {
      if (input.approvalId) {
        await this.consumeApproval(input.approvalId, "close-shift", id);
      } else if (input.forceClosePin) {
        const actor = await this.db.get(USERS, closer);
        if (!actor) throw new UnauthorizedException("Akun force-close tidak terdaftar di master");
        const role = String(actor.role ?? "");
        if (!PRIVILEGED.includes(role) && !role.includes("supervisor")) {
          throw new UnauthorizedException("Hanya supervisor yang dapat force-close shift");
        }
        const ok = await this.verifyPin(closer, input.forceClosePin);
        if (!ok) throw new UnauthorizedException("PIN force-close tidak valid");
      } else {
        throw new BadRequestException(
          "forceClose shift kasir lain memerlukan approvalId atau forceClosePin supervisor",
        );
      }
    } else if (input.approvalId) {
      await this.consumeApproval(input.approvalId, "close-shift", id);
    }
    const closed: EntityRow = {
      ...shift,
      status: "closed",
      closedAt: new Date().toISOString(),
      countedCash: input.countedCash ?? null,
      expectedCash: input.expectedCash ?? null,
      variance: input.variance ?? null,
      closedByUsername: closer || null,
      forceClose: Boolean(input.forceClose),
      version: Number(shift.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    await this.db.put(SHIFTS, closed);
    return closed;
  }

  async listShifts(filter: { status?: string; registerCode?: string }): Promise<EntityRow[]> {
    const shifts = await this.db.all(SHIFTS);
    return shifts.filter(
      (s) =>
        (!filter.status || s.status === filter.status) &&
        (!filter.registerCode || s.registerCode === filter.registerCode),
    );
  }

  private async findInventoryItem(line: SaleLine): Promise<EntityRow | null> {
    const items = await this.db.all(INVENTORY);
    const live = items.filter((row) => !row.deletedAt);
    const productId = typeof line.productId === "string" ? line.productId.trim() : "";
    if (productId) {
      const byId = live.find((row) => row.id === productId);
      if (byId) return byId;
    }
    const sku = typeof line.sku === "string" ? line.sku.trim().toUpperCase() : "";
    if (sku) {
      const bySku = live.find(
        (row) => String(row.sku ?? "").trim().toUpperCase() === sku,
      );
      if (bySku) return bySku;
    }
    const name = typeof line.name === "string" ? line.name.trim().toLowerCase() : "";
    if (name) {
      return (
        live.find((row) => String(row.name ?? "").trim().toLowerCase() === name) ?? null
      );
    }
    return null;
  }

  /**
   * SoT stok di master: potong/kembalikan qty Item Master saat penjualan
   * tersimpan / di-void-refund. Arah -1 = jual, +1 = kembalikan.
   */
  private async adjustInventoryForSale(
    sale: EntityRow,
    direction: 1 | -1,
  ): Promise<number> {
    const lines = Array.isArray(sale.lines) ? (sale.lines as SaleLine[]) : [];
    let matched = 0;
    for (const line of lines) {
      const item = await this.findInventoryItem(line);
      if (!item) continue;
      const delta = lineBaseQty(item, line);
      if (!(delta > 0)) continue;
      const current = Number(item.quantity ?? 0);
      // Izinkan qty negatif (jual dulu, GR belakangan: −2 + 20 = 18).
      const nextQty = current + direction * delta;
      const updated: EntityRow = {
        ...item,
        quantity: nextQty,
        status:
          nextQty <= 0
            ? "out_of_stock"
            : nextQty <= Number(item.lowStockThreshold ?? 0)
              ? "low_stock"
              : "in_stock",
        version: Number(item.version ?? 1) + 1,
        updatedAt: new Date().toISOString(),
      };
      await this.db.put(INVENTORY, updated);
      matched += 1;
    }
    return matched;
  }

  /** Hitung ulang subtotal/total dari baris — jangan percaya angka klien. */
  private recomputeSaleTotals(sale: EntityRow): {
    subtotal: number;
    discount: number;
    tax: number;
    total: number;
    itemCount: number;
  } {
    const lines = Array.isArray(sale.lines) ? (sale.lines as Array<Record<string, unknown>>) : [];
    let subtotal = 0;
    let itemCount = 0;
    for (const line of lines) {
      const qty = Number(line.quantity ?? 0);
      const price = Number(line.unitPrice ?? line.price ?? 0);
      const lineTotal = Number(line.lineTotal);
      const row =
        Number.isFinite(lineTotal) && lineTotal >= 0
          ? lineTotal
          : (Number.isFinite(qty) ? qty : 0) * (Number.isFinite(price) ? price : 0);
      if (Number.isFinite(row) && row >= 0) subtotal += row;
      if (Number.isFinite(qty) && qty > 0) itemCount += qty;
    }
    const discount = Math.max(0, Number(sale.discount ?? 0) || 0);
    const tax = Math.max(0, Number(sale.tax ?? 0) || 0);
    const total = Math.max(0, subtotal - discount + tax);
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      discount: Math.round(discount * 100) / 100,
      tax: Math.round(tax * 100) / 100,
      total: Math.round(total * 100) / 100,
      itemCount,
    };
  }

  private async assertOpenShiftForSale(sale: EntityRow): Promise<void> {
    const shiftId = typeof sale.shiftId === "string" ? sale.shiftId.trim() : "";
    const registerCode = String(sale.registerCode ?? "").trim();
    if (shiftId) {
      const shift = await this.db.get(SHIFTS, shiftId);
      if (!shift || shift.deletedAt) {
        throw new BadRequestException("Shift penjualan tidak ditemukan di master");
      }
      if (shift.status !== "open") {
        throw new ConflictException("Shift sudah tertutup — penjualan ditolak");
      }
      if (registerCode && String(shift.registerCode ?? "") !== registerCode) {
        throw new BadRequestException("registerCode tidak cocok dengan shift");
      }
      return;
    }
    if (!registerCode) return;
    const shifts = await this.db.all(SHIFTS);
    const open = shifts.find(
      (s) => s.registerCode === registerCode && s.status === "open" && !s.deletedAt,
    );
    if (!open) {
      throw new ConflictException(`Tidak ada shift terbuka untuk register ${registerCode}`);
    }
  }

  async submitSale(sale: EntityRow & { approvalId?: string }): Promise<EntityRow> {
    if (!sale.registerCode || !sale.saleNo) {
      throw new BadRequestException("registerCode dan saleNo wajib");
    }
    const status = (sale.status as string) || "completed";
    if (!["completed", "refunded", "voided"].includes(status)) {
      throw new BadRequestException("Status penjualan tidak dikenal");
    }
    if (status === "completed") {
      await this.assertOpenShiftForSale(sale);
    }
    // Void/refund pada create jarang; bila ada approvalId, konsumsi (aksi UI = refundSale).
    if ((status === "voided" || status === "refunded") && sale.approvalId) {
      await this.consumeApproval(
        String(sale.approvalId),
        "refundSale",
        String(sale.id ?? sale.saleNo),
      );
    }
    const existing = await this.db.all(SALES);
    const duplicate = existing.find(
      (s) => s.registerCode === sale.registerCode && s.saleNo === sale.saleNo,
    );
    if (duplicate) {
      // Idempoten untuk retry sync dengan id yang sama; konflik bila id berbeda.
      if (duplicate.id === sale.id) return duplicate;
      throw new ConflictException(`Nomor struk ${String(sale.saleNo)} sudah tercatat di master`);
    }
    const totals = this.recomputeSaleTotals(sale);
    const stored: EntityRow = {
      ...baseFields(typeof sale.originDeviceId === "string" ? sale.originDeviceId : "pos-slave"),
      ...sale,
      ...totals,
      id: (sale.id as string) || randomUUID(),
      serverReceivedAt: new Date().toISOString(),
      status,
    };
    delete (stored as Record<string, unknown>).approvalId;
    await this.db.put(SALES, stored);
    // Potong stok hanya untuk penjualan selesai (bukan void di payload awal).
    if (stored.status === "completed") {
      await this.adjustInventoryForSale(stored, -1);
    }
    return stored;
  }

  async updateSaleStatus(
    id: string,
    status: string,
    approvalId?: string,
  ): Promise<EntityRow> {
    if (!["completed", "refunded", "voided"].includes(status)) {
      throw new BadRequestException("Status penjualan tidak dikenal");
    }
    const sale = await this.db.get(SALES, id);
    if (!sale) throw new NotFoundException("Penjualan tidak ditemukan di master");
    const prevStatus = String(sale.status ?? "completed");
    if (prevStatus === status) return sale;
    // Slave mengirim approvalId dari /pos/approvals/verify (action refundSale).
    // Master lokal / offline boleh tanpa approvalId (verifikasi PIN di perangkat).
    if ((status === "voided" || status === "refunded") && approvalId) {
      await this.consumeApproval(approvalId, "refundSale", id);
    }
    const updated: EntityRow = {
      ...sale,
      status,
      statusUpdatedAt: new Date().toISOString(),
      version: Number(sale.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    await this.db.put(SALES, updated);
    // Kembalikan stok saat void/refund dari completed; potong lagi bila completed dari void (jarang).
    if (prevStatus === "completed" && (status === "refunded" || status === "voided")) {
      await this.adjustInventoryForSale(sale, 1);
    } else if (
      (prevStatus === "refunded" || prevStatus === "voided") &&
      status === "completed"
    ) {
      await this.assertOpenShiftForSale(sale);
      await this.adjustInventoryForSale(sale, -1);
    }
    return updated;
  }

  async listSales(filter: { registerCode?: string }): Promise<EntityRow[]> {
    const sales = await this.db.all(SALES);
    return sales.filter((s) => !filter.registerCode || s.registerCode === filter.registerCode);
  }
}
