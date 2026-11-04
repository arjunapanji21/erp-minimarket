export const BRAND_NAME = "LUNAKERAS ERP - POS & Back Office"

/**
 * CTA publik mengarah ke login/dashboard **website** (Next.js),
 * bukan ke Vite ERP di localhost.
 */
export const OWNER_LOGIN_PATH = "/login"
export const OWNER_DASHBOARD_PATH = "/owner"

/** Tombol "Masuk" / "Open dashboard" di template publik. */
export const DASHBOARD_LOGIN_URL = OWNER_LOGIN_PATH

/** Setelah login, tujuan utama owner. */
export const DASHBOARD_URL = OWNER_DASHBOARD_PATH

/**
 * Opsional: tautan ke aplikasi ERP desktop/web (env).
 * Kosong = jangan tampilkan CTA "buka ERP".
 */
export const ERP_APP_URL = (process.env.NEXT_PUBLIC_DASHBOARD_URL ?? "").trim()
