import { getCapability, type Capability } from "./capabilities"
import { LEAD_DESK_ROLES, RENTAL_DESK_ROLES, STAFF_ROLES, type ProductionRole } from "./role-policy"
import { MODULE_ROUTES, allModuleRoutes } from "./surface/registry"
import { findRouteRule, type RouteRule } from "./surface/types"

export type Stage1Role = ProductionRole

// Персонал УК: ADMIN, DEPT_HEAD, CONTRACT_OFFICER, EMPLOYEE (контракт платформы, раздел 1).
const STAFF: Stage1Role[] = [...STAFF_ROLES]
const ALL_ROLES: Stage1Role[] = ["TENANT", ...STAFF_ROLES]
const LEAD_DESK: Stage1Role[] = [...LEAD_DESK_ROLES]
const RENTAL_DESK: Stage1Role[] = [...RENTAL_DESK_ROLES]

export type Stage1SurfaceDecision =
  | {
      kind: "allow"
      requiredRoles?: Stage1Role[]
    }
  | {
      kind: "placeholder"
      requiredRoles?: Stage1Role[]
      capability?: Capability
    }
  | {
      kind: "notFound"
      feature?: Capability
    }

const PUBLIC_PAGES = new Set([
  "/",
  "/about",
  "/contacts",
  "/privacy",
  "/login",
  "/forgot-password",
  "/reset-password",
])

const TENANT_PLACEHOLDERS: Array<{ prefix: string; exact?: boolean; capability: Capability }> = [
  { prefix: "/dashboard/contracts", exact: true, capability: "documents" },
  { prefix: "/dashboard/requests", capability: "helpdesk" },
  { prefix: "/dashboard/meters", exact: true, capability: "meters" },
  { prefix: "/dashboard/notifications", exact: true, capability: "tenantNotifications" },
  { prefix: "/dashboard/settings", exact: true, capability: "tenantSettings" },
]

const ADMIN_PLACEHOLDERS: Array<{
  prefix: string
  exact?: boolean
  capability: Capability
  requiredRoles: Stage1Role[]
}> = [
  { prefix: "/admin/properties", capability: "adminProperties", requiredRoles: RENTAL_DESK },
  { prefix: "/admin/contracts", exact: true, capability: "adminDocuments", requiredRoles: RENTAL_DESK },
  { prefix: "/admin/requests", capability: "helpdesk", requiredRoles: STAFF },
  { prefix: "/admin/reports", exact: true, capability: "reports", requiredRoles: ["ADMIN"] },
  { prefix: "/admin/templates", exact: true, capability: "helpdesk", requiredRoles: ["ADMIN"] },
  { prefix: "/admin/leads", exact: true, capability: "leads", requiredRoles: LEAD_DESK },
]

function normalizePathname(pathname: string): string {
  const withoutHash = pathname.split("#", 1)[0] ?? pathname
  const withoutQuery = withoutHash.split("?", 1)[0] ?? withoutHash
  let decoded = withoutQuery
  try {
    decoded = decodeURI(withoutQuery)
  } catch {
    decoded = withoutQuery
  }
  if (decoded.length > 1 && decoded.endsWith("/")) {
    return decoded.slice(0, -1)
  }
  return decoded || "/"
}

function normalizeMethod(method: string): string {
  const upper = method.toUpperCase()
  return upper === "HEAD" ? "GET" : upper
}

function matchesPrefix(pathname: string, prefix: string, exact?: boolean): boolean {
  if (pathname === prefix) return true
  if (exact) return false
  return pathname.startsWith(`${prefix}/`)
}

function allow(requiredRoles: Stage1Role[] = []): Stage1SurfaceDecision {
  return requiredRoles.length > 0 ? { kind: "allow", requiredRoles } : { kind: "allow" }
}

function placeholder(
  capability: Capability,
  requiredRoles: Stage1Role[] = [],
): Stage1SurfaceDecision {
  return { kind: "placeholder", requiredRoles, capability }
}

function classifyApi(
  pathname: string,
  method: string,
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
): Stage1SurfaceDecision {
  if (pathname === "/api/auth/login" && method === "POST") return allow()
  if (pathname === "/api/auth/logout" && (method === "POST" || method === "GET")) return allow()
  if (pathname === "/api/auth/password-reset/request" && method === "POST") return allow()
  if (pathname === "/api/auth/password-reset/confirm" && method === "POST") return allow()
  if (pathname === "/api/feedback" && method === "POST") return allow()
  if (pathname === "/api/leads" && method === "POST") return allow()
  if (pathname === "/api/leads" && method === "GET") return allow(LEAD_DESK)
  if (/^\/api\/leads\/[^/]+$/.test(pathname) && method === "PATCH") return allow(LEAD_DESK)
  if (/^\/api\/leads\/[^/]+\/convert$/.test(pathname) && method === "POST") return allow(LEAD_DESK)
  if (/^\/api\/public\/catalog-photos\/[^/]+$/.test(pathname) && method === "GET") return allow()
  if (pathname === "/api/health/live" && method === "GET") return allow()
  if (pathname === "/api/health/ready" && method === "GET") return allow()
  if (pathname === "/api/users" && (method === "GET" || method === "POST")) {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/users/me") {
    if (method === "GET") return allow(ALL_ROLES)
    return { kind: "notFound" }
  }
  if (/^\/api\/users\/[^/]+$/.test(pathname) && (method === "GET" || method === "PUT")) {
    return allow(["ADMIN"])
  }
  if (/^\/api\/users\/[^/]+\/invite$/.test(pathname) && method === "POST") {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/helpdesk/premises" && method === "GET") {
    return allow(ALL_ROLES)
  }
  if (pathname === "/api/tenant-documents" && method === "GET") {
    return allow([...RENTAL_DESK, "TENANT"])
  }
  if (pathname === "/api/tenant-documents" && method === "POST") {
    return allow(RENTAL_DESK)
  }
  if (/^\/api\/tenant-documents\/[^/]+$/.test(pathname) && method === "DELETE") {
    return allow(["ADMIN"])
  }
  if (/^\/api\/tenant-documents\/[^/]+\/download$/.test(pathname) && method === "GET") {
    return allow([...RENTAL_DESK, "TENANT"])
  }
  if (pathname === "/api/admin/properties" && (method === "GET" || method === "POST")) {
    return allow(RENTAL_DESK)
  }
  if (/^\/api\/admin\/properties\/[^/]+$/.test(pathname) && method === "PATCH") {
    return allow(RENTAL_DESK)
  }
  if (/^\/api\/admin\/properties\/[^/]+\/photos$/.test(pathname) && (method === "GET" || method === "POST")) {
    return allow(RENTAL_DESK)
  }
  if (/^\/api\/admin\/properties\/[^/]+\/photos\/[^/]+$/.test(pathname) && (method === "GET" || method === "DELETE")) {
    return allow(RENTAL_DESK)
  }
  if (pathname === "/api/requests" && (method === "GET" || method === "POST")) {
    return allow(ALL_ROLES)
  }
  if (/^\/api\/requests\/[^/]+$/.test(pathname) && (method === "GET" || method === "PUT" || method === "PATCH")) {
    return allow(ALL_ROLES)
  }
  // Оценка по ссылке из письма открывается без входа: доступ даёт одноразовый токен, его
  // проверяет обработчик. Тело без токена (оценка из кабинета) обработчик сам пускает только
  // с сессией автора. Гостю лимит изменений из proxy.ts считается по IP.
  if (/^\/api\/requests\/[^/]+\/rating$/.test(pathname) && method === "POST") {
    return getCapability("ratings", env).enabled ? allow() : { kind: "notFound", feature: "ratings" }
  }
  if (/^\/api\/requests\/[^/]+\/attachments$/.test(pathname) && method === "POST") {
    return allow(["TENANT", "ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"])
  }
  if (/^\/api\/requests\/[^/]+\/(comments|status|rating)$/.test(pathname)) {
    return allow(ALL_ROLES)
  }
  if (/^\/api\/requests\/[^/]+\/attachments\/[^/]+$/.test(pathname) && method === "GET") {
    return allow(ALL_ROLES)
  }
  if (pathname === "/api/request-templates" && method === "GET") {
    return allow(ALL_ROLES)
  }
  if (pathname === "/api/request-templates" && method === "POST") {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/admin/reports" && method === "GET") {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/admin/overview" && method === "GET") {
    // Сводные показатели по всей УК — руководству и договорному отделу, не мастеру (аудит 3.7, ТЗ 2.4).
    return allow(["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"])
  }
  if (pathname === "/api/admin/contracts" && (method === "GET" || method === "POST")) {
    return allow(RENTAL_DESK)
  }
  if (/^\/api\/admin\/contracts\/[^/]+$/.test(pathname) && method === "PATCH") {
    return allow(RENTAL_DESK)
  }
  if (pathname === "/api/tenant-contracts" && method === "GET") {
    return allow(["TENANT"])
  }
  if (/^\/api\/admin\/documents\/[^/]+\/replace$/.test(pathname) && method === "POST") {
    return allow(RENTAL_DESK)
  }
  if (/^\/api\/request-templates\/[^/]+$/.test(pathname)) {
    return allow(STAFF)
  }
  return { kind: "notFound" }
}

function classifyPage(pathname: string, method: string): Stage1SurfaceDecision {
  if (method !== "GET") return { kind: "notFound" }

  if (PUBLIC_PAGES.has(pathname)) return allow()
  if (pathname === "/properties" || pathname.startsWith("/properties/")) return allow()
  if (pathname === "/logout") return allow()

  if (pathname === "/dashboard") return allow(["TENANT"])
  if (pathname === "/admin") return allow(STAFF)
  if (pathname === "/admin/users" || pathname.startsWith("/admin/users/")) {
    return allow(["ADMIN"])
  }

  if (pathname === "/landlord" || pathname.startsWith("/landlord/")) {
    return placeholder("landlord")
  }

  if (pathname === "/rate-request") {
    return placeholder("ratings")
  }

  if (pathname === "/overview-export") {
    return placeholder("excelExport", ["ADMIN"])
  }

  for (const rule of TENANT_PLACEHOLDERS) {
    if (matchesPrefix(pathname, rule.prefix, rule.exact)) {
      return placeholder(rule.capability, ["TENANT"])
    }
  }

  for (const rule of ADMIN_PLACEHOLDERS) {
    if (matchesPrefix(pathname, rule.prefix, rule.exact)) {
      return placeholder(rule.capability, rule.requiredRoles)
    }
  }

  return { kind: "notFound" }
}

// Пути платформы (чат 1): модульные таблицы их не открывают, даже другим методом.
export const PLATFORM_RESERVED_PREFIXES = [
  "/api/auth",
  "/api/users",
  "/api/health",
  "/api/departments",
  "/api/audit",
  "/api/files",
  "/api/ingest",
  "/api/connector",
  "/admin/users",
  "/admin/departments",
  "/admin/audit",
] as const

function isPlatformReserved(pathname: string): boolean {
  return PLATFORM_RESERVED_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))
}

// Модульные таблицы Этапа 2 (lib/surface/modules/*). Маршруты Этапа 1 выше имеют приоритет:
// модуль не может переопределить их роли. machine-маршруты сюда не попадают — /api/ingest/
// исключён из matcher proxy.ts и проверяется в withMachine.
function classifyModuleRoute(
  rule: RouteRule,
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
): Stage1SurfaceDecision {
  if (rule.access === "machine") return { kind: "notFound" }
  if (rule.capability && !getCapability(rule.capability, env).enabled) {
    return { kind: "notFound", feature: rule.capability }
  }
  if (rule.access === "public") return allow()
  if (rule.access === "authenticated") return allow(ALL_ROLES)
  return allow([...rule.access])
}

export function getStage1Surface(
  pathname: string,
  method: string,
  options: {
    env?: NodeJS.ProcessEnv | Record<string, string | undefined>
    moduleRoutes?: readonly RouteRule[]
  } = {},
): Stage1SurfaceDecision {
  const normalizedPath = normalizePathname(pathname)
  const normalizedMethod = normalizeMethod(method)

  const stage1 = normalizedPath.startsWith("/api/")
    ? classifyApi(normalizedPath, normalizedMethod, options.env ?? process.env)
    : classifyPage(normalizedPath, normalizedMethod)
  if (stage1.kind !== "notFound") return stage1

  // Зарезервированные пути описывает только модуль платформы (lib/surface/modules/platform.ts).
  const candidates = isPlatformReserved(normalizedPath)
    ? MODULE_ROUTES.platform
    : options.moduleRoutes ?? allModuleRoutes()
  const rule = findRouteRule(candidates, normalizedPath, normalizedMethod)
  return rule ? classifyModuleRoute(rule, options.env ?? process.env) : stage1
}

export function canRenderStage1Surface(
  decision: Stage1SurfaceDecision,
  sessionRole: Stage1Role | null,
): boolean {
  if (decision.kind === "notFound") return false
  const roles = decision.requiredRoles ?? []
  if (roles.length === 0) return true
  if (sessionRole === null) return false
  return roles.includes(sessionRole)
}

/** Может ли роль открыть страницу. Ссылки в кабинете и возврат после входа ведут только туда. */
export function canOpenPage(
  pathname: string,
  role: Stage1Role | null,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): boolean {
  return canRenderStage1Surface(getStage1Surface(pathname, "GET", { env }), role)
}
