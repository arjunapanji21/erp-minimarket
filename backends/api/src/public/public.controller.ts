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
const OWNER_AUTH_ID = "owner-auth";

/**
 * Cloud relay versi NestJS (setara @starter/gas):
 * POST /public/publish  (header x-publish-secret bila PUBLISH_SECRET dipasang)
 * GET  /public/site     proyeksi publik terakhir (memang untuk publik)
 * GET  /public/owner-summary (header x-publish-secret wajib bila dipasang)
 * GET  /public/owner-auth (header x-publish-secret wajib) — verifier login owner
 */
@Controller("public")
export class PublicController {
  constructor(@Inject(DATA_STORE) private readonly db: DataStore) {}

  private checkSecret(secret?: string): void {
    const expected = (process.env.PUBLISH_SECRET ?? "").trim();
    const failClosed =
      expected.length > 0 ||
      (process.env.REQUIRE_DEVICE_TOKEN ?? "").trim() === "true" ||
      (process.env.NODE_ENV ?? "").trim() === "production";
    if (!failClosed) return;
    if (!expected) {
      throw new UnauthorizedException(
        "PUBLISH_SECRET wajib dikonfigurasi (produksi / master LAN dengan REQUIRE_DEVICE_TOKEN)",
      );
    }
    if (secret !== expected) {
      throw new UnauthorizedException("Publish secret tidak valid");
    }
  }

  @Post("publish")
  async publish(
    @Headers("x-publish-secret") secret: string | undefined,
    @Body() body: Record<string, unknown>,
  ) {
    this.checkSecret(secret);

    const wrapped =
      body &&
      typeof body === "object" &&
      body.site &&
      typeof body.site === "object"
        ? (body as {
            site: Record<string, unknown>
            ownerAuth?: Record<string, unknown>
          })
        : null;

    const siteRaw = wrapped ? wrapped.site : body;
    const site = { ...(siteRaw ?? {}), id: SITE_ID } as Record<string, unknown> & {
      version?: number;
      updatedAt?: string;
    };
    site.version = Number(site.version ?? 1);
    site.updatedAt = new Date().toISOString();
    await this.db.put(PUBLIC_COLLECTION, site);

    if (wrapped?.ownerAuth && typeof wrapped.ownerAuth === "object") {
      const auth = {
        ...wrapped.ownerAuth,
        id: OWNER_AUTH_ID,
        updatedAt: new Date().toISOString(),
      };
      await this.db.put(PUBLIC_COLLECTION, auth);
    }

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
      | (Record<string, unknown> & {
          publishedAt?: string
          products?: { stockStatus?: string }[]
          promos?: unknown[]
          ownerMetrics?: {
            revenueToday?: number
            transactionsToday?: number
            voidCountToday?: number
            refundCountToday?: number
            currency?: string
          }
        })
      | null;
    const products = site?.products ?? [];
    const promos = site?.promos ?? [];
    const metrics = site?.ownerMetrics ?? {};
    return {
      publishedAt: site?.publishedAt ?? null,
      productCount: products.length,
      availableCount: products.filter((p) => p.stockStatus === "available").length,
      lowCount: products.filter((p) => p.stockStatus === "low").length,
      outCount: products.filter((p) => p.stockStatus === "out").length,
      promoCount: promos.length,
      revenueToday: Number(metrics.revenueToday ?? 0),
      transactionsToday: Number(metrics.transactionsToday ?? 0),
      voidCountToday: Number(metrics.voidCountToday ?? 0),
      refundCountToday: Number(metrics.refundCountToday ?? 0),
      currency: metrics.currency ?? "IDR",
      serverTime: new Date().toISOString(),
    };
  }

  @Get("owner-auth")
  async ownerAuth(@Headers("x-publish-secret") secret: string | undefined) {
    this.checkSecret(secret);
    const row = (await this.db.get(PUBLIC_COLLECTION, OWNER_AUTH_ID)) as
      | (Record<string, unknown> & {
          version?: number
          publishedAt?: string
          algo?: string
          accounts?: unknown[]
        })
      | null;
    if (!row) {
      return {
        version: 0,
        publishedAt: null,
        algo: "pbkdf2-sha256-100k",
        accounts: [],
      };
    }
    const { id: _id, updatedAt: _u, ...rest } = row as Record<string, unknown> & {
      id?: string
      updatedAt?: string
    };
    return {
      version: Number(rest.version ?? 1),
      publishedAt: rest.publishedAt ?? null,
      algo: rest.algo ?? "pbkdf2-sha256-100k",
      accounts: Array.isArray(rest.accounts) ? rest.accounts : [],
    };
  }
}
