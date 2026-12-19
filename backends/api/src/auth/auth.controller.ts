import {
  Body,
  Controller,
  HttpException,
  HttpStatus,
  Inject,
  Post,
  Req,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { pbkdf2, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { DATA_STORE, type DataStore } from "../database";
import { BROWSER_ANON_DEVICE } from "../devices/browser-device";
import { DeviceAuthGuard, requestDevice, requestOrigin, type AuthedRequest } from "../devices/device-auth.guard";
import { DevicesService } from "../devices/devices.service";
import { logEvent } from "../system/logger";
import { UserSessionsService } from "./user-sessions.service";

const pbkdf2Async = promisify(pbkdf2);
const MAX_FAILS = 5;
const LOCK_MS = 60_000;
/** #78: backoff progresif lockout remote per (login, IP): 1 mnt → 5 mnt → 15 mnt. */
const REMOTE_LOCK_STEPS_MS = [60_000, 5 * 60_000, 15 * 60_000];
const MAX_FAIL_KEYS = 20_000;

/**
 * Kunci lockout login (#78): LAN tetap per login (perilaku lama). Remote per
 * (login, IP klien asli) sehingga penyerang di internet tidak bisa mengunci akun
 * owner secara global — baik di LAN maupun dari IP lain.
 */
export function loginLockKey(login: string, origin: { remote: boolean; clientIp: string }): string {
  return origin.remote ? `remote:${login}|${origin.clientIp}` : login;
}

/**
 * Verifikasi kata sandi akun di master (B11): slave tidak lagi menerima
 * salt/hash `auth_accounts`; login slave mengirim kredensial ke master yang
 * mencocokkan PBKDF2-SHA256 (100k, sama dengan klien) lalu mengembalikan profil.
 */
@Controller("auth")
@UseGuards(DeviceAuthGuard)
export class AuthController {
  private readonly fails = new Map<string, { count: number; lockedUntil: number; level?: number }>();

  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly sessions: UserSessionsService,
    private readonly devices: DevicesService,
  ) {}

  /** Akhiri sesi pengguna perangkat ini (logout). */
  @Post("logout")
  async logout(@Req() request: AuthedRequest) {
    const header = request.headers["x-user-session"];
    await this.sessions.revoke(Array.isArray(header) ? header[0] : header);
    return { ok: true };
  }

  private recordFailure(
    key: string,
    state: { count: number; lockedUntil: number; level?: number } | undefined,
    remote: boolean,
  ): void {
    const now = Date.now();
    // Remote: setelah masa kunci lewat hitungan mulai lagi (level backoff tetap naik).
    // LAN: perilaku lama (hitungan terus bertambah).
    const count = remote && state && state.lockedUntil > 0 && state.lockedUntil <= now ? 1 : (state?.count ?? 0) + 1;
    const level = state?.level ?? 0;
    if (!state && this.fails.size >= MAX_FAIL_KEYS) {
      for (const [k, v] of this.fails) {
        if (v.lockedUntil <= now) this.fails.delete(k);
      }
    }
    if (count >= MAX_FAILS) {
      const lockMs = remote ? REMOTE_LOCK_STEPS_MS[Math.min(level, REMOTE_LOCK_STEPS_MS.length - 1)]! : LOCK_MS;
      this.fails.set(key, { count, lockedUntil: now + lockMs, level: remote ? level + 1 : 0 });
      return;
    }
    this.fails.set(key, { count, lockedUntil: 0, level });
  }

  @Post("verify")
  async verify(@Req() request: AuthedRequest, @Body() body: { login?: string; password?: string; browserId?: string; deviceLabel?: string }) {
    const login = String(body?.login ?? "").trim().toLowerCase();
    const password = String(body?.password ?? "");
    if (!login || !password) throw new UnauthorizedException("Login atau kata sandi kosong");
    const origin = requestOrigin(request);
    const lockKey = loginLockKey(login, origin);
    const state = this.fails.get(lockKey);
    if (state && state.lockedUntil > Date.now()) {
      throw new HttpException(
        "Terlalu banyak percobaan masuk — tunggu sebentar",
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const rows = (await this.db.all("auth_accounts")).filter((r) => !r.deletedAt);
    const account = rows.find((r) => {
      const email = String(r.email ?? "").trim().toLowerCase();
      const username = String(r.username ?? "").trim().toLowerCase();
      return email === login || username === login;
    });
    let ok = false;
    if (account && typeof account.salt === "string" && typeof account.hash === "string") {
      const derived = await pbkdf2Async(password, Buffer.from(account.salt, "utf8"), 100_000, 32, "sha256");
      const stored = Buffer.from(account.hash, "hex");
      ok = stored.length === derived.length && timingSafeEqual(stored, derived);
    }
    if (!ok || !account) {
      this.recordFailure(lockKey, state, origin.remote);
      if (origin.remote) {
        logEvent("warn", "auth.remote_login_failed", { login: login.slice(0, 80), ip: origin.clientIp });
      }
      throw new UnauthorizedException("Username/email atau kata sandi salah");
    }
    this.fails.delete(lockKey);
    if (origin.remote) {
      logEvent("info", "auth.remote_login", { login: login.slice(0, 80), ip: origin.clientIp });
    }
    // E14: sesi terikat perangkat → server tahu role pengguna untuk ACL data induk.
    // Browser (ADR-014): perangkat dibuat/dipakai ulang per browserId saat login; satu sesi per
    // perangkat. Tauri slave/master: sesi bisa berdampingan.
    let device = requestDevice(request);
    if (device.id === BROWSER_ANON_DEVICE.id) {
      device = await this.devices.ensureBrowserDevice(body?.browserId, body?.deviceLabel);
    }
    const session = await this.sessions.issue(device.id, account, {
      exclusiveDevice: device.clientKind === "browser",
      remote: origin.remote,
    });
    return {
      sessionToken: session.token,
      sessionExpiresAt: session.expiresAt,
      id: account.id,
      email: account.email,
      username: account.username ?? null,
      name: account.name ?? null,
      role: account.role ?? "cashier",
      createdAt: account.createdAt ?? null,
      device: { id: device.id, registerCode: device.registerCode, clientKind: device.clientKind ?? null },
    };
  }
}
