import { CheckCircle2Icon, FileTextIcon, ScanSearchIcon, XCircleIcon } from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { useTx } from "@/lib/i18n"
import type { StockTakingStatus } from "@/lib/stock-taking-store"
import { stockTakingStatusLabel } from "@/components/stock-opname/labels"

export function StockTakingStatusBadge({ status }: { status: StockTakingStatus }) {
  const tx = useTx()
  const label = stockTakingStatusLabel(status, tx)
  if (status === "completed") return <Badge variant="outline" className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"><CheckCircle2Icon className="size-3.5" />{label}</Badge>
  if (status === "counting") return <Badge variant="outline" className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"><ScanSearchIcon className="size-3.5" />{label}</Badge>
  if (status === "cancelled") return <Badge variant="outline" className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"><XCircleIcon className="size-3.5" />{label}</Badge>
  return <Badge variant="secondary" className="gap-1 px-1.5"><FileTextIcon className="size-3.5" />{label}</Badge>
}
