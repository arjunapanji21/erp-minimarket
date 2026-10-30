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
  PencilIcon,
  PlusIcon,
  WarehouseIcon,
  type LucideIcon,
} from "lucide-react"
import { AppLogo } from "@/components/app-logo"
import {
  OutletFormDialog,
  type OutletFormValues,
} from "@/components/outlet-form-dialog"
import { useCanAddOutlet } from "@/components/licensing/license-access-context"
import { useSessionUser } from "@/hooks/use-session-user"
import { canManageOutlets } from "@/lib/access-control"
import { useTx } from "@/lib/i18n"
import { isLanSlaveDevice } from "@/lib/lan-role-store"
import {
  ACTIVE_OUTLET_KEY,
  canCreateAnotherOutlet,
  createOutlet,
  ensurePrimaryOutlet,
  loadOutlets,
  OUTLETS_UPDATED_EVENT,
  pruneFallbackAutoOutlets,
  setActiveOutletId,
  updateOutlet,
  type OutletRecord,
} from "@/lib/outlets-store"
import { recordAudit } from "@/lib/audit-store"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const ALL_OUTLETS_ID = "all"

type Outlet = {
  id: string
  name: string
  description: string
  logo: LucideIcon
}

const KIND_ICON: Record<OutletRecord["kind"], LucideIcon> = {
  store: Building2Icon,
  warehouse: WarehouseIcon,
  map: MapPinIcon,
}

const ALL_OPTION: Outlet = {
  id: ALL_OUTLETS_ID,
  name: "All",
  description: "Semua lokasi",
  logo: LayersIcon,
}

function toUiOutlets(records: OutletRecord[]): Outlet[] {
  return records.map((r) => ({
    id: r.id,
    name: r.name,
    description: r.description,
    logo: KIND_ICON[r.kind],
  }))
}

function buildSelectable(records: OutletRecord[]): Outlet[] {
  const outlets = toUiOutlets(records)
  if (outlets.length === 0) return []
  if (outlets.length > 1) return [ALL_OPTION, ...outlets]
  return outlets
}

function readActiveOutletId(selectable: Outlet[]): string {
  try {
    const stored = localStorage.getItem(ACTIVE_OUTLET_KEY)
    if (stored && selectable.some((outlet) => outlet.id === stored)) {
      return stored
    }
  } catch {
    // localStorage unavailable
  }
  return selectable[0]?.id ?? ""
}

export function OutletSwitcher() {
  const { isMobile, state } = useSidebar()
  const tx = useTx()
  const sessionUser = useSessionUser()
  const isSlave = isLanSlaveDevice()
  const allowOutletManage = canManageOutlets(sessionUser.role) && !isSlave
  const canAddOutlet = useCanAddOutlet() && allowOutletManage
  const [records, setRecords] = React.useState(() => {
    try {
      return loadOutlets()
    } catch {
      return []
    }
  })
  const selectable = React.useMemo(() => buildSelectable(records), [records])
  const [activeOutletId, setActiveOutletIdState] = React.useState(() =>
    readActiveOutletId(buildSelectable(loadOutlets())),
  )
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<OutletRecord | null>(null)

  React.useEffect(() => {
    try {
      pruneFallbackAutoOutlets()
      ensurePrimaryOutlet()
    } catch {
      /* slave: no local create */
    }
    const refresh = () => {
      const next = loadOutlets()
      setRecords(next)
      setActiveOutletIdState(readActiveOutletId(buildSelectable(next)))
    }
    refresh()
    window.addEventListener(OUTLETS_UPDATED_EVENT, refresh)
    window.addEventListener("storage", refresh)
    return () => {
      window.removeEventListener(OUTLETS_UPDATED_EVENT, refresh)
      window.removeEventListener("storage", refresh)
    }
  }, [])

  const empty =
    records.length === 0
      ? {
          id: "none",
          name: tx("No outlet yet", "Belum ada outlet"),
          description: isSlave
            ? tx("Syncing from master…", "Menyinkron dari master…")
            : tx("Create an outlet", "Buat outlet"),
          logo: Building2Icon,
        }
      : null

  const activeOutlet =
    empty ??
    selectable.find((outlet) => outlet.id === activeOutletId) ??
    selectable[0] ??
    empty!

  function selectOutlet(outlet: Outlet) {
    if (outlet.id === "none") {
      openCreate()
      return
    }
    setActiveOutletIdState(outlet.id)
    setActiveOutletId(outlet.id)
  }

  const outletActions = useLatestHandlers({ selectOutlet })
  React.useEffect(() => {
    if (!allowOutletManage) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) {
        return
      }
      const index = Number(event.key) - 1
      if (index < 0 || index >= selectable.length) {
        return
      }
      event.preventDefault()
      const target = selectable[index]
      if (target) outletActions.selectOutlet(target)
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [selectable, allowOutletManage, outletActions])

  function openCreate() {
    if (isSlave || !allowOutletManage) {
      toast.message(
        isSlave
          ? tx(
              "Outlets are managed on the master PC only.",
              "Outlet hanya dikelola di PC master.",
            )
          : tx(
              "Cashiers cannot manage outlets.",
              "Kasir tidak dapat mengubah outlet.",
            ),
      )
      return
    }
    if (!canCreateAnotherOutlet()) {
      toast.message(
        tx(
          "Contact your system administrator for a multi-outlet license.",
          "Hubungi administrator sistem untuk lisensi multi-outlet.",
        ),
      )
      return
    }
    setEditing(null)
    setDialogOpen(true)
  }

  function openEditActive() {
    if (isSlave || !allowOutletManage) {
      toast.message(
        isSlave
          ? tx(
              "Outlets are managed on the master PC only.",
              "Outlet hanya dikelola di PC master.",
            )
          : tx(
              "Cashiers cannot edit outlets.",
              "Kasir tidak dapat mengubah outlet.",
            ),
      )
      return
    }
    const current =
      records.find((row) => row.id === activeOutletId) ?? records[0]
    if (!current) {
      openCreate()
      return
    }
    setEditing(current)
    setDialogOpen(true)
  }

  async function onSubmit(values: OutletFormValues) {
    try {
      if (editing) {
        const next = updateOutlet(editing.id, values)
        recordAudit({
          action: "update",
          module: "Settings",
          entity: `Outlet ${next.name}`,
          details: `Updated outlet “${next.name}”.`,
        })
        toast.success(tx("Outlet updated", "Outlet diperbarui"))
      } else {
        const created = createOutlet(values)
        recordAudit({
          action: "create",
          module: "Settings",
          entity: `Outlet ${created.name}`,
          details: `Created outlet “${created.name}”.`,
        })
        toast.success(tx(`Outlet “${created.name}” added`, `Outlet “${created.name}” ditambahkan`))
      }
      setRecords(loadOutlets())
      setActiveOutletIdState(readActiveOutletId(buildSelectable(loadOutlets())))
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Could not save outlet", "Gagal menyimpan outlet"),
      )
      throw error
    }
  }

  const brandButton = (
    <SidebarMenuButton
      size="lg"
      className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
    >
      <AppLogo className="size-8 shrink-0 rounded-md" decorative />
      <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
        <span className="truncate font-semibold text-white">
          {activeOutlet.name}
        </span>
        <span className="truncate text-xs text-white/70">
          {activeOutlet.description}
        </span>
      </div>
      {allowOutletManage ? (
        <ChevronsUpDownIcon className="ml-auto size-4 text-white/80 group-data-[collapsible=icon]:hidden" />
      ) : null}
    </SidebarMenuButton>
  )

  return (
    <>
      <SidebarMenu>
        <SidebarMenuItem>
          {allowOutletManage ? (
            <DropdownMenu modal={false}>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>{brandButton}</DropdownMenuTrigger>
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
                <DropdownMenuLabel>{tx("Outlets", "Outlet")}</DropdownMenuLabel>
                {selectable.length === 0 ? (
                  <DropdownMenuItem className="gap-2 p-2" onClick={openCreate}>
                    <div className="flex size-6 items-center justify-center rounded-md border">
                      <PlusIcon className="size-4" />
                    </div>
                    {tx("Create outlet", "Buat outlet")}
                  </DropdownMenuItem>
                ) : (
                  selectable.map((outlet, index) => {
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
                  })
                )}
                <DropdownMenuSeparator />
                {records.length > 0 ? (
                  <DropdownMenuItem className="gap-2 p-2" onClick={openEditActive}>
                    <div className="flex size-6 items-center justify-center rounded-md border bg-transparent">
                      <PencilIcon className="size-4" />
                    </div>
                    <span className="font-medium text-muted-foreground">
                      {tx("Edit outlet", "Ubah outlet")}
                    </span>
                  </DropdownMenuItem>
                ) : null}
                {canAddOutlet ? (
                  <DropdownMenuItem className="gap-2 p-2" onClick={openCreate}>
                    <div className="flex size-6 items-center justify-center rounded-md border bg-transparent">
                      <PlusIcon className="size-4" />
                    </div>
                    <span className="font-medium text-muted-foreground">
                      {tx("Add outlet", "Tambah outlet")}
                    </span>
                  </DropdownMenuItem>
                ) : records.length >= 1 ? (
                  <DropdownMenuItem
                    className="gap-2 p-2"
                    disabled
                    title={tx(
                      "Contact system administrator for multi-outlet license",
                      "Hubungi administrator sistem untuk lisensi multi-outlet",
                    )}
                  >
                    <div className="flex size-6 items-center justify-center rounded-md border bg-transparent opacity-50">
                      <PlusIcon className="size-4" />
                    </div>
                    <span className="text-muted-foreground text-xs">
                      {tx("Multi-outlet license required", "Perlu lisensi multi-outlet")}
                    </span>
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>{brandButton}</TooltipTrigger>
              <TooltipContent
                side="right"
                align="center"
                sideOffset={4}
                hidden={state !== "collapsed" || isMobile}
              >
                {activeOutlet.name}
              </TooltipContent>
            </Tooltip>
          )}
        </SidebarMenuItem>
      </SidebarMenu>

      <OutletFormDialog
        open={dialogOpen && allowOutletManage}
        onOpenChange={setDialogOpen}
        mode={editing ? "edit" : "create"}
        initial={editing}
        onSubmit={onSubmit}
      />
    </>
  )
}
