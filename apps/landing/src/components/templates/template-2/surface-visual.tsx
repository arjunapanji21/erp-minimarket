"use client"

import Image from "next/image"
import {
  BarChart3,
  ClipboardList,
  Database,
  FolderKanban,
  MessageSquare,
  ShoppingCart,
} from "lucide-react"

export type SurfaceTone =
  | "pos"
  | "tasks"
  | "projects"
  | "analytics"
  | "messages"
  | "sqlite"

const tones: Record<
  SurfaceTone,
  { icon: typeof ShoppingCart; gradient: string; accent: string; accentSoft: string }
> = {
  pos: {
    icon: ShoppingCart,
    gradient: "from-[#1a2744] via-[#0c1220] to-[#05070c]",
    accent: "bg-[#455CE9]",
    accentSoft: "bg-[#455CE9]/40",
  },
  tasks: {
    icon: ClipboardList,
    gradient: "from-[#1e2a3a] via-[#0d1219] to-[#05070c]",
    accent: "bg-emerald-500",
    accentSoft: "bg-emerald-500/40",
  },
  projects: {
    icon: FolderKanban,
    gradient: "from-[#241a3a] via-[#120e1c] to-[#05070c]",
    accent: "bg-violet-500",
    accentSoft: "bg-violet-500/40",
  },
  analytics: {
    icon: BarChart3,
    gradient: "from-[#14283a] via-[#0a141c] to-[#05070c]",
    accent: "bg-sky-500",
    accentSoft: "bg-sky-500/40",
  },
  messages: {
    icon: MessageSquare,
    gradient: "from-[#2a1a28] via-[#140e14] to-[#05070c]",
    accent: "bg-rose-500",
    accentSoft: "bg-rose-500/40",
  },
  sqlite: {
    icon: Database,
    gradient: "from-[#1a2e2a] via-[#0c1614] to-[#05070c]",
    accent: "bg-teal-500",
    accentSoft: "bg-teal-500/40",
  },
}

/** Abstract product chrome — substitutes for proprietary project screenshots. */
export function SurfaceVisual({
  tone,
  title,
}: {
  tone: SurfaceTone
  title: string
}) {
  const config = tones[tone]
  const Icon = config.icon

  return (
    <div
      className={`relative h-full w-full overflow-hidden bg-gradient-to-br ${config.gradient}`}
      aria-hidden
    >
      <div
        className="absolute inset-0 opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(1px 1px at 20% 30%, rgba(255,255,255,0.5), transparent), radial-gradient(1px 1px at 70% 60%, rgba(255,255,255,0.35), transparent)",
          backgroundSize: "140px 140px, 200px 200px",
        }}
      />
      <div className="absolute inset-6 flex flex-col rounded-xl border border-white/10 bg-black/35 backdrop-blur-sm md:inset-8">
        <div className="flex items-center gap-2 border-b border-white/10 px-4 py-3">
          <span className="size-2 rounded-full bg-white/25" />
          <span className="size-2 rounded-full bg-white/25" />
          <span className="size-2 rounded-full bg-white/25" />
          <span className="ml-2 flex items-center gap-2 text-xs text-white/50">
            <Image src="/logo.png" alt="" width={16} height={16} className="rounded" />
            {title}
          </span>
        </div>
        <div className="grid flex-1 grid-cols-[56px_1fr] gap-0">
          <div className="flex flex-col items-center gap-2 border-r border-white/10 py-4">
            <div
              className={`flex size-8 items-center justify-center rounded-lg opacity-90 ${config.accent}`}
            >
              <Icon className="size-4 text-white" />
            </div>
            <div className="size-7 rounded-md bg-white/10" />
            <div className="size-7 rounded-md bg-white/10" />
          </div>
          <div className="space-y-3 p-4">
            <div className="h-3 w-1/3 rounded bg-white/20" />
            <div className="grid grid-cols-3 gap-2">
              <div className="h-16 rounded-lg bg-white/[0.06] ring-1 ring-white/10" />
              <div className="h-16 rounded-lg bg-white/[0.06] ring-1 ring-white/10" />
              <div className={`h-16 rounded-lg ring-1 ring-white/15 ${config.accentSoft}`} />
            </div>
            <div className="h-24 rounded-lg bg-white/[0.04] ring-1 ring-white/10" />
            <div className="grid grid-cols-2 gap-2">
              <div className="h-10 rounded-md bg-white/[0.06]" />
              <div className="h-10 rounded-md bg-white/[0.06]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
