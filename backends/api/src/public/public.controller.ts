import { createHash, timingSafeEqual } from "node:crypto";
import {
  Body,
  Controller,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Post,
  Query,
  UnauthorizedException,
} from "@nestjs/common";
import { DATA_STORE, type DataStore } from "../database";

const PUBLIC_COLLECTION = "__public";
const SITE_ID = "site";
const OWNER_AUTH_ID = "owner-auth";
const OWNER_DETAIL_ID = "owner-detail";

/**
 * #253 A2: fields the unauthenticated storefront may read. Allowlist, so owner-only data
 * (ownerMetrics, ownerDashboard, ownerNav, or anything added later) never leaks via /public/site.
 */
const PUBLIC_SITE_KEYS = ["version", "publishedAt", "updatedAt", "config", "products", "promos"] as const;

export function publicSiteView(site: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of PUBLIC_SITE_KEYS) if (key in site) out[key] = site[key];
  return out;
}

const OWNER_COLLECTIONS = new Set([
  "items",
  "parties",
  "finance",
  "procurement",
  "sales",
  "movements",
  "shifts",
]);

function ownerMonthly(collection: string): boolean {
  return collection === "sales" || collection === "movements" || collection === "shifts";
}

function ownerFileId(collection: string, month?: string): string | null {
  if (!OWNER_COLLECTIONS.has(collection)) return null;
  if (ownerMonthly(collection)) {
    if (!month || !/^\d{4}-\d{2}$/.test(month)) return null;
    return `owner-file:${collection}:${month}`;
  }
  if (month) return null;
  return `owner-file:${collection}`;
}

/**
 * Cloud relay versi NestJS (setara @starter/gas):
 * POST /public/publish  (header x-publish-secret bila PUBLISH_SECRET dipasang)
 * GET  /public/site     proyeksi publik terakhir (memang untuk publik)
 * GET  /public/owner-summary (header x-publish-secret wajib bila dipasang)
 * GET  /public/owner-auth (header x-publish-secret wajib) — verifier login owner
 */
/** Banding konstan-waktu: hash SHA-256 kedua sisi agar panjang sama (#29). */
function safeSecretEqual(supplied: unknown, expected: string): boolean {
  const left = createHash("sha256").update(typeof supplied === "string" ? supplied : "").digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right) && typeof supplied === "string";
}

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
    if (!safeSecretEqual(secret, expected)) {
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
            ownerDetail?: Record<string, unknown>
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

    if (wrapped?.ownerDetail && typeof wrapped.ownerDetail === "object") {
      const detail = {
        ...wrapped.ownerDetail,
        id: OWNER_DETAIL_ID,
        updatedAt: new Date().toISOString(),
      };
      await this.db.put(PUBLIC_COLLECTION, detail);
    }

    return { ok: true, version: site.version };
  }

  @Get("site")
  async site() {
    const site = await this.db.get(PUBLIC_COLLECTION, SITE_ID);
    if (!site) throw new NotFoundException({ status: "not-published" });
    // #29 / #253: owner metrics and dashboard are only served by the secret-gated owner-* endpoints.
    return publicSiteView(site as Record<string, unknown>);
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

  @Get("owner-revs")
  async ownerRevs(
    @Headers("x-publish-secret") secret: string | undefined,
    @Query("collection") collection?: string,
    @Query("month") month?: string,
  ) {
    this.checkSecret(secret);
    return this.revsPayload(String(collection ?? ""), month);
  }

  @Get("owner-rows")
  async ownerRows(
    @Headers("x-publish-secret") secret: string | undefined,
    @Query("collection") collection?: string,
    @Query("month") month?: string,
    @Query("offset") offset?: string,
    @Query("limit") limit?: string,
    @Query("q") q?: string,
    @Query("kind") kind?: string,
  ) {
    this.checkSecret(secret);
    return this.rowsPayload(String(collection ?? ""), month, offset, limit, q, kind);
  }

  @Post("owner-revs")
  async ownerRevsPost(
    @Headers("x-publish-secret") secret: string | undefined,
    @Body() body: { collection?: string; month?: string },
  ) {
    this.checkSecret(secret);
    return this.revsPayload(String(body?.collection ?? ""), body?.month);
  }

  @Post("owner-delta")
  async ownerDelta(
    @Headers("x-publish-secret") secret: string | undefined,
    @Body()
    body: {
      collection?: string;
      month?: string;
      upserts?: Record<string, unknown>[];
      deleteIds?: string[];
      allowDelete?: boolean;
    },
  ) {
    this.checkSecret(secret);
    const collection = String(body?.collection ?? "");
    const month = body?.month ? String(body.month) : "";
    const id = ownerFileId(collection, month || undefined);
    if (!id) return { error: "bad-collection" };
    const upserts = Array.isArray(body?.upserts) ? body.upserts : [];
    const deleteIds = Array.isArray(body?.deleteIds) ? body.deleteIds : [];
    if (upserts.length > 200 || deleteIds.length > 200) return { error: "chunk-too-large" };
    const allowDelete = body?.allowDelete === true && !ownerMonthly(collection);
    const current = (await this.db.get(PUBLIC_COLLECTION, id)) as
      | { rows?: Record<string, Record<string, unknown>> }
      | null;
    const rows = { ...(current?.rows ?? {}) };
    let applied = 0;
    let skipped = 0;
    for (const row of upserts) {
      if (!row || typeof row.id !== "string" || !row.id) continue;
      const prev = rows[row.id];
      if (prev && String(prev.rev ?? "") === String(row.rev ?? "")) {
        skipped += 1;
        continue;
      }
      rows[row.id] = row;
      applied += 1;
    }
    let deleted = 0;
    if (allowDelete) {
      for (const drop of deleteIds) {
        if (drop && rows[drop]) {
          delete rows[drop];
          deleted += 1;
        }
      }
    }
    if (applied > 0 || deleted > 0 || !current) {
      await this.db.put(PUBLIC_COLLECTION, {
        id,
        collection,
        month: month || null,
        rows,
        updatedAt: new Date().toISOString(),
      });
    }
    return {
      ok: true,
      collection,
      month: month || "",
      applied,
      skipped,
      deleted,
      count: Object.keys(rows).length,
    };
  }

  private async revsPayload(collection: string, month?: string) {
    const id = ownerFileId(collection, month);
    if (!id) return { error: "bad-collection" };
    const current = (await this.db.get(PUBLIC_COLLECTION, id)) as
      | { rows?: Record<string, { id?: string; rev?: string }> }
      | null;
    const source = current?.rows ?? {};
    const revs: Record<string, string> = {};
    for (const [key, row] of Object.entries(source)) {
      if (row?.id) revs[String(row.id)] = String(row.rev ?? "");
      else revs[key] = String(row?.rev ?? "");
    }
    return { ok: true, collection, month: month ?? "", count: Object.keys(revs).length, revs };
  }

  private async rowsPayload(
    collection: string,
    month?: string,
    offset?: string,
    limit?: string,
    q?: string,
    kind?: string,
  ) {
    const id = ownerFileId(collection, month);
    if (!id) return { error: "bad-collection" };
    const current = (await this.db.get(PUBLIC_COLLECTION, id)) as
      | { rows?: Record<string, Record<string, unknown>> }
      | null;
    const needle = String(q ?? "").trim().toLowerCase();
    const wantKind = String(kind ?? "").trim();
    let list = Object.values(current?.rows ?? {});
    if (wantKind) list = list.filter((row) => String(row.kind ?? "") === wantKind);
    if (needle) {
      list = list.filter((row) =>
        [row.name, row.number, row.sku, row.party, row.code, row.vendor]
          .join(" ")
          .toLowerCase()
          .includes(needle),
      );
    }
    list.sort((a, b) => {
      const ad = String(a.completedAt ?? a.date ?? a.closedOn ?? a.name ?? "");
      const bd = String(b.completedAt ?? b.date ?? b.closedOn ?? b.name ?? "");
      if (a.completedAt || a.date || a.closedOn || b.completedAt || b.date || b.closedOn) {
        return ad < bd ? 1 : ad > bd ? -1 : 0;
      }
      return ad < bd ? -1 : ad > bd ? 1 : 0;
    });
    const start = Math.max(0, Number(offset) || 0);
    const size = Math.min(100, Math.max(1, Number(limit) || 50));
    return {
      ok: true,
      collection,
      month: month ?? "",
      total: list.length,
      offset: start,
      rows: list.slice(start, start + size),
    };
  }

  @Get("owner-detail")
  async ownerDetail(@Headers("x-publish-secret") secret: string | undefined) {
    this.checkSecret(secret);
    let row = await this.db.get(PUBLIC_COLLECTION, OWNER_DETAIL_ID);
    if (!row) {
      // #253: snapshots published before the split kept the dashboard inside the site row.
      const site = (await this.db.get(PUBLIC_COLLECTION, SITE_ID)) as Record<string, unknown> | null;
      const legacy = site?.ownerDashboard;
      if (legacy && typeof legacy === "object") {
        row = { ...(legacy as Record<string, unknown>), ownerNav: site?.ownerNav, id: OWNER_DETAIL_ID };
      }
    }
    if (!row) throw new NotFoundException({ status: "not-published" });
    const { id: _id, updatedAt: _u, ...rest } = row as Record<string, unknown> & {
      id?: string
      updatedAt?: string
    };
    return rest;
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
