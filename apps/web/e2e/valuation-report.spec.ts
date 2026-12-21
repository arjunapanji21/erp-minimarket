/** Laporan valuasi (browser server-only): ringkasan + baris dihitung di master, tanpa mengunduh katalog penuh. */
import { expect, test } from "@playwright/test"
import { api, pairAndLogin } from "./support/app.ts"

test("Valuasi: dihitung di master, berhalaman + cari, tanpa unduh katalog", async ({ page }) => {
  const pagedInventory: string[] = []
  const reports: string[] = []
  page.on("request", (r) => {
    const u = new URL(r.url())
    if (u.pathname === "/collections/inventory" && u.searchParams.has("offset")) pagedInventory.push(u.search)
    if (u.pathname === "/pos/valuation/report") reports.push(u.search)
  })
  await pairAndLogin(page)
  await page.waitForTimeout(2500)
  pagedInventory.length = 0

  // Kebenaran dari master: total & jumlah SKU aktif.
  const truth = await api("/pos/valuation/report?view=valuation&limit=25")
  expect(truth.status).toBe(200)
  expect(truth.body.summary.skuCount).toBeGreaterThan(0)
  expect(truth.body.items.length).toBeLessThanOrEqual(25)

  await page.goto(page.url().replace(/\/[^/]*$/, "") + "/inventory/valuation")
  await expect(page.locator("tbody tr").first()).toBeVisible({ timeout: 40_000 })
  expect(await page.locator("tbody tr").count()).toBeLessThanOrEqual(25)
  await expect.poll(() => reports.length, { timeout: 15_000, message: "laporan diminta ke master" }).toBeGreaterThan(0)

  // Pencarian ditanyakan ke master.
  const search = page.getByPlaceholder(/cari item|search item/i).first()
  await search.fill("SKU000150")
  await expect(page.locator("tbody tr", { hasText: "SKU000150" }).first()).toBeVisible({ timeout: 20_000 })
  await expect.poll(() => reports.some((q) => q.includes("q=SKU000150")), { timeout: 15_000, message: "pencarian ditanyakan ke master" }).toBe(true)

  // Halaman berikutnya memakai offset di server.
  await search.fill("")
  await expect(page.locator("tbody tr").first()).toBeVisible({ timeout: 20_000 })
  const next = page.getByRole("button", { name: /next|selanjutnya|berikutnya/i }).first()
  if (await next.isEnabled().catch(() => false)) {
    await next.click()
    await expect.poll(() => reports.some((q) => /offset=25/.test(q)), { timeout: 15_000 }).toBe(true)
  }

  // Stok rendah juga lewat master.
  await page.getByRole("tab", { name: /laporan stok|stock reports/i }).click()
  await page.getByRole("tab", { name: /stok rendah|low stock/i }).click()
  await expect.poll(() => reports.some((q) => q.includes("view=low-stock")), { timeout: 15_000 }).toBe(true)

  expect(pagedInventory, `tidak ada unduhan katalog penuh: ${pagedInventory.length} halaman`).toHaveLength(0)
})
