import { RequestPriority, RequestStatus, type Prisma } from "@prisma/client"
import { parsePagination, type Pagination } from "@/lib/api/pagination"
import { parseRequestLookup } from "@/lib/requests/number"

// Список заявок по страницам (контракт платформы, раздел 3), по образцу lib/users/user-list-query.ts.
// GET /api/requests без параметров по-прежнему отдаёт весь видимый список: его читают канбан,
// кабинет арендатора, карточка пользователя и выпадающие списки. Любой из REQUEST_PAGE_PARAMS
// включает постраничный ответ { items, total, page, pageSize }. Права (requestAccessWhere) — всегда.

export type RequestListFilters = {
  q: string
  statuses: RequestStatus[]
  priority: RequestPriority | null
  category: string | null
  premiseId: string | null
  authorId: string | null
  assignedToId: string | null
  departmentId?: string | null
}

export type RequestListRequest =
  | { kind: "all" }
  | { kind: "page"; filters: RequestListFilters; pagination: Pagination }
  | { kind: "invalid"; error: string }

export const REQUEST_PAGE_PARAMS = [
  "page",
  "pageSize",
  "q",
  "status",
  "priority",
  "category",
  "premiseId",
  "authorId",
  "assignedToId",
  "departmentId",
] as const
export const MAX_SEARCH_LENGTH = 100
const MAX_SEARCH_TERMS = 5
const MAX_ID_LENGTH = 64

const STATUSES = Object.values(RequestStatus)
const PRIORITIES = Object.values(RequestPriority)

/** Значения перечислений без учёта регистра: в ответах API статус и приоритет строчными. */
function enumValue<T extends string>(raw: string, values: readonly T[]): T | null {
  const upper = raw.trim().toUpperCase()
  return (values as readonly string[]).includes(upper) ? (upper as T) : null
}

function idParam(params: URLSearchParams, name: string): { value: string | null } | { error: string } {
  const value = params.get(name)?.trim() ?? ""
  if (!value) return { value: null }
  if (value.length > MAX_ID_LENGTH) return { error: `Недопустимый ${name}.` }
  return { value }
}

export function parseRequestListRequest(request: Request): RequestListRequest {
  const params = new URL(request.url).searchParams
  if (!REQUEST_PAGE_PARAMS.some((name) => params.has(name))) return { kind: "all" }

  // status=NEW,ASSIGNED — несколько статусов через запятую.
  const statuses: RequestStatus[] = []
  for (const raw of (params.get("status") ?? "").split(",")) {
    if (!raw.trim()) continue
    const status = enumValue(raw, STATUSES)
    if (!status) return { kind: "invalid", error: `Недопустимый статус. Допустимы: ${STATUSES.join(", ")}.` }
    if (!statuses.includes(status)) statuses.push(status)
  }

  const priorityParam = params.get("priority")?.trim() ?? ""
  const priority = priorityParam ? enumValue(priorityParam, PRIORITIES) : null
  if (priorityParam && !priority) {
    return { kind: "invalid", error: `Недопустимый приоритет. Допустимы: ${PRIORITIES.join(", ")}.` }
  }

  const ids: Partial<Record<"category" | "premiseId" | "authorId" | "assignedToId" | "departmentId", string | null>> = {}
  for (const name of ["category", "premiseId", "authorId", "assignedToId", "departmentId"] as const) {
    const parsed = idParam(params, name)
    if ("error" in parsed) return { kind: "invalid", error: parsed.error }
    ids[name] = parsed.value
  }

  return {
    kind: "page",
    filters: {
      q: (params.get("q") ?? "").trim().slice(0, MAX_SEARCH_LENGTH),
      statuses,
      priority,
      category: ids.category ?? null,
      premiseId: ids.premiseId ?? null,
      authorId: ids.authorId ?? null,
      assignedToId: ids.assignedToId ?? null,
      departmentId: ids.departmentId ?? null,
    },
    pagination: parsePagination(request),
  }
}

/**
 * Каждое слово запроса должно найтись хотя бы в одном поле: порядковый номер («1024», «№ 1024», «#1024»),
 * короткий 6-значный код CUID («FG536F»), полный id, тема, описание, адрес внешней заявки,
 * автор (имя, фамилия, email, компания), помещение (номер, название), здание.
 */
function termWhere(term: string): Prisma.RequestWhereInput {
  const contains = { contains: term, mode: "insensitive" as const }
  const lookup = parseRequestLookup(term)
  return {
    OR: [
      ...(lookup.number !== null ? [{ number: lookup.number }] : []),
      ...(lookup.shortCode ? [{ id: { endsWith: lookup.shortCode, mode: "insensitive" as const } }] : []),
      { id: term },
      { subject: contains },
      { description: contains },
      { externalAddress: contains },
      { author: { is: { OR: [{ firstName: contains }, { lastName: contains }, { email: contains }, { companyName: contains }] } } },
      { premise: { is: { OR: [{ number: contains }, { title: contains }, { building: { is: { OR: [{ name: contains }, { address: contains }] } } }] } } },
    ],
  }
}

export function requestListWhere(filters: RequestListFilters): Prisma.RequestWhereInput {
  const conditions: Prisma.RequestWhereInput[] = []
  if (filters.statuses.length) conditions.push({ status: { in: filters.statuses } })
  if (filters.priority) conditions.push({ priority: filters.priority })
  if (filters.category) conditions.push({ type: filters.category })
  if (filters.premiseId) conditions.push({ premiseId: filters.premiseId })
  if (filters.authorId) conditions.push({ authorId: filters.authorId })
  if (filters.assignedToId === "unassigned") conditions.push({ assignedToId: null })
  else if (filters.assignedToId) conditions.push({ assignedToId: filters.assignedToId })
  if (filters.departmentId) conditions.push({ departmentId: filters.departmentId })
  // Склеиваем «№ 1024» и «# 1024» в один токен, чтобы знак номера не терялся при разбиении по пробелам.
  const normalizedQuery = filters.q.replace(/([№#])\s+(\d{1,9})/g, "$1$2")
  for (const term of normalizedQuery.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_TERMS)) {
    conditions.push(termWhere(term))
  }
  return conditions.length ? { AND: conditions } : {}
}

/** Новые сверху; id делает порядок одинаковым от страницы к странице. */
export const requestListOrderBy: Prisma.RequestOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "asc" }]
