/**
 * Stok opname (halaman khusus): daftar → sesi baru → hitung → simpan & kembali → lanjut → selesai & posting.
 * Desktop 1280x800 dan HP 390x844 (layout, sticky, inputmode, target sentuh), validasi, navigasi, pageerror.
 */
import { expect, test, type Page } from "@playwright/test"
import { api, pairAndLogin, stack } from "./support/app.ts"

const LIST = "/inventory/stock-taking"
const SEARCH = "input[placeholder='Scan atau ketik barcode / SKU / nama…']"

function pick(offset: number) {
  // Avoid SKUs used by other specs (sales/GR) so system qty stays predictable.
  const i = 2400 + offset + Math.floor(Math.random() * 50)
  return { id: `sku-${i}`, sku: `SKU${String(i).padStart(6, "0")}` }
}

async function masterQty(id: string): Promise<number> {
  return (await api(`/collections/inventory/${id}`)).body.quantity as number
}

function collectPageErrors(page: Page): string[] {
  const errors: string[] = []
  page.on("pageerror", (e) => errors.push(String(e).slice(0, 300)))
  return errors
}

async function markDocument(page: Page) {
  await page.evaluate(() => {
    ;(window as unknown as { __e2eDocMark?: number }).__e2eDocMark = 1
  })
}

async function documentMarked(page: Page): Promise<boolean> {
  return page.evaluate(() => (window as unknown as { __e2eDocMark?: number }).__e2eDocMark === 1)
}

async function openList(page: Page) {
  await page.goto(`${stack().base}${LIST}`)
  await expect(page.getByRole("heading", { name: "Stok Opname", exact: true })).toBeVisible({ timeout: 30_000 })
}

/** From the list: "Sesi Baru" → /new → "Buat & Mulai Hitung" → count page. Returns the session id. */
async function createSession(page: Page, note: string): Promise<string> {
  await page.getByRole("button", { name: "Sesi Baru" }).first().click()
  await expect(page).toHaveURL(/\/inventory\/stock-taking\/new$/)
  await expect(page.getByRole("heading", { name: "Stok Opname Baru" })).toBeVisible()
  await page.locator("#st-notes").fill(note)
  await page.getByRole("button", { name: "Buat & Mulai Hitung" }).click()
  await expect(page).toHaveURL(/\/inventory\/stock-taking\/(?!new)[^/]+$/)
  await expect(page.getByRole("heading", { name: "Hitung Stok Opname" })).toBeVisible()
  await page.locator(SEARCH).waitFor({ timeout: 30_000 })
  await expect(page.locator(SEARCH)).toBeEnabled({ timeout: 30_000 })
  return page.url().split("/").pop()!
}

/** Search by SKU + Enter, enter qty on the numpad, save. */
async function countBySku(page: Page, sku: string, qty: string) {
  await page.locator(SEARCH).fill(sku)
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await expect(dialog.getByText("Input Jumlah Fisik")).toBeVisible()
  for (const d of qty) await dialog.getByRole("button", { name: d, exact: true }).click()
  await dialog.getByRole("button", { name: "Simpan", exact: true }).click()
  await expect(dialog).toBeHidden()
}

function lineRow(page: Page, sku: string) {
  return page.locator("div.relative.rounded-lg", { hasText: `SKU: ${sku}` }).first()
}

test.describe("stok opname", () => {
  test("desktop 1280x800: buat, hitung, simpan, lanjut, selesai & posting", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = collectPageErrors(page)
    await pairAndLogin(page)
    const a = pick(0)
    const b = pick(50)
    const beforeA = await masterQty(a.id)
    const beforeB = await masterQty(b.id)

    await openList(page)
    const id = await createSession(page, "E2E desktop")

    // Short count: variance with sign and text label.
    await countBySku(page, a.sku, String(beforeA - 3))
    const rowA = lineRow(page, a.sku)
    await expect(rowA).toContainText("−3")
    await expect(rowA).toContainText("Kurang")

    // Save & return; session still counting in the list.
    await page.getByRole("button", { name: "Simpan & Kembali" }).click()
    await expect(page).toHaveURL(new RegExp(`${LIST}$`))
    const listRow = page.locator("tbody tr", { hasText: "Sedang dihitung" }).first()
    await expect(listRow).toBeVisible()

    // Reopen via SPA (number link) and continue with a surplus count.
    await page.goto(`${stack().base}${LIST}/${id}`)
    await expect(page.getByRole("heading", { name: "Hitung Stok Opname" })).toBeVisible()
    await expect(lineRow(page, a.sku)).toContainText("Kurang")
    await expect(page.locator(SEARCH)).toBeEnabled({ timeout: 30_000 })
    await countBySku(page, b.sku, String(beforeB + 2))
    const rowB = lineRow(page, b.sku)
    await expect(rowB).toContainText("+2")
    await expect(rowB).toContainText("Lebih")

    await page.getByRole("button", { name: "Selesai & Posting" }).click()
    await expect(page).toHaveURL(new RegExp(`${LIST}$`))
    await expect(page.locator("tbody tr", { hasText: "Selesai" }).first()).toBeVisible()

    // Reopened session is read-only.
    await page.goto(`${stack().base}${LIST}/${id}`)
    await expect(page.getByRole("heading", { name: "Lihat Stok Opname" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Selesai & Posting" })).toHaveCount(0)

    await expect.poll(() => masterQty(a.id), { timeout: 30_000, message: "stok A turun 3" }).toBe(beforeA - 3)
    await expect.poll(() => masterQty(b.id), { timeout: 30_000, message: "stok B naik 2" }).toBe(beforeB + 2)
    expect(errors, `pageerror: ${errors.join(" | ")}`).toEqual([])
  })

  test("validasi: qty kosong/invalid ditolak, Batal tanpa simpan, sidebar tertutup lalu pulih", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = collectPageErrors(page)
    await pairAndLogin(page)
    const a = pick(100)
    const sidebar = page.locator("div[data-slot=sidebar][data-state]")

    await openList(page)
    await expect(sidebar).toHaveAttribute("data-state", "expanded")
    const rowsBefore = await page.locator("tbody tr", { hasText: "ST-" }).count()

    // Cancel from /new returns to the list without creating a session.
    await page.getByRole("button", { name: "Sesi Baru" }).first().click()
    await expect(page).toHaveURL(/\/new$/)
    await expect(sidebar, "sidebar tertutup saat halaman fokus").toHaveAttribute("data-state", "collapsed")
    await page.getByRole("link", { name: "Batal" }).click()
    await expect(page).toHaveURL(new RegExp(`${LIST}$`))
    await expect(sidebar, "sidebar pulih setelah keluar").toHaveAttribute("data-state", "expanded")
    await expect(page.locator("tbody tr", { hasText: "ST-" })).toHaveCount(rowsBefore)

    await createSession(page, "E2E validasi")
    await expect(sidebar).toHaveAttribute("data-state", "collapsed")

    // Quantity dialog: empty cannot be saved; invalid keyboard value shows a message.
    await page.locator(SEARCH).fill(a.sku)
    await page.keyboard.press("Enter")
    const dialog = page.getByRole("dialog")
    await expect(dialog.getByText("Input Jumlah Fisik")).toBeVisible()
    const save = dialog.getByRole("button", { name: "Simpan", exact: true })
    await expect(save).toBeDisabled()
    await dialog.getByRole("button", { name: "Gunakan Keyboard" }).click()
    const typed = dialog.locator("input[placeholder='Masukkan jumlah']")
    await typed.fill("-2")
    await expect(save).toBeDisabled()
    await expect(dialog.getByText(/Jumlah fisik harus/)).toBeVisible()
    await typed.fill("7")
    await expect(save).toBeEnabled()
    await save.click()
    await expect(dialog).toBeHidden()
    const row = lineRow(page, a.sku)
    await expect(row).toBeVisible()

    // Inline edit: empty value must not silently become 0.
    await row.getByRole("button", { name: /^Ubah qty/ }).click()
    const inline = row.locator("input[inputmode]")
    await inline.fill("")
    await row.getByRole("button", { name: "Simpan qty" }).click()
    await expect(row.getByText(/Jumlah fisik harus/)).toBeVisible()
    await row.getByRole("button", { name: "Batal ubah" }).click()
    await expect(row.locator("p.font-semibold").filter({ hasText: /^7$/ })).toBeVisible()

    // Leaving the count page restores the sidebar.
    await page.getByRole("link", { name: "Kembali" }).click()
    await expect(page).toHaveURL(new RegExp(`${LIST}$`))
    await expect(sidebar).toHaveAttribute("data-state", "expanded")
    expect(errors, `pageerror: ${errors.join(" | ")}`).toEqual([])
  })

  test("navigasi: klik ganda menu & tombol tidak memaksa reload penuh", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    const errors = collectPageErrors(page)
    await pairAndLogin(page)
    await openList(page)
    const rowsBefore = await page.locator("tbody tr", { hasText: "ST-" }).count()
    const doneBefore = await page.locator("tbody tr", { hasText: "Selesai" }).count()
    await markDocument(page)
    const navItem = page.locator("[data-slot=sidebar]").getByRole("button", { name: "Stok Opname" }).first()

    // Double click on the active nav item.
    await navItem.dblclick()
    await page.waitForTimeout(500)
    expect(await documentMarked(page), "tidak reload (menu aktif)").toBe(true)

    // Double click "Sesi Baru" → /new, still the same document.
    await page.getByRole("button", { name: "Sesi Baru" }).first().dblclick()
    await expect(page).toHaveURL(/\/new$/)
    await page.waitForTimeout(500)
    expect(await documentMarked(page), "tidak reload (Sesi Baru)").toBe(true)

    // Double click "Buat & Mulai Hitung": one session, still counting, same document.
    await page.getByRole("button", { name: "Buat & Mulai Hitung" }).dblclick()
    await expect(page).toHaveURL(/\/inventory\/stock-taking\/(?!new)[^/]+$/)
    await page.waitForTimeout(800)
    expect(await documentMarked(page), "tidak reload (Buat & Mulai Hitung)").toBe(true)
    await expect(page.getByRole("heading", { name: "Hitung Stok Opname" })).toBeVisible()
    await expect(page.getByText("Sedang dihitung").first()).toBeVisible()

    // Back via nav item (double click) from the count page.
    await navItem.dblclick()
    await expect(page).toHaveURL(new RegExp(`${LIST}$`))
    await page.waitForTimeout(500)
    expect(await documentMarked(page), "tidak reload (menu dari halaman hitung)").toBe(true)
    await expect(page.locator("tbody tr", { hasText: "ST-" }), "klik ganda membuat satu sesi").toHaveCount(rowsBefore + 1)
    await expect(page.locator("tbody tr", { hasText: "Selesai" }), "sesi baru tidak terposting").toHaveCount(doneBefore)
    expect(errors, `pageerror: ${errors.join(" | ")}`).toEqual([])
  })
})

test.describe("stok opname HP", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })

  async function noHorizontalScroll(page: Page, where: string) {
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }))
    expect(m.sw, `scroll horizontal di ${where}: ${JSON.stringify(m)}`).toBeLessThanOrEqual(m.cw)
  }

  async function minTouch(page: Page, name: string | RegExp, scope = page.locator("body")) {
    const box = await scope.getByRole("button", { name }).first().boundingBox()
    expect(box, `tombol ${String(name)} ada`).not.toBeNull()
    expect(box!.height, `tinggi tombol ${String(name)}`).toBeGreaterThanOrEqual(44)
  }

  test("HP 390x844: alur inti, tanpa scroll horizontal, sticky, inputmode, target sentuh", async ({ page }) => {
    const errors = collectPageErrors(page)
    await pairAndLogin(page)
    const items = [pick(300), pick(350), pick(400), pick(450)]
    const before = await Promise.all(items.map((x) => masterQty(x.id)))

    await openList(page)
    await noHorizontalScroll(page, "daftar")
    await minTouch(page, "Sesi Baru")

    await page.getByRole("button", { name: "Sesi Baru" }).first().click()
    await expect(page).toHaveURL(/\/new$/)
    await noHorizontalScroll(page, "sesi baru")
    await minTouch(page, "Buat & Mulai Hitung")
    await page.getByRole("button", { name: "Buat & Mulai Hitung" }).click()
    await expect(page.getByRole("heading", { name: "Hitung Stok Opname" })).toBeVisible()
    await expect(page.locator(SEARCH)).toBeEnabled({ timeout: 30_000 })
    await noHorizontalScroll(page, "halaman hitung")

    // Quantity dialog on phone: numpad and footer buttons are touch sized.
    await page.locator(SEARCH).fill(items[0]!.sku)
    await page.keyboard.press("Enter")
    const dialog = page.getByRole("dialog")
    await expect(dialog.getByText("Input Jumlah Fisik")).toBeVisible()
    await minTouch(page, "5", dialog)
    await minTouch(page, "Simpan", dialog)
    await dialog.getByRole("button", { name: "Gunakan Keyboard" }).click()
    const typed = dialog.locator("input[placeholder='Masukkan jumlah']")
    expect(await typed.getAttribute("inputmode"), "inputmode qty dialog").toMatch(/^(numeric|decimal)$/)
    await typed.fill(String(before[0]! - 1))
    await dialog.getByRole("button", { name: "Simpan", exact: true }).click()
    await expect(dialog).toBeHidden()
    await expect(lineRow(page, items[0]!.sku)).toContainText("Kurang")

    for (let k = 1; k < items.length; k++) await countBySku(page, items[k]!.sku, String(before[k]!))
    await expect(lineRow(page, items[3]!.sku)).toContainText("Sesuai")
    await noHorizontalScroll(page, "halaman hitung + baris")

    // Inline edit input uses a numeric keypad.
    const firstRow = lineRow(page, items[0]!.sku)
    await firstRow.getByRole("button", { name: /^Ubah qty/ }).click()
    const inline = firstRow.locator("input[type=number]")
    expect(await inline.getAttribute("inputmode")).toMatch(/^(numeric|decimal)$/)
    await firstRow.getByRole("button", { name: "Batal ubah" }).click()

    await page.mouse.move(195, 500)
    await page.mouse.wheel(0, -5000)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(300)
    // Before scrolling: bottom action bar is already on screen (sticky, not at document end).
    const barBefore = await page.getByRole("button", { name: "Selesai & Posting" }).boundingBox()
    expect(barBefore!.y + barBefore!.height, "bar aksi terlihat sebelum scroll").toBeLessThanOrEqual(844)

    // Sticky search stays at the top after scrolling down.
    const cardBefore = (await page.getByText("Total Item", { exact: true }).boundingBox())!.y
    await page.mouse.move(195, 500)
    await page.mouse.wheel(0, 2000)
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForTimeout(300)
    const searchBox = await page.locator(SEARCH).boundingBox()
    expect(searchBox, "kotak cari ada").not.toBeNull()
    expect(searchBox!.y, `kotak cari tetap di atas: y=${searchBox!.y}`).toBeGreaterThanOrEqual(0)
    expect(searchBox!.y, `kotak cari tetap di atas: y=${searchBox!.y}`).toBeLessThan(140)
    const cardAfter = (await page.getByText("Total Item", { exact: true }).boundingBox())!.y
    expect(cardAfter, `halaman benar-benar ter-scroll (${cardBefore} → ${cardAfter})`).toBeLessThan(cardBefore - 100)

    // Sticky bottom bar visible and not covering the last line.
    const bar = page.getByRole("button", { name: "Selesai & Posting" })
    const barBox = await bar.boundingBox()
    expect(barBox, "bar aksi ada").not.toBeNull()
    expect(barBox!.y + barBox!.height, "bar aksi di dalam layar").toBeLessThanOrEqual(844)
    await minTouch(page, "Selesai & Posting")
    await minTouch(page, "Simpan & Kembali")
    const barTop = await page.evaluate(() => {
      const btn = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Selesai & Posting"))
      return btn?.closest("div.sticky")?.getBoundingClientRect().top ?? 0
    })
    const lastBox = await lineRow(page, items[3]!.sku).boundingBox()
    const rows = page.locator("div.relative.rounded-lg", { hasText: "SKU: " })
    const lastRendered = await rows.last().boundingBox()
    expect(lastBox).not.toBeNull()
    expect(lastRendered!.y + lastRendered!.height, `baris terakhir tidak tertutup bar (top=${barTop})`).toBeLessThanOrEqual(barTop + 1)

    // Save & back, reopen, post.
    await page.getByRole("button", { name: "Simpan & Kembali" }).click()
    await expect(page).toHaveURL(new RegExp(`${LIST}$`))
    await noHorizontalScroll(page, "daftar setelah simpan")
    await page.locator("tbody tr", { hasText: "Sedang dihitung" }).first().getByRole("button").first().click()
    await expect(page.getByRole("heading", { name: "Hitung Stok Opname" })).toBeVisible()
    await expect(page.getByRole("button", { name: "Selesai & Posting" })).toBeVisible()
    await page.getByRole("button", { name: "Selesai & Posting" }).click()
    await expect(page).toHaveURL(new RegExp(`${LIST}$`))
    await expect.poll(() => masterQty(items[0]!.id), { timeout: 30_000 }).toBe(before[0]! - 1)
    await expect.poll(() => masterQty(items[1]!.id), { timeout: 30_000 }).toBe(before[1]!)
    expect(errors, `pageerror: ${errors.join(" | ")}`).toEqual([])
  })
})
