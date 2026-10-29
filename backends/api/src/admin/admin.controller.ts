import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Inject, NotImplementedException, Post, Req } from "@nestjs/common";
import { existsSync } from "node:fs";
import { isAbsolute } from "node:path";
import { DATA_STORE, type DataStore } from "../database";
import { type AuthedRequest, isLoopbackAddress, remoteAddressOf } from "../devices/device-auth.guard";
import { requestShutdown } from "../lifecycle";

function assertLocalAdmin(req: unknown, message: string): void {
  const expected = process.env.PAIRING_CODE?.trim();
  const headers = (req as { headers?: Record<string, string | string[] | undefined> }).headers ?? {};
  const given = headers["x-kit-admin"];
  if (!isLoopbackAddress(remoteAddressOf(req as AuthedRequest)) || !expected || given !== expected) {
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
