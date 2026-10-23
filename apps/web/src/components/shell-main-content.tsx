import { cn } from "@/lib/utils"

/** Centers main app content with a max width and horizontal gutters (shadcn dashboard pattern). */
export function ShellMainContent({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      className={cn(
        "mx-auto w-full max-w-[1400px] px-4 lg:px-6",
        className,
      )}
      {...props}
    />
  )
}
