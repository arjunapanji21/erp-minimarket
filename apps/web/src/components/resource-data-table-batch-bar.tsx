"use client"

import * as React from "react"
import type { Row, RowData, Table } from "@tanstack/react-table"
import { Trash2Icon, XIcon } from "lucide-react"
import { toast } from "sonner"
import { cn } from "@/lib/utils"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Separator } from "@starter/ui/separator"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@starter/ui/tooltip"
import type { ResourceTableFeatures } from "@/components/resource-data-table"
import { ConfirmDialog } from "@/components/confirm-dialog"

type ResourceDataTableBatchBarProps<TData extends RowData> = {
  table: Table<ResourceTableFeatures, TData>
  entityName: string
  children: React.ReactNode
  className?: string
}

export function ResourceDataTableBatchBar<TData extends RowData>({
  table,
  entityName,
  children,
  className,
}: ResourceDataTableBatchBarProps<TData>) {
  const selectedCount = table.getFilteredSelectedRowModel().rows.length
  const [announcement, setAnnouncement] = React.useState("")

  React.useEffect(() => {
    if (selectedCount <= 0) return
    const message = `${selectedCount} ${entityName}${selectedCount > 1 ? "s" : ""} selected. Bulk actions are available.`
    queueMicrotask(() => setAnnouncement(message))
    const timer = window.setTimeout(() => setAnnouncement(""), 3000)
    return () => window.clearTimeout(timer)
  }, [selectedCount, entityName])

  if (selectedCount === 0) {
    return null
  }

  function clearSelection() {
    table.resetRowSelection()
  }

  return (
    <>
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>
      <div
        role="toolbar"
        aria-label={`Bulk actions for ${selectedCount} selected ${entityName}${selectedCount > 1 ? "s" : ""}`}
        className={cn(
          "pointer-events-none fixed bottom-20 left-1/2 z-50 -translate-x-1/2 sm:bottom-24",
          className,
        )}
      >
        <div
          className={cn(
            "pointer-events-auto flex items-center gap-1 rounded-full border bg-background p-1.5 pl-2 shadow-lg",
            "animate-in fade-in-0 slide-in-from-bottom-4 duration-200",
          )}
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="size-8 shrink-0 rounded-full text-muted-foreground"
            onClick={clearSelection}
            aria-label="Clear selection"
          >
            <XIcon className="size-4" />
          </Button>
          <Badge className="h-7 rounded-full border-transparent bg-foreground px-3 text-xs font-medium text-background hover:bg-foreground/90">
            {selectedCount} {entityName}
            {selectedCount > 1 ? "s" : ""} selected
          </Badge>
          <Separator orientation="vertical" className="mx-1 h-6!" />
          <div className="flex items-center gap-0.5 pr-0.5">{children}</div>
        </div>
      </div>
    </>
  )
}

export type ResourceDataTableBatchContext<TData extends RowData> = {
  table: Table<ResourceTableFeatures, TData>
  selectedRows: Row<ResourceTableFeatures, TData>[]
  clearSelection: () => void
}

type ResourceDataTableDefaultBatchActionsProps<
  TData extends RowData & { id: UniqueIdentifierLike },
> = {
  context: ResourceDataTableBatchContext<TData>
  entityName: string
  onBatchDelete?: (ids: string[]) => void
  getRowId?: (row: TData) => string
}

type UniqueIdentifierLike = string | number

export function ResourceDataTableDefaultBatchActions<
  TData extends RowData & { id: UniqueIdentifierLike },
>({
  context,
  entityName,
  onBatchDelete,
  getRowId = (row) => String(row.id),
}: ResourceDataTableDefaultBatchActionsProps<TData>) {
  const { selectedRows, clearSelection } = context
  const count = selectedRows.length
  const ids = selectedRows.map((row) => getRowId(row.original))

  const [confirmOpen, setConfirmOpen] = React.useState(false)

  function handleDelete() {
    if (onBatchDelete) {
      // E17: hapus massal selalu lewat konfirmasi.
      setConfirmOpen(true)
      return
    } else {
      toast.message(
        `Delete ${count} ${entityName}${count > 1 ? "s" : ""} (coming soon)`,
      )
    }
    clearSelection()
  }

  return (
    <>
    <ConfirmDialog
      open={confirmOpen}
      onOpenChange={setConfirmOpen}
      title={`Hapus ${count} data terpilih?`}
      description="Data yang dihapus hilang dari daftar dan tersinkron ke semua kasir. Tindakan ini tercatat di audit."
      onConfirm={() => {
        onBatchDelete?.(ids)
        clearSelection()
      }}
    />
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon-sm"
          className="size-8 rounded-full bg-destructive text-white hover:bg-destructive/90"
          onClick={handleDelete}
          aria-label={`Delete selected ${entityName}${count > 1 ? "s" : ""}`}
        >
          <Trash2Icon className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>
        Delete selected {entityName}
        {count > 1 ? "s" : ""}
      </TooltipContent>
    </Tooltip>
    </>
  )
}
