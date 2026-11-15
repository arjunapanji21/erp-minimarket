import type { Page, Request } from "@playwright/test"

export type LongTask = { start: number; duration: number }

/** Pasang observer long-task (>50 ms) sebelum navigasi pertama. */
export async function observeLongTasks(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __lt: { start: number; duration: number }[] }
    w.__lt = []
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) w.__lt.push({ start: e.startTime, duration: e.duration })
      }).observe({ type: "longtask", buffered: true })
    } catch {
      /* browser tanpa longtask */
    }
  })
}

export async function longTasksSince(page: Page, sinceMs: number): Promise<{ count: number; max: number; total: number }> {
  const all = await page.evaluate(() => (window as unknown as { __lt: LongTask[] }).__lt ?? [])
  const list = all.filter((t) => t.start >= sinceMs)
  return {
    count: list.length,
    max: list.reduce((m, t) => Math.max(m, t.duration), 0),
    // Total Blocking Time: bagian tiap task di atas 50 ms.
    total: list.reduce((s, t) => s + Math.max(0, t.duration - 50), 0),
  }
}

export async function now(page: Page): Promise<number> {
  return page.evaluate(() => performance.now())
}

export type NetLog = {
  entries: { t: number; method: string; path: string }[]
  mark(): number
  since(mark: number): { count: number; byPath: Record<string, number> }
  stop(): void
}

/** Catat request ke API (collections/pos/sync/system/devices/auth) beserta pengelompokan per path. */
export function trackApi(page: Page): NetLog {
  const t0 = Date.now()
  const entries: NetLog["entries"] = []
  const onReq = (r: Request) => {
    const path = r.url().replace(/^https?:\/\/[^/]+/, "")
    if (!/^\/(collections|pos|sync|system|devices|auth|capabilities|health|public)/.test(path)) return
    entries.push({ t: Date.now() - t0, method: r.method(), path: path.replace(/\?.*$/, "") })
  }
  page.on("request", onReq)
  return {
    entries,
    mark: () => entries.length,
    since(mark) {
      const slice = entries.slice(mark)
      const byPath: Record<string, number> = {}
      for (const e of slice) byPath[`${e.method} ${e.path}`] = (byPath[`${e.method} ${e.path}`] ?? 0) + 1
      return { count: slice.length, byPath }
    },
    stop: () => page.off("request", onReq),
  }
}

export function topPaths(byPath: Record<string, number>, n = 6): string {
  return Object.entries(byPath)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => `${v}x ${k}`)
    .join(", ")
}

/** Emulasi PC kasir lambat: CPU diperlambat `rate`× (default 4× via E2E_CPU_THROTTLE; 1 = mati). */
export async function throttleCpu(page: Page, rate = Number(process.env.E2E_CPU_THROTTLE ?? 4)) {
  if (!(rate > 1)) return
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Emulation.setCPUThrottlingRate", { rate })
}
