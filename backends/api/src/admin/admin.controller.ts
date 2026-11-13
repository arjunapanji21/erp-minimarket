import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Inject, NotImplementedException, Post, Req } from "@nestjs/common";
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DATA_STORE, type DataStore } from "../database";
import { type AuthedRequest, isLocalMasterRequest } from "../devices/device-auth.guard";
import { requestShutdown } from "../lifecycle";

/**
 * Fallback kunci admin (dev/tes tanpa KIT_ADMIN_KEY) = SHA-256("kit-admin:" + PAIRING_CODE). Produksi memakai
 * KIT_ADMIN_KEY acak per instalasi yang tidak pernah dikirim ke WebView (#17/#20).
 */
export function adminKeyFor(pairingCode: string): string {
  return createHash("sha256").update(`kit-admin:${pairingCode}`).digest("hex");
}

function safeEqualStr(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

function assertLocalAdmin(req: unknown, message: string): void {
  // Kunci terpisah dari kode pairing (KIT_ADMIN_KEY, diset shell Tauri). Tanpa itu (dev/tes):
  // turunan dari PAIRING_CODE.
  const code = process.env.PAIRING_CODE?.trim();
  const expected = process.env.KIT_ADMIN_KEY?.trim() || (code ? adminKeyFor(code) : "");
  const headers = (req as { headers?: Record<string, string | string[] | undefined> }).headers ?? {};
  const given = headers["x-kit-admin"];
  if (!isLocalMasterRequest(req as AuthedRequest) || !expected || typeof given !== "string" || !safeEqualStr(given, expected)) {
    throw new ForbiddenException(message);
  }
}

/**
 * Endpoint admin lokal untuk shell desktop (Tauri) — hanya loopback dan wajib
 * header `x-kit-admin` = PAIRING_CODE master (diketahui proses Tauri saja).
 * Tidak memakai token perangkat: slave LAN tidak pernah bisa memanggilnya.
 */
@Controller("admin")
export class AdminController {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  @Post("backup")
  @HttpCode(200)
  async backup(@Req() req: unknown, @Body() body: { path?: string }) {
    assertLocalAdmin(req, "Backup hanya dari aplikasi master lokal");
    const file = String(body?.path ?? "");
    if (!isAbsolute(file) || !/backup_[A-Za-z0-9_.-]+\.db$|pre_restore_\d+\.db$/.test(file)) {
      throw new BadRequestException("Path backup tidak valid");
    }
    if (existsSync(file)) throw new BadRequestException("File backup sudah ada");
    if (!this.db.snapshotTo) throw new NotImplementedException("Backend ini tidak mendukung snapshot");
    await this.db.snapshotTo(file);
    return { ok: true, path: file };
  }

  /**
   * E02: aplikasi desktop yang baru dibuka mematikan sidecar lama (yatim) yang
   * masih memegang port, lalu menjalankan sidecar miliknya sendiri.
   */
  @Post("shutdown")
  @HttpCode(202)
  shutdown(@Req() req: unknown) {
    assertLocalAdmin(req, "Shutdown hanya dari aplikasi master lokal");
    setTimeout(() => requestShutdown("diminta aplikasi desktop (ambil alih port)"), 50).unref();
    return { ok: true, pid: process.pid };
  }
}
