/**
 * Ukur beban halaman modul (katalog penuh) di browser HP server-only, 30k SKU.
 * Jalankan: E2E_SKU=30000 pnpm --filter @starter/web test:e2e e2e/phone-modules.spec.ts
 */
import { pbkdf2Sync, randomBytes } from "node:crypto"
import { expect, test } from "@playwright/test"
import { api, stack } from "./support/app.ts"
import { longTasksSince, now, observeLongTasks, throttleCpu, topPaths, trackApi } from "./support/metrics.ts"

const PASSWORD = "rahasia123"
const ROUTES = (process.env.PHONE_ROUTES ?? "/inventory,/inventory/stock,/inventory/stock-taking,/procurement/purchase-orders,/procurement/goods-receipt,/sales/orders,/manufacturing/bom,/sales/reports,/dashboard").split(",")

test("modul di HP server-only", async ({ browser }) => {
  test.setTimeout(Number(process.env.SIM_TIMEOUT_MS ?? 200_000))
  const { base } = stack()
  const salt = randomBytes(16).toString("hex")
  const hash = pbkdf2Sync(PASSWORD, Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex")
  await api("/collections/auth_accounts", {
    method: "POST",
    body: JSON.stringify({ id: "acc-phone", email: "phone@toko.id", username: "phone", name: "phone", role: "owner", salt, hash }),
  })
  const reg = await api("/devices/browser-registers", { method: "POST", body: JSON.stringify({ label: "HP uji" }) })
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  await observeLongTasks(page)
  await throttleCpu(page, Number(process.env.PHONE_CPU ?? 4))
  await page.addInitScript(() => sessionStorage.setItem("starter.runtime.force-browser-server-only", "1"))
  await page.goto(`${base}/pair-browser`)
  await page.locator("#browser-claim-code").fill(reg.body.claimCode as string)
  await page.getByRole("button", { name: /pasang|hubungkan|daftar|pair|lanjut/i }).first().click()
  await page.locator("#login").waitFor({ state: "visible", timeout: 60_000 })
  await page.locator("#login").fill("phone")
  await page.locator("#password").fill(PASSWORD)
  await page.locator("form button[type=submit]").first().click()
  await expect(page).not.toHaveURL(/\/login|\/pair-browser/, { timeout: 60_000 })
  page.on("pageerror", (e) => console.log(`[phone] pageerror ${String(e).slice(0, 300)}`))
  page.on("console", (m) => (m.type() === "error") && console.log(`[phone] console ${m.text().slice(0, 300)}`))

  // Watchdog: denyut halaman tiap 5 dtk; bila mati >8 dtk ambil stack JS lewat Debugger.pause.
  const t00 = Date.now()
  let watchdogDone = false
  const watchdog = (async () => {
    while (!watchdogDone) {
      await new Promise((r) => setTimeout(r, 5000))
      const ok = await Promise.race([page.evaluate(() => 1).catch(() => 0), new Promise<number>((r) => setTimeout(() => r(0), 8000))])
      if (ok || watchdogDone) continue
      console.log(`[phone] WATCHDOG halaman mati pada t=${Math.round((Date.now() - t00) / 1000)}s`)
      try {
        const cdp = await ctx.newCDPSession(page)
        await cdp.send("Debugger.enable")
        const paused = new Promise<{ callFrames: Array<{ functionName: string; url: string; location: { lineNumber: number; columnNumber: number } }> }>((resolve) => cdp.once("Debugger.paused", resolve as never))
        await cdp.send("Debugger.pause")
        const ev = await Promise.race([paused, new Promise<null>((r) => setTimeout(() => r(null), 15_000))])
        console.log(`[phone] stack ${JSON.stringify(ev ? ev.callFrames.slice(0, 14).map((f) => `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.location.lineNumber}:${f.location.columnNumber}`) : "tak ada")}`)
      } catch (e) {
        console.log(`[phone] pause gagal ${String(e).slice(0, 120)}`)
      }
      return
    }
  })()
  void watchdog

  const invUrls: string[] = []
  page.on("request", (r) => {
    const u = r.url()
    if (/\/collections\/inventory/.test(u) && invUrls.length < 6) invUrls.push(u.replace(/^https?:\/\/[^/]+/, ""))
  })
  // Boot pertama terjadi di halaman pairing (tanpa token → hydrate nonaktif); pemakai nyata membuka ulang.
  await page.reload({ waitUntil: "load" })
  await page.waitForTimeout(3000)
  const net = trackApi(page)
  for (const route of ROUTES) {
    const mark = net.mark()
    const t0 = await now(page)
    const s = Date.now()
    // Navigasi di dalam SPA (bukan reload) seperti pemakai sungguhan.
    // Tanpa await: bila render rute membekukan thread, evaluate ini tidak kembali.
    void page.evaluate((r) => {
      window.history.pushState({}, "", r)
      window.dispatchEvent(new PopStateEvent("popstate"))
    }, route).catch(() => {})
    await page.waitForTimeout(500)
    await page.locator("[data-testid=module-data-gate]").waitFor({ state: "detached", timeout: 30_000 }).catch(() => {})
    const ms = Date.now() - s
    await page.waitForTimeout(Number(process.env.PHONE_SETTLE_MS ?? 8000))
    // Halaman beku = evaluate tidak kembali; jangan biarkan tes menggantung.
    await page.waitForTimeout(Number(process.env.PHONE_LATE_MS ?? 10_000))
    const alive = await Promise.race([page.evaluate(() => 1), new Promise<number>((r) => setTimeout(() => r(0), 20_000))])
    if (!alive) {
      console.log(`[phone] ${route} BEKU >20 dtk setelah ${ms} ms`)
      try {
        const cdp = await ctx.newCDPSession(page)
        await cdp.send("Debugger.enable")
        const paused = new Promise<{ callFrames: Array<{ functionName: string; url: string; location: { lineNumber: number; columnNumber: number } }> }>((resolve) => cdp.once("Debugger.paused", resolve as never))
        await cdp.send("Debugger.pause")
        const ev = await Promise.race([paused, new Promise<null>((r) => setTimeout(() => r(null), 15_000))])
        console.log(`[phone] stack ${JSON.stringify(ev ? ev.callFrames.slice(0, 12).map((f) => `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.location.lineNumber}:${f.location.columnNumber}`) : "tak ada")}`)
      } catch (e) {
        console.log(`[phone] pause gagal ${String(e).slice(0, 120)}`)
      }
      break
    }
    const lt = await longTasksSince(page, t0)
    const heap = await page.evaluate(() => Math.round(((performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? 0) / 1048576))
    const gate = await page.evaluate(() => `${location.pathname} | ${document.querySelector("[data-testid=module-data-gate]")?.getAttribute("data-status") ?? "-"} | ${(document.querySelector("h1,h2")?.textContent ?? "").slice(0, 40)}`)
    await page.screenshot({ path: `e2e/.results/phone-${route.replace(/\W+/g, "_")}.png` }).catch(() => {})
    const by = net.since(mark).byPath
    console.log(`[phone] ${route} ${JSON.stringify({ ms, gate, longTasks: lt, heapMB: heap, page: by["GET /pos/catalog/page"] ?? 0, stats: by["GET /pos/catalog/stats"] ?? 0, inv: by["GET /collections/inventory"] ?? 0, top: topPaths(by) })}`)
  }
  watchdogDone = true
  console.log(`[phone] inventory urls ${JSON.stringify(invUrls)}`)
  await Promise.race([ctx.close(), new Promise((r) => setTimeout(r, 5000))])
})
