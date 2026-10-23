"use client"

import Link from "next/link"
import { Check } from "lucide-react"
import { DASHBOARD_LOGIN_URL, kitPaths } from "@/lib/landing-content"
import { Reveal } from "./reveal"

export function Template2Pricing() {
  return (
    <section id="pricing" className="w-full bg-black px-3 py-20">
      <div className="mx-auto max-w-[1600px] md:px-20 lg:px-8 xl:px-24">
        <Reveal className="mx-auto max-w-3xl text-center">
          <h2 className="font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-7xl">
            Simple & Flexible Paths
          </h2>
          <p className="mt-4 font-[family-name:var(--font-t2-body)] text-lg text-white/80 md:text-xl">
            Start local, or go multi-surface — whatever you need to get an
            offline-capable product into users&apos; hands.
          </p>
        </Reveal>

        <div className="mt-14 grid gap-6 md:grid-cols-2">
          {kitPaths.map((path, index) => (
            <Reveal
              key={path.name}
              delayMs={index * 80}
              className={`flex flex-col rounded-[24px] border p-8 md:p-10 ${
                path.featured
                  ? "border-[#455CE9] bg-[#455CE9]/10"
                  : "border-white/12 bg-white/[0.03]"
              }`}
            >
              <h3 className="font-[family-name:var(--font-t2-display)] text-3xl font-bold tracking-tighter text-white uppercase md:text-4xl">
                {path.name}
              </h3>
              <p className="mt-4 font-[family-name:var(--font-t2-body)] text-lg text-white/70 md:text-xl">
                {path.description}
              </p>
              <ul className="mt-8 flex-1 space-y-3">
                {path.features.map((feature) => (
                  <li
                    key={feature}
                    className="flex items-start gap-3 font-[family-name:var(--font-t2-body)] text-lg text-white/85"
                  >
                    <Check className="mt-1 size-5 shrink-0 text-[#455CE9]" aria-hidden />
                    {feature}
                  </li>
                ))}
              </ul>
              <Link
                href={path.featured ? "#portfolio" : DASHBOARD_LOGIN_URL}
                className={`mt-10 inline-flex h-12 items-center justify-center rounded-full font-[family-name:var(--font-t2-body)] text-lg transition-transform hover:-translate-y-0.5 ${
                  path.featured
                    ? "bg-[#455CE9] text-white hover:bg-[#3a4fd4]"
                    : "bg-white text-black hover:bg-white/90"
                }`}
              >
                {path.cta}
              </Link>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}
