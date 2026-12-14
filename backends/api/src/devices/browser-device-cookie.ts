/**
 * First-party HttpOnly cookie that keeps a browser client (#68/#79) paired.
 *
 * Safari ITP wipes all script-writable storage (localStorage, IndexedDB, …) after
 * 7 days of Safari use without interaction with the site; the device token used to
 * live only in localStorage, so Safari clients had to claim a new code again.
 * Cookies set by the server in an HTTP response are not part of that cap, so the
 * same token is mirrored here and `POST /devices/browser-session` restores it.
 *
 * - Tunnel (HTTPS via Traefik): `__Host-` prefix → Secure, Path=/, host-only (no Domain).
 * - LAN (plain HTTP to the master IP): no Secure flag, otherwise identical.
 * - SameSite=Strict + HttpOnly; only the browser-session endpoint reads it
 *   (DeviceAuthGuard keeps using the `x-device-token` header → no CSRF surface).
 */
export const BROWSER_DEVICE_COOKIE_REMOTE = "__Host-kit_device";
export const BROWSER_DEVICE_COOKIE_LAN = "kit_device";
/** 400 days: the longest lifetime Chrome accepts; refreshed on every app start. */
export const BROWSER_DEVICE_COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;

const TOKEN_RE = /^[0-9a-f]{64}$/;

export function browserDeviceCookieName(remote: boolean): string {
  return remote ? BROWSER_DEVICE_COOKIE_REMOTE : BROWSER_DEVICE_COOKIE_LAN;
}

function attributes(remote: boolean, maxAgeS: number): string {
  return [`Max-Age=${maxAgeS}`, "Path=/", "HttpOnly", "SameSite=Strict", ...(remote ? ["Secure"] : [])].join("; ");
}

/** `Set-Cookie` value carrying the device token (token must be the 64-hex device token). */
export function serializeBrowserDeviceCookie(token: string, remote: boolean): string | null {
  if (!TOKEN_RE.test(token)) return null;
  return `${browserDeviceCookieName(remote)}=${token}; ${attributes(remote, BROWSER_DEVICE_COOKIE_MAX_AGE_S)}`;
}

/** `Set-Cookie` value that deletes the cookie (revoked / invalid token). */
export function clearBrowserDeviceCookie(remote: boolean): string {
  return `${browserDeviceCookieName(remote)}=; ${attributes(remote, 0)}`;
}

/** Device token from the `Cookie` header; only the name that matches the listener counts. */
export function readBrowserDeviceCookie(header: string | string[] | undefined, remote: boolean): string | null {
  const raw = Array.isArray(header) ? header.join("; ") : String(header ?? "");
  if (!raw) return null;
  const wanted = browserDeviceCookieName(remote);
  for (const part of raw.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== wanted) continue;
    const value = part.slice(eq + 1).trim();
    if (TOKEN_RE.test(value)) return value;
  }
  return null;
}
