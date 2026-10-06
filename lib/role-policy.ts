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

export type ProductionRole = "ADMIN" | "EMPLOYEE" | "TENANT"

export type RoleAccess = {
  dashboard: boolean
  users: boolean
  helpdeskPlaceholder: boolean
}

const ACCESS: Record<ProductionRole, RoleAccess> = {
  ADMIN: { dashboard: true, users: true, helpdeskPlaceholder: false },
  EMPLOYEE: { dashboard: true, users: false, helpdeskPlaceholder: false },
  TENANT: { dashboard: true, users: false, helpdeskPlaceholder: false },
}

export function isProductionRole(role: string): role is ProductionRole {
  return role === "ADMIN" || role === "EMPLOYEE" || role === "TENANT"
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

export function isCreatableRole(role: string): role is "ADMIN" | "EMPLOYEE" | "TENANT" {
  return role === "ADMIN" || role === "EMPLOYEE" || role === "TENANT"
}

export function getStage1NavItems(
  role: ProductionRole,
  options: { employeeCabinet?: boolean } = {},
): Array<{ name: string; href: string }> {
  if (role === "ADMIN") {
    return [
      { name: "Кабинет", href: "/admin" },
      { name: "Пользователи", href: "/admin/users" },
      { name: "Объекты", href: "/admin/properties" },
      { name: "Документы", href: "/admin/contracts" },
      { name: "Входящие", href: "/admin/leads" },
      { name: "Заявки", href: "/admin/requests" },
      { name: "Отчёты", href: "/admin/reports" },
      { name: "Шаблоны", href: "/admin/templates" },
    ]
  }
  if (role === "EMPLOYEE") {
    const items = [{ name: "Кабинет", href: "/admin" }, { name: "Входящие", href: "/admin/leads" }, { name: "Заявки", href: "/admin/requests" }]
    return options.employeeCabinet ? [...items, { name: "Мои задания", href: "/employee" }] : items
  }
  return [{ name: "Кабинет", href: "/dashboard" }, { name: "Документы", href: "/dashboard/contracts" }, { name: "Заявки", href: "/dashboard/requests" }]
}

export function normalizeUiRole(role: string): ProductionRole | null {
  const upper = role.toUpperCase()
  return isProductionRole(upper) ? upper : null
}
