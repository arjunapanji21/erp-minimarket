"use client"

import Image from "next/image"
import Link from "next/link"
import {
  BRAND_NAME,
  DASHBOARD_LOGIN_URL,
  DASHBOARD_URL,
  PRODUCT_TAGLINE,
} from "@/lib/landing-content"
import { t2NavLinks } from "./nav"
import { SurfaceVisual } from "./surface-visual"

export function Template2Footer() {
  return (
    <section className="relative h-fit w-full overflow-hidden bg-black px-3 md:h-screen md:max-h-screen md:px-0">
      <div className="absolute inset-0 flex items-center justify-center opacity-40">
        <div className="h-[70%] w-[90%] overflow-hidden rounded-full md:w-[55%] md:scale-110">
          <SurfaceVisual tone="sqlite" title={BRAND_NAME} />
        </div>
      </div>
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/80 to-black/40" />

      <div className="relative z-10 mx-auto flex h-full max-w-[1600px] flex-col justify-between px-0 py-16 md:px-20 lg:px-8 xl:px-24">
        <div>
          <h3 className="max-w-3xl font-[family-name:var(--font-t2-display)] text-4xl font-bold tracking-tighter text-white uppercase md:text-6xl lg:text-7xl">
            Get Your Offline Product Off the Ground
          </h3>
          <Link
            href={DASHBOARD_LOGIN_URL}
            className="mt-8 inline-flex h-12 items-center justify-center rounded-full bg-white px-6 font-[family-name:var(--font-t2-body)] text-lg font-medium text-black transition-transform hover:-translate-y-0.5"
          >
            Open dashboard
          </Link>
        </div>

        <div className="mt-16 grid gap-10 border-t border-white/15 pt-10 md:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <div className="flex items-center gap-2.5">
              <Image src="/logo.png" alt="" width={32} height={32} className="rounded-md" />
              <span className="font-[family-name:var(--font-t2-display)] text-lg font-bold text-white">
                {BRAND_NAME}
              </span>
            </div>
            <p className="mt-4 max-w-xs font-[family-name:var(--font-t2-body)] text-base text-white/55">
              {PRODUCT_TAGLINE}
            </p>
          </div>
          <div>
            <h3 className="font-[family-name:var(--font-t2-display)] text-sm font-semibold tracking-[0.16em] text-white/50 uppercase">
              Navigation
            </h3>
            <ul className="mt-4 space-y-2 font-[family-name:var(--font-t2-body)] text-base text-white/70">
              {t2NavLinks.map((link) => (
                <li key={link.href}>
                  <a href={link.href} className="transition-colors hover:text-white">
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-[family-name:var(--font-t2-display)] text-sm font-semibold tracking-[0.16em] text-white/50 uppercase">
              Product
            </h3>
            <ul className="mt-4 space-y-2 font-[family-name:var(--font-t2-body)] text-base text-white/70">
              <li>
                <Link href={DASHBOARD_URL} className="transition-colors hover:text-white">
                  Dashboard
                </Link>
              </li>
              <li>
                <Link href={DASHBOARD_LOGIN_URL} className="transition-colors hover:text-white">
                  Login
                </Link>
              </li>
            </ul>
          </div>
          <div>
            <h3 className="font-[family-name:var(--font-t2-display)] text-sm font-semibold tracking-[0.16em] text-white/50 uppercase">
              Templates
            </h3>
            <ul className="mt-4 space-y-2 font-[family-name:var(--font-t2-body)] text-base text-white/70">
              <li>
                <Link href="/" className="transition-colors hover:text-white">
                  Template 1
                </Link>
              </li>
              <li>
                <Link href="/template-2" className="transition-colors hover:text-white">
                  Template 2
                </Link>
              </li>
            </ul>
          </div>
        </div>

        <p className="mt-10 font-[family-name:var(--font-t2-body)] text-sm text-white/45">
          © {BRAND_NAME} 2026, All rights reserved.
        </p>
      </div>
    </section>
  )
}
