/**
 * Browser server-only: a failed load from the master shows an error + retry, never an empty state
 * that reads like "no data" (#253 follow-up B6–B8).
 */
import { expect, test } from "@playwright/test"
import { pairAndLogin, stack } from "./support/app.ts"

test.describe.serial("load states when the master is unreachable", () => {
  test("dashboard stock card: connection error, retry restores counts (B7)", async ({ page }) => {
    let failStats = true
    await page.route(/\/pos\/catalog\/stats/, (route) => (failStats ? route.abort("connectionrefused") : route.continue()))
    await pairAndLogin(page)
    await page.goto(`${stack().base}/dashboard`)
    const card = page.locator("[data-slot=card]", { hasText: "Peringatan stok" }).first()
    await expect(card.getByText("Tidak terhubung ke PC master")).toBeVisible({ timeout: 30_000 })
    await expect(card.getByText("Belum ada SKU")).toHaveCount(0)
    failStats = false
    await card.getByRole("button", { name: "Coba lagi" }).click()
    await expect(card.getByText(/SKU aktif|Belum ada SKU/)).toBeVisible({ timeout: 30_000 })
    await expect(card.getByText("Tidak terhubung ke PC master")).toHaveCount(0)
  })

  // The SO / quotation / PO line pickers share InventoryProductPicker; SO and quotations are off by
  // default in the minimarket profile, so the shared picker is exercised on the PO form.
  test("item picker (shared by SO/quotation): error + retry instead of an empty list (B6)", async ({ page }) => {
    await pairAndLogin(page)
    let failSearch = true
    await page.route(/\/pos\/catalog\?/, (route) => (failSearch ? route.abort("connectionrefused") : route.continue()))
    await page.goto(`${stack().base}/procurement/purchase-orders/new`)
    const picker = page.getByPlaceholder("Cari nama / SKU…").first()
    await picker.fill("Produk")
    const error = page.getByTestId("product-search-error")
    await expect(error).toBeVisible({ timeout: 15_000 })
    await expect(error).toContainText("Gagal memuat barang dari PC master")
    failSearch = false
    await error.getByRole("button", { name: "Coba lagi" }).click()
    await expect(page.getByTestId("product-search-error")).toHaveCount(0, { timeout: 15_000 })
    await expect(page.getByRole("button", { name: /Produk contoh/ }).first()).toBeVisible({ timeout: 15_000 })
  })

  test("stock views: card-vs-balance KPI explains why the number is missing (B8)", async ({ page }) => {
    await pairAndLogin(page)
    await page.goto(`${stack().base}/inventory/stock`)
    const kpi = page.locator("[data-slot=card]", { hasText: "Barang selisih kartu vs saldo" }).first()
    await expect(kpi.getByTestId("mismatch-unavailable")).toHaveText("Dibutuhkan koneksi ke PC master", { timeout: 30_000 })
    await expect(kpi).toContainText("hanya ada di PC master")
  })
})
