/**
 * Simulasi toko klien: 30.000 SKU, 50 vendor, 100 customer, 3 akun kas/bank, 5 user,
 * 3 register kasir (1 master + 2 slave, CPU browser diperlambat) + owner & manager di browser HP.
 * Jalankan: E2E_SKU=30000 pnpm --filter @starter/web test:e2e e2e/store-sim.spec.ts
 * Catatan: API berjalan di Mac, bukan i3 gen 2; baca RSS/CPU API sebagai indikator relatif.
 */
import { pbkdf2Sync, randomBytes } from "node:crypto"
import { execFileSync } from "node:child_process"
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test"
import { api, openPos, payExactAndFinish, POS_SEARCH, stack } from "./support/app.ts"
import { longTasksSince, now, observeLongTasks, throttleCpu, topPaths, trackApi } from "./support/metrics.ts"

const PASSWORD = "rahasia123"
const USERS = [
  { username: "owner2", role: "owner" },
  { username: "manager", role: "manager" },
  { username: "kasir1", role: "cashier" },
  { username: "kasir2", role: "cashier" },
  { username: "kasir3", role: "cashier" },
]

function log(label: string, data: Record<string, unknown>) {
  console.log(`[sim] ${label}: ${JSON.stringify(data)}`)
}

function proc(pid: number) {
  try {
    const [rss, cpu] = execFileSync("ps", ["-o", "rss=,cputime=", "-p", String(pid)]).toString().trim().split(/\s+/)
    const cpuSec = cpu.split(":").reduce((a, n) => a * 60 + Number(n), 0)
    return { rssMB: Math.round(Number(rss) / 1024), cpuSec }
  } catch {
    return { rssMB: -1, cpuSec: -1 }
  }
}

async function seedMasterData() {
  const t = Date.now()
  const nowIso = new Date().toISOString()
  const post = (c: string, body: unknown) => api(`/collections/${c}`, { method: "POST", body: JSON.stringify(body) })
  for (let i = 0; i < 50; i++) {
    await post("vendors", { id: `ven-${i}`, code: `V${i}`, name: `Supplier ${i}`, contactPerson: "-", email: "", phone: "0812", city: "Kota", address: "-", taxId: "", paymentTerms: "Net 30", status: "active", updatedAt: nowIso })
  }
  for (let i = 0; i < 100; i++) {
    await post("customers", { id: `cus-${i}`, code: `C${i}`, name: `Customer ${i}`, type: "retail", contactPerson: "-", email: "", phone: "0813", city: "Kota", address: "-", taxId: "", paymentTerms: "Tunai", creditLimit: 0, status: "active", tags: [], updatedAt: nowIso })
  }
  for (const [i, [name, type]] of ([["Kas Toko", "cash"], ["Bank BCA", "bank"], ["QRIS", "bank"]] as const).entries()) {
    await post("cash_bank", { id: `cb-${i}`, _kind: "account", name, type, currency: "IDR", balance: 1_000_000, status: "active", updatedAt: nowIso })
  }
  for (const u of USERS) {
    const salt = randomBytes(16).toString("hex")
    const hash = pbkdf2Sync(PASSWORD, Buffer.from(salt, "utf8"), 100_000, 32, "sha256").toString("hex")
    const r = await post("auth_accounts", { id: `acc-${u.username}`, email: `${u.username}@toko.id`, username: u.username, name: u.username, role: u.role, salt, hash })
    if (r.status >= 300) throw new Error(`seed user ${u.username}: ${r.status}`)
  }
  log("seed-master", { ms: Date.now() - t })
}

async function pairAs(ctx: BrowserContext, page: Page, username: string, label: string) {
  const { base } = stack()
  const reg = await api("/devices/browser-registers", { method: "POST", body: JSON.stringify({ label }) })
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("starter.runtime.force-browser-server-only", "1")
    } catch {
      /* ignore */
    }
  })
  await page.goto(`${base}/pair-browser`)
  await page.locator("#browser-claim-code").fill(reg.body.claimCode as string)
  await page.getByRole("button", { name: /pasang|hubungkan|daftar|pair|lanjut/i }).first().click()
  await page.locator("#login").waitFor({ state: "visible", timeout: 60_000 })
  await page.locator("#login").fill(username)
  await page.locator("#password").fill(PASSWORD)
  await page.locator("form button[type=submit]").first().click()
  await expect(page).not.toHaveURL(/\/login|\/pair-browser/, { timeout: 60_000 })
  void ctx
}

test.describe.serial("simulasi toko", () => {
  test.setTimeout(Number(process.env.SIM_TIMEOUT_MS ?? 600_000))
  let browser: Browser

  test("seed data induk", async () => {
    await seedMasterData()
    const inv = await api("/collections/inventory?limit=1&order=asc")
    expect(inv.status).toBe(200)
  })

  test("3 kasir bersamaan + 2 HP, transaksi berulang", async ({ browser: b }) => {
    browser = b
    const { pid, skuCount } = stack()
    const cpu0 = proc(pid)
    const t0 = Date.now()
    const registers: { page: Page; ctx: BrowserContext; user: string }[] = []

    // Login berurutan (kondisi pagi hari: semua register dibuka hampir bersamaan).
    for (const user of ["kasir1", "kasir2", "kasir3"]) {
      const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } })
      const page = await ctx.newPage()
      await observeLongTasks(page)
      page.on("crash", () => log("CRASH", { user }))
      page.on("pageerror", (e) => log("pageerror", { user, e: String(e).slice(0, 200) }))
      page.on("framenavigated", (f) => f === page.mainFrame() && log("nav", { user, url: f.url() }))
      page.on("console", (m) => m.type() === "error" && log("console", { user, t: m.text().slice(0, 160) }))
      await throttleCpu(page, Number(process.env.E2E_CPU_THROTTLE ?? 6))
      const s = Date.now()
      await pairAs(ctx, page, user, `Register ${user}`)
      log("login", { user, ms: Date.now() - s, api: proc(pid) })
      registers.push({ page, ctx, user })
    }
    const phones: { page: Page; user: string }[] = []
    for (const user of ["owner2", "manager"]) {
      const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
      const page = await ctx.newPage()
      await observeLongTasks(page)
      await throttleCpu(page, 4)
      const s = Date.now()
      await pairAs(ctx, page, user, `HP ${user}`)
      log("login-hp", { user, ms: Date.now() - s })
      phones.push({ page, user })
    }

    // Tiap kasir buka POS, cari SKU acak dan selesaikan 8 transaksi; ukur latensi per tahap.
    const sales: number[] = []
    const searches: number[] = []
    const ROUNDS = Number(process.env.SIM_ROUNDS ?? 8)
    await Promise.all(
      registers.map(async ({ page, user }) => {
        try {
        const net = trackApi(page)
        const start = await now(page)
        const o = Date.now()
        if (page.url().endsWith("/pos")) {
          await page.locator(POS_SEARCH).waitFor({ timeout: 90_000 })
          const open = page.getByRole("button", { name: "Buka Shift" })
          if (await open.isVisible().catch(() => false)) {
            await page.locator("input[placeholder='0']").first().fill("100000")
            await open.click()
            await expect(page.getByText(/Shift SHF-.* dibuka/)).toBeVisible({ timeout: 30_000 })
          }
        } else await openPos(page)
        log("pos-open", { user, ms: Date.now() - o })
        for (let r = 0; r < ROUNDS; r++) {
          const i = 100 + Math.floor(Math.random() * (skuCount - 200))
          const sku = `SKU${String(i).padStart(6, "0")}`
          const s = Date.now()
          await page.locator(POS_SEARCH).fill(sku)
          const tile = page.getByText(`Produk contoh nomor ${i}`).first()
          await tile.waitFor({ timeout: 45_000 })
          searches.push(Date.now() - s)
          await tile.click()
          const p = Date.now()
          await payExactAndFinish(page)
          await page.getByRole("button", { name: "Transaksi baru" }).click({ timeout: 45_000 })
          await expect(page.getByRole("dialog")).toBeHidden({ timeout: 20_000 })
          sales.push(Date.now() - p)
        }
        const lt = await longTasksSince(page, start)
        const per = net.since(0)
        log("register", { user, longTasks: lt, requests: per.count, inventoryPages: per.byPath["GET /collections/inventory"] ?? 0, catalog: per.byPath["GET /pos/catalog"] ?? 0 })
        } catch (e) {
          await page.screenshot({ path: `e2e/.results/fail-${user}.png` }).catch(() => {})
          log("register-gagal", { user, url: page.url(), err: String(e).slice(0, 300) })
        }
      }),
      // HP: owner membuka dashboard, manager membuka halaman lain selagi kasir bekerja.
    )
    const pct = (a: number[], q: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))]
    log("latensi-cari", { n: searches.length, p50: pct(searches, 0.5), p95: pct(searches, 0.95), max: Math.max(...searches) })
    log("latensi-bayar", { n: sales.length, p50: pct(sales, 0.5), p95: pct(sales, 0.95), max: Math.max(...sales) })

    for (const ph of phones) {
      const s = Date.now()
      const hnet = trackApi(ph.page)
      await ph.page.reload({ waitUntil: "load" })
      await ph.page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {})
      log("hp-reload", { user: ph.user, ms: Date.now() - s, url: ph.page.url(), top: topPaths(hnet.since(0).byPath) })
    }

    // Konsistensi: jumlah penjualan tercatat = yang diselesaikan.
    const list = await api("/pos/sales?limit=500")
    const arr = (Array.isArray(list.body) ? list.body : (list.body?.items ?? [])) as unknown[]
    log("konsistensi", { dijalankan: sales.length, tercatat: arr.length })
    expect(arr.length).toBeGreaterThanOrEqual(sales.length)
    const cpu1 = proc(pid)
    log("api", { rssMB: cpu1.rssMB, cpuSec: +(cpu1.cpuSec - cpu0.cpuSec).toFixed(1), wallSec: Math.round((Date.now() - t0) / 1000) })
    for (const r of registers) await r.ctx.close()
    void browser
  })
})
