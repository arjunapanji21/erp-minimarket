/** Validasi logika POS end-to-end: stok, pencatatan penjualan, anti-dobel, oversell, dua kasir. */
import { expect, test, type Page } from "@playwright/test"
import { api, openPos, pairAndLogin, payExactAndFinish, POS_SEARCH } from "./support/app.ts"

async function inventoryQty(id: string): Promise<number> {
  return (await api(`/collections/inventory/${id}`)).body.quantity as number
}

/** Penjualan yang memuat produk tertentu (terisolasi dari tes lain yang berbagi stack). */
async function salesOf(productId: string) {
  const r = await api("/pos/sales?limit=500")
  const list = (Array.isArray(r.body) ? r.body : (r.body?.items ?? [])) as any[]
  return list.filter((s) => (s.lines ?? []).some((l: any) => l.productId === productId || l.inventoryId === productId))
}

/** SKU acak per pemakaian; asersi memakai selisih sebelum/sesudah sehingga tabrakan pun aman. */
function freshSku() {
  const i = 100 + Math.floor(Math.random() * 2800)
  return { index: i, id: `sku-${i}`, sku: `SKU${String(i).padStart(6, "0")}`, name: `Produk contoh nomor ${i}` }
}

async function addToCart(page: Page, sku: string, name: string, times = 1) {
  await page.locator(POS_SEARCH).fill(sku)
  const tile = page.getByText(name).first()
  await tile.waitFor({ timeout: 40_000 })
  for (let i = 0; i < times; i++) await tile.click()
}

test.describe.serial("POS", () => {
  test("penjualan tunai: stok master turun tepat dan nota tercatat sekali", async ({ page }) => {
    const p = freshSku()
    await pairAndLogin(page)
    await openPos(page)
    const before = await inventoryQty(p.id)
    const salesBefore = (await salesOf(p.id)).length
    await addToCart(page, p.sku, p.name)
    await payExactAndFinish(page)
    await expect.poll(() => inventoryQty(p.id), { timeout: 30_000, message: "stok master harus turun 1" }).toBe(before - 1)
    const list = (await salesOf(p.id)).slice(salesBefore)
    expect(list.length, "tepat satu penjualan tercatat").toBe(1)
    const sale = (await salesOf(p.id)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
    expect(sale.status).toBe("completed")
    expect(sale.total).toBe(Math.round(sale.subtotal * 1.11))
  })

  test("klik Selesaikan ganda tidak membuat penjualan dobel", async ({ page }) => {
    test.fail(true, "bug #145: completeSale() tanpa penjaga re-entrancy")
    const p = freshSku()
    await pairAndLogin(page)
    await openPos(page)
    const before = await inventoryQty(p.id)
    const salesBefore = (await salesOf(p.id)).length
    await addToCart(page, p.sku, p.name)
    await page.getByRole("button", { name: /^Bayar/ }).click()
    const dialog = page.getByRole("dialog")
    await dialog.getByRole("button", { name: /^Rp [\d.]+$/ }).first().click()
    // Dua event klik dalam satu frame (sebelum React sempat render ulang) = klik ganda tercepat.
    await dialog.getByRole("button", { name: "Selesaikan Penjualan" }).evaluate((el) => {
      ;(el as HTMLButtonElement).click()
      ;(el as HTMLButtonElement).click()
    })
    await page.waitForTimeout(6000)
    const list = (await salesOf(p.id)).slice(salesBefore)
    expect(list.length, `satu klik ganda = satu nota (saleNo: ${list.map((s) => s.saleNo).join(", ")})`).toBe(1)
    expect(await inventoryQty(p.id), "stok tidak terpotong dua kali").toBe(before - 1)
  })

  test("oversell: penjualan tetap tercatat, stok negatif ditandai exception stock-shortage", async ({ page }) => {
    await pairAndLogin(page)
    await openPos(page)
    const salesBefore = (await salesOf("sku-low")).length
    const qtyBefore = await inventoryQty("sku-low")
    await addToCart(page, "LOW0001", "Produk stok tipis", 3)
    await expect(page.getByText(/Stok kurang/)).toBeVisible()
    await payExactAndFinish(page)
    await expect.poll(() => inventoryQty("sku-low"), { timeout: 30_000 }).toBe(qtyBefore - 3)
    expect((await salesOf("sku-low")).length - salesBefore, "nota tidak hilang walau stok kurang").toBe(1)
    const ex = (await api("/pos/exceptions")).body as any[]
    expect(ex.some((e) => e.type === "stock-shortage"), "exception stock-shortage tercatat").toBe(true)
  })

  test("dua kasir menjual SKU sama bersamaan: stok turun tepat 2, dua nota", async ({ browser }) => {
    const p = freshSku()
    const ctxs = [await browser.newContext(), await browser.newContext()]
    const pages = await Promise.all(ctxs.map((c) => c.newPage()))
    for (const pg of pages) {
      await pairAndLogin(pg)
      await openPos(pg)
      await addToCart(pg, p.sku, p.name)
    }
    const before = await inventoryQty(p.id)
    const salesBefore = (await salesOf(p.id)).length
    await Promise.all(pages.map((pg) => payExactAndFinish(pg)))
    await expect.poll(() => inventoryQty(p.id), { timeout: 30_000 }).toBe(before - 2)
    await expect.poll(async () => (await salesOf(p.id)).length - salesBefore, { timeout: 30_000 }).toBe(2)
    await Promise.all(ctxs.map((c) => c.close()))
  })
})
