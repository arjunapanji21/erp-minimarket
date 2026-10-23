"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

const templates = [
  { href: "/", label: "Template 1", match: (path: string) => path === "/" || path === "/template-1" },
  {
    href: "/template-2",
    label: "Template 2",
    match: (path: string) => path.startsWith("/template-2"),
  },
] as const

/** Discreet persistent switcher for comparing landing templates. */
export function TemplateSwitcher({ tone = "light" }: { tone?: "light" | "dark" }) {
  const pathname = usePathname()
  const isDark = tone === "dark"

  return (
    <div
      className={
        isDark
          ? "fixed right-3 bottom-4 z-50 flex items-center gap-0.5 rounded-full border border-white/15 bg-black/80 p-1 text-[11px] shadow-lg backdrop-blur-md md:right-5 md:bottom-6"
          : "fixed right-3 bottom-4 z-50 flex items-center gap-0.5 rounded-full border border-border/80 bg-white/90 p-1 text-[11px] shadow-md backdrop-blur-md md:right-5 md:bottom-6"
      }
      role="navigation"
      aria-label="Landing templates"
    >
      {templates.map((template) => {
        const active = template.match(pathname)
        return (
          <Link
            key={template.href}
            href={template.href}
            className={
              active
                ? isDark
                  ? "rounded-full bg-white px-2.5 py-1 font-medium text-black"
                  : "rounded-full bg-primary px-2.5 py-1 font-medium text-primary-foreground"
                : isDark
                  ? "rounded-full px-2.5 py-1 text-white/65 transition-colors hover:text-white"
                  : "rounded-full px-2.5 py-1 text-muted-foreground transition-colors hover:text-foreground"
            }
          >
            {template.label}
          </Link>
        )
      })}
    </div>
  )
}
