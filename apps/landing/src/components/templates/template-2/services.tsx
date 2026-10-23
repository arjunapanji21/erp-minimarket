"use client"

import {
  Layers,
  Monitor,
  RefreshCw,
  Smartphone,
} from "lucide-react"
import Link from "next/link"
import { DASHBOARD_LOGIN_URL } from "@/lib/landing-content"
import { CountUp } from "./count-up"
import { Reveal } from "./reveal"

const serviceBlocks = [
  {
    number: "01",
    title: "Product Strategy",
    body: "Define offline-first scope, shared schema, and which surfaces matter first — web dashboard, desktop shell, or mobile — before you overbuild connectivity.",
    icon: Layers,
  },
  {
    number: "02",
    title: "UX Design",
    body: "Ship from working shadcn screens instead of empty frames. The kit’s product modules give you flows to refine on real local data.",
    icon: Monitor,
  },
  {
    number: "03",
    title: "Full-Stack Development",
    body: "Vite React on the web, Tauri for native windows, Expo for iOS and Android — one monorepo with SQLite as the source of truth.",
    icon: Smartphone,
  },
  {
    number: "04",
    title: "Growth & Optimization",
    body: "Add ElectricSQL and Postgres when multi-device reconciliation is proven. Optimize sync shapes without rewriting the offline core.",
    icon: RefreshCw,
  },
] as const

export function Template2Services() {
  return (
    <div id="services" className="flex flex-col items-center bg-black pt-20">
      <div className="mx-auto w-full max-w-[1600px] px-3 md:px-20 lg:px-8 xl:px-24">
        <Reveal className="max-w-3xl">
          <h2 className="font-[family-name:var(--font-t2-display)] text-5xl font-bold tracking-tighter text-white uppercase lg:text-7xl">
            Our Capabilities
          </h2>
          <p className="mt-4 font-[family-name:var(--font-t2-body)] text-lg text-white/80 md:text-xl">
            From local-first strategy to multi-surface delivery — the pieces you
            need to build, launch, and grow an offline-capable product.
          </p>
        </Reveal>

        <ul className="mt-16 divide-y divide-white/10 border-y border-white/10">
          {serviceBlocks.map((block, index) => {
            const Icon = block.icon
            return (
              <Reveal
                key={block.title}
                as="li"
                delayMs={index * 50}
                className="group list-none py-10 md:grid md:grid-cols-[1fr_auto] md:items-center md:gap-12"
              >
                <div>
                  <h3 className="font-[family-name:var(--font-t2-display)] text-3xl font-bold tracking-tighter text-white uppercase md:text-5xl">
                    <CountUp
                      value={Number(block.number)}
                      display={block.number}
                      padStart={2}
                    />
                    . {block.title}
                  </h3>
                  <p className="mt-4 max-w-2xl font-[family-name:var(--font-t2-body)] text-lg text-white/70 md:text-xl">
                    {block.body}
                  </p>
                  <Link
                    href={DASHBOARD_LOGIN_URL}
                    className="mt-6 inline-flex items-center gap-2 font-[family-name:var(--font-t2-body)] text-lg text-[#455CE9] transition-colors hover:text-white"
                  >
                    Build with the kit
                    <Icon className="size-5 opacity-60 transition-opacity group-hover:opacity-100" />
                  </Link>
                </div>
                <Icon
                  className="mt-6 size-16 text-white/20 transition-colors group-hover:text-[#455CE9] md:mt-0 md:size-24"
                  aria-hidden
                />
              </Reveal>
            )
          })}
        </ul>
      </div>
    </div>
  )
}
