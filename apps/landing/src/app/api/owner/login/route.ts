import { NextResponse } from "next/server"
import {
  OWNER_SESSION_COOKIE,
  OWNER_SESSION_DAYS,
  authenticateOwnerLogin,
  createOwnerSessionToken,
  ownerAuthConfigured,
  sessionCookieOptions,
} from "@/lib/owner-auth"
import { clientIpFrom, ownerLoginLimiter } from "@/lib/login-rate-limit"

function tooManyAttempts(retryAfterMs: number) {
  const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000))
  return NextResponse.json(
    {
      ok: false,
      error: `Terlalu banyak percobaan login. Coba lagi dalam ${Math.ceil(retryAfterSec / 60)} menit.`,
    },
    { status: 429, headers: { "Retry-After": String(retryAfterSec) } },
  )
}

export async function POST(request: Request) {
  if (!ownerAuthConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Login owner belum dikonfigurasi. Set PUBLIC_GAS_URL + PUBLIC_PUBLISH_SECRET, lalu Publikasi Cloud dari ERP master agar akun ikut terkirim.",
      },
      { status: 503 },
    )
  }

  let body: { login?: string; password?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ ok: false, error: "Body tidak valid" }, { status: 400 })
  }

  const login = String(body.login ?? "").trim()
  const password = String(body.password ?? "")
  if (!login || !password) {
    return NextResponse.json(
      { ok: false, error: "Username/email dan kata sandi wajib diisi" },
      { status: 400 },
    )
  }

  // #253 A9: cap online password guessing per account/IP before checking credentials.
  const ip = clientIpFrom(request.headers)
  const wait = ownerLoginLimiter.retryAfterMs(login, ip)
  if (wait > 0) return tooManyAttempts(wait)

  const result = await authenticateOwnerLogin(login, password)
  if (!result.ok) {
    ownerLoginLimiter.recordFailure(login, ip)
    const lockedFor = ownerLoginLimiter.retryAfterMs(login, ip)
    if (lockedFor > 0) return tooManyAttempts(lockedFor)
    return NextResponse.json(
      {
        ok: false,
        error:
          "Username/email atau kata sandi salah. Gunakan akun ERP (owner/admin/manager) yang sudah dipublish ke cloud.",
      },
      { status: 401 },
    )
  }

  ownerLoginLimiter.recordSuccess(login, ip)
  const token = await createOwnerSessionToken(result.sub, result.role)
  const res = NextResponse.json({
    ok: true,
    source: result.source,
    role: result.role,
  })
  res.cookies.set(
    OWNER_SESSION_COOKIE,
    token,
    sessionCookieOptions(OWNER_SESSION_DAYS * 24 * 60 * 60),
  )
  return res
}
