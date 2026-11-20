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
  inquiries?: boolean
  services?: boolean
  paidWorks?: boolean
}

type NavItem = { name: string; href: string }

function insertAfter(items: NavItem[], href: string, item: NavItem) {
  const index = items.findIndex((entry) => entry.href === href)
  items.splice(index === -1 ? items.length : index + 1, 0, item)
}

// Модули чата 2 (ТЗ 3.1, 3.4): обращения — после «Входящие», платные работы — после «Заявки»,
// управление витриной услуг — администратору после «Шаблоны». Только при включённом флаге модуля.
function addRequestModuleItems(items: NavItem[], role: ProductionRole, options: NavOptions) {
  if (options.inquiries) insertAfter(items, "/admin/leads", { name: "Обращения", href: "/admin/inquiries" })
  if (options.paidWorks && (role === "ADMIN" || role === "CONTRACT_OFFICER")) {
    insertAfter(items, "/admin/requests", { name: "Платные работы", href: "/admin/paid-works" })
  }
  if (options.services && role === "ADMIN") insertAfter(items, "/admin/templates", { name: "Услуги", href: "/admin/services" })
}

/**
 * Какой пункт меню подсвечен: тот, чей адрес совпадает с путём или самый длинный из
 * тех, с которых путь начинается. Иначе «Кабинет» (/admin, /dashboard) горел бы на
 * всех вложенных страницах вместе с их собственным пунктом.
 */
export function activeNavHref(hrefs: readonly string[], pathname: string): string | null {
  let best: string | null = null
  for (const href of hrefs) {
    const matches = pathname === href || pathname.startsWith(`${href}/`)
    if (matches && (best === null || href.length > best.length)) best = href
  }
  return best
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
    addRequestModuleItems(items, role, options)
    if (options.employeeCabinet) items.push({ name: "Виды работ", href: "/admin/work-types" })
    if (options.audit) items.push({ name: "Журнал", href: "/admin/audit" })
    return items
  }
  if (role === "EMPLOYEE" || role === "DEPT_HEAD" || role === "CONTRACT_OFFICER") {
    const items = [{ name: "Кабинет", href: "/admin" }, { name: "Входящие", href: "/admin/leads" }, { name: "Заявки", href: "/admin/requests" }]
    addRequestModuleItems(items, role, options)
    // Кабинет сотрудника (чат 3) — мастеру и руководителю подразделения.
    if (options.employeeCabinet && role !== "CONTRACT_OFFICER") items.push({ name: "Мои задания", href: "/employee" })
    return items
  }
  return [{ name: "Кабинет", href: "/dashboard" }, { name: "Документы", href: "/dashboard/contracts" }, { name: "Заявки", href: "/dashboard/requests" }]
}

export function normalizeUiRole(role: string): ProductionRole | null {
  const upper = role.toUpperCase()
  return isProductionRole(upper) ? upper : null
}
