import type { Prisma } from "@prisma/client"
import { parsePagination, type Pagination } from "@/lib/api/pagination"
import { PRODUCTION_ROLES, type ProductionRole } from "@/lib/role-policy"

// Список пользователей по страницам для /admin/users (контракт платформы, раздел 3).
// GET /api/users без параметров по-прежнему отдаёт всех активных: им заполняют
// выпадающие списки на других экранах. Любой из PAGE_PARAMS включает постраничный ответ.

export const USER_STATUS_FILTERS = ["active", "inactive", "all"] as const
export type UserStatusFilter = (typeof USER_STATUS_FILTERS)[number]

export type UserListFilters = { q: string; role: ProductionRole | null; status: UserStatusFilter }

export type UserListRequest =
  | { kind: "all" }
  | { kind: "page"; filters: UserListFilters; pagination: Pagination }
  | { kind: "invalid"; error: string }

const PAGE_PARAMS = ["page", "pageSize", "q", "role", "status"] as const
const SEARCH_FIELDS = ["firstName", "lastName", "email", "phone", "companyName", "inn"] as const
export const MAX_SEARCH_LENGTH = 100
const MAX_SEARCH_TERMS = 5

function isProductionRole(value: string): value is ProductionRole {
  return (PRODUCTION_ROLES as readonly string[]).includes(value)
}

function isStatusFilter(value: string): value is UserStatusFilter {
  return (USER_STATUS_FILTERS as readonly string[]).includes(value)
}

export function parseUserListRequest(request: Request): UserListRequest {
  const params = new URL(request.url).searchParams
  if (!PAGE_PARAMS.some((name) => params.has(name))) return { kind: "all" }

  const roleParam = params.get("role")?.trim() ?? ""
  let role: ProductionRole | null = null
  if (roleParam) {
    if (!isProductionRole(roleParam)) return { kind: "invalid", error: "Недопустимая роль." }
    role = roleParam
  }
  const status = params.get("status")?.trim() || "active"
  if (!isStatusFilter(status)) return { kind: "invalid", error: "Недопустимый статус: active, inactive или all." }

  return {
    kind: "page",
    filters: {
      q: (params.get("q") ?? "").trim().slice(0, MAX_SEARCH_LENGTH),
      role,
      status,
    },
    pagination: parsePagination(request),
  }
}

/**
 * Каждое слово запроса должно найтись хотя бы в одном поле: «Иванов ООО» найдёт
 * Иванова из ООО «Ромашка». Регистр не важен.
 */
export function userListWhere(filters: UserListFilters): Prisma.UserWhereInput {
  const conditions: Prisma.UserWhereInput[] = []
  if (filters.status !== "all") conditions.push({ isActive: filters.status === "active" })
  if (filters.role) conditions.push({ role: filters.role })
  const terms = filters.q.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_TERMS)
  for (const term of terms) {
    conditions.push({
      OR: SEARCH_FIELDS.map((field) => ({ [field]: { contains: term, mode: "insensitive" as const } })),
    })
  }
  return conditions.length ? { AND: conditions } : {}
}

/** Новые сверху; id делает порядок одинаковым от страницы к странице. */
export const userListOrderBy: Prisma.UserOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "asc" }]
