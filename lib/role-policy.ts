export class UnsupportedProductionRoleError extends Error {
  constructor(role: string) {
    super(`Unsupported production role: ${role}`)
    this.name = "UnsupportedProductionRoleError"
  }
}

export class ForbiddenAccountManagementError extends Error {
  constructor() {
    super("Account management requires ADMIN")
    this.name = "ForbiddenAccountManagementError"
  }
}

export type ProductionRole = "ADMIN" | "DEPT_HEAD" | "CONTRACT_OFFICER" | "EMPLOYEE" | "TENANT"

// Персонал УК (ТЗ 2.3). До PR-3 новые роли видят то же, что EMPLOYEE;
// сужение по подразделению и назначению — в lib/access/* (контракт платформы, раздел 4).
export const STAFF_ROLES = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] as const
export type StaffRole = (typeof STAFF_ROLES)[number]

export const PRODUCTION_ROLES: readonly ProductionRole[] = [...STAFF_ROLES, "TENANT"]

export const ROLE_LABELS: Record<ProductionRole, string> = {
  ADMIN: "Администратор",
  DEPT_HEAD: "Руководитель подразделения",
  CONTRACT_OFFICER: "Договорной отдел",
  EMPLOYEE: "Сотрудник",
  TENANT: "Арендатор",
}

export type RoleAccess = {
  dashboard: boolean
  users: boolean
  helpdeskPlaceholder: boolean
}

const ACCESS: Record<ProductionRole, RoleAccess> = {
  ADMIN: { dashboard: true, users: true, helpdeskPlaceholder: false },
  DEPT_HEAD: { dashboard: true, users: false, helpdeskPlaceholder: false },
  CONTRACT_OFFICER: { dashboard: true, users: false, helpdeskPlaceholder: false },
  EMPLOYEE: { dashboard: true, users: false, helpdeskPlaceholder: false },
  TENANT: { dashboard: true, users: false, helpdeskPlaceholder: false },
}

export function isProductionRole(role: string): role is ProductionRole {
  return (PRODUCTION_ROLES as readonly string[]).includes(role)
}

export function isStaffRole(role: string | null | undefined): role is StaffRole {
  return typeof role === "string" && (STAFF_ROLES as readonly string[]).includes(role)
}

export function getRoleAccess(role: string): RoleAccess {
  if (!isProductionRole(role)) {
    throw new UnsupportedProductionRoleError(role)
  }
  return ACCESS[role]
}

export function assertAdminAccountManager(principal: { role: string } | null) {
  if (!principal || principal.role !== "ADMIN") {
    throw new ForbiddenAccountManagementError()
  }
}

export function isCreatableRole(role: string): role is ProductionRole {
  return isProductionRole(role)
}

export type NavOptions = {
  departments?: boolean
  audit?: boolean
  employeeCabinet?: boolean
  /** Флаг 3.7 и доступ к разделу «Доступность» (lib/premises/access.ts) — решает layout. */
  premiseAvailability?: boolean
  meters?: boolean
}

export function getStage1NavItems(
  role: ProductionRole,
  options: NavOptions = {},
): Array<{ name: string; href: string }> {
  if (role === "ADMIN") {
    const items = [
      { name: "Кабинет", href: "/admin" },
      { name: "Пользователи", href: "/admin/users" },
      { name: "Объекты", href: "/admin/properties" },
      { name: "Документы", href: "/admin/contracts" },
      { name: "Входящие", href: "/admin/leads" },
      { name: "Заявки", href: "/admin/requests" },
      { name: "Отчёты", href: "/admin/reports" },
      { name: "Шаблоны", href: "/admin/templates" },
    ]
    // Пункты Этапа 2 видны только при включённом флаге модуля.
    if (options.departments) items.splice(2, 0, { name: "Подразделения", href: "/admin/departments" })
    // Доступность помещений (чат 5, ТЗ 3.7) — сразу после «Объектов».
    if (options.premiseAvailability) {
      items.splice(items.findIndex((item) => item.href === "/admin/properties") + 1, 0, { name: "Доступность", href: "/admin/availability" })
    }
    // Учёт ресурсов (чат 5, ТЗ 3.5) — сразу после «Заявок»; тарифы открываются из этих разделов.
    if (options.meters) {
      const at = items.findIndex((item) => item.href === "/admin/requests") + 1
      items.splice(at, 0, { name: "Приборы учёта", href: "/admin/meters" }, { name: "Начисления", href: "/admin/charges" })
    }
    if (options.employeeCabinet) items.push({ name: "Виды работ", href: "/admin/work-types" })
    if (options.audit) items.push({ name: "Журнал", href: "/admin/audit" })
    return items
  }
  if (role === "EMPLOYEE" || role === "DEPT_HEAD" || role === "CONTRACT_OFFICER") {
    const items = [{ name: "Кабинет", href: "/admin" }, { name: "Входящие", href: "/admin/leads" }, { name: "Заявки", href: "/admin/requests" }]
    // Кабинет сотрудника (чат 3) — мастеру и руководителю подразделения.
    if (options.employeeCabinet && role !== "CONTRACT_OFFICER") items.push({ name: "Мои задания", href: "/employee" })
    // Доступность помещений (чат 5, ТЗ 3.7.2) — договорному отделу и руководителю или замещающему договорного подразделения.
    if (options.premiseAvailability) items.push({ name: "Доступность", href: "/admin/availability" })
    // Показания вносят сотрудники и руководители; денежные данные — без исполнителя (lib/billing/access.ts).
    if (options.meters) {
      items.push({ name: "Приборы учёта", href: "/admin/meters" })
      if (role !== "EMPLOYEE") items.push({ name: "Начисления", href: "/admin/charges" })
    }
    return items
  }
  const items = [{ name: "Кабинет", href: "/dashboard" }, { name: "Документы", href: "/dashboard/contracts" }, { name: "Заявки", href: "/dashboard/requests" }]
  if (options.meters) items.push({ name: "Счётчики", href: "/dashboard/meters" })
  return items
}

export function normalizeUiRole(role: string): ProductionRole | null {
  const upper = role.toUpperCase()
  return isProductionRole(upper) ? upper : null
}
