"use client"

import type { RowData } from "@tanstack/react-table"
import { Trash2Icon, UserCheckIcon } from "lucide-react"
import type { ResourceDataTableBatchContext } from "@/components/resource-data-table-batch-bar"
import { Button } from "@starter/ui/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@starter/ui/tooltip"

type UsersTableBatchActionsProps<TData extends RowData & { id: string }> = {
  context: ResourceDataTableBatchContext<TData>
  onDelete: (ids: string[]) => void
  onActivate?: (ids: string[]) => void
}

function BatchIconButton({
  label,
  onClick,
  children,
}: {
  label: string
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-8 rounded-full text-muted-foreground"
          onClick={onClick}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

export function UsersTableBatchActions<TData extends RowData & { id: string }>({
  context,
  onDelete,
  onActivate,
}: UsersTableBatchActionsProps<TData>) {
  const { selectedRows, clearSelection } = context
  const selectedUsers = selectedRows.map((row) => row.original)
  const count = selectedUsers.length
  const ids = selectedUsers.map((user) => user.id)

  return (
    <>
      {onActivate ? (
        <BatchIconButton
          label="Activate selected users"
          onClick={() => {
            onActivate(ids)
            clearSelection()
          }}
        >
          <UserCheckIcon className="size-4" />
        </BatchIconButton>
      ) : null}
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-sm"
            className="size-8 rounded-full bg-destructive text-white hover:bg-destructive/90"
            onClick={() => {
              onDelete(ids)
              clearSelection()
            }}
            aria-label="Delete selected users"
          >
            <Trash2Icon className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>
          Delete {count} selected user{count > 1 ? "s" : ""}
        </TooltipContent>
      </Tooltip>
    </>
  )
}
