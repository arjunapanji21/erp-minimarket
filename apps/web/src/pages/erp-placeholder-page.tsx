import { Link, useLocation } from "react-router-dom"
import { ConstructionIcon } from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { findErpItemByPath } from "@/lib/erp-modules"

export function ErpPlaceholderPage() {
  const { pathname } = useLocation()
  const match = findErpItemByPath(pathname)

  const title = match?.item.title ?? "Coming soon"
  const moduleLabel = match?.module.label ?? "ERP"
  const description =
    match?.item.description ??
    "This menu item is part of the ERP shell and will be implemented later."

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center md:p-10">
      <div className="bg-muted flex size-14 items-center justify-center rounded-full">
        <ConstructionIcon className="text-muted-foreground size-7" />
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Badge variant="secondary">{moduleLabel}</Badge>
        <Badge variant="outline">Coming soon</Badge>
      </div>
      <div className="max-w-md space-y-2">
        <h2 className="text-2xl font-semibold tracking-tight">{title}</h2>
        <p className="text-muted-foreground text-sm">{description}</p>
        <p className="text-muted-foreground text-xs">
          UI shell only — no business logic yet. Enable or disable modules under
          Settings → Modules.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        <Button asChild variant="outline">
          <Link to="/dashboard">Back to dashboard</Link>
        </Button>
        <Button asChild variant="ghost">
          <Link to="/settings?tab=modules">Manage modules</Link>
        </Button>
      </div>
    </div>
  )
}
