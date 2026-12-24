"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { StatusBadge, priorityTone, requestStatusKey } from "@/components/ui/status-badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { KanbanBoard } from "@/components/dashboard/kanban-board"
import { KanbanBoardSkeleton } from "@/components/dashboard/page-skeleton"
import { PageHeader } from "@/components/ui/page-header"
import { EmptyState } from "@/components/EmptyState"
import { NumberedCode } from "@/components/ui/typography-helpers"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { toast } from "sonner"
import { Label } from "@/components/ui/label"
import { Search, LayoutGrid, List, MoreHorizontal, Plus, SlidersHorizontal } from "lucide-react"
import {
  adminRequestFilterCategories,
  getPriorityLabel,
  getRequestCategoryLabel,
  getRequestStatusLabel,
  plannedTaskCategories,
} from "@/lib/labels"
import { ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"
import {
  UNASSIGNED_ASSIGNEE_FILTER,
  buildAssigneeFilterOptions,
  buildCategoryFilterOptions,
  buildDepartmentFilterOptions,
  filterAdminRequests,
} from "@/lib/requests/board-filters"
import { formatRequestNumber } from "@/lib/requests/number"
import { requestStatusGroup } from "@/lib/requests/status-view"

type RequestItem = {
  id: string
  number?: number | null
  subject: string
  description: string
  category: string
  priority: "high" | "medium" | "low"
  // Статус в нижнем регистре, включая статусы машины состояний Этапа 2 (lib/requests/status-view.ts)
  status: string
  createdAt: string
  slaDeadline?: string
  isPlanned?: boolean
  recurrence?: "NONE" | "WEEKLY" | "MONTHLY"
  authorName: string | null
  authorId?: string | null
  tenantId?: string | null
  assignedToId?: string | null
  assignedToName?: string | null
  departmentId?: string | null
  departmentName?: string | null
  premise: { title: string } | null
}

type EmployeeOption = {
  id: string
  name: string
  role: string
  departmentId?: string | null
}

type DepartmentOption = {
  id: string
  name: string
}

type PremiseOption = {
  id: string
  label: string
}

const emptyCreateForm = {
  premiseId: "",
  category: "INSPECTION",
  templateId: "",
  priority: "medium",
  subject: "",
  description: "",
  assigneeId: "none",
  slaDeadline: "",
  recurrence: "NONE",
}

function roleSuffix(role: string) {
  return role === "DEPT_HEAD" ? ` — ${ROLE_LABELS[role as ProductionRole]}` : ""
}

function toDatetimeLocal(value?: string) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  const offset = date.getTimezoneOffset()
  return new Date(date.getTime() - offset * 60_000).toISOString().slice(0, 16)
}

export default function AdminRequestsPage() {
  const router = useRouter()
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [priorityFilter, setPriorityFilter] = useState<string>("all")
  const [categoryFilter, setCategoryFilter] = useState<string>("all")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [tenantFilter, setTenantFilter] = useState<string>("all")
  const [departmentFilter, setDepartmentFilter] = useState<string>("all")
  const [assigneeFilter, setAssigneeFilter] = useState<string>("all")
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [viewMode, setViewMode] = useState<"kanban" | "table">("kanban")
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")

  // Диалог назначения исполнителя и SLA (ТЗ 4.3)
  const [canAssign, setCanAssign] = useState(false)
  const [assignRequestId, setAssignRequestId] = useState<string | null>(null)
  const [employees, setEmployees] = useState<EmployeeOption[]>([])
  const [departments, setDepartments] = useState<DepartmentOption[]>([])
  const [premiseOptions, setPremiseOptions] = useState<PremiseOption[]>([])
  const [templates, setTemplates] = useState<Array<{ id: string; name: string; category: string; fields: Array<{ key: string; label: string; type: string; required?: boolean; options?: string[] }> }>>([])
  const [createFieldValues, setCreateFieldValues] = useState<Record<string, string>>({})
  const [assigneeId, setAssigneeId] = useState<string>("none")
  const [deadline, setDeadline] = useState("")
  const [isAssignSaving, setIsAssignSaving] = useState(false)
  const [assignError, setAssignError] = useState("")

  // Диалог создания плановой/служебной задачи
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState(emptyCreateForm)
  const [isCreateSaving, setIsCreateSaving] = useState(false)
  const [createError, setCreateError] = useState("")

  const loadRequests = useCallback(async () => {
    try {
      setIsLoading(true)
      setError("")
      const response = await fetch("/api/requests", { cache: "no-store" })
      const data = await response.json()

      if (!response.ok) {
        setError(data.error || "Не удалось загрузить заявки")
        return
      }

      setRequests(data.requests || [])
    } catch {
      setError("Не удалось загрузить заявки")
    } finally {
      setIsLoading(false)
    }
  }, [])

  // Сотрудники (исполнители) и помещения — для диалогов назначения и создания задач
  const loadReferenceData = useCallback(async () => {
    try {
      const [assigneesResponse, buildingsResponse, templatesResponse] = await Promise.all([
        fetch("/api/helpdesk/assignees", { credentials: "include", cache: "no-store" }),
        fetch("/api/helpdesk/premises", { credentials: "include", cache: "no-store" }),
        fetch("/api/request-templates", { credentials: "include", cache: "no-store" }),
      ])
      const assigneesData = await assigneesResponse.json().catch(() => ({}))
      const buildingsData = await buildingsResponse.json().catch(() => ({}))

      if (assigneesResponse.ok) {
        setCanAssign(true)
        setEmployees((assigneesData.assignees ?? []) as EmployeeOption[])
        setDepartments((assigneesData.departments ?? []) as DepartmentOption[])
      } else {
        setCanAssign(false)
      }

      if (buildingsResponse.ok) {
        const options: PremiseOption[] = ((buildingsData.premises ?? []) as { id: string; title: string }[]).map(
          (premise) => ({ id: premise.id, label: premise.title }),
        )
        setPremiseOptions(options)
      }
      if (templatesResponse.ok) {
        const templatesData = await templatesResponse.json().catch(() => ({}))
        setTemplates((templatesData.templates ?? []) as typeof templates)
      }
    } catch {
      /* справочники не критичны для просмотра доски */
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void loadRequests()
    void loadReferenceData()
  }, [loadRequests, loadReferenceData])

  const handleStatusChange = async (requestId: string, newStatus: string, options?: { silent?: boolean }) => {
    const previousRequests = requests
    const previousStatus = previousRequests.find((request) => request.id === requestId)?.status
    setError("")
    setRequests((prev) => prev.map((request) => (request.id === requestId ? { ...request, status: newStatus } : request)))

    try {
      const response = await fetch(`/api/requests/${requestId}/status`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      })
      const data = await response.json()

      if (!response.ok) {
        setRequests(previousRequests)
        const message = data.error || "Не удалось обновить статус"
        setError(message)
        toast.error(message)
        return
      }

      setRequests((prev) => prev.map((request) => (request.id === requestId ? data.request : request)))
      if (!options?.silent) {
        const previousGroup = previousStatus ? requestStatusGroup(previousStatus) : null
        toast.success(`Статус обновлён: ${getRequestStatusLabel(data.request?.status ?? newStatus)}`, {
          action:
            previousGroup && previousGroup !== newStatus
              ? {
                  label: "Отменить",
                  onClick: () => {
                    void handleStatusChange(requestId, previousGroup, { silent: true })
                  },
                }
              : undefined,
        })
      }
    } catch {
      setRequests(previousRequests)
      setError("Не удалось обновить статус")
      toast.error("Не удалось обновить статус")
    }
  }

  const filteredRequests = useMemo(() => {
    return filterAdminRequests(requests, {
      searchQuery,
      priorityFilter,
      categoryFilter,
      statusFilter,
      tenantFilter,
      departmentFilter,
      assigneeFilter,
    })
  }, [requests, searchQuery, priorityFilter, categoryFilter, statusFilter, tenantFilter, departmentFilter, assigneeFilter])

  // Арендаторы для фильтра берутся из видимых заявок: полный список пользователей доступен только администратору.
  const tenants = useMemo(() => {
    const seen = new Map<string, string>()
    for (const request of requests) {
      const id = request.authorId ?? request.tenantId
      if (id && request.authorName && !seen.has(id)) seen.set(id, request.authorName)
    }
    return [...seen].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ru"))
  }, [requests])

  const categories = useMemo(
    () => buildCategoryFilterOptions(requests, adminRequestFilterCategories),
    [requests],
  )

  const departmentOptions = useMemo(
    () => buildDepartmentFilterOptions(requests, departments),
    [requests, departments],
  )

  const assigneeOptions = useMemo(
    () => buildAssigneeFilterOptions(requests, employees, departmentFilter),
    [requests, employees, departmentFilter],
  )

  const handleDepartmentFilterChange = (nextDepartment: string) => {
    setDepartmentFilter(nextDepartment)
    if (assigneeFilter !== "all" && assigneeFilter !== UNASSIGNED_ASSIGNEE_FILTER) {
      const nextAssignees = buildAssigneeFilterOptions(requests, employees, nextDepartment)
      if (!nextAssignees.some((item) => item.id === assigneeFilter)) {
        setAssigneeFilter("all")
      }
    }
  }

  const getStatusBadge = (status: string) => (
    <StatusBadge status={requestStatusKey(status)}>
      {getRequestStatusLabel(status)}
    </StatusBadge>
  )

  const getPriorityBadge = (priority: string) => (
    <StatusBadge tone={priorityTone(priority)}>
      {getPriorityLabel(priority)}
    </StatusBadge>
  )

  const openRequest = (requestId: string) => {
    router.push(`/dashboard/requests/${requestId}`)
  }

  const openAssignDialog = async (requestId: string) => {
    const target = requests.find((item) => item.id === requestId)
    setAssignRequestId(requestId)
    setAssigneeId(target?.assignedToId ?? "none")
    setDeadline(toDatetimeLocal(target?.slaDeadline))
    setAssignError("")

    if (employees.length === 0) {
      try {
        const response = await fetch("/api/helpdesk/assignees", { credentials: "include", cache: "no-store" })
        const data = await response.json().catch(() => ({}))
        if (!response.ok) {
          setAssignError(data.error || "Не удалось загрузить список сотрудников")
          return
        }
        setEmployees((data.assignees ?? []) as EmployeeOption[])
      } catch {
        setAssignError("Не удалось загрузить список сотрудников")
      }
    }
  }

  const handleAssignSave = async () => {
    if (!assignRequestId) return

    try {
      setIsAssignSaving(true)
      setAssignError("")

      const payload: { assignedToId: string | null; slaDeadline?: string } = {
        assignedToId: assigneeId === "none" ? null : assigneeId,
      }

      if (deadline) {
        payload.slaDeadline = new Date(deadline).toISOString()
      }

      const response = await fetch(`/api/requests/${assignRequestId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(payload),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setAssignError(data.error || "Не удалось сохранить назначение")
        return
      }

      if (data.request) {
        setRequests((prev) =>
          prev.map((item) => (item.id === assignRequestId ? data.request : item)),
        )
      }

      setAssignRequestId(null)
      toast.success("Исполнитель и срок сохранены")
    } catch {
      setAssignError("Не удалось сохранить назначение")
    } finally {
      setIsAssignSaving(false)
    }
  }

  const openCreateDialog = () => {
    setCreateForm({ ...emptyCreateForm, premiseId: premiseOptions[0]?.id ?? "" })
    setCreateError("")
    setIsCreateOpen(true)
  }

  const handleCreateTask = async () => {
    if (!createForm.premiseId) {
      setCreateError("Выберите помещение или объект.")
      return
    }
    if (!createForm.subject.trim()) {
      setCreateError("Заполните тему задачи.")
      return
    }

    try {
      setIsCreateSaving(true)
      setCreateError("")

      const descriptionParts = [
        createForm.description.trim(),
        ...(templates.find((item) => item.id === createForm.templateId)?.fields ?? [])
          .map((field) => {
            const value = createFieldValues[field.key]?.trim()
            return value ? `${field.label}: ${value}` : null
          })
          .filter((value): value is string => Boolean(value)),
      ].filter(Boolean)
      const description = descriptionParts.join(String.fromCharCode(10))

      const response = await fetch("/api/requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          premiseId: createForm.premiseId,
          type: createForm.category,
          priority: createForm.priority,
          subject: createForm.subject.trim(),
          description,
          isPlanned: true,
          recurrence: createForm.recurrence,
          assignedToId: createForm.assigneeId === "none" ? undefined : createForm.assigneeId,
          slaDeadline: createForm.slaDeadline ? new Date(createForm.slaDeadline).toISOString() : undefined,
        }),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setCreateError(data.error || "Не удалось создать задачу")
        return
      }

      setIsCreateOpen(false)
      toast.success("Плановая задача создана")
      await loadRequests()
    } catch {
      setCreateError("Не удалось создать задачу")
    } finally {
      setIsCreateSaving(false)
    }
  }

  const advanceStatus = (request: RequestItem) => {
    const group = requestStatusGroup(request.status)
    const nextStatus =
      group === "new"
        ? "in_progress"
        : group === "in_progress"
          ? "done"
          : group === "rejected"
            ? "new"
            : "in_progress"

    void handleStatusChange(request.id, nextStatus)
  }

  const activeFiltersCount =
    (priorityFilter !== "all" ? 1 : 0) +
    (categoryFilter !== "all" ? 1 : 0) +
    (statusFilter !== "all" ? 1 : 0) +
    (tenantFilter !== "all" ? 1 : 0) +
    (departmentFilter !== "all" ? 1 : 0) +
    (assigneeFilter !== "all" ? 1 : 0)

  const resetAllFilters = () => {
    setPriorityFilter("all")
    setCategoryFilter("all")
    setStatusFilter("all")
    setTenantFilter("all")
    setDepartmentFilter("all")
    setAssigneeFilter("all")
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Заявки"
        description="Управление заявками арендаторов"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button className="rounded-full" onClick={openCreateDialog}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Создать задачу
            </Button>
            <div className="flex items-center gap-1 rounded-full border border-border p-1">
              <Button
                variant={viewMode === "kanban" ? "secondary" : "ghost"}
                size="icon"
                className="rounded-full"
                onClick={() => setViewMode("kanban")}
                aria-label="Канбан"
                aria-pressed={viewMode === "kanban"}
              >
                <LayoutGrid className="h-4 w-4" aria-hidden="true" />
              </Button>
              <Button
                variant={viewMode === "table" ? "secondary" : "ghost"}
                size="icon"
                className="rounded-full"
                onClick={() => setViewMode("table")}
                aria-label="Таблица"
                aria-pressed={viewMode === "table"}
              >
                <List className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>
          </div>
        }
      />

      {/* Строка поиска + мобильная кнопка шторки фильтров (<md) + встроенные фильтры (≥md) */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2.5">
          <div className="relative min-w-0 flex-1 md:min-w-[220px]">
            <Search className="absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" aria-hidden="true" />
            <Input
              placeholder="Поиск заявок... (№ 1024 или тема)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="min-h-11 pl-10 text-base md:text-sm"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 shrink-0 gap-2 md:hidden"
            onClick={() => setFiltersOpen(true)}
            data-testid="mobile-filters-trigger"
          >
            <SlidersHorizontal className="size-4" aria-hidden="true" />
            Фильтры{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ""}
          </Button>
          {activeFiltersCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              className="hidden min-h-11 shrink-0 md:inline-flex"
              onClick={resetAllFilters}
            >
              Сбросить ({activeFiltersCount})
            </Button>
          ) : null}
        </div>

        <div className="hidden flex-wrap items-center gap-2.5 md:flex">
          <Select value={priorityFilter} onValueChange={setPriorityFilter}>
            <SelectTrigger className="min-h-11 w-[190px]" aria-label="Приоритет">
              <SelectValue placeholder="Приоритет" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все приоритеты</SelectItem>
              <SelectItem value="low">Низкий</SelectItem>
              <SelectItem value="medium">Средний</SelectItem>
              <SelectItem value="high">Высокий</SelectItem>
            </SelectContent>
          </Select>
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger className="min-h-11 w-[205px]" title="Категория" aria-label="Категория">
              <SelectValue placeholder="Категория" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все категории</SelectItem>
              {categories.map((category) => (
                <SelectItem key={category} value={category}>
                  {getRequestCategoryLabel(category)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={setStatusFilter}>
            <SelectTrigger className="min-h-11 w-[165px]" title="Статус" aria-label="Статус">
              <SelectValue placeholder="Статус" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все статусы</SelectItem>
              <SelectItem value="new">Новая</SelectItem>
              <SelectItem value="in_progress">В работе</SelectItem>
              <SelectItem value="done">Выполнена</SelectItem>
              <SelectItem value="rejected">Отклонена</SelectItem>
            </SelectContent>
          </Select>
          <Select value={tenantFilter} onValueChange={setTenantFilter}>
            <SelectTrigger className="min-h-11 w-[185px]" title="Арендатор" aria-label="Арендатор">
              <SelectValue placeholder="Арендатор" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Все арендаторы</SelectItem>
              {tenants.map((tenant) => (
                <SelectItem key={tenant.id} value={tenant.id} title={tenant.name}>
                  <span className="block max-w-[200px] truncate">{tenant.name}</span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <select
            aria-label="Подразделение"
            title="Подразделение"
            data-testid="filter-department"
            className="select-native w-[195px] min-w-0 text-sm"
            value={departmentFilter}
            onChange={(e) => handleDepartmentFilterChange(e.target.value)}
          >
            <option value="all">Все подразделения</option>
            {departmentOptions.map((department) => (
              <option key={department.id} value={department.id}>
                {department.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Исполнитель"
            title="Исполнитель"
            data-testid="filter-assignee"
            className="select-native w-[195px] min-w-0 text-sm"
            value={assigneeFilter}
            onChange={(e) => setAssigneeFilter(e.target.value)}
          >
            <option value="all">Все исполнители</option>
            <option value={UNASSIGNED_ASSIGNEE_FILTER}>Не назначен</option>
            {assigneeOptions.map((assignee) => (
              <option key={assignee.id} value={assignee.id}>
                {assignee.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent side="right" className="flex w-full max-w-sm flex-col gap-0 overflow-hidden p-0">
          <SheetHeader className="border-b border-border/70 px-4 py-4">
            <SheetTitle>Фильтры заявок</SheetTitle>
            <SheetDescription>Отберите заявки по параметрам, подразделению или исполнителю.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            <div className="space-y-1.5">
              <Label>Приоритет</Label>
              <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                <SelectTrigger className="min-h-11 w-full text-base">
                  <SelectValue placeholder="Приоритет" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Все приоритеты</SelectItem>
                  <SelectItem value="low">Низкий</SelectItem>
                  <SelectItem value="medium">Средний</SelectItem>
                  <SelectItem value="high">Высокий</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Категория</Label>
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="min-h-11 w-full text-base">
                  <SelectValue placeholder="Категория" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Все категории</SelectItem>
                  {categories.map((category) => (
                    <SelectItem key={category} value={category}>
                      {getRequestCategoryLabel(category)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Статус</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="min-h-11 w-full text-base">
                  <SelectValue placeholder="Статус" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Все статусы</SelectItem>
                  <SelectItem value="new">Новая</SelectItem>
                  <SelectItem value="in_progress">В работе</SelectItem>
                  <SelectItem value="done">Выполнена</SelectItem>
                  <SelectItem value="rejected">Отклонена</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Арендатор</Label>
              <Select value={tenantFilter} onValueChange={setTenantFilter}>
                <SelectTrigger className="min-h-11 w-full text-base">
                  <SelectValue placeholder="Арендатор" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Все арендаторы</SelectItem>
                  {tenants.map((tenant) => (
                    <SelectItem key={tenant.id} value={tenant.id} title={tenant.name}>
                      <span className="block max-w-[220px] truncate">{tenant.name}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mobile-filter-department">Подразделение</Label>
              <select
                id="mobile-filter-department"
                data-testid="mobile-filter-department"
                className="select-native w-full min-w-0 text-base"
                value={departmentFilter}
                onChange={(e) => handleDepartmentFilterChange(e.target.value)}
              >
                <option value="all">Все подразделения</option>
                {departmentOptions.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="mobile-filter-assignee">Исполнитель</Label>
              <select
                id="mobile-filter-assignee"
                data-testid="mobile-filter-assignee"
                className="select-native w-full min-w-0 text-base"
                value={assigneeFilter}
                onChange={(e) => setAssigneeFilter(e.target.value)}
              >
                <option value="all">Все исполнители</option>
                <option value={UNASSIGNED_ASSIGNEE_FILTER}>Не назначен</option>
                {assigneeOptions.map((assignee) => (
                  <option key={assignee.id} value={assignee.id}>
                    {assignee.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <SheetFooter className="flex-row gap-2 border-t border-border/70 px-4 py-3">
            {activeFiltersCount > 0 ? (
              <Button type="button" variant="outline" className="min-h-11 flex-1" onClick={resetAllFilters}>
                Сбросить
              </Button>
            ) : null}
            <Button type="button" className="min-h-11 flex-1" onClick={() => setFiltersOpen(false)}>
              Показать ({filteredRequests.length})
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      {error && (
        <div role="alert" className="rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {isLoading ? (
        <KanbanBoardSkeleton />
      ) : filteredRequests.length === 0 ? (
        <EmptyState
          icon={Search}
          title="Заявки не найдены"
          description="Попробуйте изменить фильтры или дождитесь новых обращений."
        />
      ) : viewMode === "kanban" ? (
        <KanbanBoard
          detailBase="/admin/requests"
          requests={filteredRequests}
          onStatusChange={handleStatusChange}
          onAssign={canAssign ? (requestId) => void openAssignDialog(requestId) : undefined}
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Заявка</TableHead>
                  <TableHead>Категория</TableHead>
                  <TableHead>Приоритет</TableHead>
                  <TableHead>Статус</TableHead>
                  <TableHead>Автор</TableHead>
                  <TableHead>Дата</TableHead>
                  <TableHead className="w-[50px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredRequests.map((request) => (
                  <TableRow key={request.id}>
                    <TableCell>
                      <div>
                        <p className="text-sm text-muted-foreground">
                          <NumberedCode value={formatRequestNumber(request.number, request.id)} />
                        </p>
                        <p className="font-medium text-foreground">{request.subject}</p>
                        <p className="text-sm text-muted-foreground line-clamp-1">{request.description}</p>
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{getRequestCategoryLabel(request.category)}</TableCell>
                    <TableCell>{getPriorityBadge(request.priority)}</TableCell>
                    <TableCell>{getStatusBadge(request.status)}</TableCell>
                    <TableCell className="text-muted-foreground">
                      <p>{request.authorName || "—"}</p>
                      {request.assignedToName && (
                        <p className="text-sm">Исп.: {request.assignedToName}</p>
                      )}
                      {request.departmentName && (
                        <p className="text-sm">{request.departmentName}</p>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{new Date(request.createdAt).toLocaleDateString("ru-RU")}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="size-11" aria-label="Действия с заявкой">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openRequest(request.id)}>Просмотр</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => advanceStatus(request)}>Изменить статус</DropdownMenuItem>
                          {canAssign ? (
                            <DropdownMenuItem onClick={() => void openAssignDialog(request.id)}>
                              Назначить / срок
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {/* ТЗ 4.3: назначение исполнителя из списка сотрудников + установка SLA */}
      <Dialog
        open={assignRequestId !== null}
        onOpenChange={(open) => {
          if (!open) setAssignRequestId(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Назначение и срок исполнения</DialogTitle>
            <DialogDescription>
              Выберите ответственного сотрудника и установите нормативный срок
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {assignError && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {assignError}
              </div>
            )}

            <div className="space-y-2">
              <Label>Исполнитель</Label>
              <Select value={assigneeId} onValueChange={setAssigneeId}>
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Выберите сотрудника" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Не назначен</SelectItem>
                  {employees.map((employee) => (
                    <SelectItem key={employee.id} value={employee.id}>
                      {employee.name}
                      {roleSuffix(employee.role)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="sla-deadline">Нормативный срок</Label>
              <Input
                id="sla-deadline"
                type="datetime-local"
                value={deadline}
                onChange={(e) => setDeadline(e.target.value)}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setAssignRequestId(null)}>
              Отмена
            </Button>
            <Button onClick={() => void handleAssignSave()} disabled={isAssignSaving}>
              {isAssignSaving ? "Сохранение…" : "Сохранить"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Создание плановой/служебной задачи (обход объектов, регламентное ТО) */}
      <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
        <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Новая задача</DialogTitle>
            <DialogDescription>
              Плановая или служебная задача для сотрудников — обход объекта, ТО, разовое поручение
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {createError && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {createError}
              </div>
            )}

            <div className="space-y-2">
              <Label>Помещение / объект *</Label>
              <Select
                value={createForm.premiseId}
                onValueChange={(value) => setCreateForm((c) => ({ ...c, premiseId: value }))}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="Выберите помещение" />
                </SelectTrigger>
                <SelectContent>
                  {premiseOptions.map((option) => (
                    <SelectItem key={option.id} value={option.id} title={option.label}>
                      <span className="block max-w-[280px] truncate">{option.label}</span>
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Категория</Label>
                <Select
                  value={createForm.category}
                  onValueChange={(value) => setCreateForm((c) => ({ ...c, category: value }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {plannedTaskCategories.map((category) => (
                      <SelectItem key={category} value={category}>
                        {getRequestCategoryLabel(category)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Приоритет</Label>
                <Select
                  value={createForm.priority}
                  onValueChange={(value) => setCreateForm((c) => ({ ...c, priority: value }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="high">Высокий</SelectItem>
                    <SelectItem value="medium">Средний</SelectItem>
                    <SelectItem value="low">Низкий</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label>Шаблон</Label>
              <select
                className="select-native w-full min-w-0"
                value={createForm.templateId}
                onChange={(e) => {
                  const template = templates.find((item) => item.id === e.target.value)
                  setCreateForm((c) => ({ ...c, templateId: e.target.value, category: template?.category || c.category, subject: template?.name || c.subject }))
                  setCreateFieldValues({})
                }}
              >
                <option value="">Без шаблона</option>
                {templates.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </div>
            {templates.find((item) => item.id === createForm.templateId)?.fields.map((field) => (
              <div key={field.key} className="space-y-2">
                <Label>{field.label}{field.required ? " *" : ""}</Label>
                <Input
                  className="w-full min-w-0"
                  type={field.type === "number" ? "number" : field.type === "date" ? "date" : "text"}
                  value={createFieldValues[field.key] ?? ""}
                  onChange={(e) => setCreateFieldValues((current) => ({ ...current, [field.key]: e.target.value }))}
                />
              </div>
            ))}
            <div className="space-y-2">
              <Label htmlFor="task-subject">Тема *</Label>
              <Input
                id="task-subject"
                placeholder="Например: Еженедельный обход корпуса"
                value={createForm.subject}
                onChange={(e) => setCreateForm((c) => ({ ...c, subject: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="task-description">Описание *</Label>
              <Textarea
                id="task-description"
                rows={3}
                placeholder="Что нужно сделать, на что обратить внимание…"
                value={createForm.description}
                onChange={(e) => setCreateForm((c) => ({ ...c, description: e.target.value }))}
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Исполнитель</Label>
                <Select
                  value={createForm.assigneeId}
                  onValueChange={(value) => setCreateForm((c) => ({ ...c, assigneeId: value }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="Не назначен" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Не назначен</SelectItem>
                    {employees.map((employee) => (
                      <SelectItem key={employee.id} value={employee.id}>
                        {employee.name}
                        {roleSuffix(employee.role)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Повторение</Label>
                <Select
                  value={createForm.recurrence}
                  onValueChange={(value) => setCreateForm((c) => ({ ...c, recurrence: value }))}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="NONE">Разовая</SelectItem>
                    <SelectItem value="WEEKLY">Еженедельно</SelectItem>
                    <SelectItem value="MONTHLY">Ежемесячно</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="task-sla">Нормативный срок</Label>
              <Input
                id="task-sla"
                type="datetime-local"
                value={createForm.slaDeadline}
                onChange={(e) => setCreateForm((c) => ({ ...c, slaDeadline: e.target.value }))}
              />
              <p className="text-xs text-muted-foreground">
                Для повторяющихся задач следующая итерация создаётся автоматически при завершении.
              </p>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsCreateOpen(false)}>
              Отмена
            </Button>
            <Button onClick={() => void handleCreateTask()} disabled={isCreateSaving}>
              {isCreateSaving ? "Создание…" : "Создать задачу"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
