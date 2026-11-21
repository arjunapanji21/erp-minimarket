import {
  CheckCircle2Icon,
  CircleDotIcon,
  FileTextIcon,
  PackageCheckIcon,
  SendIcon,
  XCircleIcon,
} from "lucide-react"
import { Badge } from "@starter/ui/badge"
import { poStatusLabel, type PoStatus } from "@/lib/po-store"

export function PoStatusBadge({ status }: { status: PoStatus }) {
  if (status === "received") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-emerald-500/25 bg-emerald-500/10 px-1.5 text-emerald-700 dark:text-emerald-400"
      >
        <PackageCheckIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "sent") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-sky-500/25 bg-sky-500/10 px-1.5 text-sky-700 dark:text-sky-400"
      >
        <SendIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "partial") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-amber-500/25 bg-amber-500/10 px-1.5 text-amber-700 dark:text-amber-400"
      >
        <CircleDotIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "closed") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-violet-500/25 bg-violet-500/10 px-1.5 text-violet-700 dark:text-violet-400"
      >
        <CheckCircle2Icon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  if (status === "cancelled") {
    return (
      <Badge
        variant="outline"
        className="gap-1 border-destructive/30 bg-destructive/10 px-1.5 text-destructive"
      >
        <XCircleIcon className="size-3.5" />
        {poStatusLabel(status)}
      </Badge>
    )
  }
  return (
    <Badge variant="secondary" className="gap-1 px-1.5">
      <FileTextIcon className="size-3.5" />
      {poStatusLabel(status)}
    </Badge>
  )
}
