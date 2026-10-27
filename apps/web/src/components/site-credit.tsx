import { cn } from "@/lib/utils"

const LUNA_KERAS_URL = "https://www.lunakeras.com"

type SiteCreditProps = {
  className?: string
  /** Use light text on blue/chrome backgrounds (login). */
  tone?: "default" | "chrome"
}

export function SiteCredit({ className, tone = "default" }: SiteCreditProps) {
  const year = new Date().getFullYear()
  const linkClass =
    tone === "chrome"
      ? "underline underline-offset-4 hover:opacity-80"
      : "underline underline-offset-4 hover:text-foreground"

  return (
    <p
      className={cn(
        "text-center text-xs",
        tone === "chrome"
          ? "text-primary-foreground/60"
          : "text-muted-foreground",
        className,
      )}
    >
      © {year} LUNAKERAS ERP - POS & Back Office. Developed by{" "}
      <a
        href={LUNA_KERAS_URL}
        target="_blank"
        rel="noopener noreferrer"
        className={linkClass}
      >
        www.lunakeras.com
      </a>
    </p>
  )
}
