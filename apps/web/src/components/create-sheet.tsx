"use client"

import type { ReactNode } from "react"
import { cn } from "@/lib/utils"
import { Button } from "@starter/ui/button"
import {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
  type ResponsiveDialogSize,
} from "@/components/responsive-dialog"

/**
 * Generic add/edit form container. Kept under its original name so callers are
 * unchanged; it now renders a responsive modal dialog (full-screen on small
 * screens, adaptive width on desktop) instead of a side sheet.
 */
export function CreateSheet({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  contentClassName,
  size = "lg",
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  /** Extra classes for the dialog content (e.g. width override). */
  contentClassName?: string
  /** Dialog width preset on sm+ screens. */
  size?: ResponsiveDialogSize
}) {
  return (
    <ResponsiveDialog open={open} onOpenChange={onOpenChange}>
      <ResponsiveDialogContent size={size} className={contentClassName}>
        <ResponsiveDialogHeader>
          <ResponsiveDialogTitle className="min-w-0 break-words">
            {title}
          </ResponsiveDialogTitle>
          <ResponsiveDialogDescription
            className={cn("min-w-0 break-words", description ? "" : "sr-only")}
          >
            {description ?? title}
          </ResponsiveDialogDescription>
        </ResponsiveDialogHeader>
        <ResponsiveDialogBody className="flex flex-col gap-4 [&>*]:min-w-0">
          {children}
        </ResponsiveDialogBody>
        {footer ? <ResponsiveDialogFooter>{footer}</ResponsiveDialogFooter> : null}
      </ResponsiveDialogContent>
    </ResponsiveDialog>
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
