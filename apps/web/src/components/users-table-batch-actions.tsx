"use client"

import type { RowData } from "@tanstack/react-table"
import {
  MailIcon,
  Trash2Icon,
  UserCheckIcon,
  UserPlusIcon,
} from "lucide-react"
import { toast } from "sonner"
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
}: UsersTableBatchActionsProps<TData>) {
  const { selectedRows, clearSelection } = context
  const selectedUsers = selectedRows.map((row) => row.original)
  const count = selectedUsers.length

  function withSelection(action: () => void) {
    action()
    clearSelection()
  }

  return (
    <>
      <BatchIconButton
        label="Email selected users"
        onClick={() =>
          withSelection(() =>
            toast.message(
              `Email draft opened for ${count} user${count > 1 ? "s" : ""}`,
            ),
          )
        }
      >
        <MailIcon className="size-4" />
      </BatchIconButton>
      <BatchIconButton
        label="Invite selected users"
        onClick={() =>
          withSelection(() =>
            toast.message(
              `Invites queued for ${count} user${count > 1 ? "s" : ""}`,
            ),
          )
        }
      >
        <UserPlusIcon className="size-4" />
      </BatchIconButton>
      <BatchIconButton
        label="Activate selected users"
        onClick={() =>
          withSelection(() =>
            toast.success(
              `Activated ${count} user${count > 1 ? "s" : ""} (demo)`,
            ),
          )
        }
      >
        <UserCheckIcon className="size-4" />
      </BatchIconButton>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            size="icon-sm"
            className="size-8 rounded-full bg-destructive text-white hover:bg-destructive/90"
            onClick={() => {
              onDelete(selectedUsers.map((user) => user.id))
              clearSelection()
            }}
            aria-label="Delete selected users"
          >
            <Trash2Icon className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent>Delete selected users</TooltipContent>
      </Tooltip>
    </>
  )
}
