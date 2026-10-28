"use client"

import { XIcon } from "lucide-react"
import { Button } from "@starter/ui/button"

type DataTableToolbarResetProps = {
  onReset: () => void
}

export function DataTableToolbarReset({ onReset }: DataTableToolbarResetProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onReset}
      className="h-8 px-2 lg:px-3"
    >
      Atur ulang
      <XIcon className="ms-2 size-4" />
    </Button>
  )
}
