import { NextResponse, type NextRequest } from "next/server"
import {
  OWNER_SESSION_COOKIE,
  ownerAuthConfigured,
  ownerAuthRequired,
  verifyOwnerSessionToken,
} from "@/lib/owner-auth"
import { OWNER_LOGIN_PATH } from "@/lib/site"

/**
 * Lindungi /owner dengan sesi cookie dari /login.
 * Produksi: set OWNER_DASHBOARD_PASSWORD (dan opsional OWNER_DASHBOARD_USER).
 */
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl
  if (!pathname.startsWith("/owner")) {
    return NextResponse.next()
  }

  if (!ownerAuthRequired()) {
    return NextResponse.next()
  }

  if (!ownerAuthConfigured()) {
    const login = new URL(OWNER_LOGIN_PATH, request.url)
    login.searchParams.set("error", "not-configured")
    return NextResponse.redirect(login)
  }

  const token = request.cookies.get(OWNER_SESSION_COOKIE)?.value
  const session = await verifyOwnerSessionToken(token)
  if (session.ok) {
    return NextResponse.next()
  }

  const login = new URL(OWNER_LOGIN_PATH, request.url)
  login.searchParams.set("next", pathname)
  return NextResponse.redirect(login)
}

export const config = {
  matcher: ["/owner", "/owner/:path*"],
}
