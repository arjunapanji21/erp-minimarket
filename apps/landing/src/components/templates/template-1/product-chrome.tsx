import Image from "next/image"
import { Monitor, Smartphone, WifiOff } from "lucide-react"

/** Full-bleed product visual for the hero (edge-to-edge, not a card). */
export function ProductChrome() {
  return (
    <div
      className="relative h-full min-h-[300px] w-full overflow-hidden md:min-h-[420px] lg:min-h-full"
      aria-hidden
    >
      {/* Desktop window — bleeds toward edges */}
      <div className="absolute top-[10%] left-[4%] right-[26%] bottom-[14%] overflow-hidden rounded-tl-lg border border-black/10 border-r-black/8 border-b-0 bg-[#10161f] shadow-[0_28px_70px_rgba(0,0,0,0.18)]">
        <div className="flex h-8 items-center gap-1.5 border-b border-white/10 bg-white/[0.04] px-3">
          <span className="size-2 rounded-full bg-white/25" />
          <span className="size-2 rounded-full bg-white/25" />
          <span className="size-2 rounded-full bg-white/25" />
          <span className="ml-3 flex items-center gap-1.5 text-[10px] tracking-wide text-white/50">
            <Monitor className="size-3" />
            Desktop · Tauri
          </span>
        </div>
        <div className="grid h-[calc(100%-2rem)] grid-cols-[68px_1fr]">
          <div className="border-r border-white/10 bg-white/[0.03] p-2">
            <div className="mb-3 flex justify-center">
              <Image
                src="/logo.png"
                alt=""
                width={26}
                height={26}
                className="rounded-md"
              />
            </div>
            <div className="mx-auto mb-2 h-6 w-6 rounded-md bg-primary/45" />
            <div className="mx-auto mb-2 h-6 w-6 rounded-md bg-white/10" />
            <div className="mx-auto h-6 w-6 rounded-md bg-white/10" />
          </div>
          <div className="space-y-3 p-4">
            <div className="h-3 w-1/3 rounded bg-white/20" />
            <div className="grid grid-cols-3 gap-2">
              <div className="h-14 rounded-md bg-white/[0.07] ring-1 ring-white/10" />
              <div className="h-14 rounded-md bg-white/[0.07] ring-1 ring-white/10" />
              <div className="h-14 rounded-md bg-primary/30 ring-1 ring-primary/35" />
            </div>
            <div className="h-20 rounded-md bg-white/[0.05] ring-1 ring-white/10" />
            <div className="grid grid-cols-2 gap-2">
              <div className="h-10 rounded-md bg-white/[0.06]" />
              <div className="h-10 rounded-md bg-white/[0.06]" />
            </div>
          </div>
        </div>
      </div>

      {/* Mobile device */}
      <div className="absolute top-[18%] right-[5%] bottom-[10%] aspect-[9/17] w-[24%] min-w-[112px] max-w-[158px] overflow-hidden rounded-[1.4rem] border border-black/10 bg-[#0c1118] shadow-[0_22px_55px_rgba(0,0,0,0.2)]">
        <div className="mx-auto mt-2.5 h-1.5 w-11 rounded-full bg-white/20" />
        <div className="flex items-center gap-1 px-3 pt-3 text-[9px] text-white/55">
          <Smartphone className="size-2.5" />
          Expo
        </div>
        <div className="space-y-2 p-3 pt-2">
          <div className="flex items-center gap-2">
            <Image
              src="/logo.png"
              alt=""
              width={18}
              height={18}
              className="rounded"
            />
            <div className="h-2 flex-1 rounded bg-white/15" />
          </div>
          <div className="h-14 rounded-lg bg-primary/35 ring-1 ring-primary/40" />
          <div className="h-9 rounded-lg bg-white/[0.07] ring-1 ring-white/10" />
          <div className="h-9 rounded-lg bg-white/[0.07] ring-1 ring-white/10" />
          <div className="mt-3 flex items-center justify-center gap-1 rounded-md bg-white/5 py-1.5 text-[8px] text-sky-200/85">
            <WifiOff className="size-2.5" />
            Offline ready
          </div>
        </div>
      </div>
    </div>
  )
}
