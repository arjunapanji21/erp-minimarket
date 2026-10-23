import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { DATA_STORE, type DataStore } from "../database";

const PUBLIC_COLLECTION = "__public";
const SITE_ID = "site";

/**
 * Cloud relay versi NestJS (setara @starter/gas):
 * POST /public/publish  (header x-publish-secret bila PUBLISH_SECRET dipasang)
 * GET  /public/site     proyeksi publik terakhir (memang untuk publik)
 * GET  /public/owner-summary (header x-publish-secret wajib bila dipasang)
 */
@Controller("public")
export class PublicController {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  private checkSecret(secret?: string): void {
    const expected = process.env.PUBLISH_SECRET;
    if (expected && secret !== expected) {
      throw new UnauthorizedException("Publish secret tidak valid");
    }
  }

  @Post("publish")
  async publish(
    @Headers("x-publish-secret") secret: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    this.checkSecret(secret);
    const site = { ...(body ?? {}), id: SITE_ID } as Record<string, unknown> & {
      version?: number;
      updatedAt?: string;
    };
    site.version = Number(site.version ?? 1);
    site.updatedAt = new Date().toISOString();
    await this.db.put(PUBLIC_COLLECTION, site);
    return { ok: true, version: site.version };
  }

  @Get("site")
  async site() {
    const site = await this.db.get(PUBLIC_COLLECTION, SITE_ID);
    if (!site) throw new NotFoundException({ status: "not-published" });
    const { id: _id, ...rest } = site as Record<string, unknown> & { id: string };
    return rest;
  }

  @Get("owner-summary")
  async ownerSummary(@Headers("x-publish-secret") secret: string | undefined) {
    this.checkSecret(secret);
    const site = (await this.db.get(PUBLIC_COLLECTION, SITE_ID)) as
      | (Record<string, unknown> & { publishedAt?: string; products?: { stockStatus?: string }[] })
      | null;
    const products = site?.products ?? [];
    return {
      publishedAt: site?.publishedAt ?? null,
      productCount: products.length,
      availableCount: products.filter((p) => p.stockStatus === "available").length,
      lowCount: products.filter((p) => p.stockStatus === "low").length,
      outCount: products.filter((p) => p.stockStatus === "out").length,
      serverTime: new Date().toISOString(),
    };
  }
}
