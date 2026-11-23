import type {
  OwnerSalesMetrics,
  PublicOwnerAuthSnapshot,
  PublicOwnerDetailSnapshot,
  PublicSiteData,
} from "@starter/contracts"
import { buildPublicProjection } from "@starter/core"
import { loadCompanyInfo } from "@/lib/company-info"
import { loadCurrencySettings } from "@/lib/currency-settings"
import { listPublishedItems } from "@/lib/inventory-store"
import {
  getActiveOutletId,
  loadOutlets,
} from "@/lib/outlets-store"
import { loadPosSales } from "@/lib/pos-sales-store"
import { loadPromos } from "@/lib/promo-store"
import { resolvePublicThemeTokens } from "@/lib/theme-color"
import { buildOwnerAuthProjection } from "@/lib/owner-auth-publish"
import { buildOwnerDashboardProjection } from "@/lib/owner-dashboard-publish"
import { buildPublishedOwnerNav } from "@/lib/owner-nav-publish"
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
  const promos = loadPromos()
  const theme = resolvePublicThemeTokens()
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
      theme,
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
    promos: promos.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      kind: p.kind,
      value: p.value,
      scope: p.scope,
      scopeValue: p.scopeValue,
      minSubtotal: p.minSubtotal,
      maxDiscount: p.maxDiscount,
      startsAt: p.startsAt,
      endsAt: p.endsAt,
      usageLimit: p.usageLimit,
      usedCount: p.usedCount,
      memberOnly: p.memberOnly,
      buyQty: p.buyQty,
      getQty: p.getQty,
      groupQty: p.groupQty,
      groupPrice: p.groupPrice,
      minQty: p.minQty,
      scheduleDays: p.scheduleDays,
      scheduleStartTime: p.scheduleStartTime,
      scheduleEndTime: p.scheduleEndTime,
      active: p.active,
    })),
  })
  // #253: owner dashboard/nav are NOT part of the site row (it is publicly readable);
  // they go in the secret-gated `ownerDetail` (buildOwnerDetailSnapshot).
  // ownerMetrics stays here for the secret-gated owner-summary; public reads strip it.
  return {
    ...base,
    ownerMetrics: buildOwnerSalesMetrics(),
  }
}

/** Owner-only snapshot, served by the relay only behind the publish secret (`owner-detail`). */
export function buildOwnerDetailSnapshot(): PublicOwnerDetailSnapshot {
  return {
    ...buildOwnerDashboardProjection(),
    ownerNav: buildPublishedOwnerNav(),
  }
}

/**
 * Peringatan UX saja: secret setupInitial biasanya hex, tapi secret kustom
 * (termasuk string mirip ID Drive) sah asal sama persis dengan Script Properties.
 * Jangan dipakai untuk menolak publish.
 */
export function looksLikeNonHexPublishSecret(secret: string): boolean {
  const s = secret.trim()
  if (s.length < 20) return false
  return !/^[0-9a-f]+$/i.test(s)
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
 * - Desktop (Tauri): HTTP native — bypass CORS; setelah 302 ikuti dengan GET.
 * - Browser: text/plain (hindari preflight).
 * - Body = envelope `{ payload, signature }` agar HMAC tidak hilang jika query
 *   `?signature=` terpotong/diabaikan Google (gejala: secret benar tapi bad-signature).
 */
async function postGasOnce(url: string, body: string): Promise<GasPostResult> {
  // Desktop: application/json — GAS mengisi e.postData.contents andal.
  // Browser: text/plain tanpa charset — hindari preflight CORS; charset=utf-8
  // kadang membuat postData kosong di Web App GAS → bad-signature palsu.
  const contentType = isDesktopRuntime() ? "application/json" : "text/plain"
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

function peekGasError(bodyText: string): string | undefined {
  try {
    const jsonText = bodyText.replace(/^\/\*[\s\S]*?\*\/\s*/, "").trim()
    const data = JSON.parse(jsonText) as { error?: string; ok?: boolean }
    if (data.ok) return undefined
    return typeof data.error === "string" ? data.error : undefined
  } catch {
    return undefined
  }
}

export async function postCloudRelayJson(
  body: Record<string, unknown>,
): Promise<{ ok: true; data: Record<string, unknown> } | { ok: false; message: string }> {
  const settings = loadCloudRelaySettings()
  if (!settings.baseUrl.trim()) return { ok: false, message: "URL relay cloud belum diisi" }
  if (settings.kind === "nest") {
    const action = String(body.action || "")
    const path = action === "owner-revs" ? "/public/owner-revs" : "/public/owner-delta"
    try {
      const res = await fetch(`${settings.baseUrl.replace(/\/$/, "")}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(settings.publishSecret ? { "x-publish-secret": settings.publishSecret } : {}),
        },
        body: JSON.stringify(body),
      })
      const data = (await res.json()) as Record<string, unknown>
      if (!res.ok || data.error) {
        return { ok: false, message: String(data.error || `Nest HTTP ${res.status}`) }
      }
      return { ok: true, data }
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "Relay gagal" }
    }
  }
  if (!settings.publishSecret.trim()) return { ok: false, message: "PUBLISH_SECRET wajib diisi" }
  try {
    const payload = JSON.stringify(body)
    const { status, bodyText } = await postToGasWebApp(settings.baseUrl, settings.publishSecret, payload)
    const jsonText = bodyText.replace(/^\/\*[\s\S]*?\*\/\s*/, "").trim()
    let data: Record<string, unknown> = {}
    try {
      data = JSON.parse(jsonText) as Record<string, unknown>
    } catch {
      return { ok: false, message: `GAS HTTP ${status}: respons bukan JSON` }
    }
    if (data.error) return { ok: false, message: String(data.error) }
    if (data.ok !== true) return { ok: false, message: "Cloud menolak unggahan bertahap" }
    return { ok: true, data }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : "Relay gagal" }
  }
}

/** Adds `ts` (epoch ms) and `nonce` to a JSON-object payload; anything else is sent unchanged. */
export function stampPayload(payload: string, now = Date.now(), nonce = randomNonce()): string {
  try {
    const parsed = JSON.parse(payload) as unknown
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return JSON.stringify({ ...(parsed as Record<string, unknown>), ts: now, nonce })
    }
  } catch {
    /* not JSON: leave as is */
  }
  return payload
}

function randomNonce(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

async function postToGasWebApp(
  baseUrl: string,
  publishSecret: string,
  payload: string,
): Promise<GasPostResult> {
  const base = normalizeCloudRelayBaseUrl(baseUrl, "gas")
  if (!base) throw new Error("URL Web App GAS wajib diisi")
  const secret = publishSecret.trim()
  if (!secret) throw new Error("PUBLISH_SECRET wajib diisi")
  // #196: timestamp + nonce inside the signed payload so a captured request cannot be replayed.
  const stamped = stampPayload(payload)
  const signature = await hmacSha256Hex(secret, stamped)
  // Query + envelope: tahan bila Google mengabaikan ?signature=; fallback body mentah untuk Code.gs lama.
  const url = `${base}?signature=${encodeURIComponent(signature)}`
  const envelope = JSON.stringify({ payload: stamped, signature })

  const first = await postGasOnce(url, envelope)
  if (first.status >= 200 && first.status < 300 && !peekGasError(first.bodyText)) {
    return first
  }
  const err = peekGasError(first.bodyText)
  // Code.gs lama memverifikasi HMAC atas seluruh body → envelope gagal; kirim payload mentah.
  if (err === "bad-signature" || err === "bad-json" || err === "unknown-action") {
    return postGasOnce(url, stamped)
  }
  return first
}

function interpretGasJson(bodyText: string, httpStatus: number): { ok: true; ownerAuthBytes?: number } | { ok: false; message: string } {
  let data: {
    ok?: boolean
    error?: string
    bodyLength?: number
    payloadLength?: number
    signatureLength?: number
    secretLength?: number
    contentType?: string
    secretConfigured?: boolean
    ownerAuthBytes?: number
  } = {}
  try {
    // Native client bisa menyisipkan komentar petunjuk di depan HTML.
    const jsonText = bodyText.replace(/^\/\*[\s\S]*?\*\/\s*/, "").trim()
    data = JSON.parse(jsonText) as typeof data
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
      "bad-signature":
        "Tanda tangan HMAC ditolak. Pastikan PUBLISH_SECRET di ERP sama persis dengan Script Properties GAS, lalu deploy ulang Code.gs (New deployment).",
      "empty-body": "GAS menerima body kosong — coba lagi; pastikan URL berakhiran /exec",
      "secret-not-configured":
        "PUBLISH_SECRET belum diisi di Script Properties GAS — jalankan setupInitial() di editor Apps Script",
      "bad-json": "Body publish tidak valid (bad-json)",
      "unknown-action": "Aksi tidak dikenal di Code.gs — deploy ulang Code.gs terbaru",
      "code-outdated":
        "Code.gs di GAS masih versi lama (belum mendukung envelope). Deploy ulang backends/gas/Code.gs lalu New deployment.",
    }
    let message = map[data.error] || data.error
    if (data.error === "bad-signature" && data.bodyLength === 0) {
      message =
        "GAS menerima body kosong (bukan salah secret). Deploy ulang Code.gs terbaru + pastikan URL /exec; desktop memakai Content-Type application/json."
    }
    if (data.error === "bad-signature" && data.secretConfigured === false) {
      message =
        "PUBLISH_SECRET belum ada di Script Properties GAS — jalankan setupInitial() lalu salin secret ke ERP."
    }
    if (
      data.error === "bad-signature" &&
      typeof data.signatureLength === "number" &&
      data.signatureLength === 0
    ) {
      message =
        "GAS tidak menerima signature (query/body). Deploy ulang Code.gs yang mendukung envelope {payload,signature}."
    }
    if (
      data.error === "bad-signature" &&
      typeof data.secretLength === "number" &&
      typeof data.bodyLength === "number" &&
      data.bodyLength > 0 &&
      data.signatureLength &&
      data.signatureLength > 0
    ) {
      message = `${message} (body ${data.bodyLength} B, sig ${data.signatureLength}, secret GAS ${data.secretLength} karakter)`
    }
    return { ok: false, message }
  }
  if (httpStatus < 200 || httpStatus >= 300) {
    return { ok: false, message: `GAS HTTP ${httpStatus}` }
  }
  return { ok: true, ownerAuthBytes: data.ownerAuthBytes }
}

async function publishToGas(settings: CloudRelaySettings, site: PublicSiteData): Promise<PublishResult> {
  if (!settings.baseUrl || !settings.publishSecret?.trim()) {
    return { ok: false, message: "URL Web App GAS dan PUBLISH_SECRET wajib diisi" }
  }
  const ownerAuth = buildOwnerAuthProjection(site.publishedAt)
  if (ownerAuth.accounts.length === 0) {
    return {
      ok: false,
      message: "Tidak ada akun owner/admin/manager dengan hash PBKDF2 yang dapat dipublish. Buka Pengguna & Peran di PC master, pastikan akun aktif lalu simpan ulang kata sandinya.",
    }
  }
  const ownerDetail = buildOwnerDetailSnapshot()
  const payload = JSON.stringify({ action: "publish", site, ownerAuth, ownerDetail })
  const { status, bodyText } = await postToGasWebApp(
    settings.baseUrl,
    settings.publishSecret,
    payload,
  )
  const interpreted = interpretGasJson(bodyText, status)
  if (!interpreted.ok) return interpreted
  if (!interpreted.ownerAuthBytes || interpreted.ownerAuthBytes <= 0) {
    return {
      ok: false,
      message: "Katalog mungkin tersimpan, tetapi GAS tidak mengonfirmasi penyimpanan akun (ownerAuthBytes = 0). Deploy ulang Code.gs terbaru sebagai versi Web App baru, lalu publish ulang.",
    }
  }
  return { ok: true, publishedAt: site.publishedAt }
}

/** Uji HMAC + deploy tanpa mengunggah katalog (body kecil). */
export async function testGasRelayConnection(
  settings: CloudRelaySettings = loadCloudRelaySettings(),
): Promise<PublishResult> {
  if (settings.kind !== "gas") {
    return { ok: false, message: "Uji koneksi hanya untuk relay Google Apps Script" }
  }
  if (!settings.baseUrl || !settings.publishSecret?.trim()) {
    return { ok: false, message: "URL Web App GAS dan PUBLISH_SECRET wajib diisi" }
  }
  const payload = JSON.stringify({ action: "ping", at: new Date().toISOString() })
  try {
    const { status, bodyText } = await postToGasWebApp(
      settings.baseUrl,
      settings.publishSecret,
      payload,
    )
    const interpreted = interpretGasJson(bodyText, status)
    if (!interpreted.ok) return interpreted
    return { ok: true, publishedAt: new Date().toISOString() }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "Uji koneksi gagal",
    }
  }
}

async function publishToNest(settings: CloudRelaySettings, site: PublicSiteData): Promise<PublishResult> {
  if (!settings.baseUrl) {
    return { ok: false, message: "Basis URL Nest (/public) wajib diisi" }
  }
  const ownerAuth: PublicOwnerAuthSnapshot = buildOwnerAuthProjection(site.publishedAt)
  const res = await fetch(`${settings.baseUrl.replace(/\/$/, "")}/public/publish`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(settings.publishSecret ? { "x-publish-secret": settings.publishSecret } : {}),
    },
    body: JSON.stringify({ site, ownerAuth, ownerDetail: buildOwnerDetailSnapshot() }),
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
  if (!settings.baseUrl || !settings.publishSecret?.trim()) {
    return { ok: false, message: "URL Web App GAS dan PUBLISH_SECRET wajib diisi" }
  }
  const now = new Date()
  const outletName = resolveBackupOutletName()
  const snapshot = {
    exportedAt: now.toISOString(),
    storeName: outletName,
    metrics: buildOwnerSalesMetrics(),
    sales: loadPosSales().slice(0, 200),
  }
  const json = JSON.stringify(snapshot)
  const contentBase64 = bytesToBase64(new TextEncoder().encode(json))
  const payload = JSON.stringify({
    action: "backup",
    name: buildBackupFileName(now, outletName),
    contentBase64,
  })
  try {
    const { status, bodyText } = await postToGasWebApp(
      settings.baseUrl,
      settings.publishSecret,
      payload,
    )
    const interpreted = interpretGasJson(bodyText, status)
    if (!interpreted.ok) {
      return {
        ok: false,
        message: interpreted.message.replace(/^GAS /, "Backup GAS "),
      }
    }
    return { ok: true, publishedAt: snapshot.exportedAt }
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
  // Backup JSON ke Drive dihentikan. Backup database penuh dikirim backend ke S3 terjadwal,
  // jadi di sini hanya publish katalog yang dijalankan.
  const publish = await publishToCloud(settings)
  const backup: PublishResult = publish.ok
    ? { ok: true, publishedAt: new Date().toISOString() }
    : { ok: false, message: "Dilewati karena publish gagal" }
  return { publish, backup }
}
