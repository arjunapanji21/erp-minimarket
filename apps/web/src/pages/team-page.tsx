"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import {
  CreditCardIcon,
  EllipsisVerticalIcon,
  PlusIcon,
  ShieldIcon,
  UserCheckIcon,
  UsersIcon,
} from "lucide-react"
import { toast } from "sonner"
import { UserFormDialog } from "@/components/user-form-dialog"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import { DATE_FILTERS } from "@/lib/list-date-filters"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { cn } from "@/lib/utils"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@starter/ui/tabs"
import { Checkbox } from "@starter/ui/checkbox"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Textarea } from "@starter/ui/textarea"
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@starter/ui/dialog"
import {
  loadRoles, persistRoles, permissionLabel, PERMISSION_GROUPS, slugifyRoleName, type RoleDefinition,
} from "@/lib/roles-store"
import {
  computeFacetCounts,
  DataTableFacetedFilter,
} from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import { UsersTableBatchActions } from "@/components/users-table-batch-actions"
import { recordAudit } from "@/lib/audit-store"
import {
  createAuthAccount,
  deleteAuthAccountByEmail,
  updateAuthAccountProfile,
  upsertAuthAccount,
} from "@/lib/auth-accounts"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"
import { RowDetailButton } from "@/components/row-detail-button"

const TEAM_KEY = "starter.team"

/** Role id slug — built-in (superadmin|admin|manager|cashier) or a custom role from starter.roles. */
type MemberRole = string
/** Offline/LAN: tidak ada status undangan — user langsung aktif atau ditangguhkan. */
type MemberStatus = "active" | "suspended" | "inactive"

type TeamMember = {
  id: string
  username: string
  name: string
  email: string
  phone: string
  role: MemberRole
  status: MemberStatus
  joinedAt: string
}

type StoredMember = Partial<TeamMember> & {
  id: string
  name?: string
  email?: string
  role?: string
  status?: string
}

const STATUS_STYLES: Record<MemberStatus, string> = {
  active:
    "bg-teal-100/30 text-teal-900 dark:text-teal-200 border-teal-200",
  inactive: "bg-neutral-300/40 border-neutral-300 text-muted-foreground",
  suspended:
    "bg-destructive/10 text-destructive dark:text-destructive border-destructive/20",
}

const ROLE_ICONS: Record<string, typeof ShieldIcon> = {
  superadmin: ShieldIcon,
  admin: UserCheckIcon,
  manager: UsersIcon,
  cashier: CreditCardIcon,
}

const STATUS_OPTIONS: { label: string; value: MemberStatus }[] = [
  { label: "Aktif", value: "active" },
  { label: "Nonaktif", value: "inactive" },
  { label: "Ditangguhkan", value: "suspended" },
]

const SEED_MEMBERS: TeamMember[] = []

const LEGACY_ROLE_MAP: Record<string, MemberRole> = {
  owner: "superadmin",
  admin: "admin",
  member: "manager",
  viewer: "cashier",
}

function slugUsername(name: string, email: string) {
  const fromEmail = email.split("@")[0]?.replace(/[^a-z0-9]/gi, "")
  if (fromEmail) return fromEmail.toLowerCase()
  return name.replace(/\s+/g, "").toLowerCase()
}

function normalizeStatus(status?: string): MemberStatus {
  if (status === "paused" || status === "suspended") return "suspended"
  if (status === "inactive") return "inactive"
  // Legacy "invited" → active (offline LAN: user langsung bisa login)
  return "active"
}

function normalizeRole(role?: string): MemberRole {
  if (!role) return "cashier"
  if (role in LEGACY_ROLE_MAP) return LEGACY_ROLE_MAP[role]!
  // Preserve any slug — custom roles from starter.roles map 1:1, built-ins unchanged.
  return role
}

function normalizeMember(raw: StoredMember): TeamMember {
  const email = raw.email?.trim().toLowerCase() ?? ""
  const name = raw.name?.trim() ?? "Unknown user"
  return {
    id: raw.id,
    username:
      raw.username?.trim().toLowerCase() ||
      slugUsername(name, email || "user@starter.local"),
    name,
    email: email || `${raw.id}@starter.local`,
    phone: raw.phone?.trim() || "—",
    role: normalizeRole(raw.role),
    status: normalizeStatus(raw.status),
    joinedAt: raw.joinedAt ?? businessDate(new Date()),
  }
}

function loadMembers(): TeamMember[] {
  try {
    const raw = localStorage.getItem(TEAM_KEY)
    if (!raw) return SEED_MEMBERS
    const parsed = JSON.parse(raw) as StoredMember[]
    if (!Array.isArray(parsed) || parsed.length === 0) return SEED_MEMBERS
    const members = parsed.map(normalizeMember)
    // Persist migrasi invited → active bila masih ada status lama di storage.
    const needsRewrite = parsed.some(
      (row) => (row as { status?: string }).status === "invited",
    )
    if (needsRewrite) persistMembers(members)
    return members
  } catch {
    return SEED_MEMBERS
  }
}

function persistMembers(members: TeamMember[]) {
  localStorage.setItem(TEAM_KEY, JSON.stringify(members))
  syncStorageKeyToNest(TEAM_KEY, members)
}

function roleIcon(role: string) {
  return ROLE_ICONS[role] ?? ShieldIcon
}

function statusLabel(status: MemberStatus) {
  return status.charAt(0).toUpperCase() + status.slice(1)
}

function splitName(fullName: string) {
  const parts = fullName.trim().split(/\s+/)
  if (parts.length === 0) return { firstName: "", lastName: "" }
  if (parts.length === 1) return { firstName: parts[0] ?? "", lastName: "" }
  return {
    firstName: parts[0] ?? "",
    lastName: parts.slice(1).join(" "),
  }
}

const columnHelper = createResourceColumnHelper<TeamMember>()

export function TeamPage({ embedded = false }: { embedded?: boolean } = {}) {
  const [members, setMembers] = useState<TeamMember[]>([])
  const [query, setQuery] = useState("")
  const [roleFilters, setRoleFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [dialogOpen, setDialogOpen] = useState(false)
  const [dialogMode, setDialogMode] = useState<"create" | "edit">("create")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [username, setUsername] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [role, setRole] = useState<MemberRole>("manager")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [roles, setRoles] = useState<RoleDefinition[]>([])
  const [activeTab, setActiveTab] = useState("users")
  const [roleQuery, setRoleQuery] = useState("")
  const [roleDialogOpen, setRoleDialogOpen] = useState(false)
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null)
  const [roleName, setRoleName] = useState("")
  const [roleDescription, setRoleDescription] = useState("")
  const [rolePermissions, setRolePermissions] = useState<string[]>([])

  useEffect(() => {
    setMembers(loadMembers())
    setRoles(loadRoles())
  }, [])

  const roleNameById = useMemo(() => new Map(roles.map((r) => [r.id, r.name])), [roles])
  const userCountByRole = useMemo(() => {
    const map = new Map<string, number>()
    for (const m of members) map.set(m.role, (map.get(m.role) ?? 0) + 1)
    return map
  }, [members])

  function updateRoles(next: RoleDefinition[]) {
    setRoles(next)
    persistRoles(next)
  }

  function openCreateRole() {
    setEditingRoleId(null)
    setRoleName("")
    setRoleDescription("")
    setRolePermissions([])
    setRoleDialogOpen(true)
  }

  function openEditRole(roleDef: RoleDefinition) {
    setEditingRoleId(roleDef.id)
    setRoleName(roleDef.name)
    setRoleDescription(roleDef.description)
    setRolePermissions([...roleDef.permissions])
    setRoleDialogOpen(true)
  }

  function onSaveRole(event: FormEvent) {
    event.preventDefault()
    const name = roleName.trim()
    if (!name) { toast.error("Nama peran wajib diisi"); return }
    const duplicate = roles.some((r) => r.name.toLowerCase() === name.toLowerCase() && r.id !== editingRoleId)
    if (duplicate) { toast.error("Peran dengan nama ini sudah ada"); return }
    if (editingRoleId) {
      updateRoles(roles.map((r) => (r.id === editingRoleId ? { ...r, name, description: roleDescription.trim(), permissions: rolePermissions } : r)))
      toast.success("Peran diperbarui")
    } else {
      let id = slugifyRoleName(name)
      if (roles.some((r) => r.id === id)) id = `${id}-${crypto.randomUUID().slice(0, 4)}`
      updateRoles([...roles, { id, name, description: roleDescription.trim(), isSystem: false, permissions: rolePermissions }])
      toast.success("Peran ditambahkan")
    }
    setRoleDialogOpen(false)
  }

  function onDeleteRole(roleDef: RoleDefinition) {
    if (roleDef.isSystem) { toast.error("Peran sistem tidak bisa dihapus"); return }
    const count = userCountByRole.get(roleDef.id) ?? 0
    if (count > 0) { toast.error(`Peran tidak bisa dihapus: ${count} pengguna memakainya`); return }
    updateRoles(roles.filter((r) => r.id !== roleDef.id))
    toast.success("Peran dihapus")
  }

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return members
    return members.filter(
      (member) =>
        member.username.toLowerCase().includes(q) ||
        member.name.toLowerCase().includes(q) ||
        member.email.toLowerCase().includes(q) ||
        member.phone.toLowerCase().includes(q),
    )
  }, [members, query])

  const statusFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (member) =>
          roleFilters.length === 0 || roleFilters.includes(member.role),
      ),
    [queryFiltered, roleFilters],
  )

  const roleFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (member) =>
          statusFilters.length === 0 || statusFilters.includes(member.status),
      ),
    [queryFiltered, statusFilters],
  )

  const statusFacets = useMemo(
    () => computeFacetCounts(statusFacetSource, (member) => member.status),
    [statusFacetSource],
  )

  const roleFacets = useMemo(
    () => computeFacetCounts(roleFacetSource, (member) => member.role),
    [roleFacetSource],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter(
        (member) =>
          (roleFilters.length === 0 || roleFilters.includes(member.role)) &&
          (statusFilters.length === 0 ||
            statusFilters.includes(member.status)),
      ),
    [queryFiltered, roleFilters, statusFilters],
  )

  const isFiltered =
    query.trim().length > 0 ||
    roleFilters.length > 0 ||
    statusFilters.length > 0

  function updateMembers(next: TeamMember[]) {
    setMembers(next)
    persistMembers(next)
  }

  function resetForm() {
    setFirstName("")
    setLastName("")
    setUsername("")
    setEmail("")
    setPhone("")
    setRole("manager")
    setPassword("")
    setConfirmPassword("")
    setEditingId(null)
  }

  function openCreateDialog() {
    setDialogMode("create")
    resetForm()
    setDialogOpen(true)
  }

  function openEditDialog(member: TeamMember) {
    const { firstName: first, lastName: last } = splitName(member.name)
    setDialogMode("edit")
    setEditingId(member.id)
    setFirstName(first)
    setLastName(last)
    setUsername(member.username)
    setEmail(member.email)
    setPhone(member.phone === "—" ? "" : member.phone)
    setRole(member.role)
    setPassword("")
    setConfirmPassword("")
    setDialogOpen(true)
  }

  function onDialogOpenChange(open: boolean) {
    setDialogOpen(open)
    if (!open) setEditingId(null)
  }

  function resetFilters() {
    setQuery("")
    setRoleFilters([])
    setStatusFilters([])
  }

  async function onSaveUser(event: FormEvent) {
    event.preventDefault()
    const displayName = [firstName.trim(), lastName.trim()]
      .filter(Boolean)
      .join(" ")

    if (!username.trim()) {
      toast.error("Username wajib diisi")
      return
    }
    if (!displayName) {
      toast.error("Nama wajib diisi")
      return
    }
    if (!email.trim()) {
      toast.error("Email wajib diisi")
      return
    }

    if (dialogMode === "create") {
      if (!password.trim()) {
        toast.error("Kata sandi wajib diisi")
        return
      }
      if (password.length < 8) {
        toast.error("Kata sandi minimal 8 karakter")
        return
      }
      if (password !== confirmPassword) {
        toast.error("Kata sandi tidak cocok")
        return
      }

      const memberEmail = email.trim().toLowerCase()
      if (members.some((m) => m.email === memberEmail)) {
        toast.error("Email sudah terdaftar")
        return
      }

      try {
        await createAuthAccount({
          email: memberEmail,
          username: username.trim().toLowerCase(),
          name: displayName,
          password,
          role,
        })
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Gagal membuat akun login",
        )
        return
      }

      const member: TeamMember = {
        id: crypto.randomUUID(),
        username: username.trim().toLowerCase(),
        name: displayName,
        email: memberEmail,
        phone: phone.trim() || "—",
        role,
        status: "active",
        joinedAt: businessDate(new Date()),
      }

      updateMembers([member, ...members])
      toast.success("Pengguna ditambahkan — bisa masuk dengan username atau email & kata sandi")
      recordAudit({
        action: "create",
        module: "Settings",
        entity: `User ${member.username}`,
        details: `Added user “${member.name}” (${member.role}).`,
      })
    } else if (editingId) {
      const previous = members.find((m) => m.id === editingId)
      if (!previous) return

      if (password || confirmPassword) {
        if (password.length < 8) {
          toast.error("Kata sandi minimal 8 karakter")
          return
        }
        if (password !== confirmPassword) {
          toast.error("Kata sandi tidak cocok")
          return
        }
      }

      const nextEmail = email.trim().toLowerCase()
      if (
        members.some((m) => m.id !== editingId && m.email === nextEmail)
      ) {
        toast.error("Email sudah terdaftar")
        return
      }

      try {
        if (password) {
          if (previous.email !== nextEmail) {
            deleteAuthAccountByEmail(previous.email)
          }
          await upsertAuthAccount({
            email: nextEmail,
            username: username.trim().toLowerCase(),
            name: displayName,
            password,
            role,
          })
        } else {
          const profile = updateAuthAccountProfile({
            email: nextEmail,
            previousEmail: previous.email,
            username: username.trim().toLowerCase(),
            name: displayName,
            role,
          })
          if (!profile) {
            toast.message(
              "Belum punya login — atur kata sandi agar pengguna ini bisa masuk.",
            )
          }
        }
      } catch (error) {
        toast.error(
          error instanceof Error ? error.message : "Gagal memperbarui akun login",
        )
        return
      }

      updateMembers(
        members.map((member) =>
          member.id === editingId
            ? {
                ...member,
                username: username.trim().toLowerCase(),
                name: displayName,
                email: nextEmail,
                phone: phone.trim() || "—",
                role,
                status: "active",
              }
            : member,
        ),
      )
      toast.success(
        password
          ? "Pengguna diperbarui — bisa masuk dengan kata sandi baru"
          : "Pengguna diperbarui",
      )
      recordAudit({
        action: "update",
        module: "Settings",
        entity: `User ${username.trim().toLowerCase()}`,
        details: `Updated user “${displayName}”.`,
      })
    }

    setDialogOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    const removed = members.find((member) => member.id === id)
    updateMembers(members.filter((member) => member.id !== id))
    if (removed) {
      deleteAuthAccountByEmail(removed.email)
      recordAudit({
        action: "delete",
        module: "Settings",
        entity: `User ${removed.username}`,
        details: `Removed user “${removed.name}”.`,
      })
    }
    toast.success("Pengguna dihapus")
  }

  function onBulkDelete(ids: string[]) {
    const idSet = new Set(ids)
    const removedMembers = members.filter((member) => idSet.has(member.id))
    const removed = removedMembers.length
    for (const member of removedMembers) {
      deleteAuthAccountByEmail(member.email)
    }
    updateMembers(members.filter((member) => !idSet.has(member.id)))
    toast.success(
      `${removed} pengguna dihapus`,
    )
    recordAudit({
      action: "delete",
      module: "Settings",
      entity: "Users",
      details:
        removed === 1
          ? "Deleted 1 user account."
          : `Deleted ${removed} user accounts.`,
      metadata: { count: removed },
    })
  }

  function onBulkActivate(ids: string[]) {
    const idSet = new Set(ids)
    updateMembers(
      members.map((member) =>
        idSet.has(member.id) ? { ...member, status: "active" as const } : member,
      ),
    )
    toast.success(
      ids.length === 1
        ? "User activated"
        : `${ids.length} users activated`,
    )
  }

  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<TeamMember>(),
        columnHelper.accessor("username", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Username" />
          ),
          cell: ({ row }) => (
            <RowDetailButton className="font-medium" onOpen={() => openEditDialog(row.original)}>
              {row.original.username}
            </RowDetailButton>
          ),
          enableHiding: false,
        }),
        columnHelper.accessor("email", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Email" />
          ),
          cell: ({ row }) => (
            <span className="text-nowrap">{row.original.email}</span>
          ),
        }),
        columnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Nama" />
          ),
          cell: ({ row }) => row.original.name,
        }),
        columnHelper.accessor("phone", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Telepon" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.phone}
            </span>
          ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <Badge
              variant="outline"
              className={cn(
                "capitalize",
                STATUS_STYLES[row.original.status],
              )}
            >
              {statusLabel(row.original.status)}
            </Badge>
          ),
        }),
        columnHelper.accessor("role", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Peran" />
          ),
          cell: ({ row }) => {
            const Icon = roleIcon(row.original.role)
            return (
              <div className="flex items-center gap-2">
                <Icon className="size-4 text-muted-foreground" />
                <span className="text-sm">{roleNameById.get(row.original.role) ?? row.original.role}</span>
              </div>
            )
          },
          enableHiding: false,
        }),
        columnHelper.display({
          id: "actions",
          cell: ({ row }) => (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="flex size-8 text-muted-foreground data-[state=open]:bg-muted"
                  size="icon"
                >
                  <EllipsisVerticalIcon />
                  <span className="sr-only">Buka menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => openEditDialog(row.original)}>
                  Edit
                </DropdownMenuItem>
                {row.original.status !== "active" ? (
                  <DropdownMenuItem
                    onClick={() => onBulkActivate([row.original.id])}
                  >
                    Aktifkan
                  </DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => onDelete(row.original.id)}
                >
                  Hapus
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [members, roleNameById],
  )

  const roleColumnHelper = createResourceColumnHelper<RoleDefinition>()
  const roleColumns = useMemo(
    () =>
      roleColumnHelper.columns([
        ...resourceBaseColumns<RoleDefinition>(),
        roleColumnHelper.accessor("name", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Peran" />,
          cell: ({ row }) => {
            const Icon = roleIcon(row.original.id)
            return (
              <div className="flex items-center gap-2">
                <Icon className="size-4 text-muted-foreground" />
                <RowDetailButton className="font-medium" onOpen={() => openEditRole(row.original)}>
                  {row.original.name}
                </RowDetailButton>
              </div>
            )
          },
          enableHiding: false,
        }),
        roleColumnHelper.accessor("description", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Deskripsi" />,
          cell: ({ row }) => <span className="text-muted-foreground">{row.original.description || "—"}</span>,
        }),
        roleColumnHelper.display({
          id: "users",
          header: "Pengguna",
          cell: ({ row }) => <span className="tabular-nums">{userCountByRole.get(row.original.id) ?? 0}</span>,
        }),
        roleColumnHelper.display({
          id: "type",
          header: "Jenis",
          cell: ({ row }) => (
            <Badge variant={row.original.isSystem ? "secondary" : "outline"}>{row.original.isSystem ? "Sistem" : "Kustom"}</Badge>
          ),
        }),
        roleColumnHelper.accessor("permissions", {
          header: ({ column }) => <ResourceColumnHeader column={column} title="Hak akses" />,
          cell: ({ row }) => {
            const perms = row.original.permissions
            const shown = perms.slice(0, 3)
            return (
              <div className="flex flex-wrap items-center gap-1" title={perms.map(permissionLabel).join(", ")}>
                <span className="text-sm text-muted-foreground">{perms.length} hak akses</span>
                {shown.map((p) => (
                  <Badge key={p} variant="outline" className="max-w-28 truncate">{permissionLabel(p)}</Badge>
                ))}
                {perms.length > 3 ? <Badge variant="secondary">+{perms.length - 3} lainnya</Badge> : null}
              </div>
            )
          },
        }),
        roleColumnHelper.display({
          id: "actions",
          cell: ({ row }) => (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="flex size-8 text-muted-foreground data-[state=open]:bg-muted" size="icon">
                  <EllipsisVerticalIcon />
                  <span className="sr-only">Buka menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => openEditRole(row.original)}>Ubah</DropdownMenuItem>
                {!row.original.isSystem ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onClick={() => onDeleteRole(row.original)}>Hapus</DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [roles, userCountByRole],
  )

  const filteredRoles = roles.filter((r) => {
    const q = roleQuery.trim().toLowerCase()
    return !q || r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)
  })

  const actionButtons = (
    <Button type="button" onClick={openCreateDialog}>
      <PlusIcon data-icon="inline-start" />
      Tambah Pengguna
    </Button>
  )

  return (
    <div
      className={
        embedded
          ? "flex flex-col gap-4 sm:gap-6"
          : "flex flex-1 flex-col gap-4 p-4 sm:gap-6 md:p-6 lg:p-8"
      }
    >
      {!embedded ? (
        <div className="max-w-2xl space-y-1">
          <h2 className="text-2xl font-bold tracking-tight">Pengguna &amp; Peran</h2>
          <p className="text-muted-foreground">
            Akun login dan peran (RBAC). Orang tanpa akses sistem cukup dicatat di{" "}
            <Link to="/hr/employees" className="text-foreground underline underline-offset-4">
              Direktori Karyawan
            </Link>
            , bukan di sini.
          </p>
        </div>
      ) : null}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <TabsList variant="line" className="justify-start">
            <TabsTrigger value="users">Pengguna<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{members.length}</Badge></TabsTrigger>
            <TabsTrigger value="roles">Peran<Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">{roles.length}</Badge></TabsTrigger>
          </TabsList>
          {activeTab === "users" ? (
            <div className="flex flex-wrap gap-2">{actionButtons}</div>
          ) : (
            <Button type="button" onClick={openCreateRole}>
              <PlusIcon data-icon="inline-start" />
              Tambah Peran
            </Button>
          )}
        </div>

        <TabsContent value="users" className="min-w-0 outline-none">
          <ResourceDataTable
            data={filtered} dateFilter={DATE_FILTERS.teamJoined}
            columns={columns}
            searchValue={query}
            onSearchChange={setQuery}
            searchPlaceholder="Saring pengguna..."
            showToolbarAddButton={false}
            batchEntityName="pengguna"
            renderBatchActions={(context) => (
              <UsersTableBatchActions
                context={context}
                onDelete={onBulkDelete}
                onActivate={onBulkActivate}
              />
            )}
            filterSlot={
              <div className="flex flex-wrap items-center gap-2">
                <DataTableFacetedFilter title="Status" options={STATUS_OPTIONS} value={statusFilters} onValueChange={setStatusFilters} facets={statusFacets} />
                <DataTableFacetedFilter title="Peran" options={roles.map((r) => ({ label: r.name, value: r.id }))} value={roleFilters} onValueChange={setRoleFilters} facets={roleFacets} />
                {isFiltered ? <DataTableToolbarReset onReset={resetFilters} /> : null}
              </div>
            }
          />
        </TabsContent>

        <TabsContent value="roles" className="min-w-0 outline-none">
          <div className="flex flex-col gap-3">
            <p className="text-sm text-muted-foreground">Hak akses saat ini berupa definisi; penegakan per halaman mengikuti peran bawaan.</p>
            <ResourceDataTable
              data={filteredRoles}
              columns={roleColumns}
              searchValue={roleQuery}
              onSearchChange={setRoleQuery}
              searchPlaceholder="Saring peran..."
              showToolbarAddButton={false}
            />
          </div>
        </TabsContent>
      </Tabs>

      <UserFormDialog
        open={dialogOpen}
        onOpenChange={onDialogOpenChange}
        mode={dialogMode}
        roles={roles.map((r) => ({ label: r.name, value: r.id }))}
        firstName={firstName}
        lastName={lastName}
        username={username}
        email={email}
        phone={phone}
        role={role}
        password={password}
        confirmPassword={confirmPassword}
        onFirstNameChange={setFirstName}
        onLastNameChange={setLastName}
        onUsernameChange={setUsername}
        onEmailChange={setEmail}
        onPhoneChange={setPhone}
        onRoleChange={(value) => setRole(value as MemberRole)}
        onPasswordChange={setPassword}
        onConfirmPasswordChange={setConfirmPassword}
        onSubmit={onSaveUser}
        formId="user-form"
      />

      <Dialog open={roleDialogOpen} onOpenChange={setRoleDialogOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader className="text-start">
            <DialogTitle>{editingRoleId ? "Ubah Peran" : "Tambah Peran"}</DialogTitle>
            <DialogDescription>
              {editingRoleId ? "Perbarui peran di sini." : "Buat peran kustom di sini."} Klik simpan bila sudah selesai.
              {editingRoleId && roles.find((r) => r.id === editingRoleId)?.isSystem ? "Peran sistem bisa diubah tetapi tidak bisa dihapus atau diganti ID-nya." : null}
            </DialogDescription>
          </DialogHeader>
          <form id="role-form" className="space-y-4" onSubmit={onSaveRole}>
            <div className="space-y-2">
              <Label htmlFor="role-name">Nama</Label>
              <Input id="role-name" value={roleName} onChange={(e) => setRoleName(e.target.value)} placeholder="Kepala Gudang" autoComplete="off" />
              {!editingRoleId && roleName.trim() ? (
                <p className="text-xs text-muted-foreground">ID: {slugifyRoleName(roleName)}</p>
              ) : null}
            </div>
            <div className="space-y-2">
              <Label htmlFor="role-description">Deskripsi</Label>
              <Textarea id="role-description" value={roleDescription} onChange={(e) => setRoleDescription(e.target.value)} placeholder="Apa yang bisa dilakukan peran ini" rows={2} />
            </div>
            <div className="space-y-2">
              <Label>Hak akses</Label>
              <div className="max-h-64 space-y-4 overflow-y-auto rounded-md border p-3">
                {PERMISSION_GROUPS.map((group) => (
                  <div key={group.moduleId} className="space-y-2">
                    <p className="text-sm font-medium">{group.label}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {group.permissions.map((perm) => {
                        const checked = rolePermissions.includes(perm.id)
                        return (
                          <label key={perm.id} className="flex cursor-pointer items-center gap-2 text-sm">
                            <Checkbox
                              checked={checked}
                              onCheckedChange={(value) =>
                                setRolePermissions(value ? [...rolePermissions, perm.id] : rolePermissions.filter((p) => p !== perm.id))
                              }
                            />
                            <span className="truncate">{perm.label}</span>
                          </label>
                        )
                      })}
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-xs text-muted-foreground">{rolePermissions.length} hak akses terpilih</p>
            </div>
          </form>
          <DialogFooter>
            <Button type="submit" form="role-form">Simpan perubahan</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Users & Roles content embedded in Settings (?tab=users). */
export function UserManagementPanel() {
  return <TeamPage embedded />
}
