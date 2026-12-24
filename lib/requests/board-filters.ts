import { filterHelpdeskHistory } from "@/lib/helpdesk-history"
import { matchesRequestSearch } from "@/lib/requests/number"

export const UNASSIGNED_ASSIGNEE_FILTER = "unassigned"

export type RequestFilterOption = {
  id: string
  name: string
}

export type FilterableAssigneeOption = {
  id: string
  name: string
  departmentId?: string | null
}

export type FilterableBoardRequest = {
  id: string
  number?: number | null
  subject: string
  description: string
  category: string
  priority: string
  status: string
  authorId?: string | null
  tenantId?: string | null
  authorName: string | null
  assignedToId?: string | null
  assignedToName?: string | null
  departmentId?: string | null
  departmentName?: string | null
  premise?: { title: string } | null
}

export type AdminRequestBoardFilters = {
  searchQuery: string
  priorityFilter: string
  categoryFilter: string
  statusFilter: string
  tenantFilter: string
  departmentFilter: string
  assigneeFilter: string
}

export function normalizeCategoryKey(value: string | null | undefined): string {
  return (value ?? "").trim().toUpperCase()
}

export function buildDepartmentFilterOptions(
  requests: readonly FilterableBoardRequest[],
  activeDepartments: readonly RequestFilterOption[],
): RequestFilterOption[] {
  const seen = new Map<string, string>()
  for (const department of activeDepartments) {
    if (department.id && department.name && !seen.has(department.id)) {
      seen.set(department.id, department.name)
    }
  }
  for (const request of requests) {
    if (request.departmentId && request.departmentName && !seen.has(request.departmentId)) {
      seen.set(request.departmentId, request.departmentName)
    }
  }
  return [...seen.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, "ru"))
}

export function buildAssigneeFilterOptions(
  requests: readonly FilterableBoardRequest[],
  employees: readonly FilterableAssigneeOption[],
  departmentFilter: string,
): RequestFilterOption[] {
  const seen = new Map<string, string>()
  const filterByDepartment = departmentFilter !== "all"

  for (const employee of employees) {
    if (!employee.id || !employee.name) continue
    if (filterByDepartment && employee.departmentId !== departmentFilter) continue
    if (!seen.has(employee.id)) seen.set(employee.id, employee.name)
  }

  for (const request of requests) {
    if (!request.assignedToId || !request.assignedToName) continue
    if (filterByDepartment && request.departmentId !== departmentFilter) continue
    if (!seen.has(request.assignedToId)) seen.set(request.assignedToId, request.assignedToName)
  }

  return [...seen.entries()]
    .map(([id, name]) => ({ id, name }))
    .sort((left, right) => left.name.localeCompare(right.name, "ru"))
}

export function buildCategoryFilterOptions(
  requests: readonly FilterableBoardRequest[],
  standardCategories: readonly string[],
): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const category of standardCategories) {
    const key = normalizeCategoryKey(category)
    if (key && !seen.has(key)) {
      seen.add(key)
      result.push(key)
    }
  }
  for (const request of requests) {
    const key = normalizeCategoryKey(request.category)
    if (key && !seen.has(key)) {
      seen.add(key)
      result.push(key)
    }
  }
  return result
}

export function filterAdminRequests<T extends FilterableBoardRequest>(
  requests: readonly T[],
  filters: AdminRequestBoardFilters,
): T[] {
  const normalizedCategoryFilter = normalizeCategoryKey(filters.categoryFilter)
  return filterHelpdeskHistory([...requests], filters.statusFilter).filter((request) => {
    const matchesSearch = matchesRequestSearch(request, filters.searchQuery)
    const matchesPriority = filters.priorityFilter === "all" || request.priority === filters.priorityFilter
    const matchesCategory =
      filters.categoryFilter === "all" || normalizeCategoryKey(request.category) === normalizedCategoryFilter
    const matchesTenant =
      filters.tenantFilter === "all" ||
      request.tenantId === filters.tenantFilter ||
      request.authorId === filters.tenantFilter
    const matchesDepartment =
      filters.departmentFilter === "all" || request.departmentId === filters.departmentFilter
    const matchesAssignee =
      filters.assigneeFilter === "all"
        ? true
        : filters.assigneeFilter === UNASSIGNED_ASSIGNEE_FILTER
          ? !request.assignedToId
          : request.assignedToId === filters.assigneeFilter

    return (
      matchesSearch &&
      matchesPriority &&
      matchesCategory &&
      matchesTenant &&
      matchesDepartment &&
      matchesAssignee
    )
  })
}
