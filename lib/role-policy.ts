import { getCapability } from "./capabilities"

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

// «Заявки на аренду» (лиды аренды) содержат ФИО, телефоны и почту заявителей (152-ФЗ): их видят только
// администратор и договорной отдел. Руководителям подразделений, мастерам и арендаторам — закрыто.
export const LEAD_DESK_ROLES = ["ADMIN", "CONTRACT_OFFICER"] as const

// Разделы договорного отдела: «Объекты» (/admin/properties) и «Документы» (/admin/contracts).
// Удаление документов из БД остаётся только за ADMIN.
export const RENTAL_DESK_ROLES = ["ADMIN", "CONTRACT_OFFICER"] as const

export function canUseLeadDesk(role: string | null | undefined): boolean {
  return typeof role === "string" && (LEAD_DESK_ROLES as readonly string[]).includes(role)
}

export function canManageRentalDesk(role: string | null | undefined): boolean {
  return typeof role === "string" && (RENTAL_DESK_ROLES as readonly string[]).includes(role)
}

export function isStaffRole(role: string | null | undefined): role is StaffRole {
  return typeof role === "string" && (STAFF_ROLES as readonly string[]).includes(role)
}

/**
 * Куда вести роль после входа. Мастер (EMPLOYEE) при включённом кабинете сотрудника всегда
 * попадает в /employee: /admin для него не рабочий экран, а манифест приложения ограничен /employee.
 */
export function homeRouteForRole(
  role: string,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): "/admin" | "/dashboard" | "/employee" | "/login" {
  if (role === "EMPLOYEE" && getCapability("employeeCabinet", env).enabled) return "/employee"
  if (isStaffRole(role)) return "/admin"
  if (role === "TENANT") return "/dashboard"
  return "/login"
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
  /** Флаг 3.7 и доступ к разделу «Доступность» (lib/premises/access.ts) — решает layout. */
  premiseAvailability?: boolean
  meters?: boolean
  notifications?: boolean
  /** Переписка (флаг mail, ТЗ 3.6): очередь разбора — ADMIN и договорному отделу. */
  mail?: boolean
  /** Реестр контрагентов (ТЗ 3.8) — ADMIN и договорному отделу; layout включает при mail или migration. */
  counterparties?: boolean
  /** Панель Exchange-коннектора (флаг ingest) — только ADMIN. */
  connector?: boolean
  /** Интеграция ЭДО СБИС (флаг UKETRO_FEATURE_EDO_SBIS) — ADMIN и договорной отдел. */
  edo?: boolean
}

type NavItem = { name: string; href: string }

function insertAfter(items: NavItem[], href: string, item: NavItem) {
  const index = items.findIndex((entry) => entry.href === href)
  items.splice(index === -1 ? items.length : index + 1, 0, item)
}

// Модули чата 2 (ТЗ 3.1, 3.4): обращения — после «Заявок на аренду», платные работы — после «Заявки»,
// управление витриной услуг — администратору после «Шаблоны». Только при включённом флаге модуля.
function addRequestModuleItems(items: NavItem[], role: ProductionRole, options: NavOptions) {
  // «Обращения» идут за «Заявками на аренду»; у роли без этого раздела — сразу после кабинета.
  if (options.inquiries) {
    insertAfter(items, items.some((item) => item.href === "/admin/leads") ? "/admin/leads" : "/admin", { name: "Обращения", href: "/admin/inquiries" })
  }
  if (options.paidWorks && (role === "ADMIN" || role === "CONTRACT_OFFICER")) {
    insertAfter(items, "/admin/requests", { name: "Платные работы", href: "/admin/paid-works" })
  }
  if (options.services && role === "ADMIN") insertAfter(items, "/admin/templates", { name: "Услуги", href: "/admin/services" })
}

// Реестр контрагентов и переписка (чат 6, ТЗ 3.6–3.8): только ADMIN и договорной отдел; панель коннектора — только ADMIN.
function addMailModuleItems(items: NavItem[], role: ProductionRole, options: NavOptions) {
  if (role !== "ADMIN" && role !== "CONTRACT_OFFICER") return
  const found = items.findIndex((entry) => entry.href === "/admin/contracts")
  let at = found === -1 ? items.length : found + 1
  if (options.counterparties) items.splice(at++, 0, { name: "Контрагенты", href: "/admin/counterparties" })
  if (options.mail) items.splice(at++, 0, { name: "Разбор почты", href: "/admin/mail/queue" })
  if (options.edo) items.splice(at++, 0, { name: "ЭДО (СБИС)", href: "/admin/edo" })
  if (options.connector && role === "ADMIN") items.push({ name: "Почтовый шлюз", href: "/admin/connector" })
}

/**
 * Какой пункт меню подсвечен: тот, чей адрес совпадает с путём или самый длинный из
 * тех, с которых путь начинается. Иначе «Кабинет» (/admin, /dashboard) горел бы на
 * всех вложенных страницах вместе с их собственным пунктом.
 * Вкладки «Начисления» (/admin/charges) и «Тарифы» (/admin/tariffs) живут внутри
 * раздела «Приборы учёта» (/admin/meters), поэтому подсвечивают этот пункт меню.
 */
export function activeNavHref(hrefs: readonly string[], pathname: string): string | null {
  if (
    hrefs.includes("/admin/meters") &&
    (pathname === "/admin/charges" ||
      pathname.startsWith("/admin/charges/") ||
      pathname === "/admin/tariffs" ||
      pathname.startsWith("/admin/tariffs/"))
  ) {
    return "/admin/meters"
  }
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
      { name: "Заявки на аренду", href: "/admin/leads" },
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
    // Учёт ресурсов (чат 5, ТЗ 3.5) — сразу после «Заявок»; «Тарифы» и «Начисления» открываются верхними вкладками внутри раздела.
    if (options.meters) {
      const at = items.findIndex((item) => item.href === "/admin/requests") + 1
      items.splice(at, 0, { name: "Приборы учёта", href: "/admin/meters" })
    }
    addRequestModuleItems(items, role, options)
    addMailModuleItems(items, role, options)
    if (options.employeeCabinet) items.push({ name: "Виды работ", href: "/admin/work-types" })
    if (options.audit) items.push({ name: "Журнал", href: "/admin/audit" })
    if (options.notifications) items.push({ name: "Настройки протокола", href: "/admin/settings" })
    if (options.notifications) items.push({ name: "Уведомления", href: "/admin/notifications" })
    return items
  }
  if (role === "EMPLOYEE" || role === "DEPT_HEAD" || role === "CONTRACT_OFFICER") {
    const items = [{ name: "Кабинет", href: "/admin" }, { name: "Заявки", href: "/admin/requests" }]
    if (role === "CONTRACT_OFFICER") {
      items.splice(
        1,
        0,
        { name: "Объекты", href: "/admin/properties" },
        { name: "Документы", href: "/admin/contracts" },
      )
    }
    if (canUseLeadDesk(role)) {
      insertAfter(
        items,
        items.some((item) => item.href === "/admin/contracts") ? "/admin/contracts" : "/admin",
        { name: "Заявки на аренду", href: "/admin/leads" },
      )
    }
    addRequestModuleItems(items, role, options)
    addMailModuleItems(items, role, options)
    // Кабинет сотрудника (чат 3) — мастеру и руководителю подразделения.
    if (options.employeeCabinet && role !== "CONTRACT_OFFICER") items.push({ name: "Мои задания", href: "/employee" })
    // Доступность помещений (чат 5, ТЗ 3.7.2) — договорному отделу и руководителю или замещающему договорного подразделения.
    if (options.premiseAvailability) {
      const propertiesIndex = items.findIndex((item) => item.href === "/admin/properties")
      if (propertiesIndex !== -1) {
        items.splice(propertiesIndex + 1, 0, { name: "Доступность", href: "/admin/availability" })
      } else {
        items.push({ name: "Доступность", href: "/admin/availability" })
      }
    }
    // Показания вносят сотрудники и руководители; «Тарифы» и «Начисления» открываются верхними вкладками внутри раздела.
    if (options.meters) {
      items.push({ name: "Приборы учёта", href: "/admin/meters" })
    }
    if (options.notifications) items.push({ name: "Уведомления", href: "/admin/notifications" })
    return items
  }
  const items = [{ name: "Кабинет", href: "/dashboard" }, { name: "Документы", href: "/dashboard/contracts" }, { name: "Заявки", href: "/dashboard/requests" }]
  if (options.meters) items.push({ name: "Счётчики", href: "/dashboard/meters" })
  if (options.notifications) items.push({ name: "Уведомления", href: "/dashboard/notifications" })
  return items
}

export function normalizeUiRole(role: string): ProductionRole | null {
  const upper = role.toUpperCase()
  return isProductionRole(upper) ? upper : null
}
