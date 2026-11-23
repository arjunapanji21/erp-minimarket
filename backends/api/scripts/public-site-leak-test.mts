/** #253 A2: unauthenticated GET /public/site must not expose owner metrics/dashboard/nav. */
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "public-leak-"));
process.env.DATABASE_KIND = "sqlite";
process.env.DATABASE_FILE = join(dir, "t.db");
process.env.KIT_LOG_STDOUT = "false";
process.env.PUBLISH_SECRET = "test-only-secret";
const require = createRequire(import.meta.url);
const { createDataStore } = require("../dist/database.js");
const { PublicController } = require("../dist/public/public.controller.js");

let passed = 0;
const failures: string[] = [];
const check = (name: string, ok: boolean, d?: unknown) => (ok ? (passed += 1) : (failures.push(name), console.log(`  FAIL ${name}`, d ?? "")));
const rejects = async (p: Promise<unknown>) => p.then(() => false, () => true);

const db = await createDataStore();
const ctl = new PublicController(db);
const secret = "test-only-secret";
const dashboard = { currency: "IDR", today: { revenue: 1_000_000 }, finance: { cashTotal: 5_000_000, apOutstanding: 9 } };
const nav = [{ id: "g", label: "Keuangan", items: [{ id: "i", title: "Kas", slug: "finance/cash" }] }];

// Legacy snapshot: owner data stored inside the site row (published before the split).
await ctl.publish(secret, {
  site: {
    publishedAt: "2026-11-01T00:00:00.000Z",
    config: { storeName: "Toko", templateId: "template-1" },
    products: [{ id: "p1" }],
    promos: [],
    ownerMetrics: { revenueToday: 123456 },
    ownerDashboard: dashboard,
    ownerNav: nav,
    somethingNew: { secret: true },
  },
});
const pub = (await ctl.site()) as Record<string, unknown>;
check("public site keeps catalog", Array.isArray(pub.products) && !!pub.config && pub.publishedAt === "2026-11-01T00:00:00.000Z", pub);
for (const key of ["ownerMetrics", "ownerDashboard", "ownerNav", "somethingNew", "id"]) check(`public site hides ${key}`, !(key in pub));
check("no revenue figure in public JSON", !JSON.stringify(pub).includes("123456") && !JSON.stringify(pub).includes("5000000"));

check("owner-detail needs secret", await rejects(ctl.ownerDetail(undefined)));
const legacy = (await ctl.ownerDetail(secret)) as Record<string, unknown>;
check("owner-detail falls back to legacy dashboard", legacy.currency === "IDR" && Array.isArray(legacy.ownerNav), legacy);

// New snapshot: owner data in the separate secret-gated detail row.
await ctl.publish(secret, {
  site: { publishedAt: "2026-11-02T00:00:00.000Z", config: { storeName: "Toko", templateId: "template-1" }, products: [], ownerMetrics: { revenueToday: 1 } },
  ownerDetail: { ...dashboard, currency: "USD", ownerNav: nav },
});
const detail = (await ctl.ownerDetail(secret)) as Record<string, unknown>;
check("owner-detail serves published detail", detail.currency === "USD" && Array.isArray(detail.ownerNav), detail);
check("owner-summary still reads metrics with secret", Number(((await ctl.ownerSummary(secret)) as { revenueToday: number }).revenueToday) === 1);
check("owner-summary needs secret", await rejects(ctl.ownerSummary("wrong")));

rmSync(dir, { recursive: true, force: true });
if (failures.length) {
  console.log(`public-site-leak-test: ${failures.length} failed`);
  process.exit(1);
}
console.log(`public-site-leak-test: ${passed} checks passed`);
process.exit(0);
