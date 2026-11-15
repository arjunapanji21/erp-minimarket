import { createHash } from "node:crypto";
import { Controller, Get, Req, Res, UseGuards } from "@nestjs/common";
import { assertCollectionReadable } from "../access/collection-policy";
import { DeviceAuthGuard, requestDevice, requestUser, type AuthedRequest } from "../devices/device-auth.guard";
import { EntitiesService } from "./entities.service";

/** Koleksi pengaturan toko (kecil) yang diserahkan master ke semua klien — satu request, satu ETag (#119). */
export const SETTINGS_BUNDLE_COLLECTIONS = [
  "tax_settings",
  "currency_settings",
  "company_profile",
  "outlets",
  "erp_modules",
  "loyalty_config",
  "pos_server_settings",
  "pos_security_policy",
  "pos_payment_accounts",
  "theme_settings",
  "branding_settings",
] as const;

type BundleRes = {
  status(code: number): unknown;
  setHeader(name: string, value: string): void;
};

function digest(value: unknown): string {
  return createHash("sha1").update(JSON.stringify(value)).digest("hex").slice(0, 16);
}

/**
 * GET /sync/settings-bundle — semua koleksi pengaturan dalam satu respons.
 * `etags` per koleksi + ETag keseluruhan; `If-None-Match` cocok → 304 tanpa body.
 * Klien hanya mengunduh ulang koleksi yang etag-nya berubah.
 */
@Controller("sync")
@UseGuards(DeviceAuthGuard)
export class SettingsBundleController {
  constructor(private readonly entities: EntitiesService) {}

  @Get("settings-bundle")
  async bundle(@Req() request: AuthedRequest, @Res({ passthrough: true }) response: BundleRes) {
    const device = requestDevice(request);
    const user = requestUser(request);
    const collections: Record<string, unknown[]> = {};
    const etags: Record<string, string> = {};
    for (const name of SETTINGS_BUNDLE_COLLECTIONS) {
      try {
        assertCollectionReadable(name, device, user);
      } catch {
        continue; // tidak boleh dibaca perangkat ini → dilewati
      }
      const rows = await this.entities.list(name, { includeDeleted: false, limit: 500, order: "asc" });
      collections[name] = rows;
      etags[name] = digest(rows);
    }
    const etag = `"${digest(etags)}"`;
    response.setHeader("ETag", etag);
    response.setHeader("Cache-Control", "no-cache");
    const inm = String(request.headers["if-none-match"] ?? "");
    if (inm && inm === etag) {
      response.status(304);
      return;
    }
    return { etag, etags, collections };
  }
}
