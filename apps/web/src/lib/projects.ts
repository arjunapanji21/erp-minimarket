import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"

export const PROJECTS_KEY = "starter.projects"

export type ProjectStatus = "planned" | "active" | "paused" | "done"
export type ProjectMemberRole = "owner" | "lead" | "contributor" | "viewer"
export type ProjectTaskStatus = "todo" | "in progress" | "done"
export type ProjectTaskPriority = "low" | "medium" | "high" | "critical"
export type MilestoneStatus = "upcoming" | "in-progress" | "done"
export type ProjectDocType = "brief" | "spec" | "doc"

export type DemoUser = {
  id: string
  name: string
  initials: string
  avatarUrl?: string
}

export type ProjectMember = {
  userId: string
  role: ProjectMemberRole
}

export type ProjectTask = {
  id: string
  title: string
  status: ProjectTaskStatus
  priority: ProjectTaskPriority
  assigneeIds: string[]
}

export type ProjectMilestone = {
  id: string
  title: string
  dueDate: string
  status: MilestoneStatus
  progress: number
  description?: string
}

export type ProjectDoc = {
  id: string
  title: string
  type: ProjectDocType
  summary: string
  href?: string
}

export type Project = {
  id: string
  name: string
  owner: string
  ownerId: string
  status: ProjectStatus
  progress: number
  updatedAt: string
  brief: string
  specSummary: string
  docs: ProjectDoc[]
  members: ProjectMember[]
  tasks: ProjectTask[]
  milestones: ProjectMilestone[]
}

/** Same identities as Team so avatars stay consistent. */
export const DEMO_USERS: DemoUser[] = [
  { id: "1", name: "Eddie Lake", initials: "EL" },
  { id: "2", name: "Jamik Tashpulatov", initials: "JT" },
  { id: "3", name: "Demo User", initials: "DU" },
  { id: "4", name: "Alex Rivera", initials: "AR" },
  { id: "5", name: "Sarah Chen", initials: "SC" },
  { id: "6", name: "Morgan Lee", initials: "ML" },
]

export const DEMO_USER_BY_ID = new Map(DEMO_USERS.map((user) => [user.id, user]))

export const SEED_PROJECTS: Project[] = [
  {
    id: "1",
    name: "Offline sync rollout",
    owner: "Eddie Lake",
    ownerId: "1",
    status: "active",
    progress: 62,
    updatedAt: "2026-10-12",
    brief:
      "Ship reliable offline-first sync across web and mobile so field teams can work without connectivity, then reconcile cleanly when back online.",
    specSummary:
      "Conflict strategy: last-write-wins with server clock. Queue local mutations in IndexedDB / SQLite. Surface sync status in the shell header. Target: <2s catch-up for typical delta payloads under 50KB.",
    docs: [
      {
        id: "d1",
        title: "Project brief",
        type: "brief",
        summary: "Goals, non-goals, and success metrics for the offline sync program.",
      },
      {
        id: "d2",
        title: "Sync protocol spec",
        type: "spec",
        summary: "Wire format, cursor semantics, and conflict resolution rules.",
        href: "#",
      },
      {
        id: "d3",
        title: "QA checklist",
        type: "doc",
        summary: "Airplane-mode scenarios, dual-device conflict tests, and rollback steps.",
        href: "#",
      },
    ],
    members: [
      { userId: "1", role: "owner" },
      { userId: "2", role: "lead" },
      { userId: "4", role: "contributor" },
      { userId: "5", role: "contributor" },
    ],
    tasks: [
      {
        id: "PT-101",
        title: "Persist mutation queue across reloads",
        status: "done",
        priority: "high",
        assigneeIds: ["1", "4"],
      },
      {
        id: "PT-102",
        title: "Add sync status indicator in shell",
        status: "in progress",
        priority: "medium",
        assigneeIds: ["2"],
      },
      {
        id: "PT-103",
        title: "Conflict toast + manual resolve sheet",
        status: "in progress",
        priority: "high",
        assigneeIds: ["1", "5"],
      },
      {
        id: "PT-104",
        title: "Document rollback for corrupt local store",
        status: "todo",
        priority: "medium",
        assigneeIds: ["5"],
      },
      {
        id: "PT-105",
        title: "Load-test 10k queued mutations",
        status: "todo",
        priority: "low",
        assigneeIds: ["4"],
      },
    ],
    milestones: [
      {
        id: "m1",
        title: "Local queue MVP",
        dueDate: "2026-09-20",
        status: "done",
        progress: 100,
        description: "Durable write-ahead queue on web and mobile.",
      },
      {
        id: "m2",
        title: "Delta sync + cursors",
        dueDate: "2026-10-15",
        status: "in-progress",
        progress: 70,
        description: "Bidirectional sync with resume-from-cursor.",
      },
      {
        id: "m3",
        title: "Conflict UX",
        dueDate: "2026-10-28",
        status: "in-progress",
        progress: 35,
        description: "User-facing conflict review and apply.",
      },
      {
        id: "m4",
        title: "Pilot with 3 outlets",
        dueDate: "2026-11-12",
        status: "upcoming",
        progress: 0,
        description: "Field pilot and metrics review.",
      },
    ],
  },
  {
    id: "2",
    name: "Mobile shell polish",
    owner: "Jamik Tashpulatov",
    ownerId: "2",
    status: "planned",
    progress: 18,
    updatedAt: "2026-10-10",
    brief:
      "Tighten the Expo shell: navigation transitions, safe areas, and shared branding so mobile feels native alongside the web app.",
    specSummary:
      "Match web tokens for primary/accent. Gesture-friendly bottom tabs. Offline banner parity with web. Ship as Expo OTA update where possible.",
    docs: [
      {
        id: "d1",
        title: "Mobile UX brief",
        type: "brief",
        summary: "Polish goals for navigation, feedback, and offline cues.",
      },
      {
        id: "d2",
        title: "Component parity map",
        type: "spec",
        summary: "Web → mobile component mapping and gaps.",
        href: "#",
      },
    ],
    members: [
      { userId: "2", role: "owner" },
      { userId: "3", role: "contributor" },
      { userId: "6", role: "viewer" },
    ],
    tasks: [
      {
        id: "PT-201",
        title: "Align header height with safe area",
        status: "todo",
        priority: "high",
        assigneeIds: ["2"],
      },
      {
        id: "PT-202",
        title: "Shared logo asset pipeline",
        status: "in progress",
        priority: "medium",
        assigneeIds: ["3"],
      },
      {
        id: "PT-203",
        title: "Haptic feedback on primary actions",
        status: "todo",
        priority: "low",
        assigneeIds: ["2", "6"],
      },
    ],
    milestones: [
      {
        id: "m1",
        title: "Visual audit",
        dueDate: "2026-10-18",
        status: "in-progress",
        progress: 40,
      },
      {
        id: "m2",
        title: "Navigation polish",
        dueDate: "2026-11-01",
        status: "upcoming",
        progress: 0,
      },
      {
        id: "m3",
        title: "Store screenshot refresh",
        dueDate: "2026-11-20",
        status: "upcoming",
        progress: 0,
      },
    ],
  },
  {
    id: "3",
    name: "Desktop Tauri packaging",
    owner: "Demo User",
    ownerId: "3",
    status: "paused",
    progress: 44,
    updatedAt: "2026-10-08",
    brief:
      "Package the Vite web app as a Tauri desktop binary with auto-update hooks and platform-specific window chrome.",
    specSummary:
      "Targets: macOS arm64/x64, Windows x64. Codesign + notarize on CI. Tray menu optional for Phase 2. Pause until signing certs land.",
    docs: [
      {
        id: "d1",
        title: "Packaging brief",
        type: "brief",
        summary: "Desktop distribution goals and pause criteria.",
      },
      {
        id: "d2",
        title: "CI signing runbook",
        type: "doc",
        summary: "Secrets, notarization, and artifact naming.",
        href: "#",
      },
    ],
    members: [
      { userId: "3", role: "owner" },
      { userId: "1", role: "lead" },
      { userId: "4", role: "contributor" },
    ],
    tasks: [
      {
        id: "PT-301",
        title: "Wire tauri.conf product name + icons",
        status: "done",
        priority: "medium",
        assigneeIds: ["3"],
      },
      {
        id: "PT-302",
        title: "GitHub Actions build matrix",
        status: "in progress",
        priority: "high",
        assigneeIds: ["1", "3"],
      },
      {
        id: "PT-303",
        title: "Auto-updater endpoint stub",
        status: "todo",
        priority: "medium",
        assigneeIds: ["4"],
      },
      {
        id: "PT-304",
        title: "Codesign certificates",
        status: "todo",
        priority: "critical",
        assigneeIds: ["1"],
      },
    ],
    milestones: [
      {
        id: "m1",
        title: "Local .dmg / .msi smoke",
        dueDate: "2026-09-30",
        status: "done",
        progress: 100,
      },
      {
        id: "m2",
        title: "CI artifacts",
        dueDate: "2026-10-22",
        status: "in-progress",
        progress: 55,
      },
      {
        id: "m3",
        title: "Signed release channel",
        dueDate: "2026-11-30",
        status: "upcoming",
        progress: 0,
        description: "Paused pending signing certs.",
      },
    ],
  },
  {
    id: "4",
    name: "Settings & theme kit",
    owner: "Eddie Lake",
    ownerId: "1",
    status: "done",
    progress: 100,
    updatedAt: "2026-10-05",
    brief:
      "Deliver a cohesive settings surface for profile, appearance, branding, tax, and currency — all persisted locally for the offline starter.",
    specSummary:
      "Theme color writes CSS variables and meta theme-color. Branding logo syncs favicon. Currency/tax feed POS formatting. Done when QA checklist is green.",
    docs: [
      {
        id: "d1",
        title: "Settings brief",
        type: "brief",
        summary: "Scope for settings tabs and local persistence.",
      },
      {
        id: "d2",
        title: "Theme token reference",
        type: "spec",
        summary: "CSS variable map and boot scripts.",
        href: "#",
      },
      {
        id: "d3",
        title: "Handoff notes",
        type: "doc",
        summary: "What shipped and where each setting lives in localStorage.",
        href: "#",
      },
    ],
    members: [
      { userId: "1", role: "owner" },
      { userId: "5", role: "lead" },
      { userId: "6", role: "contributor" },
    ],
    tasks: [
      {
        id: "PT-401",
        title: "Theme color boot script",
        status: "done",
        priority: "high",
        assigneeIds: ["1"],
      },
      {
        id: "PT-402",
        title: "Branding favicon sync",
        status: "done",
        priority: "medium",
        assigneeIds: ["5"],
      },
      {
        id: "PT-403",
        title: "Currency + tax settings",
        status: "done",
        priority: "high",
        assigneeIds: ["1", "6"],
      },
      {
        id: "PT-404",
        title: "Settings QA pass",
        status: "done",
        priority: "medium",
        assigneeIds: ["5", "6"],
      },
    ],
    milestones: [
      {
        id: "m1",
        title: "Appearance + branding",
        dueDate: "2026-09-15",
        status: "done",
        progress: 100,
      },
      {
        id: "m2",
        title: "Commerce settings",
        dueDate: "2026-09-28",
        status: "done",
        progress: 100,
      },
      {
        id: "m3",
        title: "Ship & document",
        dueDate: "2026-10-05",
        status: "done",
        progress: 100,
      },
    ],
  },
]

function clampProgress(value: unknown): number {
  const n = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(n)) return 0
  return Math.min(100, Math.max(0, Math.round(n)))
}

function isProjectStatus(value: unknown): value is ProjectStatus {
  return (
    value === "planned" ||
    value === "active" ||
    value === "paused" ||
    value === "done"
  )
}

function normalizeMember(raw: unknown): ProjectMember | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Record<string, unknown>
  const userId = typeof row.userId === "string" ? row.userId : null
  const role = row.role
  if (!userId) return null
  if (
    role !== "owner" &&
    role !== "lead" &&
    role !== "contributor" &&
    role !== "viewer"
  ) {
    return { userId, role: "contributor" }
  }
  return { userId, role }
}

function normalizeTask(raw: unknown, index: number): ProjectTask | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Record<string, unknown>
  const title = typeof row.title === "string" ? row.title : null
  if (!title) return null
  const status =
    row.status === "in progress" || row.status === "done" || row.status === "todo"
      ? row.status
      : "todo"
  const priority =
    row.priority === "low" ||
    row.priority === "medium" ||
    row.priority === "high" ||
    row.priority === "critical"
      ? row.priority
      : "medium"
  const assigneeIds = Array.isArray(row.assigneeIds)
    ? row.assigneeIds.filter((id): id is string => typeof id === "string")
    : []
  return {
    id: typeof row.id === "string" ? row.id : `task-${index + 1}`,
    title,
    status,
    priority,
    assigneeIds,
  }
}

function normalizeMilestone(raw: unknown, index: number): ProjectMilestone | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Record<string, unknown>
  const title = typeof row.title === "string" ? row.title : null
  if (!title) return null
  const status =
    row.status === "done" || row.status === "in-progress" || row.status === "upcoming"
      ? row.status
      : "upcoming"
  return {
    id: typeof row.id === "string" ? row.id : `ms-${index + 1}`,
    title,
    dueDate:
      typeof row.dueDate === "string"
        ? row.dueDate
        : businessDate(new Date()),
    status,
    progress: clampProgress(row.progress),
    description:
      typeof row.description === "string" ? row.description : undefined,
  }
}

function normalizeDoc(raw: unknown, index: number): ProjectDoc | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Record<string, unknown>
  const title = typeof row.title === "string" ? row.title : null
  if (!title) return null
  const type =
    row.type === "brief" || row.type === "spec" || row.type === "doc"
      ? row.type
      : "doc"
  return {
    id: typeof row.id === "string" ? row.id : `doc-${index + 1}`,
    title,
    type,
    summary: typeof row.summary === "string" ? row.summary : "",
    href: typeof row.href === "string" ? row.href : undefined,
  }
}

/** Upgrade legacy list rows (name/owner/status/updatedAt only) into full projects. */
export function normalizeProject(raw: unknown, index = 0): Project | null {
  if (!raw || typeof raw !== "object") return null
  const row = raw as Record<string, unknown>
  const name = typeof row.name === "string" ? row.name.trim() : ""
  if (!name) return null

  const id =
    typeof row.id === "string" && row.id
      ? row.id
      : crypto.randomUUID?.() ?? `project-${index + 1}`

  const owner =
    typeof row.owner === "string" && row.owner.trim()
      ? row.owner.trim()
      : "Unassigned"

  const ownerFromDemo = DEMO_USERS.find(
    (user) => user.name.toLowerCase() === owner.toLowerCase(),
  )
  const ownerId =
    typeof row.ownerId === "string" && row.ownerId
      ? row.ownerId
      : (ownerFromDemo?.id ?? "3")

  const status = isProjectStatus(row.status) ? row.status : "planned"
  const seed = SEED_PROJECTS.find((project) => project.id === id)

  const membersRaw = Array.isArray(row.members) ? row.members : null
  const members =
    membersRaw
      ?.map(normalizeMember)
      .filter((member): member is ProjectMember => Boolean(member)) ??
    seed?.members ??
    [{ userId: ownerId, role: "owner" as const }]

  const tasksRaw = Array.isArray(row.tasks) ? row.tasks : null
  const tasks =
    tasksRaw
      ?.map(normalizeTask)
      .filter((task): task is ProjectTask => Boolean(task)) ??
    seed?.tasks ??
    []

  const milestonesRaw = Array.isArray(row.milestones) ? row.milestones : null
  const milestones =
    milestonesRaw
      ?.map(normalizeMilestone)
      .filter((ms): ms is ProjectMilestone => Boolean(ms)) ??
    seed?.milestones ??
    []

  const docsRaw = Array.isArray(row.docs) ? row.docs : null
  const docs =
    docsRaw
      ?.map(normalizeDoc)
      .filter((doc): doc is ProjectDoc => Boolean(doc)) ??
    seed?.docs ??
    []

  const progress =
    row.progress !== undefined
      ? clampProgress(row.progress)
      : seed?.progress ??
        (status === "done"
          ? 100
          : status === "active"
            ? 50
            : status === "paused"
              ? 35
              : 10)

  return {
    id,
    name,
    owner,
    ownerId,
    status,
    progress,
    updatedAt:
      typeof row.updatedAt === "string"
        ? row.updatedAt
        : businessDate(new Date()),
    brief:
      typeof row.brief === "string"
        ? row.brief
        : (seed?.brief ?? `Brief for ${name}.`),
    specSummary:
      typeof row.specSummary === "string"
        ? row.specSummary
        : (seed?.specSummary ?? "Spec summary will appear here."),
    docs,
    members,
    tasks,
    milestones,
  }
}

export function loadProjects(): Project[] {
  const emptySeed = (): Project[] =>
    isSeedBlank() ? [] : SEED_PROJECTS.map((project) => ({ ...project }))
  try {
    const raw = localStorage.getItem(PROJECTS_KEY)
    if (!raw) return emptySeed()
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return emptySeed()
    }
    const projects = parsed
      .map((item, index) => normalizeProject(item, index))
      .filter((project): project is Project => Boolean(project))
    return projects.length > 0 ? projects : emptySeed()
  } catch {
    return emptySeed()
  }
}

export function persistProjects(projects: Project[]) {
  localStorage.setItem(PROJECTS_KEY, JSON.stringify(projects))
  syncStorageKeyToNest(PROJECTS_KEY, projects)
}

export function getProjectById(id: string): Project | undefined {
  return loadProjects().find((project) => project.id === id)
}

export function upsertProject(project: Project) {
  const projects = loadProjects()
  const index = projects.findIndex((item) => item.id === project.id)
  const next =
    index === -1
      ? [project, ...projects]
      : projects.map((item, i) => (i === index ? project : item))
  persistProjects(next)
  return next
}

export function createEmptyProject(input: {
  name: string
  owner: string
  status: ProjectStatus
  /** Extra team members (owner is always included as role owner). */
  memberIds?: string[]
}): Project {
  const ownerName = input.owner.trim() || "Unassigned"
  const ownerUser =
    DEMO_USERS.find(
      (user) => user.name.toLowerCase() === ownerName.toLowerCase(),
    ) ?? DEMO_USERS[2]

  const extraIds = (input.memberIds ?? []).filter(
    (id) => id !== ownerUser.id && DEMO_USER_BY_ID.has(id),
  )
  const members: ProjectMember[] = [
    { userId: ownerUser.id, role: "owner" },
    ...extraIds.map((userId) => ({
      userId,
      role: "contributor" as const,
    })),
  ]

  return {
    id: crypto.randomUUID(),
    name: input.name.trim(),
    owner: ownerName === "Unassigned" ? ownerUser.name : ownerName,
    ownerId: ownerUser.id,
    status: input.status,
    progress: input.status === "done" ? 100 : 0,
    updatedAt: businessDate(new Date()),
    brief: "",
    specSummary: "",
    docs: [],
    members,
    tasks: [],
    milestones: [],
  }
}

/** True when brief/spec has real content (ignores legacy create-path placeholders). */
export function hasProjectText(value: string | undefined | null) {
  if (!value || !value.trim()) return false
  const trimmed = value.trim()
  if (/^Kickoff brief for /i.test(trimmed)) return false
  if (
    trimmed ===
    "Outline technical approach, constraints, and acceptance criteria."
  ) {
    return false
  }
  return true
}

/** Docs that look like real content (ignores legacy create-path placeholders). */
export function realProjectDocs(project: Project) {
  return project.docs.filter(
    (doc) => doc.summary.trim() !== "Initial brief placeholder.",
  )
}

export function statusLabel(status: ProjectStatus) {
  switch (status) {
    case "planned":
      return "Planned"
    case "active":
      return "Active"
    case "paused":
      return "Paused"
    case "done":
      return "Done"
  }
}

export function memberRoleLabel(role: ProjectMemberRole) {
  switch (role) {
    case "owner":
      return "Owner"
    case "lead":
      return "Lead"
    case "contributor":
      return "Contributor"
    case "viewer":
      return "Viewer"
  }
}

export function milestoneStatusLabel(status: MilestoneStatus) {
  switch (status) {
    case "upcoming":
      return "Upcoming"
    case "in-progress":
      return "In progress"
    case "done":
      return "Done"
  }
}

export function taskStatusLabel(status: ProjectTaskStatus) {
  switch (status) {
    case "todo":
      return "Todo"
    case "in progress":
      return "In progress"
    case "done":
      return "Done"
  }
}

export function taskPriorityLabel(priority: ProjectTaskPriority) {
  switch (priority) {
    case "low":
      return "Low"
    case "medium":
      return "Medium"
    case "high":
      return "High"
    case "critical":
      return "Critical"
  }
}

export function projectTaskCounts(project: Project) {
  const total = project.tasks.length
  const done = project.tasks.filter((task) => task.status === "done").length
  return { total, done, open: total - done }
}
