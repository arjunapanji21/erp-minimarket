/** Tampilan Stok (browser server-only): saldo dibaca per halaman dari master, tanpa mengunduh katalog penuh. */
import { expect, test } from "@playwright/test"
import { pairAndLogin } from "./support/app.ts"

test("Stok: tabel berhalaman + cari dari master, tanpa unduh katalog penuh", async ({ page }) => {
  const pagedInventory: string[] = []
  const pageQueries: string[] = []
  page.on("request", (r) => {
    const u = new URL(r.url())
    if (u.pathname === "/collections/inventory" && u.searchParams.has("offset")) pagedInventory.push(u.search)
    if (u.pathname === "/pos/catalog/page") pageQueries.push(u.search)
  })
  await pairAndLogin(page)
  await page.waitForTimeout(2500)
  pagedInventory.length = 0
  pageQueries.length = 0

  await page.goto(page.url().replace(/\/[^/]*$/, "") + "/inventory/stock?tab=balance")
  const search = page.locator("#stock-views-search")
  await search.waitFor({ timeout: 30_000 })
  await expect(page.locator("tbody tr").first()).toBeVisible({ timeout: 30_000 })
  const firstPageRows = await page.locator("tbody tr").count()
  expect(firstPageRows, "halaman pertama berisi baris").toBeGreaterThan(0)
  expect(firstPageRows, "tidak lebih dari ukuran halaman").toBeLessThanOrEqual(25)

  // Pencarian ditanyakan ke master (bukan filter lokal atas katalog penuh).
  await search.fill("SKU000150")
  await expect(page.locator("tbody tr", { hasText: "SKU000150" }).first()).toBeVisible({ timeout: 20_000 })
  expect(pageQueries.some((q) => q.includes("q=SKU000150")), `kueri ke master: ${pageQueries.join(" ")}`).toBe(true)

  // Halaman berikutnya (offset di sisi server).
  await search.fill("")
  await expect(page.locator("tbody tr").first()).toBeVisible({ timeout: 20_000 })
  const next = page.getByRole("button", { name: /next|selanjutnya|berikutnya/i }).first()
  if (await next.isEnabled().catch(() => false)) {
    await next.click()
    await expect.poll(() => pageQueries.some((q) => /offset=25/.test(q)), { timeout: 15_000 }).toBe(true)
  }

  expect(pagedInventory, `tidak ada unduhan katalog penuh: ${pagedInventory.length} halaman`).toHaveLength(0)
})
