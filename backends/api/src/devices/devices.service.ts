import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { DATA_STORE, type DataStore, type EntityRow } from "../database";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export type DeviceRole = "master" | "slave";

/**
 * Metadata perangkat (peran + kode register) disimpan sebagai entity
 * cadangan `_device_meta` — tidak perlu migrasi tabel `devices` dan tidak
 * bisa diakses lewat REST generik (koleksi berawalan "_" diblok).
 */
export const DEVICE_META = "_device_meta";

const PAIR_WINDOW_MS = 60_000;
const PAIR_MAX_ATTEMPTS = 8;
/** Backoff bertingkat per alamat IP (B17/B28): 1m → 2m → 5m. */
const PAIR_BACKOFF_STEPS_MS = [60_000, 120_000, 300_000];
/** Batas perangkat aktif — override via MAX_PAIRED_DEVICES. */
const DEFAULT_MAX_DEVICES = 8;
/** Kode pairing slave: sekali pakai, kedaluwarsa 10 menit (B17). */
const PAIRING_CODE_TTL_MS = 10 * 60_000;
const MAX_ACTIVE_PAIRING_CODES = 5;

type PairThrottle = { fails: number[]; lockUntil: number; level: number };

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

@Injectable()
export class DevicesService {
  private readonly throttles = new Map<string, PairThrottle>();
  private readonly pairingCodes = new Map<string, { expiresAt: number; createdBy: string }>();

  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  /** Token wajib hanya bila REQUIRE_DEVICE_TOKEN=true (mode LAN master). */
  get tokenRequired(): boolean {
    return process.env.REQUIRE_DEVICE_TOKEN === "true";
  }

  private masterCode(): string {
    return (process.env.PAIRING_CODE ?? "").trim();
  }

  private maxDevices(): number {
    const n = Number(process.env.MAX_PAIRED_DEVICES ?? DEFAULT_MAX_DEVICES);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_DEVICES;
  }

  private throttleFor(address: string): PairThrottle {
    const key = address || "unknown";
    let state = this.throttles.get(key);
    if (!state) {
      state = { fails: [], lockUntil: 0, level: 0 };
      this.throttles.set(key, state);
    }
    return state;
  }

  private assertPairNotThrottled(address: string): void {
    const now = Date.now();
    const state = this.throttleFor(address);
    if (now < state.lockUntil) {
      const waitSec = Math.ceil((state.lockUntil - now) / 1000);
      throw new HttpException(
        `Terlalu banyak percobaan pairing dari perangkat ini — coba lagi dalam ${waitSec} detik`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    state.fails = state.fails.filter((at) => now - at < PAIR_WINDOW_MS);
  }

  private recordPairFailure(address: string): void {
    const now = Date.now();
    const state = this.throttleFor(address);
    state.fails.push(now);
    if (state.fails.length >= PAIR_MAX_ATTEMPTS) {
      const backoff =
        PAIR_BACKOFF_STEPS_MS[Math.min(state.level, PAIR_BACKOFF_STEPS_MS.length - 1)] ??
        PAIR_WINDOW_MS;
      state.lockUntil = now + backoff;
      state.level = Math.min(state.level + 1, PAIR_BACKOFF_STEPS_MS.length - 1);
      state.fails = [];
    }
  }

  private prunePairingCodes(now = Date.now()): void {
    for (const [code, entry] of this.pairingCodes) {
      if (entry.expiresAt <= now) this.pairingCodes.delete(code);
    }
  }

  /** Master membuat kode pairing slave sekali pakai (8 digit, 10 menit). */
  createPairingCode(createdBy: string): { code: string; expiresAt: string } {
    this.prunePairingCodes();
    if (this.pairingCodes.size >= MAX_ACTIVE_PAIRING_CODES) {
      // Buang kode tertua agar master selalu bisa membuat kode baru.
      const oldest = [...this.pairingCodes.entries()].sort(
        (a, b) => a[1].expiresAt - b[1].expiresAt,
      )[0];
      if (oldest) this.pairingCodes.delete(oldest[0]);
    }
    let code = "";
    do {
      code = String(randomInt(0, 100_000_000)).padStart(8, "0");
    } while (this.pairingCodes.has(code) || code === this.masterCode());
    const expiresAt = Date.now() + PAIRING_CODE_TTL_MS;
    this.pairingCodes.set(code, { expiresAt, createdBy });
    return { code, expiresAt: new Date(expiresAt).toISOString() };
  }

  private consumePairingCode(code: string): boolean {
    this.prunePairingCodes();
    if (!this.pairingCodes.has(code)) return false;
    this.pairingCodes.delete(code);
    return true;
  }

  private async allocateRegisterCode(role: DeviceRole, hint?: string): Promise<string> {
    const metas = await this.db.all(DEVICE_META);
    const wanted = String(hint ?? "").trim().toUpperCase();
    if (/^[A-Z0-9-]{2,8}$/.test(wanted)) {
      // Pairing ulang (mis. token dicabut): ambil kembali register lama bila
      // pemiliknya sudah dicabut / belum pernah tercatat, agar antrean
      // penjualan offline dengan kode itu tetap diterima (B18/B26).
      const owners = metas.filter((m) => m.registerCode === wanted);
      const devices = await this.db.listDevices();
      const activeIds = new Set(devices.filter((d) => !d.revoked_at).map((d) => d.id));
      if (owners.every((m) => !activeIds.has(String(m.id)))) {
        for (const m of owners) await this.setMeta(String(m.id), { registerCode: null });
        return wanted;
      }
    }
    const used = new Set(metas.map((m) => String(m.registerCode ?? "")).filter(Boolean));
    if (role === "master" && !used.has("K1")) return "K1";
    for (let n = 2; n < 1000; n += 1) {
      const code = `K${n}`;
      if (!used.has(code)) return code;
    }
    return `K${randomBytes(2).toString("hex").toUpperCase()}`;
  }

  async getMeta(deviceId: string): Promise<EntityRow | null> {
    return this.db.get(DEVICE_META, deviceId);
  }

  async setMeta(deviceId: string, patch: EntityRow): Promise<EntityRow> {
    const existing = (await this.db.get(DEVICE_META, deviceId)) ?? {};
    const now = new Date().toISOString();
    const next: EntityRow = {
      createdAt: now,
      version: 0,
      deletedAt: null,
      originDeviceId: "server",
      ...existing,
      ...patch,
      id: deviceId,
      updatedAt: now,
    };
    next.version = Number(existing.version ?? 0) + 1;
    await this.db.put(DEVICE_META, next);
    return next;
  }

  /**
   * Pairing:
   * - Kode master statis (PAIRING_CODE, hanya terbaca di PC master) → peran master,
   *   dan hanya diterima dari loopback (sidecar di PC yang sama).
   * - Slave memakai kode sekali pakai dari `POST /devices/pairing-codes`.
   * Master menetapkan kode register perangkat (B26).
   */
  async pair(
    code: string,
    name: string,
    remoteAddress: string,
    loopback: boolean,
    registerHint?: string,
  ): Promise<{ deviceId: string; token: string; role: DeviceRole; registerCode: string }> {
    this.assertPairNotThrottled(remoteAddress);
    const expected = this.masterCode();
    const supplied = code.trim();
    if (this.tokenRequired && !expected) {
      throw new UnauthorizedException(
        "PAIRING_CODE belum dikonfigurasi di master — set KIT_PAIRING_CODE / pairing-code.txt",
      );
    }
    let role: DeviceRole;
    if (expected && supplied && safeEqual(supplied, expected)) {
      if (!loopback) {
        this.recordPairFailure(remoteAddress);
        throw new UnauthorizedException(
          "Kode master hanya untuk PC master. Minta kode pairing sekali pakai di master (Pengaturan → Peran LAN).",
        );
      }
      role = "master";
    } else if (supplied && this.consumePairingCode(supplied)) {
      role = "slave";
    } else if (!this.tokenRequired && !expected) {
      // Mode dev longgar (tanpa token): pairing terbuka.
      role = loopback ? "master" : "slave";
    } else {
      this.recordPairFailure(remoteAddress);
      throw new UnauthorizedException("Kode pairing salah atau sudah kedaluwarsa");
    }
    const devices = await this.db.listDevices();
    const active = devices.filter((d) => !d.revoked_at);
    if (role === "slave" && active.length >= this.maxDevices()) {
      throw new HttpException(
        `Batas perangkat tercapai (maks ${this.maxDevices()}). Cabut perangkat lama di master.`,
        HttpStatus.FORBIDDEN,
      );
    }
    const deviceId = randomUUID();
    const token = randomBytes(32).toString("hex");
    const deviceName = (name || "Perangkat").slice(0, 60);
    await this.db.addDevice(deviceId, deviceName, hashToken(token));
    const registerCode = await this.allocateRegisterCode(role, registerHint);
    await this.setMeta(deviceId, { role, registerCode, name: deviceName });
    const state = this.throttleFor(remoteAddress);
    state.level = 0;
    state.fails = [];
    return { deviceId, token, role, registerCode };
  }

  async authenticate(
    token: string | undefined,
  ): Promise<{ id: string; name: string; role: DeviceRole; registerCode: string | null } | null> {
    if (!this.tokenRequired) {
      return { id: "anonymous", name: "anonymous", role: "master", registerCode: null };
    }
    if (!token) return null;
    const device = await this.db.findDeviceByTokenHash(hashToken(token));
    if (!device) return null;
    const meta = await this.getMeta(device.id);
    return {
      id: device.id,
      name: device.name,
      // Perangkat lama tanpa metadata diperlakukan sebagai slave (fail-closed).
      role: meta?.role === "master" ? "master" : "slave",
      registerCode: typeof meta?.registerCode === "string" ? meta.registerCode : null,
    };
  }

  async list() {
    const devices = await this.db.listDevices();
    const metas = await this.db.all(DEVICE_META);
    const byId = new Map(metas.map((m) => [String(m.id), m]));
    return devices.map((d) => ({
      ...d,
      role: byId.get(d.id)?.role === "master" ? "master" : "slave",
      registerCode: (byId.get(d.id)?.registerCode as string | undefined) ?? null,
    }));
  }

  /** Cabut perangkat (hanya dipanggil dari master). Token master tidak bisa dicabut lewat API (B12). */
  async revoke(id: string, requesterId: string): Promise<boolean> {
    const meta = await this.getMeta(id);
    if (meta?.role === "master") {
      throw new ForbiddenException("Token master tidak bisa dicabut lewat API");
    }
    if (id === requesterId) {
      throw new ForbiddenException("Perangkat tidak bisa mencabut dirinya sendiri");
    }
    return this.db.revokeDevice(id);
  }
}
