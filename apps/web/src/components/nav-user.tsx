import { useNavigate } from "react-router-dom"
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@starter/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@starter/ui/sidebar"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@starter/ui/tooltip"
import {
  hasPermission,
  isLicenseOwnerRole,
  resolveCurrentRole,
} from "@/lib/access-control"
import { appNavigate } from "@/lib/app-navigate"
import { clearSession } from "@/lib/auth"
import { useLanguage } from "@/lib/i18n"
import { recordAudit } from "@/lib/audit-store"
import {
  EllipsisVerticalIcon,
  BellIcon,
  KeyRoundIcon,
  LogOutIcon,
  UserIcon,
} from "lucide-react"
import { isBillingEnabled } from "@/lib/deployment-mode"

export function NavUser({
  user,
}: {
  user: {
    name: string
    email: string
    avatar: string
  }
}) {
  const { isMobile, state } = useSidebar()
  const { t } = useLanguage()
  const navigate = useNavigate()
  const billingEnabled = isBillingEnabled()
  const canManageLicense = isLicenseOwnerRole(resolveCurrentRole())
  const initials = user.name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase() || "U"

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {/* modal=false: jangan pasang dismiss-layer penuh layar yang menelan klik sidebar/POS */}
        <DropdownMenu modal={false}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <SidebarMenuButton
                  size="lg"
                  className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground group-data-[collapsible=icon]:justify-center"
                >
                  <Avatar className="size-8 rounded-full grayscale">
                    <AvatarImage src={user.avatar} alt={user.name} />
                    <AvatarFallback className="rounded-full">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                  <div className="grid flex-1 text-left text-sm leading-tight group-data-[collapsible=icon]:hidden">
                    <span className="truncate font-medium text-white">
                      {user.name}
                    </span>
                    <span className="truncate text-xs text-white/70">
                      {user.email}
                    </span>
                  </div>
                  <EllipsisVerticalIcon className="ml-auto size-4 text-white/80 group-data-[collapsible=icon]:hidden" />
                </SidebarMenuButton>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent
              side="right"
              align="center"
              sideOffset={4}
              hidden={state !== "collapsed" || isMobile}
            >
              {user.name}
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent
            className="z-[100] w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            side={isMobile ? "top" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                <Avatar className="size-8 rounded-full">
                  <AvatarImage src={user.avatar} alt={user.name} />
                  <AvatarFallback className="rounded-full">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-medium">{user.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {user.email}
                  </span>
                </div>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuItem
                onClick={() => appNavigate(navigate, "/settings?tab=profile")}
              >
                <UserIcon />
                {t("shell.profileAccount")}
              </DropdownMenuItem>
              {canManageLicense ? (
                <DropdownMenuItem
                  onClick={() =>
                    appNavigate(navigate, "/settings?tab=license")
                  }
                >
                  <KeyRoundIcon />
                  {billingEnabled
                    ? t("settings.tab.billing")
                    : t("settings.tab.license")}
                </DropdownMenuItem>
              ) : null}
              {hasPermission("dashboard:notifications") ? (
                <DropdownMenuItem
                  onClick={() => appNavigate(navigate, "/notifications")}
                >
                  <BellIcon />
                  {t("shell.notifications")}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={async () => {
                // Antrean kirim tidak dihapus saat keluar; pengguna hanya diperingatkan bahwa masih ada yang menunggu.
                try {
                  const { posOutboxPendingCount } = await import("@/lib/pos-master-sync")
                  const waiting = posOutboxPendingCount()
                  if (
                    waiting > 0 &&
                    !window.confirm(
                      `Ada ${waiting} transaksi yang belum terkirim ke master. Transaksi tetap aman di perangkat ini dan dikirim otomatis setelah master terhubung dan Anda login lagi. Tetap keluar?`,
                    )
                  ) {
                    return
                  }
                } catch {
                  /* peringatan hanya bantuan: jangan menghalangi keluar */
                }
                recordAudit({
                  action: "logout",
                  module: "Auth",
                  entity: `Session ${user.email}`,
                  details: "Signed out.",
                })
                clearSession()
                appNavigate(navigate, "/login", { replace: true })
              }}
            >
              <LogOutIcon />
              {t("shell.logout")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
}
