"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { Link, useNavigate } from "react-router-dom"
import {
  CircleCheckIcon,
  EllipsisVerticalIcon,
  LoaderIcon,
  PlusIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  CreateSheet,
  CreateSheetSubmit,
} from "@/components/create-sheet"
import {
  computeFacetCounts,
  DataTableFacetedFilter,
} from "@/components/data-table-faceted-filter"
import { DataTableToolbarReset } from "@/components/data-table-toolbar-reset"
import {
  createResourceColumnHelper,
  ResourceColumnHeader,
  ResourceDataTable,
  resourceBaseColumns,
} from "@/components/resource-data-table"
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
} from "@starter/ui/avatar"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import { Checkbox } from "@starter/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import { Progress } from "@starter/ui/progress"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import {
  createEmptyProject,
  DEMO_USERS,
  DEMO_USER_BY_ID,
  loadProjects,
  persistProjects,
  projectTaskCounts,
  statusLabel,
  type Project,
  type ProjectStatus,
} from "@/lib/projects"
import { cn } from "@/lib/utils"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const AVATAR_GROUP_MAX = 3

const PROJECT_STATUSES: { label: string; value: ProjectStatus }[] = [
  { label: "Planned", value: "planned" },
  { label: "Active", value: "active" },
  { label: "Paused", value: "paused" },
  { label: "Done", value: "done" },
]

const columnHelper = createResourceColumnHelper<Project>()

function ProjectMembersAvatarGroup({ project }: { project: Project }) {
  const members = project.members
    .map((member) => DEMO_USER_BY_ID.get(member.userId))
    .filter((user): user is NonNullable<typeof user> => Boolean(user))

  if (members.length === 0) {
    return <span className="text-muted-foreground">—</span>
  }

  const visible = members.slice(0, AVATAR_GROUP_MAX)
  const overflow = members.length - visible.length

  return (
    <AvatarGroup
      className="justify-start"
      aria-label={`${members.length} members`}
    >
      {visible.map((user) => (
        <Avatar key={user.id} size="sm" title={user.name}>
          {user.avatarUrl ? (
            <AvatarImage src={user.avatarUrl} alt={user.name} />
          ) : null}
          <AvatarFallback>{user.initials}</AvatarFallback>
        </Avatar>
      ))}
      {overflow > 0 ? (
        <AvatarGroupCount className="text-[10px] font-medium">
          +{overflow}
        </AvatarGroupCount>
      ) : null}
    </AvatarGroup>
  )
}

function ProjectAssigneesField({
  ownerId,
  value,
  onChange,
}: {
  ownerId: string | null
  value: string[]
  onChange: (ids: string[]) => void
}) {
  function toggle(id: string, checked: boolean) {
    if (ownerId && id === ownerId) return
    if (checked) {
      if (value.includes(id)) return
      onChange([...value, id])
      return
    }
    onChange(value.filter((item) => item !== id))
  }

  return (
    <div className="grid gap-2">
      <Label>Assign users</Label>
      <div className="flex max-h-48 flex-col gap-0.5 overflow-y-auto rounded-lg border p-1">
        {DEMO_USERS.map((user) => {
          const isOwner = ownerId === user.id
          const checked = value.includes(user.id) || isOwner
          return (
            <label
              key={user.id}
              className={cn(
                "flex items-center gap-2.5 rounded-md px-2 py-1.5",
                isOwner ? "opacity-80" : "cursor-pointer hover:bg-muted/60",
              )}
            >
              <Checkbox
                checked={checked}
                disabled={isOwner}
                onCheckedChange={(state) => toggle(user.id, state === true)}
              />
              <Avatar size="sm">
                {user.avatarUrl ? (
                  <AvatarImage src={user.avatarUrl} alt={user.name} />
                ) : null}
                <AvatarFallback>{user.initials}</AvatarFallback>
              </Avatar>
              <span className="min-w-0 flex-1 truncate text-sm">{user.name}</span>
              {isOwner ? (
                <span className="text-xs text-muted-foreground">Pemilik</span>
              ) : null}
            </label>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">
        Owner is always included. Add contributors from the team list.
      </p>
    </div>
  )
}

export function ProjectsPage() {
  const navigate = useNavigate()
  const [projects, setProjects] = useState<Project[]>([])
  const [query, setQuery] = useState("")
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [sheetOpen, setSheetOpen] = useState(false)
  const [name, setName] = useState("")
  const [ownerId, setOwnerId] = useState(DEMO_USERS[0]?.id ?? "1")
  const [memberIds, setMemberIds] = useState<string[]>([])
  const [status, setStatus] = useState<ProjectStatus>("planned")

  const selectedOwner = DEMO_USER_BY_ID.get(ownerId)

  useEffect(() => {
    const loaded = loadProjects()
    setProjects(loaded)
    // Re-persist so legacy rows get upgraded fields once.
    persistProjects(loaded)
  }, [])

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return projects
    return projects.filter(
      (project) =>
        project.name.toLowerCase().includes(q) ||
        project.owner.toLowerCase().includes(q),
    )
  }, [projects, query])

  const statusFacets = useMemo(
    () => computeFacetCounts(queryFiltered, (project) => project.status),
    [queryFiltered],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter(
        (project) =>
          statusFilters.length === 0 ||
          statusFilters.includes(project.status),
      ),
    [queryFiltered, statusFilters],
  )

  const isFiltered = query.trim().length > 0 || statusFilters.length > 0

  function resetFilters() {
    setQuery("")
    setStatusFilters([])
  }

  const counts = useMemo(() => {
    return {
      total: projects.length,
      active: projects.filter((p) => p.status === "active").length,
      done: projects.filter((p) => p.status === "done").length,
    }
  }, [projects])

  function updateProjects(next: Project[]) {
    setProjects(next)
    persistProjects(next)
  }

  function resetCreateForm() {
    setName("")
    setOwnerId(DEMO_USERS[0]?.id ?? "1")
    setMemberIds([])
    setStatus("planned")
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetCreateForm()
  }

  function onOwnerChange(nextOwnerId: string) {
    setOwnerId(nextOwnerId)
    setMemberIds((prev) => prev.filter((id) => id !== nextOwnerId))
  }

  function onAddProject(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) {
      toast.error("Project name is required")
      return
    }

    const ownerName = selectedOwner?.name ?? "Unassigned"
    const project = createEmptyProject({
      name: name.trim(),
      owner: ownerName,
      status,
      memberIds,
    })

    updateProjects([project, ...projects])
    resetCreateForm()
    setSheetOpen(false)
    toast.success("Project created")
  }

  function onDelete(id: string) {
    updateProjects(projects.filter((project) => project.id !== id))
    toast.success("Project removed")
  }

  function onBulkDelete(ids: string[]) {
    const idSet = new Set(ids)
    const removed = ids.length
    updateProjects(projects.filter((project) => !idSet.has(project.id)))
    toast.success(`Removed ${removed} project${removed > 1 ? "s" : ""}`)
  }

  const rowActions = useLatestHandlers({ onDelete })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<Project>(),
        columnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Project" />
          ),
          cell: ({ row }) => {
            const { total } = projectTaskCounts(row.original)
            return (
              <div className="flex min-w-0 flex-col gap-0.5">
                <Link
                  to={`/projects/${row.original.id}`}
                  className="font-medium text-foreground hover:underline"
                  onClick={(event) => event.stopPropagation()}
                >
                  {row.original.name}
                </Link>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {total} task{total === 1 ? "" : "s"}
                </span>
              </div>
            )
          },
          enableHiding: false,
        }),
        columnHelper.accessor("owner", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Pemilik" />
          ),
          cell: ({ row }) => row.original.owner,
        }),
        columnHelper.display({
          id: "team",
          header: () => <span className="text-muted-foreground">Team</span>,
          cell: ({ row }) => (
            <ProjectMembersAvatarGroup project={row.original} />
          ),
        }),
        columnHelper.accessor("status", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Status" />
          ),
          cell: ({ row }) => (
            <Badge variant="outline" className="px-1.5 text-muted-foreground">
              {row.original.status === "done" ? (
                <CircleCheckIcon className="fill-green-500 dark:fill-green-400" />
              ) : (
                <LoaderIcon />
              )}
              {statusLabel(row.original.status)}
            </Badge>
          ),
        }),
        columnHelper.accessor("progress", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Progress" />
          ),
          cell: ({ row }) => (
            <div className="flex min-w-28 max-w-40 items-center gap-2">
              <Progress
                value={row.original.progress}
                className="h-1.5 flex-1"
                aria-label={`${row.original.progress}% complete`}
              />
              <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {row.original.progress}%
              </span>
            </div>
          ),
        }),
        columnHelper.accessor("updatedAt", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Diperbarui" />
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {row.original.updatedAt}
            </span>
          ),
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
                  onClick={(event) => event.stopPropagation()}
                >
                  <EllipsisVerticalIcon />
                  <span className="sr-only">Buka menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-36">
                <DropdownMenuItem
                  onClick={() => navigate(`/projects/${row.original.id}`)}
                >
                  Open
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={() => toast.message(`Editing ${row.original.name}`)}
                >
                  Edit
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  onClick={() => rowActions.onDelete(row.original.id)}
                >
                  Delete
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ),
        }),
      ]),
    [navigate, projects, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold tracking-tight">Projects</h2>
          <p className="text-sm text-muted-foreground">
            Track starter-kit workstreams offline. Data is stored in
            localStorage.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant="secondary">{counts.total} total</Badge>
          <Badge>{counts.active} active</Badge>
          <Badge variant="outline">{counts.done} done</Badge>
        </div>
      </div>

      <ResourceDataTable
        data={filtered}
        columns={columns}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder="Search name or owner"
        batchEntityName="project"
        onBatchDelete={onBulkDelete}
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <DataTableFacetedFilter
              title="Status"
              options={PROJECT_STATUSES}
              value={statusFilters}
              onValueChange={setStatusFilters}
              facets={statusFacets}
            />
            {isFiltered ? (
              <DataTableToolbarReset onReset={resetFilters} />
            ) : null}
          </div>
        }
        addLabel="Add Project"
        onAddClick={() => setSheetOpen(true)}
      />

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title="New project"
        description="Add a project to the local workspace list."
        footer={
          <CreateSheetSubmit form="create-project-form">
            <PlusIcon />
            Create project
          </CreateSheetSubmit>
        }
      >
        <form
          id="create-project-form"
          className="grid gap-4"
          onSubmit={onAddProject}
        >
          <div className="grid gap-2">
            <Label htmlFor="project-name">Nama</Label>
            <Input
              id="project-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Offline sync rollout"
            />
          </div>
          <div className="grid gap-2">
            <Label>Pemilik</Label>
            <Select value={ownerId} onValueChange={onOwnerChange}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select owner" />
              </SelectTrigger>
              <SelectContent>
                {DEMO_USERS.map((user) => (
                  <SelectItem key={user.id} value={user.id}>
                    {user.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <ProjectAssigneesField
            ownerId={ownerId}
            value={memberIds}
            onChange={setMemberIds}
          />
          <div className="grid gap-2">
            <Label>Status</Label>
            <Select
              value={status}
              onValueChange={(value) => setStatus(value as ProjectStatus)}
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="planned">Planned</SelectItem>
                <SelectItem value="active">Aktif</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
                <SelectItem value="done">Selesai</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </form>
      </CreateSheet>
    </div>
  )
}
