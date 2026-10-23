"use client"

import { useState } from "react"
import Link from "next/link"
import { DASHBOARD_LOGIN_URL } from "@/lib/landing-content"
import { Reveal } from "./reveal"

export function Template2Contact() {
  const [copied, setCopied] = useState(false)

  const copyEmail = async () => {
    try {
      await navigator.clipboard.writeText("hello@tauri-expo.kit")
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      /* ignore */
    }
  }

  return (
    <section className="mt-0 h-fit w-full bg-[#0319D5] px-3 md:mt-40 md:h-[78vh] md:px-0">
      <div className="mx-auto flex h-full max-w-[1600px] flex-col justify-center gap-12 py-16 md:flex-row md:items-center md:justify-between md:px-20 lg:px-8 xl:px-24">
        <Reveal className="max-w-xl">
          <h3 className="font-[family-name:var(--font-t2-display)] text-4xl font-bold tracking-tighter text-white uppercase md:text-6xl">
            Get your offline product estimate for free
          </h3>
          <h4 className="mt-6 font-[family-name:var(--font-t2-body)] text-xl text-white/80">
            Drop a line
          </h4>
          <button
            type="button"
            onClick={copyEmail}
            className="mt-2 font-[family-name:var(--font-t2-display)] text-2xl font-semibold text-white underline-offset-4 hover:underline md:text-3xl"
          >
            hello@tauri-expo.kit
            <span className="ml-3 text-base font-normal opacity-70">
              {copied ? "Copied" : "Copy"}
            </span>
          </button>
        </Reveal>

        <Reveal
          delayMs={80}
          className="w-full max-w-lg rounded-2xl border border-white/20 bg-black/20 p-6 backdrop-blur-sm md:p-8"
        >
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault()
              window.location.href = DASHBOARD_LOGIN_URL
            }}
          >
            <label className="block">
              <span className="font-[family-name:var(--font-t2-body)] text-sm text-white/80">
                Name *
              </span>
              <input
                required
                name="name"
                placeholder="Your Name"
                className="mt-1 flex h-12 w-full border-b border-white/40 bg-transparent py-3 font-[family-name:var(--font-t2-body)] text-lg text-white outline-none placeholder:text-white/40 md:text-xl"
              />
            </label>
            <label className="block">
              <span className="font-[family-name:var(--font-t2-body)] text-sm text-white/80">
                Contact *
              </span>
              <input
                required
                type="email"
                name="email"
                placeholder="Your Email Address"
                className="mt-1 flex h-12 w-full border-b border-white/40 bg-transparent py-3 font-[family-name:var(--font-t2-body)] text-lg text-white outline-none placeholder:text-white/40 md:text-xl"
              />
            </label>
            <label className="block">
              <span className="font-[family-name:var(--font-t2-body)] text-sm text-white/80">
                Message *
              </span>
              <textarea
                required
                name="message"
                placeholder="Brief project description"
                rows={3}
                className="mt-1 min-h-[80px] w-full resize-none border-b border-white/40 bg-transparent py-2 font-[family-name:var(--font-t2-body)] text-lg text-white outline-none placeholder:text-white/40 md:text-xl"
              />
            </label>
            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="submit"
                className="inline-flex h-12 items-center justify-center rounded-full bg-white px-6 font-[family-name:var(--font-t2-body)] text-lg font-medium text-black transition-transform hover:-translate-y-0.5"
              >
                Submit Form
              </button>
              <Link
                href={DASHBOARD_LOGIN_URL}
                className="inline-flex h-12 items-center justify-center rounded-full border border-white/50 px-6 font-[family-name:var(--font-t2-body)] text-lg text-white hover:bg-white/10"
              >
                Or open dashboard
              </Link>
            </div>
          </form>
        </Reveal>
      </div>
    </section>
  )
}
