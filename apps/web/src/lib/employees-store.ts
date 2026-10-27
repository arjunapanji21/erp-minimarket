import { DEMO_USERS } from "@/lib/projects"
import { isSeedBlank } from "@/lib/seed-profile"
import { syncStorageKeyToNest } from "@/lib/business-collections"
import { businessDate } from "@/lib/business-day"


export const EMPLOYEES_STORAGE_KEY = "starter.employees"

export type EmploymentStatus =
  | "active"
  | "on_leave"
  | "contractor"
  | "terminated"

export type Employee = {
  id: string
  name: string
  department: string
  title: string
  status: EmploymentStatus
  /** Optional login account id (DEMO_USERS / team member). Null = no user account. */
  userId: string | null
  email: string
  hiredAt: string
}

export const EMPLOYMENT_STATUSES: {
  label: string
  value: EmploymentStatus
}[] = [
  { label: "Active", value: "active" },
  { label: "On leave", value: "on_leave" },
  { label: "Contractor", value: "contractor" },
  { label: "Terminated", value: "terminated" },
]

export const EMPLOYEE_DEPARTMENTS = [
  "Operations",
  "Finance",
  "Sales",
  "Engineering",
  "Human Resources",
  "Warehouse",
] as const

export function employmentStatusLabel(status: EmploymentStatus): string {
  return (
    EMPLOYMENT_STATUSES.find((item) => item.value === status)?.label ?? status
  )
}

/** Accounts that can be optionally linked from an employee record. */
export function getLinkableUsers(): Array<{ id: string; name: string }> {
  return DEMO_USERS.map((user) => ({ id: user.id, name: user.name }))
}

export function getLinkedUserName(userId: string | null): string | null {
  if (!userId) return null
  return DEMO_USERS.find((user) => user.id === userId)?.name ?? null
}

function createId(): string {
  return `emp_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`
}

function today(): string {
  return businessDate(new Date())
}

export function createSeedEmployees(): Employee[]  {
  if (isSeedBlank()) return []
  return [
    {
      id: "emp_eddie",
      name: "Eddie Lake",
      department: "Operations",
      title: "Operations Director",
      status: "active",
      userId: "1",
      email: "eddie@starter.local",
      hiredAt: "2024-03-01",
    },
    {
      id: "emp_jamik",
      name: "Jamik Tashpulatov",
      department: "Engineering",
      title: "Engineering Lead",
      status: "active",
      userId: "2",
      email: "jamik@starter.local",
      hiredAt: "2024-05-12",
    },
    {
      id: "emp_demo",
      name: "Demo User",
      department: "Sales",
      title: "Account Manager",
      status: "active",
      userId: "3",
      email: "sample.user@example.local",
      hiredAt: "2025-01-08",
    },
    {
      id: "emp_priya",
      name: "Priya Nair",
      department: "Warehouse",
      title: "Shift Supervisor",
      status: "active",
      userId: null,
      email: "priya.nair@starter.local",
      hiredAt: "2025-06-20",
    },
    {
      id: "emp_carlos",
      name: "Carlos Mendes",
      department: "Finance",
      title: "AP Specialist",
      status: "on_leave",
      userId: null,
      email: "carlos.mendes@starter.local",
      hiredAt: "2023-11-14",
    },
    {
      id: "emp_hana",
      name: "Hana Wijaya",
      department: "Human Resources",
      title: "HR Generalist",
      status: "contractor",
      userId: null,
      email: "hana.wijaya@starter.local",
      hiredAt: "2026-02-01",
    },
    {
      id: "emp_alex",
      name: "Alex Rivera",
      department: "Sales",
      title: "Retail Associate",
      status: "active",
      userId: "4",
      email: "alex@starter.local",
      hiredAt: "2026-08-15",
    },
  ]
}

function normalizeEmployee(raw: Partial<Employee> & { id: string }): Employee {
  const status = EMPLOYMENT_STATUSES.some((item) => item.value === raw.status)
    ? (raw.status as EmploymentStatus)
    : "active"
  const userId =
    typeof raw.userId === "string" && raw.userId.trim()
      ? raw.userId.trim()
      : null

  return {
    id: raw.id,
    name: raw.name?.trim() || "Unnamed employee",
    department: raw.department?.trim() || "Operations",
    title: raw.title?.trim() || "Team member",
    status,
    userId,
    email: raw.email?.trim().toLowerCase() || "",
    hiredAt: raw.hiredAt ?? today(),
  }
}

export function loadEmployees(): Employee[] {
  try {
    const raw = localStorage.getItem(EMPLOYEES_STORAGE_KEY)
    if (!raw) return isSeedBlank() ? [] : createSeedEmployees()
    const parsed = JSON.parse(raw) as Array<Partial<Employee> & { id: string }>
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return isSeedBlank() ? [] : createSeedEmployees()
    }
    return parsed.map(normalizeEmployee)
  } catch {
    return isSeedBlank() ? [] : createSeedEmployees()
  }
}

export function persistEmployees(employees: Employee[]) {
  localStorage.setItem(EMPLOYEES_STORAGE_KEY, JSON.stringify(employees))
  syncStorageKeyToNest(EMPLOYEES_STORAGE_KEY, employees)
}

export function createEmployee(
  input: Omit<Employee, "id" | "hiredAt"> & { hiredAt?: string },
): Employee {
  return {
    id: createId(),
    name: input.name.trim(),
    department: input.department.trim(),
    title: input.title.trim(),
    status: input.status,
    userId: input.userId,
    email: input.email.trim().toLowerCase(),
    hiredAt: input.hiredAt ?? today(),
  }
}
