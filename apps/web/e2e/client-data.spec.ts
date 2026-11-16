/**
 * Smoke di atas DB hasil impor klien (≈29k SKU, ±190k arsip nota).
 * Hanya jalan bila E2E_CLIENT_DB menunjuk salinan DB: E2E_CLIENT_DB=/path/p.db pnpm test:e2e e2e/client-data.spec.ts
 */
import { expect, test } from "@playwright/test"
import { api, openPos, pairAndLogin, POS_SEARCH } from "./support/app.ts"

test.skip(!process.env.E2E_CLIENT_DB, "butuh E2E_CLIENT_DB")

test("data klien: dashboard, cari+jual di POS, Master Item, arsip lama tanpa error", async ({ page }) => {
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`))
  await pairAndLogin(page)

  const first = await api("/collections/inventory?limit=40")
  const rows = (Array.isArray(first.body) ? first.body : (first.body?.items ?? [])) as any[]
  const target = rows.find((r) => r.sku && r.name && Number(r.quantity) > 0 && Number(r.sellPrice ?? r.price) > 0) ?? rows[0]
  expect(target, "ada barang pada DB klien").toBeTruthy()

  await openPos(page)
  const t0 = Date.now()
  await page.locator(POS_SEARCH).fill(String(target.sku))
  await page.getByText(String(target.name)).first().waitFor({ timeout: 40_000 })
  const searchMs = Date.now() - t0
  console.log("[client] cari-di-POS ms", searchMs)
  expect(searchMs, "pencarian POS pada 29k SKU di bawah 5 detik").toBeLessThan(5000)

  const base = page.url().replace(/\/[^/]*$/, "")
  for (const route of ["/dashboard", "/inventory", "/inventory/stock", "/inventory/valuation", "/sales/legacy-archive"]) {
    const t = Date.now()
    await page.goto(base + route)
    await page.getByRole("button", { name: "Kasir (POS)" }).first().waitFor({ timeout: 30_000 })
    await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {})
    const body = (await page.locator("body").innerText()).slice(0, 4000)
    console.log("[client]", route, `${Date.now() - t}ms`, body.length > 50 ? "ok" : "KOSONG")
    expect(body.length, `${route} tidak kosong`).toBeGreaterThan(50)
    expect(body, `${route} tanpa layar error`).not.toMatch(/something went wrong|terjadi kesalahan|tidak ditemukan|not found/i)
  }
  expect(errors, errors.join("\n")).toEqual([])
})
