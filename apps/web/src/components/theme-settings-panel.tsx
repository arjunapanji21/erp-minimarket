import { useEffect, useState, type SVGProps } from "react"
import { useTheme } from "@/providers/theme-provider"
import { CircleCheckIcon, RotateCcwIcon } from "lucide-react"
import { RadioGroup as RadioGroupPrimitive } from "radix-ui"
import { IconDir } from "@/assets/theme-icons/icon-dir"
import { IconLayoutCompact } from "@/assets/theme-icons/icon-layout-compact"
import { IconLayoutDefault } from "@/assets/theme-icons/icon-layout-default"
import { IconLayoutFull } from "@/assets/theme-icons/icon-layout-full"
import { IconSidebarFloating } from "@/assets/theme-icons/icon-sidebar-floating"
import { IconSidebarInset } from "@/assets/theme-icons/icon-sidebar-inset"
import { IconSidebarSidebar } from "@/assets/theme-icons/icon-sidebar-sidebar"
import { IconThemeDark } from "@/assets/theme-icons/icon-theme-dark"
import { IconThemeLight } from "@/assets/theme-icons/icon-theme-light"
import { IconThemeSystem } from "@/assets/theme-icons/icon-theme-system"
import { useDirection } from "@/context/direction-provider"
import {
  useLayout,
  type SidebarCollapsible,
} from "@/context/layout-provider"
import {
  SOLID_THEME_COLORS,
  applyThemeColor,
  getStoredThemeColorId,
  resolveThemeMode,
  type ThemeColor,
  type ThemeColorId,
} from "@/lib/theme-color"
import { cn } from "@/lib/utils"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import { saveStoreTheme } from "@/lib/store-theme"
import { Button } from "@starter/ui/button"
import { useSidebar } from "@starter/ui/sidebar"

/**
 * Full Theme Settings content, rendered as normal page content in
 * Settings > Appearance (formerly the header Theme Settings sheet).
 * All controls write through the same theme/layout/direction providers,
 * so changes apply live and keep their existing persistence.
 */
export function ThemeSettingsPanel() {
  const { setOpen } = useSidebar()
  const { resetDir } = useDirection()
  const { setTheme } = useTheme()
  const { resetLayout } = useLayout()

  function handleReset() {
    setOpen(true)
    resetDir()
    setTheme("system")
    resetLayout()
  }

  return (
    <div className="space-y-8">
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <ThemeConfig />
        <SidebarConfig />
        <LayoutConfig />
        <DirConfig />
      </div>

      <ColorConfig />

      <div className="border-t pt-4">
        <Button
          type="button"
          variant="destructive"
          className="w-full sm:w-auto"
          onClick={handleReset}
          aria-label="Kembalikan semua pengaturan ke bawaan"
        >
          <RotateCcwIcon />
          Atur ulang
        </Button>
      </div>
    </div>
  )
}

function SectionTitle({
  title,
  showReset = false,
  onReset,
  resetAriaLabel,
  className,
}: {
  title: string
  showReset?: boolean
  onReset?: () => void
  resetAriaLabel?: string
  className?: string
}) {
  return (
    <div
      className={cn(
        "mb-2 flex items-center gap-2 text-sm font-semibold text-muted-foreground",
        className,
      )}
    >
      {title}
      {showReset && onReset ? (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          className="size-6"
          onClick={onReset}
          aria-label={resetAriaLabel}
        >
          <RotateCcwIcon className="size-3.5" />
        </Button>
      ) : null}
    </div>
  )
}

function ConfigRadioItem({
  item,
  isTheme = false,
}: {
  item: {
    value: string
    label: string
    icon: (props: SVGProps<SVGSVGElement>) => React.ReactElement
  }
  isTheme?: boolean
}) {
  return (
    <RadioGroupPrimitive.Item
      value={item.value}
      className="group outline-none transition duration-200 ease-in"
      aria-label={`Pilih ${item.label.toLowerCase()}`}
      aria-describedby={`${item.value}-description`}
    >
      <div
        className="relative rounded-[6px] ring-[1px] ring-border group-data-[state=checked]:shadow-2xl group-data-[state=checked]:ring-primary group-focus-visible:ring-2"
        role="img"
        aria-label={`Pratinjau opsi ${item.label}`}
      >
        <CircleCheckIcon className="absolute top-0 right-0 size-5 translate-x-1/2 -translate-y-1/2 fill-primary stroke-white group-data-[state=unchecked]:hidden" />
        <item.icon
          className={cn(
            "overflow-hidden rounded-[6px]",
            !isTheme &&
              "fill-primary stroke-primary group-data-[state=unchecked]:fill-muted-foreground group-data-[state=unchecked]:stroke-muted-foreground",
          )}
          aria-hidden
        />
      </div>
      <div
        className="mt-1 text-xs"
        id={`${item.value}-description`}
        aria-live="polite"
      >
        {item.label}
      </div>
    </RadioGroupPrimitive.Item>
  )
}

function ThemeConfig() {
  const { theme, setTheme } = useTheme()
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  return (
    <div>
      <SectionTitle
        title="Tema"
        showReset={mounted && theme !== "system"}
        onReset={() => setTheme("system")}
        resetAriaLabel="Kembalikan preferensi tema ke bawaan"
      />
      <RadioGroupPrimitive.Root
        value={mounted ? (theme ?? "system") : "system"}
        onValueChange={setTheme}
        className="grid w-full max-w-md grid-cols-3 gap-4"
        aria-label="Pilih preferensi tema"
        aria-describedby="theme-description"
      >
        {[
          { value: "system", label: "Sistem", icon: IconThemeSystem },
          { value: "light", label: "Terang", icon: IconThemeLight },
          { value: "dark", label: "Gelap", icon: IconThemeDark },
        ].map((item) => (
          <ConfigRadioItem key={item.value} item={item} isTheme />
        ))}
      </RadioGroupPrimitive.Root>
      <p id="theme-description" className="sr-only">
        Pilih antara mengikuti sistem, mode terang, atau mode gelap
      </p>
    </div>
  )
}

function SidebarConfig() {
  const { defaultVariant, variant, setVariant } = useLayout()

  return (
    <div>
      <SectionTitle
        title="Sidebar"
        showReset={variant !== defaultVariant}
        onReset={() => setVariant(defaultVariant)}
        resetAriaLabel="Kembalikan gaya sidebar ke bawaan"
      />
      <RadioGroupPrimitive.Root
        value={variant}
        onValueChange={(value) =>
          setVariant(value as "inset" | "floating" | "sidebar")
        }
        className="grid w-full max-w-md grid-cols-3 gap-4"
        aria-label="Pilih gaya sidebar"
        aria-describedby="sidebar-description"
      >
        {[
          { value: "inset", label: "Inset", icon: IconSidebarInset },
          { value: "floating", label: "Mengambang", icon: IconSidebarFloating },
          { value: "sidebar", label: "Sidebar", icon: IconSidebarSidebar },
        ].map((item) => (
          <ConfigRadioItem key={item.value} item={item} />
        ))}
      </RadioGroupPrimitive.Root>
      <p id="sidebar-description" className="sr-only">
        Pilih tata letak sidebar: inset, mengambang, atau standar
      </p>
    </div>
  )
}

function LayoutConfig() {
  const { open, setOpen } = useSidebar()
  const { defaultCollapsible, collapsible, setCollapsible } = useLayout()
  const radioState = open ? "default" : collapsible

  return (
    <div>
      <SectionTitle
        title="Tata letak"
        showReset={radioState !== "default"}
        onReset={() => {
          setOpen(true)
          setCollapsible(defaultCollapsible)
        }}
        resetAriaLabel="Kembalikan opsi tata letak ke bawaan"
      />
      <RadioGroupPrimitive.Root
        value={radioState}
        onValueChange={(value) => {
          if (value === "default") {
            setOpen(true)
            return
          }
          setOpen(false)
          setCollapsible(value as SidebarCollapsible)
        }}
        className="grid w-full max-w-md grid-cols-3 gap-4"
        aria-label="Pilih gaya tata letak"
        aria-describedby="layout-description"
      >
        {[
          { value: "default", label: "Bawaan", icon: IconLayoutDefault },
          { value: "icon", label: "Ringkas", icon: IconLayoutCompact },
          { value: "offcanvas", label: "Tata letak penuh", icon: IconLayoutFull },
        ].map((item) => (
          <ConfigRadioItem key={item.value} item={item} />
        ))}
      </RadioGroupPrimitive.Root>
      <p id="layout-description" className="sr-only">
        Pilih mode tata letak: bawaan (lebar), ringkas (ikon saja), atau penuh
      </p>
    </div>
  )
}

function DirConfig() {
  const { defaultDir, dir, setDir } = useDirection()

  // Bahasa yang didukung (ID/EN) selalu kiri-ke-kanan: opsi arah hanya muncul bila
  // perangkat terlanjur diset kanan-ke-kiri, agar bisa dikembalikan.
  if (dir !== "rtl" && defaultDir !== "rtl") return null

  return (
    <div>
      <SectionTitle
        title="Arah"
        showReset={dir !== defaultDir}
        onReset={() => setDir(defaultDir)}
        resetAriaLabel="Kembalikan arah teks ke bawaan"
      />
      <RadioGroupPrimitive.Root
        value={dir}
        onValueChange={(value) => setDir(value as "ltr" | "rtl")}
        className="grid w-full max-w-md grid-cols-2 gap-4"
        aria-label="Pilih arah tampilan"
        aria-describedby="direction-description"
      >
        {[
          {
            value: "ltr",
            label: "Kiri ke Kanan",
            icon: (props: SVGProps<SVGSVGElement>) => (
              <IconDir dir="ltr" {...props} />
            ),
          },
          {
            value: "rtl",
            label: "Kanan ke Kiri",
            icon: (props: SVGProps<SVGSVGElement>) => (
              <IconDir dir="rtl" {...props} />
            ),
          },
        ].map((item) => (
          <ConfigRadioItem key={item.value} item={item} />
        ))}
      </RadioGroupPrimitive.Root>
      <p id="direction-description" className="sr-only">
        Pilih arah tampilan kiri-ke-kanan atau kanan-ke-kiri
      </p>
    </div>
  )
}

function ColorSwatch({ color }: { color: ThemeColor }) {
  return (
    <span
      className="relative size-7 shrink-0 overflow-hidden rounded-full border shadow-sm"
      aria-hidden
    >
      <span
        className="absolute inset-0"
        style={{ backgroundColor: color.swatchA }}
      />
      <span
        className="absolute inset-x-0 bottom-0 h-1/2"
        style={{ backgroundColor: color.swatchB }}
      />
    </span>
  )
}

function ColorConfig() {
  const { resolvedTheme } = useTheme()
  const [active, setActive] = useState<ThemeColorId>("blue")

  useEffect(() => {
    setActive(getStoredThemeColorId())
  }, [])

  // Warna toko diatur dari PC master; klien lain (slave/browser) mengikuti master.
  const followsMaster = isLanSlaveDevice()

  function onSelect(id: ThemeColorId) {
    if (followsMaster) return
    setActive(id)
    applyThemeColor(id, resolveThemeMode(resolvedTheme))
    saveStoreTheme(id)
  }

  return (
    <div className="space-y-3">
      <SectionTitle title="Warna" />
      {followsMaster ? (
        <p className="text-sm text-muted-foreground">
          Warna tema toko diatur dari PC master dan berlaku di semua perangkat.
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
        {SOLID_THEME_COLORS.map((color) => {
          const selected = active === color.id
          return (
            <button
              key={color.id}
              type="button"
              disabled={followsMaster}
              onClick={() => onSelect(color.id)}
              className={cn(
                "flex items-center gap-2 rounded-lg border p-2 text-left text-sm transition-colors hover:bg-muted",
                selected && "border-primary ring-2 ring-primary/30",
              )}
            >
              <ColorSwatch color={color} />
              <span className="truncate font-medium">{color.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
