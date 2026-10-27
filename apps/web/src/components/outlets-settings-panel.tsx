"use client"

import * as React from "react"
import { toast } from "sonner"
import {
  Building2Icon,
  MapPinIcon,
  PencilIcon,
  PlusIcon,
  WarehouseIcon,
} from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import {
  OutletFormDialog,
  type OutletFormValues,
} from "@/components/outlet-form-dialog"
import {
  useCanAddOutlet,
  useLicenseAccess,
} from "@/components/licensing/license-access-context"
import { useTx } from "@/lib/i18n"
import {
  canCreateAnotherOutlet,
  createOutlet,
  ensurePrimaryOutlet,
  loadOutlets,
  OUTLETS_UPDATED_EVENT,
  updateOutlet,
  type OutletRecord,
} from "@/lib/outlets-store"
import { recordAudit } from "@/lib/audit-store"

const KIND_ICON = {
  store: Building2Icon,
  warehouse: WarehouseIcon,
  map: MapPinIcon,
} as const

export function OutletsSettingsPanel() {
  const tx = useTx()
  const canAddOutlet = useCanAddOutlet()
  const entitlements = useLicenseAccess()
  const [outlets, setOutlets] = React.useState(() => loadOutlets())
  const [dialogOpen, setDialogOpen] = React.useState(false)
  const [editing, setEditing] = React.useState<OutletRecord | null>(null)

  React.useEffect(() => {
    ensurePrimaryOutlet()
    setOutlets(loadOutlets())
    const sync = () => setOutlets(loadOutlets())
    window.addEventListener(OUTLETS_UPDATED_EVENT, sync)
    window.addEventListener("storage", sync)
    return () => {
      window.removeEventListener(OUTLETS_UPDATED_EVENT, sync)
      window.removeEventListener("storage", sync)
    }
  }, [])

  const limitLabel = canAddOutlet
    ? tx("Multi-outlet license", "Lisensi multi-outlet")
    : tx(
        "Single outlet (trial or single-outlet license)",
        "Outlet tunggal (uji coba atau lisensi single-outlet)",
      )

  function openCreate() {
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

  function openEdit(outlet: OutletRecord) {
    setEditing(outlet)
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
        toast.success(tx("Outlet created", "Outlet dibuat"))
      }
      setOutlets(loadOutlets())
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : tx("Could not save outlet", "Gagal menyimpan outlet"),
      )
      throw error
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          <p className="text-muted-foreground text-sm">
            {tx(
              "Manage store and warehouse locations. The active outlet appears in the sidebar switcher.",
              "Kelola lokasi toko dan gudang. Outlet aktif tampil di pemilih sidebar.",
            )}
          </p>
          <div className="flex flex-wrap gap-2 pt-1">
            <Badge variant="secondary">{limitLabel}</Badge>
            <Badge variant="outline">
              {outlets.length}
              {Number.isFinite(entitlements.maxOutlets)
                ? ` / ${entitlements.maxOutlets}`
                : "+"}{" "}
              {tx("outlets", "outlet")}
            </Badge>
          </div>
        </div>
        <Button
          type="button"
          size="sm"
          onClick={openCreate}
          disabled={!canCreateAnotherOutlet()}
        >
          <PlusIcon data-icon="inline-start" />
          {tx("Add outlet", "Tambah outlet")}
        </Button>
      </div>

      {!canAddOutlet && outlets.length >= 1 ? (
        <p className="text-muted-foreground text-xs">
          {tx(
            "You can update this outlet anytime. Adding more outlets requires a multi-outlet license — contact your system administrator.",
            "Anda dapat mengubah outlet ini kapan saja. Menambah outlet membutuhkan lisensi multi-outlet — hubungi administrator sistem.",
          )}
        </p>
      ) : null}

      {outlets.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>{tx("No outlets yet", "Belum ada outlet")}</CardTitle>
            <CardDescription>
              {tx(
                "Create your first store location to start selling and tracking stock.",
                "Buat lokasi toko pertama untuk mulai menjual dan melacak stok.",
              )}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button type="button" onClick={openCreate}>
              <PlusIcon data-icon="inline-start" />
              {tx("Create outlet", "Buat outlet")}
            </Button>
          </CardContent>
        </Card>
      ) : (
        <ul className="grid gap-3">
          {outlets.map((outlet) => {
            const Icon = KIND_ICON[outlet.kind]
            return (
              <li key={outlet.id}>
                <Card size="sm">
                  <CardContent className="flex items-center gap-3 py-3">
                    <div className="bg-muted flex size-10 shrink-0 items-center justify-center rounded-lg">
                      <Icon className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{outlet.name}</p>
                      <p className="text-muted-foreground truncate text-xs">
                        {outlet.description || outlet.kind}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openEdit(outlet)}
                    >
                      <PencilIcon data-icon="inline-start" />
                      {tx("Edit", "Ubah")}
                    </Button>
                  </CardContent>
                </Card>
              </li>
            )
          })}
        </ul>
      )}

      <OutletFormDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        mode={editing ? "edit" : "create"}
        initial={editing}
        onSubmit={onSubmit}
      />
    </div>
  )
}
