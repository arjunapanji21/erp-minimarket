/** Penerimaan barang langsung: pemasok baru → baris SKU → simpan & posting → stok master naik tepat. */
import { expect, test } from "@playwright/test"
import { api, pairAndLogin } from "./support/app.ts"

async function qty(id: string): Promise<number> {
  return (await api(`/collections/inventory/${id}`)).body.quantity as number
}

test("GR langsung: posting menaikkan stok master sebesar qty diterima", async ({ page }) => {
  const i = 300 + Math.floor(Math.random() * 2000)
  const id = `sku-${i}`
  const sku = `SKU${String(i).padStart(6, "0")}`
  await pairAndLogin(page)
  const before = await qty(id)

  await page.goto(page.url().replace(/\/[^/]*$/, "") + "/procurement/goods-receipt/new")
  await page.getByText("Pilih atau buat pemasok").first().click()
  await page.getByPlaceholder("Cari pemasok…").fill(`Vendor E2E ${i}`)
  await page.locator("[role=dialog] span", { hasText: `Vendor E2E ${i}` }).first().click()

  await page.locator("input[placeholder='SKU / barcode + Enter']").fill(sku)
  await page.keyboard.press("Enter")
  const numbers = page.locator("tbody input[type=number]")
  await numbers.first().waitFor({ timeout: 15_000 })
  await numbers.nth(0).fill("10000") // harga modal
  await numbers.nth(3).fill("5") // diterima

  await page.getByRole("button", { name: "Simpan & posting" }).click()
  await expect.poll(() => qty(id), { timeout: 30_000, message: "stok naik 5" }).toBe(before + 5)
})
