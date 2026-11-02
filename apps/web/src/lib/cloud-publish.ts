import type { OwnerSalesMetrics, PublicSiteData } from "@starter/contracts"
import { buildPublicProjection } from "@starter/core"
import { loadCompanyInfo } from "@/lib/company-info"
import { loadCurrencySettings } from "@/lib/currency-settings"
import { listPublishedItems } from "@/lib/inventory-store"
import {
  getActiveOutletId,
  loadOutlets,
} from "@/lib/outlets-store"
import { loadPosSales } from "@/lib/pos-sales-store"
import {
  loadCloudRelaySettings,
  normalizeCloudRelayBaseUrl,
  type CloudRelaySettings,
} from "@/lib/cloud-relay-store"
import { isDesktopRuntime } from "@/lib/save-blob"

/** Nama outlet aktif (atau perusahaan) untuk label backup. */
function resolveBackupOutletName(): string {
  const outlets = loadOutlets()
  const activeId = getActiveOutletId()
  const active = outlets.find((o) => o.id === activeId) ?? outlets[0]
  const raw =
    active?.name?.trim() ||
    loadCompanyInfo().name?.trim() ||
    "outlet"
  return raw
}

function backupOutletSlug(outletName: string): string {
  return (
    outletName
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .toLowerCase() || "outlet"
  )
}

function backupStamp(now: Date): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  const hh = String(now.getHours()).padStart(2, "0")
  const ii = String(now.getMinutes()).padStart(2, "0")
  const ss = String(now.getSeconds()).padStart(2, "0")
  return `${y}${m}${d}_${hh}${ii}${ss}`
}

/** `backup_outletname_yyyymmdd_hhiiss.json` — aman untuk nama file Drive. */
export function buildBackupFileName(now = new Date(), outletName = resolveBackupOutletName()): string {
  return `backup_${backupOutletSlug(outletName)}_${backupStamp(now)}.json`
}

/** Nama file salinan SQLite lokal — `backup_outletname_yyyymmdd_hhiiss.db`. */
export function buildSqliteBackupFileName(
  now = new Date(),
  outletName = resolveBackupOutletName(),
): string {
  return `backup_${backupOutletSlug(outletName)}_${backupStamp(now)}.db`
}

export { resolveBackupOutletName }

function startOfLocalDay(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

export function buildOwnerSalesMetrics(now = new Date()): OwnerSalesMetrics {
  const dayStart = startOfLocalDay(now).getTime()
  const sales = loadPosSales()
  let revenueToday = 0
  let transactionsToday = 0
  let voidCountToday = 0
  let refundCountToday = 0
  for (const sale of sales) {
    const at = Date.parse(sale.completedAt)
    if (!Number.isFinite(at) || at < dayStart) continue
    if (sale.status === "completed") {
      revenueToday += Math.max(0, sale.total - (sale.returnedAmount ?? 0))
      transactionsToday += 1
    } else if (sale.status === "voided") {
      voidCountToday += 1
    } else if (sale.status === "refunded") {
      refundCountToday += 1
    }
  }
  return {
    revenueToday,
    transactionsToday,
    voidCountToday,
    refundCountToday,
    currency: loadCurrencySettings().code || "IDR",
  }
}

export function buildSiteSnapshot(): PublicSiteData {
  const company = loadCompanyInfo()
  const items = listPublishedItems()
  const base = buildPublicProjection({
    config: {
      storeName: company.name || "LUNAKERAS ERP - POS & Back Office",
      templateId: "template-1",
      tagline: company.legalName || undefined,
      logoUrl: company.logoUrl || undefined,
      phone: company.phone || undefined,
      email: company.email || undefined,
      address: company.address || undefined,
      website: company.website || undefined,
    },
    items: items.map((item) => ({
      id: item.id,
      name: item.name,
      category: item.category,
      sellPrice: item.sellPrice,
      imageUrl: item.imageUrl || item.images?.[0],
      quantity: item.quantity,
      lowStockThreshold: item.lowStockThreshold,
      showOnPublic: item.showOnPublic,
      archived: item.status === "archived",
    })),
  })
  return { ...base, ownerMetrics: buildOwnerSalesMetrics() }
}

async function hmacSha256Hex(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body))
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("")
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ""
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

export type PublishResult = { ok: true; publishedAt: string } | { ok: false; message: string }

type GasPostResult = { status: number; bodyText: string }

/**
 * POST ke Web App GAS.
 * - Desktop (Tauri): HTTP native — bypass CORS + ikuti redirect dengan POST ulang.
 * - Browser: text/plain (hindari preflight); application/json sering "Failed to fetch".
 */
async function postToGasWebApp(
  baseUrl: string,
  publishSecret: string,
  body: string,
): Promise<GasPostResult> {
  const base = normalizeCloudRelayBaseUrl(baseUrl, "gas")
  if (!base) throw new Error("URL Web App GAS wajib diisi")
  const signature = await hmacSha256Hex(publishSecret, body)
  const url = `${base}?signature=${encodeURIComponent(signature)}`
  const contentType = "text/plain;charset=utf-8"

  if (isDesktopRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core")
    const result = await invoke<{ status: number; body: string; finalUrl?: string }>(
      "http_post_text",
      { url, body, contentType },
    )
    return { status: result.status, bodyText: result.body }
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": contentType, accept: "application/json, text/plain, */*" },
    body,
    redirect: "follow",
  })
  return { status: res.status, bodyText: await res.text() }
}

function interpretGasJson(bodyText: string, httpStatus: number): { ok: true } | { ok: false; message: string } {
  let data: { ok?: boolean; error?: string } = {}
  try {
    // Native client bisa menyisipkan komentar petunjuk di depan HTML.
    const jsonText = bodyText.replace(/^\/\*[\s\S]*?\*\/\s*/, "").trim()
    data = JSON.parse(jsonText) as { ok?: boolean; error?: string }
  } catch {
    if (!bodyText.trim()) {
      return {
        ok: false,
        message: `GAS HTTP ${httpStatus} (respons kosong — cek deploy Web App: Anyone + Execute as Me)`,
      }
    }
    const hintMatch = bodyText.match(/^\/\*\s*([\s\S]*?)\s*\*\//)
    if (hintMatch?.[1]) {
      return { ok: false, message: `GAS HTTP ${httpStatus}: ${hintMatch[1].trim()}` }
    }
    const lower = bodyText.toLowerCase()
    if (httpStatus === 404 || lower.includes("does not exist")) {
      return {
        ok: false,
        message: `GAS HTTP ${httpStatus}: URL deployment tidak valid/usang — Deploy → New deployment → salin URL /exec baru`,
      }
    }
    if (lower.includes("accounts.google.com") || lower.includes("signin")) {
      return {
        ok: false,
        message: `GAS HTTP ${httpStatus}: halaman login Google — Who has access harus Anyone (anonymous), bukan "Anyone with Google account"`,
      }
    }
    return {
      ok: false,
      message: `GAS HTTP ${httpStatus}: respons bukan JSON (mungkin halaman login Google)`,
    }
  }
  if (data.error) {
    const map: Record<string, string> = {
      "bad-signature": "PUBLISH_SECRET tidak cocok (bad-signature)",
      "bad-json": "Body publish tidak valid (bad-json)",
      "unknown-action": "Aksi tidak dikenal di Code.gs",
    }
    return { ok: false, message: map[data.error] || data.error }
  }
  if (httpStatus < 200 || httpStatus >= 300) {
    return { ok: false, message: `GAS HTTP ${httpStatus}` }
  }
  return { ok: true }
}

async function publishToGas(settings: CloudRelaySettings, site: PublicSiteData): Promise<PublishResult> {
  if (!settings.baseUrl || !settings.publishSecret) {
    return { ok: false, message: "URL Web App GAS dan PUBLISH_SECRET wajib diisi" }
  }
  const body = JSON.stringify({ action: "publish", site })
  const { status, bodyText } = await postToGasWebApp(
    settings.baseUrl,
    settings.publishSecret,
    body,
  )
  const interpreted = interpretGasJson(bodyText, status)
  if (!interpreted.ok) return interpreted
  return { ok: true, publishedAt: site.publishedAt }
}

async function publishToNest(settings: CloudRelaySettings, site: PublicSiteData): Promise<PublishResult> {
  if (!settings.baseUrl) {
    return { ok: false, message: "Basis URL Nest (/public) wajib diisi" }
  }
  const res = await fetch(`${settings.baseUrl.replace(/\/$/, "")}/public/publish`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(settings.publishSecret ? { "x-publish-secret": settings.publishSecret } : {}),
    },
    body: JSON.stringify(site),
  })
  if (!res.ok) return { ok: false, message: `Nest HTTP ${res.status}` }
  return { ok: true, publishedAt: site.publishedAt }
}

/** Publish proyeksi publik + metrik owner ke cloud relay. */
export async function publishToCloud(
  settings = loadCloudRelaySettings(),
): Promise<PublishResult> {
  const site = buildSiteSnapshot()
  try {
    return settings.kind === "nest"
      ? await publishToNest(settings, site)
      : await publishToGas(settings, site)
  } catch (error) {
    const raw = error instanceof Error ? error.message : String(error)
    const message =
      /failed to fetch|networkerror|load failed/i.test(raw)
        ? "Gagal menghubungi GAS (jaringan/CORS). Pastikan URL /exec benar; di desktop publish memakai HTTP native."
        : raw || "Publish gagal"
    return { ok: false, message }
  }
}

/** Backup ringkas (JSON penjualan + metrik) ke GAS Drive. Nest: no-op sukses. */
export async function backupToCloud(
  settings = loadCloudRelaySettings(),
): Promise<PublishResult> {
  if (settings.kind === "nest") {
    // Nest relay menyimpan publish snapshot; backup file Drive khusus GAS.
    const published = await publishToCloud(settings)
    return published.ok
      ? { ok: true, publishedAt: published.publishedAt }
      : published
  }
  if (!settings.baseUrl || !settings.publishSecret) {
    return { ok: false, message: "URL Web App GAS dan PUBLISH_SECRET wajib diisi" }
  }
  const now = new Date()
  const outletName = resolveBackupOutletName()
  const payload = {
    exportedAt: now.toISOString(),
    storeName: outletName,
    metrics: buildOwnerSalesMetrics(),
    sales: loadPosSales().slice(0, 200),
  }
  const json = JSON.stringify(payload)
  const contentBase64 = bytesToBase64(new TextEncoder().encode(json))
  const body = JSON.stringify({
    action: "backup",
    name: buildBackupFileName(now, outletName),
    contentBase64,
  })
  try {
    const { status, bodyText } = await postToGasWebApp(
      settings.baseUrl,
      settings.publishSecret,
      body,
    )
    const interpreted = interpretGasJson(bodyText, status)
    if (!interpreted.ok) {
      return {
        ok: false,
        message: interpreted.message.replace(/^GAS /, "Backup GAS "),
      }
    }
    return { ok: true, publishedAt: payload.exportedAt }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Backup gagal",
    }
  }
}

/** Publish + backup berurutan (aksi utama master). */
export async function publishAndBackup(
  settings = loadCloudRelaySettings(),
): Promise<{ publish: PublishResult; backup: PublishResult }> {
  const publish = await publishToCloud(settings)
  const backup = publish.ok ? await backupToCloud(settings) : { ok: false as const, message: "Dilewati karena publish gagal" }
  return { publish, backup }
}
