import { CanActivate, ExecutionContext, Injectable } from "@nestjs/common";
import { LicenseEnforcementService, LICENSE_WRITE_ALLOWLIST } from "./license-enforcement.service";

/**
 * Tolak POST/PUT/PATCH/DELETE bisnis saat lisensi/trial readonly (P1 #13).
 * Baca, auth, health, system/emergency, dan tulis `license_status` tetap diizinkan.
 */
@Injectable()
export class LicenseMutationGuard implements CanActivate {
  constructor(private readonly license: LicenseEnforcementService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      method?: string;
      url?: string;
      path?: string;
      route?: { path?: string };
    }>();
    const method = String(request.method ?? "GET").toUpperCase();
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;

    const raw = String(request.path ?? request.url ?? "").split("?")[0];
    const path = raw.startsWith("/") ? raw : `/${raw}`;

    if (
      path === "/health" ||
      path === "/capabilities" ||
      path.startsWith("/auth/") ||
      path.startsWith("/public/") ||
      path.startsWith("/system/") ||
      path.startsWith("/admin/") ||
      path === "/devices/pair" ||
      path === "/devices/me"
    ) {
      return true;
    }

    // Sync: per-entity di SyncService (agar license_status tetap bisa masuk).
    if (path.startsWith("/sync/")) return true;

    // Aktivasi lisensi dari UI (koleksi license_status).
    const collectionMatch = /^\/collections\/([a-z0-9_]+)/i.exec(path);
    if (collectionMatch && LICENSE_WRITE_ALLOWLIST.has(collectionMatch[1]!)) {
      return true;
    }

    await this.license.assertMutationAllowed();
    return true;
  }
}
