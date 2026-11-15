import { readFileSync } from "node:fs"
import { join } from "node:path"
import { tmpdir } from "node:os"
import { expect, type Page } from "@playwright/test"
import { OWNER, type StackInfo } from "./stack.ts"

export function stack(): StackInfo {
  return JSON.parse(readFileSync(join(tmpdir(), "kit-e2e-stack.json"), "utf8")) as StackInfo
}

/** Pairing browser (klaim) + login owner. Dipanggil sekali per konteks browser. */
export async function pairAndLogin(page: Page, claimCode?: string) {
  const { base } = stack()
  // Klaim sekali pakai: terbitkan yang baru per konteks browser.
  if (!claimCode) {
    const reg = await api("/devices/browser-registers", { method: "POST", body: JSON.stringify({ label: `Kasir ${Date.now()}` }) })
    claimCode = reg.body.claimCode as string
  }
  // Loopback butuh penanda eksplisit agar UI memakai mode browser (bukan wizard desktop).
  await page.addInitScript(() => {
    try {
      sessionStorage.setItem("starter.runtime.force-browser-server-only", "1")
    } catch {
      /* ignore */
    }
  })
  await page.goto(`${base}/pair-browser`)
  await page.locator("#browser-claim-code").fill(claimCode)
  await page.getByRole("button", { name: /pasang|hubungkan|daftar|pair|lanjut/i }).first().click()
  await page.locator("#login").waitFor({ state: "visible", timeout: 30_000 })
  await page.locator("#login").fill(OWNER.username)
  await page.locator("#password").fill(OWNER.password)
  await page.locator("form button[type=submit]").first().click()
  await expect(page).not.toHaveURL(/\/login|\/pair-browser/, { timeout: 30_000 })
}

/** Teks halaman ringkas (untuk eksplorasi/debug tanpa screenshot). */
export async function bodyText(page: Page, max = 1500) {
  return (await page.locator("body").innerText()).replace(/\s+/g, " ").slice(0, max)
}

export const POS_SEARCH = "input[placeholder='Cari nama, SKU, atau barcode…']"

/** Dari dashboard ke POS lewat sidebar (refresh langsung /pos tidak didukung — lihat routing.spec). */
export async function openPos(page: Page, opts: { openShift?: boolean } = {}) {
  await page.getByRole("button", { name: "Kasir (POS)" }).first().click()
  await page.locator(POS_SEARCH).waitFor()
  if (opts.openShift !== false) {
    const open = page.getByRole("button", { name: "Buka Shift" })
    if (await open.isVisible().catch(() => false)) {
      await page.locator("input[placeholder='0']").first().fill("100000")
      await open.click()
      await expect(page.getByText(/Shift SHF-.* dibuka/)).toBeVisible({ timeout: 15_000 })
    }
  }
}

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<{ status: number; body: T }> {
  const { base, masterToken, ownerSession } = stack()
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      "x-device-token": masterToken,
      "x-user-session": ownerSession,
      ...(init.headers as Record<string, string> | undefined),
    },
  })
  const text = await res.text()
  let body: any = text
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    /* teks */
  }
  return { status: res.status, body }
}

/** Di dialog pembayaran: uang pas (tombol cepat pertama = total) lalu selesaikan. */
export async function payExactAndFinish(page: Page) {
  await page.getByRole("button", { name: /^Bayar/ }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("button", { name: /^Rp [\d.]+$/ }).first().click()
  await dialog.getByRole("button", { name: "Selesaikan Penjualan" }).click()
}
