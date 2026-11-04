import { NextResponse } from "next/server"
import {
  OWNER_SESSION_COOKIE,
  OWNER_SESSION_DAYS,
  createOwnerSessionToken,
  ownerAuthConfigured,
  sessionCookieOptions,
  verifyOwnerCredentials,
} from "@/lib/owner-auth"

export async function POST(request: Request) {
  if (!ownerAuthConfigured()) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "OWNER_DASHBOARD_PASSWORD belum diset di Vercel / .env — hubungi admin website.",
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

  if (!verifyOwnerCredentials(login, password)) {
    return NextResponse.json(
      { ok: false, error: "Username/email atau kata sandi salah" },
      { status: 401 },
    )
  }

  const token = await createOwnerSessionToken(login.trim().toLowerCase())
  const res = NextResponse.json({ ok: true })
  res.cookies.set(
    OWNER_SESSION_COOKIE,
    token,
    sessionCookieOptions(OWNER_SESSION_DAYS * 24 * 60 * 60),
  )
  return res
}
