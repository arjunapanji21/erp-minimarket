"use client"

import type { ReactNode } from "react"
import { Button } from "@starter/ui/button"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@starter/ui/sheet"
import { cn } from "@/lib/utils"

export function CreateSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  contentClassName,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  /** Override sheet width (e.g. wider counting panel on tablet). */
  contentClassName?: string
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className={cn(
          "bg-background text-foreground w-full max-w-full gap-0 overflow-hidden border-l p-0",
          contentClassName ?? "sm:max-w-md",
        )}
      >
        <SheetHeader className="shrink-0 min-w-0 border-b p-4 pr-12">
          <SheetTitle className="min-w-0 break-words">{title}</SheetTitle>
          {description ? (
            <SheetDescription className="min-w-0 break-words">
              {description}
            </SheetDescription>
          ) : null}
        </SheetHeader>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 overflow-x-hidden overflow-y-auto overscroll-contain p-4 [&>*]:min-w-0">
          {children}
        </div>
        {footer ? (
          <SheetFooter className="shrink-0 border-t">{footer}</SheetFooter>
        ) : null}
      </SheetContent>
    </Sheet>
  )
}

export function CreateSheetSubmit({
  children,
  ...props
}: React.ComponentProps<typeof Button>) {
  return (
    <Button type="submit" className="w-full" {...props}>
      {children}
    </Button>
  )
}
