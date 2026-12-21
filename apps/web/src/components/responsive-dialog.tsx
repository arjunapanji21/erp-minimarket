"use client"

import type { ComponentProps } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@starter/ui/dialog"
import { cn } from "@/lib/utils"

/**
 * Shared responsive modal used in place of side sheets for detail / form panels.
 * - Small screens: full-screen (100vw x 100dvh), no rounded corners.
 * - sm and up: centered, width adapts to the screen up to the chosen size,
 *   height capped at 90vh with a scrollable body.
 */
export type ResponsiveDialogSize = "sm" | "md" | "lg" | "xl"

// Static strings so Tailwind can detect every class.
const SIZE_CLASS: Record<ResponsiveDialogSize, string> = {
  sm: "sm:w-[min(96vw,28rem)]",
  md: "sm:w-[min(96vw,42rem)]",
  lg: "sm:w-[min(96vw,56rem)]",
  xl: "sm:w-[min(96vw,72rem)]",
}

const ResponsiveDialog = Dialog
const ResponsiveDialogTitle = DialogTitle
const ResponsiveDialogDescription = DialogDescription

function ResponsiveDialogContent({
  size = "md",
  className,
  children,
  ...props
}: ComponentProps<typeof DialogContent> & { size?: ResponsiveDialogSize }) {
  return (
    <DialogContent
      className={cn(
        // Full screen on small screens.
        "top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none bg-background p-0 text-foreground",
        // Centered, adaptive width on sm and up.
        "sm:top-1/2 sm:left-1/2 sm:h-auto sm:max-h-[90vh] sm:max-w-none sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-xl",
        SIZE_CLASS[size],
        className,
      )}
      {...props}
    >
      {children}
    </DialogContent>
  )
}

function ResponsiveDialogHeader({
  className,
  ...props
}: ComponentProps<typeof DialogHeader>) {
  return (
    <DialogHeader
      className={cn("shrink-0 min-w-0 gap-1 border-b p-4 pr-12", className)}
      {...props}
    />
  )
}

function ResponsiveDialogBody({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-4",
        className,
      )}
      {...props}
    />
  )
}

function ResponsiveDialogFooter({
  className,
  ...props
}: ComponentProps<typeof DialogFooter>) {
  return (
    <DialogFooter
      className={cn("mx-0 mb-0 shrink-0 rounded-none border-t p-4", className)}
      {...props}
    />
  )
}

export {
  ResponsiveDialog,
  ResponsiveDialogBody,
  ResponsiveDialogContent,
  ResponsiveDialogDescription,
  ResponsiveDialogFooter,
  ResponsiveDialogHeader,
  ResponsiveDialogTitle,
}
