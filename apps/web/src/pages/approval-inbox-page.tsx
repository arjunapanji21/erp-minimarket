"use client"

import { Link } from "react-router-dom"
import { Settings2Icon } from "lucide-react"
import { ApprovalInboxPanel } from "@/components/approval-workflows-panel"
import { PosExceptionInboxCard } from "@/components/pos-exceptions-panel"
import { ShellMainContent } from "@/components/shell-main-content"
import { useTx } from "@/lib/i18n"
import { Button } from "@starter/ui/button"

export function ApprovalInboxPage() {
  const tx = useTx()
  return (
    <ShellMainContent className="flex flex-1 flex-col gap-6 py-4 md:gap-8 md:py-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">{tx("Approval", "Persetujuan")}</h2>
          <p className="text-sm text-muted-foreground">
            {tx(
              "Requests waiting for your decision, plus completed approvals. Workflow rules are configured in Settings.",
              "Permintaan menunggu keputusan Anda, plus persetujuan selesai. Aturan alur dikonfigurasi di Pengaturan.",
            )}
          </p>
        </div>
        <Button variant="outline" size="sm" asChild>
          <Link to="/settings?tab=approvals">
            <Settings2Icon />
            {tx("Configure Workflows", "Konfigurasi Alur")}
          </Link>
        </Button>
      </div>
      <PosExceptionInboxCard />
      <ApprovalInboxPanel />
    </ShellMainContent>
  )
}
