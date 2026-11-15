/**
 * Master Item di browser server-only: daftar/total/facet datang per halaman dari master.
 * Jalankan: E2E_SKU=30000 pnpm --filter @starter/web test:e2e e2e/inventory-master-remote.spec.ts
 */
import { expect, test } from "@playwright/test"
import { api, pairAndLogin, stack } from "./support/app.ts"
import { trackApi } from "./support/metrics.ts"

test.describe.serial("Master Item server-only", () => {
  test("cari, paginasi, edit, SKU kembar, ekspor", async ({ page }) => {
    test.setTimeout(240_000)
    await pairAndLogin(page)
    // Boot pertama terjadi di halaman pairing (tanpa token → hydrate nonaktif); buka ulang seperti pemakai nyata.
    await page.reload({ waitUntil: "load" })
    const net = trackApi(page)
    let hydratePages = 0
    page.on("request", (r) => {
      const u = r.url()
      if (/\/collections\/inventory\?/.test(u) && !/limit=1(&|$)/.test(u)) hydratePages++
    })
    await page.goto(`${stack().base}/inventory`)
    await expect(page.getByRole("heading", { name: "Master Item (SKU)" })).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText(/30001 SKU|30\.001 SKU/)).toBeVisible({ timeout: 30_000 })

    // Tanpa hydrate katalog penuh.
    const initial = net.since(0).byPath
    expect(hydratePages).toBe(0)
    expect(initial["GET /pos/catalog/page"] ?? 0).toBeGreaterThan(0)

    // Cari dengan kode tepat → satu baris.
    const search = page.getByPlaceholder(/Cari nama, SKU, barcode/)
    await search.fill("SKU000123")
    await expect(page.getByText("Produk contoh nomor 123", { exact: true })).toBeVisible({ timeout: 15_000 })

    // Paginasi: halaman berikutnya memuat baris lain dari master.
    await search.fill("")
    await expect(page.getByText("Produk contoh nomor 29999", { exact: true })).toBeVisible({ timeout: 15_000 })
    await page.getByRole("button", { name: /next|berikut|selanjutnya/i }).first().click()
    await expect(page.getByText("Produk contoh nomor 29999", { exact: true })).toBeHidden({ timeout: 15_000 })
    await expect(page.getByText("Produk contoh nomor 29974", { exact: true })).toBeVisible({ timeout: 15_000 })

    // Edit nama → tersimpan di master.
    await search.fill("SKU000123")
    const row = page.getByRole("row", { name: /SKU000123/ })
    await expect(row).toBeVisible({ timeout: 15_000 })
    await row.getByRole("button", { name: "Buka menu" }).click()
    await page.getByRole("menuitem", { name: "Edit" }).click()
    const name = page.locator("#inv-name")
    await expect(name).toHaveValue("Produk contoh nomor 123")
    await name.fill("Produk diedit di HP")
    await page.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(page.getByText("Produk diedit di HP", { exact: true })).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(async () => (await api("/collections/inventory/sku-123")).body?.name, { timeout: 20_000 })
      .toBe("Produk diedit di HP")
    // Baris lain tidak terganggu (tidak ada penghapusan massal akibat himpunan kecil).
    const count = await api("/pos/catalog/stats")
    expect(count.body.total).toBeGreaterThanOrEqual(30000)

    // SKU kembar (milik item lain di luar halaman) ditolak.
    await row.getByRole("button", { name: "Buka menu" }).click()
    await page.getByRole("menuitem", { name: "Edit" }).click()
    await page.locator("#inv-sku").fill("SKU000124")
    await page.getByRole("button", { name: "Simpan Perubahan" }).click()
    await expect(page.getByText(/sudah|duplikat|dipakai/i).first()).toBeVisible({ timeout: 15_000 })
    expect((await api("/collections/inventory/sku-123")).body?.sku).toBe("SKU000123")

    // Ekspor CSV memuat seluruh katalog dari master (aksi eksplisit) dan berisi semua baris.
    await page.keyboard.press("Escape")
    await expect(page.locator("#inv-name")).toBeHidden({ timeout: 10_000 })
    await search.fill("")
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 120_000 }),
      (async () => {
        await page.getByRole("button", { name: "Ekspor" }).click()
        await page.getByRole("menuitem", { name: /CSV untuk impor ulang/ }).click()
      })(),
    ])
    const path = await download.path()
    const { readFileSync } = await import("node:fs")
    const lines = readFileSync(path, "utf8").split(/\r?\n/).filter(Boolean)
    expect(lines.length).toBeGreaterThanOrEqual(30000)
    expect(lines.some((l) => l.includes("Produk diedit di HP"))).toBe(true)
  })
})
