"use client"

import {
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { useNavigate, useParams } from "react-router-dom"
import {
  closestCorners,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
  type DropAnimation,
  defaultDropAnimationSideEffects,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  AlertCircleIcon,
  ArrowDownIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  CheckCircleIcon,
  CircleCheckIcon,
  CircleIcon,
  ExternalLinkIcon,
  FileTextIcon,
  FlagIcon,
  ListTodoIcon,
  LoaderIcon,
  PlusIcon,
  TimerIcon,
  UsersIcon,
} from "lucide-react"
import { toast } from "sonner"
import {
  Avatar,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarImage,
} from "@starter/ui/avatar"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@starter/ui/card"
import { Checkbox } from "@starter/ui/checkbox"
import { Progress } from "@starter/ui/progress"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@starter/ui/tabs"
import { CreateSheet } from "@/components/create-sheet"
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion"
import {
  DEMO_USERS,
  DEMO_USER_BY_ID,
  getProjectById,
  hasProjectText,
  memberRoleLabel,
  milestoneStatusLabel,
  projectTaskCounts,
  realProjectDocs,
  statusLabel,
  upsertProject,
  type Project,
  type ProjectMember,
  type ProjectTask,
  type ProjectTaskPriority,
  type ProjectTaskStatus,
} from "@/lib/projects"
import { cn } from "@/lib/utils"
import { businessDate } from "@/lib/business-day"

const AVATAR_GROUP_MAX = 5
const TASK_AVATAR_GROUP_MAX = 3

const TASK_STATUSES: {
  value: ProjectTaskStatus
  label: string
  icon: typeof CircleIcon
}[] = [
  { value: "todo", label: "Todo", icon: CircleIcon },
  { value: "in progress", label: "In Progress", icon: TimerIcon },
  { value: "done", label: "Done", icon: CheckCircleIcon },
]

const TASK_STATUS_VALUES = TASK_STATUSES.map((item) => item.value)

const TASK_PRIORITIES: {
  value: ProjectTaskPriority
  label: string
  icon: typeof ArrowDownIcon
}[] = [
  { value: "low", label: "Low", icon: ArrowDownIcon },
  { value: "medium", label: "Medium", icon: ArrowRightIcon },
  { value: "high", label: "High", icon: ArrowUpIcon },
  { value: "critical", label: "Critical", icon: AlertCircleIcon },
]

function isProjectTaskStatus(value: string): value is ProjectTaskStatus {
  return TASK_STATUS_VALUES.includes(value as ProjectTaskStatus)
}

function findTaskContainer(
  tasks: ProjectTask[],
  id: string,
): ProjectTaskStatus | undefined {
  if (isProjectTaskStatus(id)) return id
  return tasks.find((task) => task.id === id)?.status
}

function rebuildTasksFromColumns(
  columns: Record<ProjectTaskStatus, string[]>,
  taskById: Map<string, ProjectTask>,
): ProjectTask[] {
  const next: ProjectTask[] = []
  for (const status of TASK_STATUS_VALUES) {
    for (const id of columns[status]) {
      const task = taskById.get(id)
      if (task) next.push({ ...task, status })
    }
  }
  return next
}

function priorityMeta(priority: ProjectTaskPriority) {
  return TASK_PRIORITIES.find((item) => item.value === priority)
}

function SectionEmpty({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: typeof FileTextIcon
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed px-6 py-12 text-center">
      <Icon className="size-8 text-muted-foreground/60" />
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-sm text-muted-foreground">{description}</p>
      {action ? <div className="pt-1">{action}</div> : null}
    </div>
  )
}

function MembersAvatarGroup({
  project,
  size = "default",
}: {
  project: Project
  size?: "sm" | "default"
}) {
  const members = project.members
    .map((member) => DEMO_USER_BY_ID.get(member.userId))
    .filter((user): user is NonNullable<typeof user> => Boolean(user))

  if (members.length === 0) return null

  const visible = members.slice(0, AVATAR_GROUP_MAX)
  const overflow = members.length - visible.length

  return (
    <AvatarGroup aria-label={`${members.length} members`}>
      {visible.map((user) => (
        <Avatar key={user.id} size={size} title={user.name}>
          {user.avatarUrl ? (
            <AvatarImage src={user.avatarUrl} alt={user.name} />
          ) : null}
          <AvatarFallback>{user.initials}</AvatarFallback>
        </Avatar>
      ))}
      {overflow > 0 ? (
        <AvatarGroupCount className="text-xs font-medium">
          +{overflow}
        </AvatarGroupCount>
      ) : null}
    </AvatarGroup>
  )
}

function TaskAssigneesAvatarGroup({ assigneeIds }: { assigneeIds: string[] }) {
  const assignees = assigneeIds
    .map((id) => DEMO_USER_BY_ID.get(id))
    .filter((user): user is NonNullable<typeof user> => Boolean(user))

  if (assignees.length === 0) return null

  const visible = assignees.slice(0, TASK_AVATAR_GROUP_MAX)
  const overflow = assignees.length - visible.length

  return (
    <AvatarGroup
      className="justify-end"
      aria-label={`${assignees.length} assignees`}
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

function OverviewSection({ project }: { project: Project }) {
  const hasBrief = hasProjectText(project.brief)
  const hasSpec = hasProjectText(project.specSummary)
  const docs = realProjectDocs(project)
  const hasDocs = docs.length > 0

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Brief</CardTitle>
          <CardDescription>Why this project exists</CardDescription>
        </CardHeader>
        <CardContent>
          {hasBrief ? (
            <p className="leading-relaxed text-muted-foreground whitespace-pre-wrap">
              {project.brief}
            </p>
          ) : (
            <SectionEmpty
              icon={FileTextIcon}
              title="No brief yet"
              description="Add goals, scope, and success metrics when you’re ready."
            />
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Spec summary</CardTitle>
          <CardDescription>Approach and acceptance notes</CardDescription>
        </CardHeader>
        <CardContent>
          {hasSpec ? (
            <p className="leading-relaxed text-muted-foreground whitespace-pre-wrap">
              {project.specSummary}
            </p>
          ) : (
            <SectionEmpty
              icon={FileTextIcon}
              title="No spec yet"
              description="Outline technical approach, constraints, and acceptance criteria."
            />
          )}
        </CardContent>
      </Card>
      <Card className="lg:col-span-2">
        <CardHeader>
          <CardTitle>Docs</CardTitle>
          <CardDescription>Brief, specs, and related documents</CardDescription>
        </CardHeader>
        <CardContent>
          {!hasDocs ? (
            <SectionEmpty
              icon={FileTextIcon}
              title="No documents yet"
              description="Attach briefs, specs, and runbooks for this project."
            />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {docs.map((doc) => (
                <div
                  key={doc.id}
                  className="flex gap-3 rounded-lg border border-border/80 p-3"
                >
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted">
                    <FileTextIcon className="size-4 text-muted-foreground" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-medium">{doc.title}</p>
                      <Badge variant="outline" className="capitalize">
                        {doc.type}
                      </Badge>
                    </div>
                    <p className="line-clamp-2 text-xs text-muted-foreground">
                      {doc.summary}
                    </p>
                    {doc.href ? (
                      <a
                        href={doc.href}
                        className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                        onClick={(event) => {
                          if (doc.href === "#") event.preventDefault()
                        }}
                      >
                        Open
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

function ProjectTaskCardContent({
  task,
  dragging = false,
}: {
  task: ProjectTask
  dragging?: boolean
}) {
  const priority = priorityMeta(task.priority)
  const PriorityIcon = priority?.icon

  return (
    <Card
      size="sm"
      className={cn(
        "cursor-grab gap-2 bg-background shadow-none ring-foreground/10 transition-shadow active:cursor-grabbing",
        dragging && "cursor-grabbing shadow-lg ring-foreground/20",
      )}
    >
      <CardContent className="flex flex-col gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {task.id}
          </span>
        </div>
        <p className="line-clamp-3 text-sm font-medium leading-snug">
          {task.title}
        </p>
        <div className="flex items-center justify-between gap-2">
          {priority && PriorityIcon ? (
            <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <PriorityIcon className="size-3.5 shrink-0" />
              <span>{priority.label}</span>
            </div>
          ) : (
            <span />
          )}
          <TaskAssigneesAvatarGroup assigneeIds={task.assigneeIds} />
        </div>
      </CardContent>
    </Card>
  )
}

function SortableProjectTaskCard({
  task,
  reduceMotion,
}: {
  task: ProjectTask
  reduceMotion: boolean
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: task.id })

  const style: CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition: reduceMotion ? undefined : transition,
    opacity: isDragging ? 0.35 : undefined,
  }

  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      <ProjectTaskCardContent task={task} />
    </div>
  )
}

function ProjectKanbanColumn({
  status,
  label,
  icon: Icon,
  tasks,
  reduceMotion,
}: {
  status: ProjectTaskStatus
  label: string
  icon: typeof CircleIcon
  tasks: ProjectTask[]
  reduceMotion: boolean
}) {
  const { setNodeRef, isOver } = useDroppable({ id: status })

  return (
    <div
      className={cn(
        "flex w-[min(85vw,18rem)] shrink-0 flex-col rounded-xl bg-muted/40 ring-1 ring-foreground/5 md:min-w-[240px] md:w-auto md:flex-1",
        isOver && "ring-primary/30 bg-muted/70",
      )}
    >
      <div className="flex items-center gap-2 px-3 py-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <h3 className="text-sm font-medium">{label}</h3>
        <Badge
          variant="secondary"
          className="ms-auto rounded-sm px-1.5 py-0 font-normal tabular-nums"
        >
          {tasks.length}
        </Badge>
      </div>
      <SortableContext
        items={tasks.map((task) => task.id)}
        strategy={verticalListSortingStrategy}
      >
        <div
          ref={setNodeRef}
          className="flex min-h-28 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-3"
        >
          {tasks.map((task) => (
            <SortableProjectTaskCard
              key={task.id}
              task={task}
              reduceMotion={reduceMotion}
            />
          ))}
        </div>
      </SortableContext>
    </div>
  )
}

function TasksSection({
  project,
  onProjectChange,
}: {
  project: Project
  onProjectChange: (project: Project) => void
}) {
  const prefersReducedMotion = usePrefersReducedMotion()
  const [tasks, setTasks] = useState<ProjectTask[]>(project.tasks)
  const [activeId, setActiveId] = useState<string | null>(null)

  useEffect(() => {
    setTasks(project.tasks)
  }, [project.id, project.tasks])

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 150, tolerance: 8 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  const columns = useMemo(() => {
    const next = Object.fromEntries(
      TASK_STATUS_VALUES.map((value) => [value, [] as string[]]),
    ) as Record<ProjectTaskStatus, string[]>
    for (const task of tasks) {
      next[task.status].push(task.id)
    }
    return next
  }, [tasks])

  const taskById = useMemo(() => {
    const map = new Map<string, ProjectTask>()
    for (const task of tasks) map.set(task.id, task)
    return map
  }, [tasks])

  const activeTask = activeId ? taskById.get(activeId) : undefined

  const dropAnimation: DropAnimation | null = prefersReducedMotion
    ? null
    : {
        duration: 220,
        easing: "cubic-bezier(0.18, 0.67, 0.6, 1.22)",
        sideEffects: defaultDropAnimationSideEffects({
          styles: { active: { opacity: "0.35" } },
        }),
      }

  function persistTaskList(next: ProjectTask[]) {
    const updated: Project = {
      ...project,
      tasks: next,
      updatedAt: businessDate(new Date()),
    }
    onProjectChange(updated)
  }

  function onDragStart(event: DragStartEvent) {
    setActiveId(String(event.active.id))
  }

  function onDragOver(event: DragOverEvent) {
    const { active, over } = event
    if (!over) return

    const activeTaskId = String(active.id)
    const overId = String(over.id)
    if (activeTaskId === overId) return

    const activeContainer = findTaskContainer(tasks, activeTaskId)
    const overContainer = findTaskContainer(tasks, overId)
    if (!activeContainer || !overContainer) return
    if (activeContainer === overContainer) return

    setTasks((prev) => {
      const activeContainerNow = findTaskContainer(prev, activeTaskId)
      const overContainerNow = findTaskContainer(prev, overId)
      if (!activeContainerNow || !overContainerNow) return prev
      if (activeContainerNow === overContainerNow) return prev

      const nextColumns = Object.fromEntries(
        TASK_STATUS_VALUES.map((value) => [
          value,
          prev.filter((task) => task.status === value).map((task) => task.id),
        ]),
      ) as Record<ProjectTaskStatus, string[]>

      const activeItems = nextColumns[activeContainerNow]
      const overItems = nextColumns[overContainerNow]
      const activeIndex = activeItems.indexOf(activeTaskId)
      if (activeIndex < 0) return prev

      activeItems.splice(activeIndex, 1)

      let newIndex: number
      if (isProjectTaskStatus(overId)) {
        newIndex = overItems.length
      } else {
        const overIndex = overItems.indexOf(overId)
        newIndex = overIndex >= 0 ? overIndex : overItems.length
      }

      overItems.splice(newIndex, 0, activeTaskId)

      const map = new Map(prev.map((task) => [task.id, task]))
      return rebuildTasksFromColumns(nextColumns, map)
    })
  }

  function onDragEnd(event: DragEndEvent) {
    const { active, over } = event
    setActiveId(null)

    setTasks((prev) => {
      if (!over) {
        persistTaskList(prev)
        return prev
      }

      const activeTaskId = String(active.id)
      const overId = String(over.id)
      const activeContainer = findTaskContainer(prev, activeTaskId)
      const overContainer = findTaskContainer(prev, overId)
      if (!activeContainer || !overContainer) {
        persistTaskList(prev)
        return prev
      }

      if (activeContainer === overContainer && activeTaskId !== overId) {
        const columnIds = prev
          .filter((task) => task.status === activeContainer)
          .map((task) => task.id)
        const oldIndex = columnIds.indexOf(activeTaskId)
        const newIndex = isProjectTaskStatus(overId)
          ? columnIds.length - 1
          : columnIds.indexOf(overId)

        if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) {
          persistTaskList(prev)
          return prev
        }

        const reordered = arrayMove(columnIds, oldIndex, newIndex)
        const map = new Map(prev.map((task) => [task.id, task]))
        const nextColumns = Object.fromEntries(
          TASK_STATUS_VALUES.map((value) => [
            value,
            value === activeContainer
              ? reordered
              : prev
                  .filter((task) => task.status === value)
                  .map((task) => task.id),
          ]),
        ) as Record<ProjectTaskStatus, string[]>
        const next = rebuildTasksFromColumns(nextColumns, map)
        persistTaskList(next)
        return next
      }

      persistTaskList(prev)
      return prev
    })
  }

  function onDragCancel() {
    setActiveId(null)
    setTasks((prev) => {
      persistTaskList(prev)
      return prev
    })
  }

  if (tasks.length === 0) {
    return (
      <div className="space-y-4">
        <SectionEmpty
          icon={ListTodoIcon}
          title="No tasks yet"
          description="Create work items for this project to start the Kanban board."
        />
      </div>
    )
  }

  return (
    <div className="min-w-0 space-y-3">
      <p className="text-sm text-muted-foreground">
        Drag cards across columns to update status — changes save to this
        project.
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={onDragCancel}
      >
        <div className="-mx-1 flex min-h-[22rem] min-w-0 w-full flex-1 gap-3 overflow-x-auto overscroll-x-contain px-1 pb-2 md:overflow-x-visible">
          {TASK_STATUSES.map((column) => (
            <ProjectKanbanColumn
              key={column.value}
              status={column.value}
              label={column.label}
              icon={column.icon}
              tasks={columns[column.value]
                .map((id) => taskById.get(id))
                .filter((task): task is ProjectTask => Boolean(task))}
              reduceMotion={prefersReducedMotion}
            />
          ))}
        </div>
        {typeof document !== "undefined"
          ? createPortal(
              <DragOverlay dropAnimation={dropAnimation}>
                {activeTask ? (
                  <div className="w-[264px]">
                    <ProjectTaskCardContent task={activeTask} dragging />
                  </div>
                ) : null}
              </DragOverlay>,
              document.body,
            )
          : null}
      </DndContext>
      <p className="text-xs text-muted-foreground">
        Scoped to this project — drag cards to update status; changes save
        locally.
      </p>
    </div>
  )
}

function MilestonesSection({ project }: { project: Project }) {
  const sorted = useMemo(
    () =>
      [...project.milestones].sort((a, b) =>
        a.dueDate.localeCompare(b.dueDate),
      ),
    [project.milestones],
  )

  if (sorted.length === 0) {
    return (
      <SectionEmpty
        icon={FlagIcon}
        title="No milestones yet"
        description="Break the project into dated checkpoints once planning starts."
      />
    )
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <div className="space-y-3">
        <h3 className="text-sm font-medium">Milestones</h3>
        <ul className="space-y-3">
          {sorted.map((milestone) => (
            <li key={milestone.id}>
              <Card size="sm">
                <CardHeader className="gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <CardTitle>{milestone.title}</CardTitle>
                    <Badge variant="outline">
                      {milestoneStatusLabel(milestone.status)}
                    </Badge>
                  </div>
                  <CardDescription>
                    Due {milestone.dueDate}
                    {milestone.description ? ` · ${milestone.description}` : ""}
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-2">
                  <div className="flex items-center justify-between text-xs tabular-nums text-muted-foreground">
                    <span>Progress</span>
                    <span>{milestone.progress}%</span>
                  </div>
                  <Progress value={milestone.progress} className="h-1.5" />
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-medium">Timeline</h3>
        <ol className="relative space-y-0 border-s border-border ms-3">
          {sorted.map((milestone, index) => {
            const done = milestone.status === "done"
            const active = milestone.status === "in-progress"
            return (
              <li key={milestone.id} className="relative pb-8 ps-6 last:pb-0">
                <span
                  className={cn(
                    "absolute -start-[5px] top-1.5 size-2.5 rounded-full border-2 border-background",
                    done && "bg-green-500",
                    active && "bg-primary",
                    !done && !active && "bg-muted-foreground/40",
                  )}
                  aria-hidden
                />
                <div className="space-y-1">
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {milestone.dueDate}
                    {index === 0 ? " · start" : ""}
                    {index === sorted.length - 1 ? " · target" : ""}
                  </p>
                  <p className="text-sm font-medium">{milestone.title}</p>
                  <p className="text-xs text-muted-foreground">
                    {milestoneStatusLabel(milestone.status)} ·{" "}
                    {milestone.progress}%
                  </p>
                </div>
              </li>
            )
          })}
        </ol>
      </div>
    </div>
  )
}

function MembersPicker({
  selectedIds,
  ownerId,
  onChange,
}: {
  selectedIds: string[]
  ownerId: string
  onChange: (ids: string[]) => void
}) {
  function toggle(id: string, checked: boolean) {
    if (id === ownerId) return
    if (checked) {
      if (selectedIds.includes(id)) return
      onChange([...selectedIds, id])
      return
    }
    onChange(selectedIds.filter((item) => item !== id))
  }

  return (
    <div className="flex flex-col gap-0.5 rounded-lg border p-1">
      {DEMO_USERS.map((user) => {
        const isOwner = user.id === ownerId
        const checked = selectedIds.includes(user.id) || isOwner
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
  )
}

function PeopleSection({
  project,
  onProjectChange,
}: {
  project: Project
  onProjectChange: (project: Project) => void
}) {
  const [assignOpen, setAssignOpen] = useState(false)
  const [draftIds, setDraftIds] = useState<string[]>([])

  const people = project.members
    .map((member) => {
      const user = DEMO_USER_BY_ID.get(member.userId)
      if (!user) return null
      return { ...member, user }
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row))

  function openAssign() {
    setDraftIds(project.members.map((member) => member.userId))
    setAssignOpen(true)
  }

  function saveMembers() {
    const ids = new Set(draftIds)
    ids.add(project.ownerId)

    const nextMembers: ProjectMember[] = []
    for (const id of ids) {
      if (!DEMO_USER_BY_ID.has(id)) continue
      const existing = project.members.find((member) => member.userId === id)
      if (id === project.ownerId) {
        nextMembers.push({ userId: id, role: "owner" })
      } else {
        nextMembers.push({
          userId: id,
          role: existing?.role === "lead" ? "lead" : "contributor",
        })
      }
    }

    onProjectChange({
      ...project,
      members: nextMembers,
      updatedAt: businessDate(new Date()),
    })
    setAssignOpen(false)
    toast.success("Team updated")
  }

  const assignSheet = (
    <CreateSheet
      open={assignOpen}
      onOpenChange={setAssignOpen}
      title="Assign people"
      description="Choose teammates for this project. The owner stays assigned."
      footer={
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="button" className="sm:flex-1" onClick={saveMembers}>
            Save
          </Button>
          <Button
            type="button"
            variant="outline"
            className="sm:flex-1"
            onClick={() => setAssignOpen(false)}
          >
            Cancel
          </Button>
        </div>
      }
    >
      <MembersPicker
        selectedIds={draftIds}
        ownerId={project.ownerId}
        onChange={setDraftIds}
      />
    </CreateSheet>
  )

  if (people.length === 0) {
    return (
      <div className="space-y-4">
        <SectionEmpty
          icon={UsersIcon}
          title="No people assigned"
          description="Assign teammates so they show up in the header and on tasks."
          action={
            <Button type="button" size="sm" onClick={openAssign}>
              <PlusIcon data-icon="inline-start" />
              Assign users
            </Button>
          }
        />
        {assignSheet}
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {people.length} member{people.length === 1 ? "" : "s"} on this project
        </p>
        <Button type="button" size="sm" variant="outline" onClick={openAssign}>
          <UsersIcon data-icon="inline-start" />
          Manage people
        </Button>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {people.map(({ user, role }) => (
          <li key={user.id}>
            <Card size="sm">
              <CardContent className="flex items-center gap-3 pt-(--card-spacing)">
                <Avatar size="lg" title={user.name}>
                  {user.avatarUrl ? (
                    <AvatarImage src={user.avatarUrl} alt={user.name} />
                  ) : null}
                  <AvatarFallback>{user.initials}</AvatarFallback>
                </Avatar>
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{user.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {memberRoleLabel(role)}
                  </p>
                </div>
              </CardContent>
            </Card>
          </li>
        ))}
      </ul>
      {assignSheet}
    </div>
  )
}

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const [project, setProject] = useState<Project | null | undefined>(undefined)

  useEffect(() => {
    if (!id) {
      setProject(null)
      return
    }
    setProject(getProjectById(id) ?? null)
  }, [id])

  function onProjectChange(next: Project) {
    upsertProject(next)
    setProject(next)
  }

  if (project === undefined) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground">
        Loading project…
      </div>
    )
  }

  if (!project) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
        <div className="space-y-1">
          <h2 className="text-lg font-semibold tracking-tight">
            Project not found
          </h2>
          <p className="text-sm text-muted-foreground">
            This project may have been removed from local storage.
          </p>
        </div>
        <Button variant="outline" onClick={() => navigate("/projects")}>
          <ArrowLeftIcon />
          Back to projects
        </Button>
      </div>
    )
  }

  const taskCounts = projectTaskCounts(project)

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-6 p-4 md:gap-8 md:p-6 lg:p-8">
      <div className="flex flex-col gap-4">
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2 w-fit text-muted-foreground"
          onClick={() => navigate("/projects")}
        >
          <ArrowLeftIcon />
          Projects
        </Button>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-semibold tracking-tight md:text-2xl">
                {project.name}
              </h2>
              <Badge variant="outline" className="px-1.5 text-muted-foreground">
                {project.status === "done" ? (
                  <CircleCheckIcon className="fill-green-500 dark:fill-green-400" />
                ) : (
                  <LoaderIcon />
                )}
                {statusLabel(project.status)}
              </Badge>
            </div>
            <p className="max-w-2xl text-sm text-muted-foreground">
              {`Owner ${project.owner} · Updated ${project.updatedAt} · ${taskCounts.total} task${taskCounts.total === 1 ? "" : "s"}`}
            </p>
            <MembersAvatarGroup project={project} />
          </div>

          <div className="w-full max-w-xs space-y-2 rounded-xl border border-border/80 p-4">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Overall progress</span>
              <span className="font-medium tabular-nums">
                {project.progress}%
              </span>
            </div>
            <Progress
              value={project.progress}
              className="h-2"
              aria-label={`${project.progress}% complete`}
            />
          </div>
        </div>
      </div>

      <Tabs defaultValue="overview" className="min-w-0 gap-4">
        <TabsList
          variant="line"
          className="w-full justify-start"
        >
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="tasks">
            Tasks
            <Badge variant="secondary" className="ms-1 h-5 px-1.5 text-[10px]">
              {taskCounts.total}
            </Badge>
          </TabsTrigger>
          <TabsTrigger value="milestones">Milestones</TabsTrigger>
          <TabsTrigger value="people">People</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="min-w-0 outline-none">
          <OverviewSection project={project} />
        </TabsContent>
        <TabsContent value="tasks" className="min-w-0 outline-none">
          <TasksSection project={project} onProjectChange={onProjectChange} />
        </TabsContent>
        <TabsContent value="milestones" className="min-w-0 outline-none">
          <MilestonesSection project={project} />
        </TabsContent>
        <TabsContent value="people" className="min-w-0 outline-none">
          <PeopleSection project={project} onProjectChange={onProjectChange} />
        </TabsContent>
      </Tabs>
    </div>
  )
}
