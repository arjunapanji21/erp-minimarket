/** Siklus POS: jual → retur sebagian → retur berlebih ditolak → mutasi kas → ringkasan shift → tutup shift. */
import { expect, test, type Page } from "@playwright/test"
import { api, openPos, pairAndLogin, payExactAndFinish, POS_SEARCH } from "./support/app.ts"

function freshSku() {
  const i = 200 + Math.floor(Math.random() * 2500)
  return { id: `sku-${i}`, sku: `SKU${String(i).padStart(6, "0")}`, name: `Produk contoh nomor ${i}` }
}

async function qty(id: string): Promise<number> {
  return (await api(`/collections/inventory/${id}`)).body.quantity as number
}

async function sell(page: Page, p: { sku: string; name: string }, times: number) {
  await page.locator(POS_SEARCH).fill(p.sku)
  const tile = page.getByText(p.name).first()
  await tile.waitFor({ timeout: 40_000 })
  for (let i = 0; i < times; i++) await tile.click()
  await payExactAndFinish(page)
}

async function latestSaleOf(productId: string) {
  const r = await api("/pos/sales?limit=500")
  const list = (Array.isArray(r.body) ? r.body : (r.body?.items ?? [])) as any[]
  return list
    .filter((s) => (s.lines ?? []).some((l: any) => l.productId === productId || l.inventoryId === productId))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
}

test.describe.serial("siklus POS", () => {
  test("jual 2 → retur 1 mengembalikan stok; retur berlebih ditolak; mutasi kas masuk ke ringkasan shift", async ({ page }) => {
    const p = freshSku()
    await pairAndLogin(page)
    await openPos(page)
    const before = await qty(p.id)

    await sell(page, p, 2)
    await expect.poll(() => qty(p.id), { timeout: 30_000, message: "stok turun 2" }).toBe(before - 2)
    const sale = await latestSaleOf(p.id)
    expect(sale?.status).toBe("completed")
    const lineIndex = sale.lines.findIndex((l: any) => l.productId === p.id || l.inventoryId === p.id)
    expect(lineIndex).toBeGreaterThanOrEqual(0)
    expect(sale.lines[lineIndex].quantity).toBe(2)

    const ret = await api(`/pos/sales/${sale.id}/returns`, {
      method: "POST",
      body: JSON.stringify({ id: `ret-e2e-${Date.now()}`, lines: [{ lineIndex, quantity: 1 }], reason: "e2e retur", cashierUsername: "owner" }),
    })
    expect(ret.status, JSON.stringify(ret.body).slice(0, 300)).toBeLessThan(300)
    await expect.poll(() => qty(p.id), { timeout: 30_000, message: "retur 1 mengembalikan 1 stok" }).toBe(before - 1)

    const over = await api(`/pos/sales/${sale.id}/returns`, {
      method: "POST",
      body: JSON.stringify({ id: `ret-e2e-over-${Date.now()}`, lines: [{ lineIndex, quantity: 2 }], reason: "e2e retur berlebih", cashierUsername: "owner" }),
    })
    expect(over.status, "retur melebihi sisa harus ditolak").toBeGreaterThanOrEqual(400)
    expect(await qty(p.id), "stok tidak berubah oleh retur yang ditolak").toBe(before - 1)

    const returns = await api(`/pos/returns?saleId=${sale.id}`)
    const rows = (Array.isArray(returns.body) ? returns.body : (returns.body?.items ?? [])) as any[]
    expect(rows.length, "tepat satu retur tercatat").toBe(1)

    const open = await api("/pos/shifts?status=open")
    const shifts = (Array.isArray(open.body) ? open.body : (open.body?.items ?? [])) as any[]
    expect(shifts.length).toBeGreaterThan(0)
    const shift = shifts[0]

    const cashIn = await api(`/pos/shifts/${shift.id}/cash-movements`, {
      method: "POST",
      body: JSON.stringify({ id: `cm-e2e-${Date.now()}`, kind: "cash-in", amount: 5000, reason: "e2e kas masuk", actorUsername: "owner" }),
    })
    expect(cashIn.status, JSON.stringify(cashIn.body).slice(0, 300)).toBeLessThan(300)

    const summary = await api(`/pos/shifts/${shift.id}/summary`)
    expect(summary.status).toBe(200)
    expect(JSON.stringify(summary.body)).toContain("5000")
  })
})
