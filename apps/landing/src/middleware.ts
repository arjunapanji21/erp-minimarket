import { NextResponse, type NextRequest } from "next/server"

/**
 * Lindungi /owner dengan HTTP Basic Auth bila OWNER_DASHBOARD_PASSWORD diset.
 * Produksi: WAJIB set password (atau OWNER_DASHBOARD_REQUIRE_AUTH=true → 401 tanpa password).
 */
export function middleware(request: NextRequest) {
  if (!request.nextUrl.pathname.startsWith("/owner")) {
    return NextResponse.next()
  }

  const password = (process.env.OWNER_DASHBOARD_PASSWORD ?? "").trim()
  const vercelProd = (process.env.VERCEL_ENV ?? "").trim() === "production"
  const requireAuth =
    password.length > 0 ||
    vercelProd ||
    (process.env.OWNER_DASHBOARD_REQUIRE_AUTH ?? "").trim().toLowerCase() === "true"

  if (!requireAuth) {
    return NextResponse.next()
  }

  if (!password) {
    return new NextResponse(
      "Owner dashboard locked. Set OWNER_DASHBOARD_PASSWORD on the Vercel project.",
      { status: 401 },
    )
  }

  const header = request.headers.get("authorization")
  if (header?.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6))
      const sep = decoded.indexOf(":")
      const pass = sep >= 0 ? decoded.slice(sep + 1) : decoded
      if (pass === password) return NextResponse.next()
    } catch {
      /* fall through */
    }
  }

  return new NextResponse("Authentication required", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="Owner Dashboard", charset="UTF-8"' },
  })
}

export const config = {
  matcher: ["/owner", "/owner/:path*"],
}
