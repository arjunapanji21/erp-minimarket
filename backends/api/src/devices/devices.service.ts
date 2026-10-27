import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { DATA_STORE, type DataStore } from "../database";

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

const PAIR_WINDOW_MS = 60_000;
const PAIR_MAX_ATTEMPTS = 8;
/** Backoff bertingkat setelah throttle (B28): 1m → 2m → 5m. */
const PAIR_BACKOFF_STEPS_MS = [60_000, 120_000, 300_000];
/** Batas perangkat aktif (B17) — override via MAX_PAIRED_DEVICES. */
const DEFAULT_MAX_DEVICES = 8;

@Injectable()
export class DevicesService {
  private pairAttempts: { at: number; ok: boolean }[] = [];
  private lockUntil = 0;
  private lockLevel = 0;

  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  /** Token wajib hanya bila REQUIRE_DEVICE_TOKEN=true (mode LAN master). */
  get tokenRequired(): boolean {
    return process.env.REQUIRE_DEVICE_TOKEN === "true";
  }

  private maxDevices(): number {
    const n = Number(process.env.MAX_PAIRED_DEVICES ?? DEFAULT_MAX_DEVICES);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_DEVICES;
  }

  private prunePairAttempts(now: number): void {
    const windowMs = Math.max(PAIR_WINDOW_MS, this.lockUntil - now + PAIR_WINDOW_MS);
    this.pairAttempts = this.pairAttempts.filter((a) => now - a.at < windowMs);
  }

  private assertPairNotThrottled(): void {
    const now = Date.now();
    if (now < this.lockUntil) {
      const waitSec = Math.ceil((this.lockUntil - now) / 1000);
      throw new HttpException(
        `Terlalu banyak percobaan pairing — coba lagi dalam ${waitSec} detik`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    this.prunePairAttempts(now);
    const recentFails = this.pairAttempts.filter((a) => !a.ok).length;
    if (recentFails >= PAIR_MAX_ATTEMPTS) {
      const backoff =
        PAIR_BACKOFF_STEPS_MS[
          Math.min(this.lockLevel, PAIR_BACKOFF_STEPS_MS.length - 1)
        ] ?? PAIR_WINDOW_MS;
      this.lockUntil = now + backoff;
      this.lockLevel = Math.min(this.lockLevel + 1, PAIR_BACKOFF_STEPS_MS.length - 1);
      this.pairAttempts = [];
      throw new HttpException(
        `Terlalu banyak percobaan pairing — coba lagi dalam ${Math.ceil(backoff / 1000)} detik`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async pair(code: string, name: string): Promise<{ deviceId: string; token: string }> {
    this.assertPairNotThrottled();
    const expected = (process.env.PAIRING_CODE ?? "").trim();
    // Produksi LAN: token wajib ⇒ kode pairing wajib non-kosong (fail-closed).
    if (this.tokenRequired && !expected) {
      throw new UnauthorizedException(
        "PAIRING_CODE belum dikonfigurasi di master — set KIT_PAIRING_CODE / pairing-code.txt",
      );
    }
    if (expected && code.trim() !== expected) {
      this.pairAttempts.push({ at: Date.now(), ok: false });
      throw new UnauthorizedException("Kode pairing salah");
    }
    const devices = await this.db.listDevices();
    const active = devices.filter((d) => !d.revoked_at);
    if (active.length >= this.maxDevices()) {
      this.pairAttempts.push({ at: Date.now(), ok: false });
      throw new HttpException(
        `Batas perangkat tercapai (maks ${this.maxDevices()}). Cabut perangkat lama di master.`,
        HttpStatus.FORBIDDEN,
      );
    }
    // Mode tanpa token (dev longgar): izinkan pair tanpa kode.
    const deviceId = randomUUID();
    const token = randomBytes(32).toString("hex");
    await this.db.addDevice(deviceId, name || "Perangkat", hashToken(token));
    this.pairAttempts.push({ at: Date.now(), ok: true });
    this.lockLevel = 0;
    this.lockUntil = 0;
    return { deviceId, token };
  }

  async authenticate(token: string | undefined): Promise<{ id: string; name: string } | null> {
    if (!this.tokenRequired) return { id: "anonymous", name: "anonymous" };
    if (!token) return null;
    return this.db.findDeviceByTokenHash(hashToken(token));
  }

  async list() {
    return this.db.listDevices();
  }

  /**
   * Cabut perangkat hanya dengan konfirmasi kode pairing master (B12).
   * Mencegah slave saling mencabut lewat token biasa.
   */
  async revoke(id: string, confirmCode?: string): Promise<boolean> {
    const expected = (process.env.PAIRING_CODE ?? "").trim();
    if (expected) {
      if (!confirmCode || confirmCode.trim() !== expected) {
        throw new ForbiddenException(
          "Cabut perangkat memerlukan kode pairing master (confirmCode)",
        );
      }
    }
    return this.db.revokeDevice(id);
  }
}
