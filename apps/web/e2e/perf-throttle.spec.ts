/**
 * Deteksi area throttle/jank untuk klien browser (3000 SKU): long task di main thread,
 * jumlah request saat login/idle, dan responsivitas ketikan. Angka dicetak ke output;
 * ambang bisa disetel lewat env agar CI bisa memperketat.
 */
import { expect, test } from "@playwright/test"
import { openPos, pairAndLogin, POS_SEARCH, stack } from "./support/app.ts"
import { longTasksSince, now, observeLongTasks, throttleCpu, topPaths, trackApi } from "./support/metrics.ts"

const num = (name: string, fallback: number) => Number(process.env[name] ?? fallback)
const BUDGET = {
  loginRequests: num("E2E_BUDGET_LOGIN_REQUESTS", 120),
  maxLongTaskMs: num("E2E_BUDGET_MAX_LONGTASK_MS", 400),
  tbtMs: num("E2E_BUDGET_TBT_MS", 1500),
  idleRequestsPerMin: num("E2E_BUDGET_IDLE_REQ_PER_MIN", 30),
  typingMaxLongTaskMs: num("E2E_BUDGET_TYPING_LONGTASK_MS", 200),
}

function report(label: string, data: Record<string, unknown>) {
  console.log(`[perf] ${label}: ${JSON.stringify(data)}`)
}

test.describe.serial("throttle", () => {
  test("login → dashboard: jumlah request dan long task terkendali", async ({ page }) => {
    await observeLongTasks(page)
    await throttleCpu(page)
    const net = trackApi(page)
    const t0 = await now(page).catch(() => 0)
    await pairAndLogin(page)
    await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {})
    const lt = await longTasksSince(page, t0)
    const reqs = net.since(0)
    report("login", { requests: reqs.count, top: topPaths(reqs.byPath), longTasks: lt })
    expect.soft(reqs.count, `request saat login (${topPaths(reqs.byPath)})`).toBeLessThanOrEqual(BUDGET.loginRequests)
    expect.soft(lt.max, "long task terpanjang saat login").toBeLessThanOrEqual(BUDGET.maxLongTaskMs)
    expect.soft(lt.total, "total blocking time saat login").toBeLessThanOrEqual(BUDGET.tbtMs)
  })

  test("POS 3000 SKU: katalog siap tanpa membekukan UI, lalu idle tenang", async ({ page }) => {
    test.setTimeout(150_000)
    await observeLongTasks(page)
    await throttleCpu(page)
    const net = trackApi(page)
    await pairAndLogin(page)
    await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {})
    const start = await now(page)
    const startedAt = Date.now()
    await openPos(page)
    await page.locator(POS_SEARCH).fill("SKU000010")
    await page.getByText("Produk contoh nomor 10").first().waitFor({ timeout: 60_000 })
    const catalogMs = Date.now() - startedAt
    const lt = await longTasksSince(page, start)
    report("pos-katalog", { catalogMs, longTasks: lt })
    expect.soft(lt.max, "long task terpanjang saat katalog POS dibangun").toBeLessThanOrEqual(BUDGET.maxLongTaskMs)

    // Idle 30 detik: tidak boleh ada badai polling.
    await page.waitForTimeout(2000)
    const mark = net.mark()
    const idleStart = await now(page)
    await page.waitForTimeout(30_000)
    const idle = net.since(mark)
    const idleLt = await longTasksSince(page, idleStart)
    const perMin = idle.count * 2
    report("pos-idle-30s", { requests: idle.count, perMin, top: topPaths(idle.byPath), longTasks: idleLt })
    expect.soft(perMin, `request/menit saat idle (${topPaths(idle.byPath)})`).toBeLessThanOrEqual(BUDGET.idleRequestsPerMin)
    expect.soft(idleLt.max, "long task saat idle").toBeLessThanOrEqual(BUDGET.maxLongTaskMs)
  })

  test("ketik di pencarian POS tidak memicu long task panjang", async ({ page }) => {
    test.setTimeout(120_000)
    await observeLongTasks(page)
    await throttleCpu(page)
    await pairAndLogin(page)
    await openPos(page)
    await page.locator(POS_SEARCH).fill("SKU000010")
    await page.getByText("Produk contoh nomor 10").first().waitFor({ timeout: 60_000 })
    await page.locator(POS_SEARCH).fill("")
    const start = await now(page)
    const typed = "produk contoh nomor 1234"
    const t0 = Date.now()
    await page.locator(POS_SEARCH).pressSequentially(typed, { delay: 40 })
    const typingMs = Date.now() - t0
    const lt = await longTasksSince(page, start)
    report("pos-typing", { chars: typed.length, typingMs, expectedMs: typed.length * 40, longTasks: lt })
    expect.soft(lt.max, "long task terpanjang saat mengetik").toBeLessThanOrEqual(BUDGET.typingMaxLongTaskMs)
  })

  test("Master Item 3000 SKU: pencarian dan tab tetap responsif", async ({ page }) => {
    test.setTimeout(120_000)
    await observeLongTasks(page)
    await throttleCpu(page)
    await pairAndLogin(page)
    await page.goto(`${stack().base}/inventory`)
    const n = stack().skuCount + 1 // + item stok tipis dari seed
    await page.getByText(new RegExp(`(${n}|${n.toLocaleString("id-ID")}) SKU`)).first().waitFor({ timeout: 120_000 })
    const start = await now(page)
    const box = page.getByPlaceholder(/cari/i).first()
    await box.pressSequentially("nomor 29", { delay: 40 })
    await page.waitForTimeout(800)
    const lt = await longTasksSince(page, start)
    report("inventory-search", { longTasks: lt })
    expect.soft(lt.max, "long task terpanjang saat mencari di Master Item").toBeLessThanOrEqual(BUDGET.maxLongTaskMs)
  })

  test("banner 'Data toko belum lengkap' hilang setelah katalog siap", async ({ page }) => {
    test.setTimeout(150_000)
    await pairAndLogin(page)
    await openPos(page)
    await page.locator(POS_SEARCH).fill("SKU000010")
    await page.getByText("Produk contoh nomor 10").first().waitFor({ timeout: 60_000 })
    const t0 = Date.now()
    const banner = page.getByText(/Data toko di PC ini belum lengkap/)
    let visibleFor = 0
    while (Date.now() - t0 < 60_000) {
      if (!(await banner.isVisible().catch(() => false))) break
      await page.waitForTimeout(1000)
    }
    visibleFor = Date.now() - t0
    report("banner-belum-lengkap", { stillVisibleMsAfterCatalogReady: visibleFor, hidden: visibleFor < 60_000 })
    expect.soft(visibleFor, "banner menyesatkan: katalog sudah tampil tapi banner 'belum lengkap' masih ada").toBeLessThan(30_000)
  })
})
