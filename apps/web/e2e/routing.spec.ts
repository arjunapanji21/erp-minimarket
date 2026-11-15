/** Deep link / refresh halaman SPA yang disajikan master: harus HTML, bukan JSON 404 dari API. */
import { expect, test } from "@playwright/test"
import { pairAndLogin, stack } from "./support/app.ts"

const ROUTES: { path: string; knownIssue?: string }[] = [
  { path: "/dashboard" },
  { path: "/inventory" },
  { path: "/sales/members" },
  { path: "/settings" },
  // Halaman kasir bentrok dengan prefiks API /pos (web-static API_PATH_PREFIXES).
  { path: "/pos", knownIssue: "bentrok dengan prefiks API /pos" },
]

test.describe.serial("deep link", () => {
  for (const route of ROUTES) {
    test(`refresh ${route.path} menampilkan aplikasi`, async ({ page }) => {
      if (route.knownIssue) test.fail(true, route.knownIssue)
      await pairAndLogin(page)
      const res = await page.goto(`${stack().base}${route.path}`)
      expect(res?.status(), `HTTP ${route.path}`).toBe(200)
      expect(res?.headers()["content-type"] ?? "").toContain("text/html")
      await expect(page.locator("#root")).not.toBeEmpty()
    })
  }
})
