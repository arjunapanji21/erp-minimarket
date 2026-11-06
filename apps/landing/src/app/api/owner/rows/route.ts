import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import {
  getPublishSecret,
  resolveGasActionUrl,
  withPublishSecret,
} from "@/lib/gas-relay"
import { OWNER_SESSION_COOKIE, verifyOwnerSessionToken } from "@/lib/owner-auth"

const COLLECTIONS = new Set([
  "items",
  "parties",
  "finance",
  "procurement",
  "sales",
  "movements",
  "shifts",
])

/** Halaman owner membaca baris cloud. Secret tidak pernah ke browser. */
export async function GET(request: Request) {
  const token = (await cookies()).get(OWNER_SESSION_COOKIE)?.value
  const session = await verifyOwnerSessionToken(token)
  if (!session.ok) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  }

  const url = new URL(request.url)
  const collection = url.searchParams.get("collection") ?? ""
  if (!COLLECTIONS.has(collection)) {
    return NextResponse.json({ error: "bad-collection" }, { status: 400 })
  }
  const month = url.searchParams.get("month") ?? ""
  if (month && !/^\d{4}-\d{2}$/.test(month)) {
    return NextResponse.json({ error: "bad-month" }, { status: 400 })
  }

  const base = resolveGasActionUrl("owner-rows")
  const secret = getPublishSecret()
  if (!base || !secret) {
    return NextResponse.json({ error: "not-configured" }, { status: 503 })
  }

  const target = new URL(withPublishSecret(base, secret))
  target.searchParams.set("collection", collection)
  if (month) target.searchParams.set("month", month)
  for (const key of ["offset", "limit", "q", "kind"] as const) {
    const value = url.searchParams.get(key)
    if (value) target.searchParams.set(key, value)
  }

  try {
    const res = await fetch(target, {
      cache: "no-store",
      headers: { "x-publish-secret": secret },
    })
    const data = (await res.json()) as { error?: string }
    if (!res.ok || data.error) {
      return NextResponse.json(
        { error: data.error || "cloud-unavailable" },
        { status: res.ok ? 502 : res.status },
      )
    }
    return NextResponse.json(data)
  } catch {
    return NextResponse.json({ error: "cloud-unavailable" }, { status: 502 })
  }
}
