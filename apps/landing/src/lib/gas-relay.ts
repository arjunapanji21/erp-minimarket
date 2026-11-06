/**
 * Relay cloud untuk landing/owner: cukup 2 env
 *   PUBLIC_GAS_URL         URL Web App GAS (…/exec) atau Nest base (…/public)
 *   PUBLIC_PUBLISH_SECRET  sama dengan Script Properties PUBLISH_SECRET / ERP
 *
 * Action (site / owner-summary / owner-auth) diturunkan di backend logic.
 * Legacy PUBLIC_SITE_URL / PUBLIC_OWNER_URL / PUBLIC_OWNER_AUTH_URL masih dibaca
 * sebagai cadangan migrasi.
 */

export type GasRelayAction =
  | "site"
  | "owner-summary"
  | "owner-auth"
  | "owner-detail"
  | "owner-rows"
  | "owner-revs"

/** Bersihkan URL Web App (buang ?action= / hash yang sering ikut di-paste). */
export function normalizeGasBaseUrl(raw: string): string {
  let value = String(raw || "").trim()
  if (!value) return ""
  try {
    const parsed = new URL(value)
    // Nest path-based: keep /public; strip query/hash only.
    // GAS: strip search+hash so we can re-attach ?action=.
    parsed.search = ""
    parsed.hash = ""
    value = parsed.toString()
  } catch {
    /* biarkan apa adanya */
  }
  return value.replace(/\/$/, "")
}

/**
 * Satu sumber URL relay.
 * Prefer PUBLIC_GAS_URL; fallback legacy action URLs.
 */
export function getGasBaseUrl(): string {
  const primary = normalizeGasBaseUrl(process.env.PUBLIC_GAS_URL ?? "")
  if (primary) return primary

  for (const key of [
    "PUBLIC_SITE_URL",
    "PUBLIC_OWNER_URL",
    "PUBLIC_OWNER_AUTH_URL",
  ] as const) {
    const raw = (process.env[key] ?? "").trim()
    if (!raw) continue
    const base = normalizeGasBaseUrl(raw)
    if (base) return base
  }
  return ""
}

export function getPublishSecret(): string {
  return (process.env.PUBLIC_PUBLISH_SECRET ?? "").trim()
}

function nestPublicPath(action: GasRelayAction): string {
  if (action === "site") return "/public/site"
  if (action === "owner-summary") return "/public/owner-summary"
  if (action === "owner-detail") return "/public/owner-detail"
  if (action === "owner-rows") return "/public/owner-rows"
  if (action === "owner-revs") return "/public/owner-revs"
  return "/public/owner-auth"
}

/**
 * Bangun URL GET untuk action tertentu dari base GAS/Nest.
 */
export function resolveGasActionUrl(action: GasRelayAction): string | null {
  // Legacy eksplisit per-action (migrasi).
  if (action === "site") {
    const legacy = (process.env.PUBLIC_SITE_URL ?? "").trim()
    if (legacy) return legacy
  }
  if (action === "owner-summary") {
    const legacy = (process.env.PUBLIC_OWNER_URL ?? "").trim()
    if (legacy) return legacy
  }
  if (action === "owner-auth") {
    const legacy = (process.env.PUBLIC_OWNER_AUTH_URL ?? "").trim()
    if (legacy) return legacy
  }

  const base = getGasBaseUrl()
  if (!base) return null

  try {
    const u = new URL(base)
    const path = u.pathname.replace(/\/$/, "")

    // Nest: http://host:8787/public  atau  …/public/site
    if (path.endsWith("/public") || /\/public\/[^/]+$/i.test(path)) {
      u.pathname = nestPublicPath(action)
      u.search = ""
      return u.toString().replace(/\/$/, "")
    }

    // GAS Web App: …/exec?action=…
    u.search = ""
    u.searchParams.set("action", action)
    return u.toString()
  } catch {
    const join = base.includes("?") ? "&" : "?"
    return `${base}${join}action=${encodeURIComponent(action)}`
  }
}

/** Tambahkan ?secret= untuk GAS (custom header sering tidak diteruskan). */
export function withPublishSecret(url: string, secret: string): string {
  if (!secret) return url
  try {
    const u = new URL(url)
    if (!u.searchParams.get("secret")) u.searchParams.set("secret", secret)
    return u.toString()
  } catch {
    const join = url.includes("?") ? "&" : "?"
    return `${url}${join}secret=${encodeURIComponent(secret)}`
  }
}

export function gasRelayConfigured(): boolean {
  return Boolean(getGasBaseUrl() && getPublishSecret())
}
