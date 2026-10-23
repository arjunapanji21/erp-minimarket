"use client"

import * as React from "react"
import { toast } from "sonner"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@starter/ui/sidebar"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@starter/ui/tooltip"
import {
  Building2Icon,
  ChevronsUpDownIcon,
  LayersIcon,
  MapPinIcon,
  PlusIcon,
  WarehouseIcon,
  type LucideIcon,
} from "lucide-react"
import { AppLogo } from "@/components/app-logo"

const ALL_OUTLETS_ID = "all"

type Outlet = {
  id: string
  name: string
  description: string
  logo: LucideIcon
}

const OUTLETS: Outlet[] = [
  {
    id: "main",
    name: "Main Outlet",
    description: "Primary",
    logo: Building2Icon,
  },
  {
    id: "downtown",
    name: "Downtown",
    description: "Retail",
    logo: MapPinIcon,
  },
  {
    id: "warehouse",
    name: "Warehouse",
    description: "Fulfillment",
    logo: WarehouseIcon,
  },
]

const ALL_OPTION: Outlet = {
  id: ALL_OUTLETS_ID,
  name: "All",
  description: "All locations",
  logo: LayersIcon,
}

const showAllOption = OUTLETS.length > 1

const SELECTABLE: Outlet[] = showAllOption ? [ALL_OPTION, ...OUTLETS] : OUTLETS

const ACTIVE_OUTLET_KEY = "starter.active-outlet"

function readActiveOutletId(): string {
  try {
    const stored = localStorage.getItem(ACTIVE_OUTLET_KEY)
    if (stored && SELECTABLE.some((outlet) => outlet.id === stored)) {
      return stored
    }
  } catch {
    // localStorage unavailable
  }
  return showAllOption ? ALL_OUTLETS_ID : OUTLETS[0].id
}

export function OutletSwitcher() {
  const { isMobile, state } = useSidebar()
  const [activeOutletId, setActiveOutletId] = React.useState(readActiveOutletId)

  const activeOutlet =
    SELECTABLE.find((outlet) => outlet.id === activeOutletId) ?? SELECTABLE[0]

  const selectOutlet = React.useEffectEvent((outlet: Outlet) => {
    setActiveOutletId(outlet.id)
    try {
      localStorage.setItem(ACTIVE_OUTLET_KEY, outlet.id)
    } catch {
      // localStorage unavailable
    }
  })

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return
      }
      const index = Number(event.key) - 1
      if (index < 0 || index >= SELECTABLE.length) {
        return
      }
      event.preventDefault()
      selectOutlet(SELECTABLE[index])
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
                >
                  <AppLogo
                    className="size-8 shrink-0 rounded-md"
                    decorative
                  />
                  <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                    <span className="truncate font-semibold text-white">
                      {activeOutlet.name}
                    </span>
                    <span className="truncate text-xs text-white/70">
                      {activeOutlet.description}
                    </span>
                  </div>
                  <ChevronsUpDownIcon className="ml-auto size-4 text-white/80 group-data-[collapsible=icon]:hidden" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent
              side="right"
              align="center"
              sideOffset={4}
              hidden={state !== "collapsed" || isMobile}
            >
              {activeOutlet.name}
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent
            className="z-[100] w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuLabel>Outlets</DropdownMenuLabel>
            {SELECTABLE.map((outlet, index) => {
              const Logo = outlet.logo
              return (
                <DropdownMenuItem
                  key={outlet.id}
                  onClick={() => selectOutlet(outlet)}
                  className="gap-2 p-2"
                >
                  <div className="flex size-6 items-center justify-center rounded-md border">
                    <Logo className="size-3.5 shrink-0" />
                  </div>
                  {outlet.name}
                  <DropdownMenuShortcut>⌘{index + 1}</DropdownMenuShortcut>
                </DropdownMenuItem>
              )
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2 p-2"
              onClick={() => toast.message("Add outlet coming soon")}
            >
              <div className="flex size-6 items-center justify-center rounded-md border bg-transparent">
                <PlusIcon className="size-4" />
              </div>
              <span className="font-medium text-muted-foreground">
                Add outlet
              </span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
