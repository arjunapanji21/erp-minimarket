import { NextResponse } from "next/server"
import { OWNER_SESSION_COOKIE, sessionCookieOptions } from "@/lib/owner-auth"
import { OWNER_LOGIN_PATH } from "@/lib/site"

export async function POST(request: Request) {
  const res = NextResponse.redirect(new URL(OWNER_LOGIN_PATH, request.url), 303)
  res.cookies.set(OWNER_SESSION_COOKIE, "", { ...sessionCookieOptions(0), maxAge: 0 })
  return res
}
