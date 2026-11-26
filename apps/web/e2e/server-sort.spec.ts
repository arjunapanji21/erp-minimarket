/**
 * Browser server-only: server-paged tables (Master Item) sort on the master — the whole catalog is
 * sorted before the page is cut, never one page (#253 follow-up, B2).
 */
import { expect, test } from "@playwright/test"
import { api, pairAndLogin, stack } from "./support/app.ts"

test.describe.serial("server-paged sort", () => {
  test("Master Item: column sort is sent to the master and covers the whole catalog", async ({ page }) => {
    test.setTimeout(120_000)
    await pairAndLogin(page)
    await page.reload({ waitUntil: "load" })
    const sorts: string[] = []
    page.on("request", (r) => {
      const u = new URL(r.url())
      if (u.pathname.endsWith("/pos/catalog/page")) sorts.push(u.searchParams.get("sort") ?? "")
    })
    await page.goto(`${stack().base}/inventory`)
    await expect(page.getByRole("heading", { name: "Master Item (SKU)" })).toBeVisible({ timeout: 30_000 })
    const table = page.locator("table").first()
    const header = table.locator("thead")
    await expect(table.getByText(/Produk contoh nomor/).first()).toBeVisible({ timeout: 30_000 })

    // Numeric column: the master receives the sort (direction picked by the table).
    await header.getByRole("button", { name: "Stok", exact: true }).click()
    await expect.poll(() => sorts.at(-1), { timeout: 15_000 }).toMatch(/^quantity(:desc)?$/)

    // Product name ascending, then descending: page 1 holds the global first/last name.
    await header.getByRole("button", { name: "Produk", exact: true }).click()
    await expect.poll(() => sorts.at(-1), { timeout: 15_000 }).toBe("name")
    const asc = await api("/pos/catalog/page?limit=1&sort=name")
    expect(asc.body.sort).toBe("name:asc")
    await expect(table.getByText(asc.body.items[0].name, { exact: true }).first()).toBeVisible({ timeout: 15_000 })

    await header.getByRole("button", { name: "Produk", exact: true }).click()
    await expect.poll(() => sorts.at(-1), { timeout: 15_000 }).toBe("name:desc")
    const desc = await api("/pos/catalog/page?limit=1&sort=name:desc")
    await expect(table.getByText(desc.body.items[0].name, { exact: true }).first()).toBeVisible({ timeout: 15_000 })

    // Columns the master cannot sort by are not sortable here (no page-local sort).
    await expect(header.getByRole("button", { name: "Publik", exact: true })).toHaveCount(0)
  })
})
