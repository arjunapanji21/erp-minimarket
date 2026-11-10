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
import { DeviceAuthGuard, requestDevice, type AuthedRequest } from "../devices/device-auth.guard";
import { UserSessionsService } from "./user-sessions.service";

const pbkdf2Async = promisify(pbkdf2);
const MAX_FAILS = 5;
const LOCK_MS = 60_000;

/**
 * Verifikasi kata sandi akun di master (B11): slave tidak lagi menerima
 * salt/hash `auth_accounts`; login slave mengirim kredensial ke master yang
 * mencocokkan PBKDF2-SHA256 (100k, sama dengan klien) lalu mengembalikan profil.
 */
@Controller("auth")
@UseGuards(DeviceAuthGuard)
export class AuthController {
  private readonly fails = new Map<string, { count: number; lockedUntil: number }>();

  constructor(
    @Inject(DATA_STORE) private readonly db: DataStore,
    private readonly sessions: UserSessionsService,
  ) {}

  /** Akhiri sesi pengguna perangkat ini (logout). */
  @Post("logout")
  async logout(@Req() request: AuthedRequest) {
    const header = request.headers["x-user-session"];
    await this.sessions.revoke(Array.isArray(header) ? header[0] : header);
    return { ok: true };
  }

  @Post("verify")
  async verify(@Req() request: AuthedRequest, @Body() body: { login?: string; password?: string }) {
    const login = String(body?.login ?? "").trim().toLowerCase();
    const password = String(body?.password ?? "");
    if (!login || !password) throw new UnauthorizedException("Login atau kata sandi kosong");
    const state = this.fails.get(login);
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
      const count = (state?.count ?? 0) + 1;
      this.fails.set(login, { count, lockedUntil: count >= MAX_FAILS ? Date.now() + LOCK_MS : 0 });
      throw new UnauthorizedException("Username/email atau kata sandi salah");
    }
    this.fails.delete(login);
    // E14: sesi terikat perangkat → server tahu role pengguna untuk ACL data induk.
    // Browser (#68): satu sesi per perangkat. Tauri slave/master: sesi bisa berdampingan.
    const device = requestDevice(request);
    const session = await this.sessions.issue(device.id, account, {
      exclusiveDevice: device.clientKind === "browser",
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
    };
  }
}
