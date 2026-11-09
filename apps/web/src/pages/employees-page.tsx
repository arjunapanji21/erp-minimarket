"use client"

import { useEffect, useMemo, useState, type FormEvent } from "react"
import { Link } from "react-router-dom"
import {
  EllipsisVerticalIcon,
  PlusIcon,
  UserRoundIcon,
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
import { pageSlice } from "@/lib/table-page"
import { Badge } from "@starter/ui/badge"
import { Button } from "@starter/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@starter/ui/dropdown-menu"
import { Input } from "@starter/ui/input"
import { Label } from "@starter/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@starter/ui/select"
import {
  createEmployee,
  EMPLOYEE_DEPARTMENTS,
  EMPLOYMENT_STATUSES,
  employmentStatusLabel,
  getLinkableUsers,
  getLinkedUserName,
  loadEmployees,
  persistEmployees,
  type Employee,
  type EmploymentStatus,
} from "@/lib/employees-store"
import { cn } from "@/lib/utils"
import { useLatestHandlers } from "@/lib/use-latest-handlers"

const columnHelper = createResourceColumnHelper<Employee>()

const NO_ACCOUNT_VALUE = "__none__"

const STATUS_STYLES: Record<EmploymentStatus, string> = {
  active:
    "bg-teal-100/30 text-teal-900 dark:text-teal-200 border-teal-200",
  on_leave: "bg-sky-200/40 text-sky-900 dark:text-sky-100 border-sky-300",
  contractor:
    "bg-amber-100/40 text-amber-950 dark:text-amber-100 border-amber-300",
  terminated: "bg-neutral-300/40 border-neutral-300 text-muted-foreground",
}

type EmployeeFormState = {
  name: string
  department: string
  title: string
  status: EmploymentStatus
  userId: string
  email: string
}

const EMPTY_FORM: EmployeeFormState = {
  name: "",
  department: "Operations",
  title: "",
  status: "active",
  userId: NO_ACCOUNT_VALUE,
  email: "",
}

export function EmployeesPage() {
  const [employees, setEmployees] = useState<Employee[]>([])
  const [query, setQuery] = useState("")
  const [departmentFilters, setDepartmentFilters] = useState<string[]>([])
  const [statusFilters, setStatusFilters] = useState<string[]>([])
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize: 25 })
  const [sheetOpen, setSheetOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<EmployeeFormState>(EMPTY_FORM)

  const linkableUsers = useMemo(() => getLinkableUsers(), [])

  useEffect(() => {
    setEmployees(loadEmployees())
  }, [])

  const departmentOptions = useMemo(
    () =>
      EMPLOYEE_DEPARTMENTS.map((department) => ({
        label: department,
        value: department,
      })),
    [],
  )

  const queryFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return employees
    return employees.filter((employee) => {
      const linked = getLinkedUserName(employee.userId)?.toLowerCase() ?? ""
      return (
        employee.name.toLowerCase().includes(q) ||
        employee.department.toLowerCase().includes(q) ||
        employee.title.toLowerCase().includes(q) ||
        employee.email.toLowerCase().includes(q) ||
        linked.includes(q)
      )
    })
  }, [employees, query])

  const statusFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (employee) =>
          departmentFilters.length === 0 ||
          departmentFilters.includes(employee.department),
      ),
    [queryFiltered, departmentFilters],
  )

  const departmentFacetSource = useMemo(
    () =>
      queryFiltered.filter(
        (employee) =>
          statusFilters.length === 0 ||
          statusFilters.includes(employee.status),
      ),
    [queryFiltered, statusFilters],
  )

  const statusFacets = useMemo(
    () => computeFacetCounts(statusFacetSource, (employee) => employee.status),
    [statusFacetSource],
  )

  const departmentFacets = useMemo(
    () =>
      computeFacetCounts(
        departmentFacetSource,
        (employee) => employee.department,
      ),
    [departmentFacetSource],
  )

  const filtered = useMemo(
    () =>
      queryFiltered.filter(
        (employee) =>
          (departmentFilters.length === 0 ||
            departmentFilters.includes(employee.department)) &&
          (statusFilters.length === 0 ||
            statusFilters.includes(employee.status)),
      ),
    [queryFiltered, departmentFilters, statusFilters],
  )

  const pageRows = useMemo(
    () => pageSlice(filtered, pagination),
    [filtered, pagination],
  )

  const isFiltered =
    query.trim().length > 0 ||
    departmentFilters.length > 0 ||
    statusFilters.length > 0

  function updateEmployees(next: Employee[]) {
    setEmployees(next)
    persistEmployees(next)
  }

  function resetForm() {
    setForm(EMPTY_FORM)
    setEditingId(null)
  }

  function onSheetOpenChange(open: boolean) {
    setSheetOpen(open)
    if (!open) resetForm()
  }

  function openCreateSheet() {
    resetForm()
    setSheetOpen(true)
  }

  function openEditSheet(employee: Employee) {
    setEditingId(employee.id)
    setForm({
      name: employee.name,
      department: employee.department,
      title: employee.title,
      status: employee.status,
      userId: employee.userId ?? NO_ACCOUNT_VALUE,
      email: employee.email,
    })
    setSheetOpen(true)
  }

  function resetFilters() {
    setQuery("")
    setDepartmentFilters([])
    setStatusFilters([])
  }

  function onSaveEmployee(event: FormEvent) {
    event.preventDefault()
    const name = form.name.trim()
    const title = form.title.trim()
    const department = form.department.trim()
    if (!name) {
      toast.error("Nama wajib diisi")
      return
    }
    if (!title) {
      toast.error("Title is required")
      return
    }
    if (!department) {
      toast.error("Departemen wajib diisi")
      return
    }

    const userId =
      form.userId === NO_ACCOUNT_VALUE || !form.userId.trim()
        ? null
        : form.userId.trim()

    if (editingId) {
      updateEmployees(
        employees.map((employee) =>
          employee.id === editingId
            ? {
                ...employee,
                name,
                department,
                title,
                status: form.status,
                userId,
                email: form.email.trim().toLowerCase(),
              }
            : employee,
        ),
      )
      toast.success("Employee updated")
    } else {
      const employee = createEmployee({
        name,
        department,
        title,
        status: form.status,
        userId,
        email: form.email.trim().toLowerCase(),
      })
      updateEmployees([employee, ...employees])
      toast.success("Employee added")
    }

    setSheetOpen(false)
    resetForm()
  }

  function onDelete(id: string) {
    updateEmployees(employees.filter((employee) => employee.id !== id))
    toast.success("Employee removed")
  }

  const rowActions = useLatestHandlers({ onDelete })
  const columns = useMemo(
    () =>
      columnHelper.columns([
        ...resourceBaseColumns<Employee>(),
        columnHelper.accessor("name", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Name" />
          ),
          cell: ({ row }) => (
            <span className="font-medium">{row.original.name}</span>
          ),
          enableHiding: false,
        }),
        columnHelper.accessor("department", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Department" />
          ),
          cell: ({ row }) => row.original.department,
        }),
        columnHelper.accessor("title", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Title" />
          ),
          cell: ({ row }) => row.original.title,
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
              {employmentStatusLabel(row.original.status)}
            </Badge>
          ),
        }),
        columnHelper.accessor("userId", {
          header: ({ column }) => (
            <ResourceColumnHeader column={column} title="Linked user" />
          ),
          cell: ({ row }) => {
            const linked = getLinkedUserName(row.original.userId)
            if (!linked) {
              return (
                <span className="text-muted-foreground text-sm">No account</span>
              )
            }
            return <span className="text-sm">{linked}</span>
          },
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
                  <span className="sr-only">Open menu</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-40">
                <DropdownMenuItem onClick={() => openEditSheet(row.original)}>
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
    [employees, rowActions],
  )

  return (
    <div className="flex flex-1 flex-col gap-4 p-4 sm:gap-6 md:p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="max-w-2xl space-y-1">
          <h2 className="text-2xl font-bold tracking-tight">
            Employee Directory
          </h2>
          <p className="text-muted-foreground">
            HR people master — employment records can exist without a login.
            Manage accounts and roles separately in{" "}
            <Link
              to="/settings?tab=users"
              className="text-foreground underline underline-offset-4"
            >
              Users &amp; Roles
            </Link>
            .
          </p>
        </div>
        <Button type="button" onClick={openCreateSheet}>
          <PlusIcon data-icon="inline-start" />
          Add employee
        </Button>
      </div>

      <ResourceDataTable
        data={pageRows}
        columns={columns}
        searchValue={query}
        onSearchChange={setQuery}
        searchPlaceholder="Filter employees..."
        initialPageSize={25}
        pageSizes={[10, 25, 50, 100]}
        manualPagination
        rowCount={filtered.length}
        pagination={pagination}
        onPaginationChange={setPagination}
        showToolbarAddButton={false}
        batchEntityName="employee"
        filterSlot={
          <div className="flex flex-wrap items-center gap-2">
            <DataTableFacetedFilter
              title="Department"
              options={departmentOptions}
              value={departmentFilters}
              onValueChange={setDepartmentFilters}
              facets={departmentFacets}
            />
            <DataTableFacetedFilter
              title="Status"
              options={EMPLOYMENT_STATUSES}
              value={statusFilters}
              onValueChange={setStatusFilters}
              facets={statusFacets}
            />
            {isFiltered ? (
              <DataTableToolbarReset onReset={resetFilters} />
            ) : null}
          </div>
        }
      />

      <CreateSheet
        open={sheetOpen}
        onOpenChange={onSheetOpenChange}
        title={editingId ? "Edit employee" : "New employee"}
        description="People records are independent of login accounts. Link a user only when they need system access."
        footer={
          <CreateSheetSubmit form="employee-form">
            <UserRoundIcon />
            {editingId ? "Save changes" : "Add employee"}
          </CreateSheetSubmit>
        }
      >
        <form
          id="employee-form"
          className="grid gap-4"
          onSubmit={onSaveEmployee}
        >
          <div className="grid gap-2">
            <Label htmlFor="emp-name">Name</Label>
            <Input
              id="emp-name"
              value={form.name}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, name: e.target.value }))
              }
              placeholder="e.g. Priya Nair"
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="emp-title">Title</Label>
            <Input
              id="emp-title"
              value={form.title}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, title: e.target.value }))
              }
              placeholder="e.g. Shift Supervisor"
            />
          </div>
          <div className="grid gap-2">
            <Label>Department</Label>
            <Select
              value={form.department}
              onValueChange={(value) =>
                setForm((prev) => ({ ...prev, department: value }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Department" />
              </SelectTrigger>
              <SelectContent>
                {EMPLOYEE_DEPARTMENTS.map((department) => (
                  <SelectItem key={department} value={department}>
                    {department}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label>Employment status</Label>
            <Select
              value={form.status}
              onValueChange={(value) =>
                setForm((prev) => ({
                  ...prev,
                  status: value as EmploymentStatus,
                }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                {EMPLOYMENT_STATUSES.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="emp-email">Work email</Label>
            <Input
              id="emp-email"
              type="email"
              value={form.email}
              onChange={(e) =>
                setForm((prev) => ({ ...prev, email: e.target.value }))
              }
              placeholder="optional contact email"
            />
          </div>
          <div className="grid gap-2">
            <Label>Linked user account</Label>
            <Select
              value={form.userId}
              onValueChange={(value) =>
                setForm((prev) => ({ ...prev, userId: value }))
              }
            >
              <SelectTrigger className="w-full">
                <SelectValue placeholder="No account" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_ACCOUNT_VALUE}>No account</SelectItem>
                {linkableUsers.map((user) => (
                  <SelectItem key={user.id} value={user.id}>
                    {user.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              Leave as “No account” when the person should not have a login.
            </p>
          </div>
        </form>
      </CreateSheet>
    </div>
  )
}
