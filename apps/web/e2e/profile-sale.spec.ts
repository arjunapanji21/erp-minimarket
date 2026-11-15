/** Profil CPU satu siklus cari+bayar di katalog besar (alat diagnosis, bukan uji). */
import { test } from "@playwright/test"
import { openPos, pairAndLogin, payExactAndFinish, POS_SEARCH } from "./support/app.ts"
import { throttleCpu } from "./support/metrics.ts"

type Node = { id: number; callFrame: { functionName: string; url: string; lineNumber: number }; children?: number[] }
test("profil cari+bayar", async ({ page }) => {
  test.setTimeout(240_000)
  await pairAndLogin(page)
  await page.waitForLoadState("networkidle").catch(() => {})
  if (!page.url().endsWith("/pos")) await openPos(page)
  else await page.getByRole("button", { name: "Buka Shift" }).isVisible().then(async (v) => { if (v) { await page.locator("input[placeholder='0']").first().fill("100000"); await page.getByRole("button", { name: "Buka Shift" }).click() } })
  await page.locator(POS_SEARCH).waitFor({ timeout: 90_000 })
  await page.waitForTimeout(Number(process.env.PROF_SETTLE_MS ?? 45_000))
  await throttleCpu(page, 6)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Profiler.enable")
  await cdp.send("Profiler.setSamplingInterval", { interval: 500 })
  for (const phase of ["cari", "bayar"] as const) {
    await cdp.send("Profiler.start")
    const t = Date.now()
    if (phase === "cari") {
      await page.locator(POS_SEARCH).fill("SKU012345")
      await page.getByText("Produk contoh nomor 12345").first().waitFor({ timeout: 60_000 })
      await page.getByText("Produk contoh nomor 12345").first().click()
    } else {
      await payExactAndFinish(page)
      await page.getByRole("button", { name: "Transaksi baru" }).waitFor({ timeout: 60_000 })
    }
    const ms = Date.now() - t
    const { profile } = (await cdp.send("Profiler.stop")) as any
    const self = new Map<number, number>()
    profile.samples.forEach((id: number, i: number) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[i] ?? 0)))
    const agg = new Map<string, number>()
    for (const n of profile.nodes as Node[]) {
      const k = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}`
      agg.set(k, (agg.get(k) ?? 0) + (self.get(n.id) ?? 0))
    }
    const parent = new Map<number, number>()
    for (const n of profile.nodes as Node[]) for (const c of n.children ?? []) parent.set(c, n.id)
    const byId = new Map((profile.nodes as Node[]).map((n) => [n.id, n]))
    for (const fn of ["parseInventoryRow", "businessDate", "put", "slugCode"]) {
      const best = (profile.nodes as Node[]).filter((n) => n.callFrame.functionName === fn).sort((a, b) => (self.get(b.id) ?? 0) - (self.get(a.id) ?? 0))[0]
      if (!best) continue
      const chain: string[] = []
      for (let id: number | undefined = best.id; id !== undefined && chain.length < 9; id = parent.get(id)) chain.push(byId.get(id)!.callFrame.functionName || "(anon)")
      console.log(`[stack] ${phase} ${fn}: ${chain.join(" < ")}`)
    }
    const top = [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14)
    console.log(`[prof] ${phase} wall=${ms}ms\n` + top.map(([k, v]) => `  ${(v / 1000).toFixed(0).padStart(6)}ms ${k}`).join("\n"))
  }
})
