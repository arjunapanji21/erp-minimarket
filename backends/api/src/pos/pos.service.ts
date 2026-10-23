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

const PRIVILEGED = ["superadmin", "admin", "manager", "owner"];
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

@Injectable()
export class PosService {
  private readonly attempts = new Map<string, { count: number; lockedUntil: number }>();

  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  async registerUser(input: { username: string; name: string; role: string; pin: string }): Promise<{ username: string; name: string; role: string }> {
    if (!input.username?.trim() || !/^\d{4,6}$/.test(input.pin ?? "")) {
      throw new BadRequestException("username wajib dan PIN harus 4–6 digit");
    }
    const salt = randomBytes(16).toString("hex");
    const user: EntityRow = {
      ...baseFields(),
      id: input.username.trim().toLowerCase(),
      username: input.username.trim().toLowerCase(),
      name: input.name?.trim() || input.username,
      role: input.role?.trim().toLowerCase() || "cashier",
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

  async closeShift(id: string, input: { countedCash?: number; expectedCash?: number; variance?: number; approvalId?: string }): Promise<EntityRow> {
    const shift = await this.db.get(SHIFTS, id);
    if (!shift) throw new NotFoundException("Shift tidak ditemukan");
    if (shift.status !== "open") throw new ConflictException("Shift sudah tertutup");
    if (input.approvalId) {
      await this.consumeApproval(input.approvalId, "close-shift", id);
    }
    const closed: EntityRow = {
      ...shift,
      status: "closed",
      closedAt: new Date().toISOString(),
      countedCash: input.countedCash ?? null,
      expectedCash: input.expectedCash ?? null,
      variance: input.variance ?? null,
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

  async submitSale(sale: EntityRow & { approvalId?: string }): Promise<EntityRow> {
    if (!sale.registerCode || !sale.saleNo) {
      throw new BadRequestException("registerCode dan saleNo wajib");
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
    const stored: EntityRow = {
      ...baseFields(typeof sale.originDeviceId === "string" ? sale.originDeviceId : "pos-slave"),
      ...sale,
      id: (sale.id as string) || randomUUID(),
      serverReceivedAt: new Date().toISOString(),
      status: (sale.status as string) || "completed",
    };
    delete (stored as Record<string, unknown>).approvalId;
    await this.db.put(SALES, stored);
    return stored;
  }

  async updateSaleStatus(id: string, status: string): Promise<EntityRow> {
    if (!["completed", "refunded", "voided"].includes(status)) {
      throw new BadRequestException("Status penjualan tidak dikenal");
    }
    const sale = await this.db.get(SALES, id);
    if (!sale) throw new NotFoundException("Penjualan tidak ditemukan di master");
    const updated: EntityRow = {
      ...sale,
      status,
      statusUpdatedAt: new Date().toISOString(),
      version: Number(sale.version ?? 1) + 1,
      updatedAt: new Date().toISOString(),
    };
    await this.db.put(SALES, updated);
    return updated;
  }

  async listSales(filter: { registerCode?: string }): Promise<EntityRow[]> {
    const sales = await this.db.all(SALES);
    return sales.filter((s) => !filter.registerCode || s.registerCode === filter.registerCode);
  }
}
