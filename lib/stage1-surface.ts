import type { Capability } from "./capabilities"

export type Stage1Role = "TENANT" | "ADMIN" | "EMPLOYEE"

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
  { prefix: "/admin/properties", capability: "adminProperties", requiredRoles: ["ADMIN"] },
  { prefix: "/admin/contracts", exact: true, capability: "adminDocuments", requiredRoles: ["ADMIN"] },
  { prefix: "/admin/requests", capability: "helpdesk", requiredRoles: ["ADMIN", "EMPLOYEE"] },
  { prefix: "/admin/reports", exact: true, capability: "reports", requiredRoles: ["ADMIN"] },
  { prefix: "/admin/templates", exact: true, capability: "helpdesk", requiredRoles: ["ADMIN"] },
  { prefix: "/admin/settings", exact: true, capability: "adminSettings", requiredRoles: ["ADMIN"] },
  { prefix: "/admin/leads", exact: true, capability: "leads", requiredRoles: ["ADMIN", "EMPLOYEE"] },
  // 3.1 витрина услуг и обращения
  { prefix: "/admin/inquiries", capability: "inquiries", requiredRoles: ["ADMIN", "EMPLOYEE"] },
  { prefix: "/admin/services", exact: true, capability: "services", requiredRoles: ["ADMIN"] },
  // 3.4 платные работы (CONTRACT_OFFICER — после PR-2 платформы)
  { prefix: "/admin/paid-works", exact: true, capability: "paidWorks", requiredRoles: ["ADMIN"] },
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

function classifyApi(pathname: string, method: string): Stage1SurfaceDecision {
  if (pathname === "/api/auth/login" && method === "POST") return allow()
  if (pathname === "/api/auth/logout" && (method === "POST" || method === "GET")) return allow()
  if (pathname === "/api/auth/password-reset/request" && method === "POST") return allow()
  if (pathname === "/api/auth/password-reset/confirm" && method === "POST") return allow()
  if (pathname === "/api/feedback" && method === "POST") return allow()
  if (pathname === "/api/leads" && method === "POST") return allow()
  if (pathname === "/api/leads" && method === "GET") return allow(["ADMIN", "EMPLOYEE"])
  if (/^\/api\/leads\/[^/]+$/.test(pathname) && method === "PATCH") return allow(["ADMIN", "EMPLOYEE"])
  if (/^\/api\/leads\/[^/]+\/convert$/.test(pathname) && method === "POST") return allow(["ADMIN", "EMPLOYEE"])
  // 3.1 витрина услуг и обращения: точные пути раньше общего /api/inquiries/:id
  if (pathname === "/api/inquiries/form-token" && method === "GET") return allow()
  if (pathname === "/api/inquiries/routing-rules" && (method === "GET" || method === "POST")) return allow(["ADMIN"])
  if (/^\/api\/inquiries\/routing-rules\/[^/]+$/.test(pathname) && (method === "PATCH" || method === "DELETE")) {
    return allow(["ADMIN"])
  }
  if (/^\/api\/inquiries\/[^/]+\/request$/.test(pathname) && method === "POST") return allow(["ADMIN", "EMPLOYEE"])
  if (pathname === "/api/inquiries" && method === "POST") return allow()
  if (pathname === "/api/inquiries" && method === "GET") return allow(["ADMIN", "EMPLOYEE"])
  if (/^\/api\/inquiries\/[^/]+$/.test(pathname) && (method === "GET" || method === "PATCH")) return allow(["ADMIN", "EMPLOYEE"])
  if (pathname === "/api/services" && (method === "GET" || method === "POST")) return allow(["ADMIN"])
  // 3.4 платные работы: суммы видят только ADMIN (и CONTRACT_OFFICER после PR-2 платформы)
  if (pathname === "/api/paid-works" && method === "GET") return allow(["ADMIN"])
  if (/^\/api\/paid-works\/[^/]+$/.test(pathname) && (method === "GET" || method === "PATCH")) return allow(["ADMIN"])
  if (/^\/api\/services\/[^/]+$/.test(pathname) && method === "PATCH") return allow(["ADMIN"])
  if (/^\/api\/public\/catalog-photos\/[^/]+$/.test(pathname) && method === "GET") return allow()
  if (pathname === "/api/health/live" && method === "GET") return allow()
  if (pathname === "/api/health/ready" && method === "GET") return allow()
  if (pathname === "/api/users" && (method === "GET" || method === "POST")) {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/users/me") {
    if (method === "GET") return allow(["TENANT", "ADMIN", "EMPLOYEE"])
    return { kind: "notFound" }
  }
  if (/^\/api\/users\/[^/]+$/.test(pathname) && (method === "GET" || method === "PUT")) {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/helpdesk/premises" && method === "GET") {
    return allow(["TENANT", "ADMIN", "EMPLOYEE"])
  }
  if (pathname === "/api/tenant-documents" && (method === "GET" || method === "POST")) {
    return allow(["ADMIN", "TENANT"])
  }
  if (/^\/api\/tenant-documents\/[^/]+$/.test(pathname) && method === "DELETE") {
    return allow(["ADMIN"])
  }
  if (/^\/api\/tenant-documents\/[^/]+\/download$/.test(pathname) && method === "GET") {
    return allow(["ADMIN", "TENANT"])
  }
  if (pathname === "/api/admin/properties" && (method === "GET" || method === "POST")) {
    return allow(["ADMIN"])
  }
  if (/^\/api\/admin\/properties\/[^/]+$/.test(pathname) && method === "PATCH") {
    return allow(["ADMIN"])
  }
  if (/^\/api\/admin\/properties\/[^/]+\/photos$/.test(pathname) && (method === "GET" || method === "POST")) {
    return allow(["ADMIN"])
  }
  if (/^\/api\/admin\/properties\/[^/]+\/photos\/[^/]+$/.test(pathname) && (method === "GET" || method === "DELETE")) {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/requests" && (method === "GET" || method === "POST")) {
    return allow(["TENANT", "ADMIN", "EMPLOYEE"])
  }
  if (/^\/api\/requests\/[^/]+$/.test(pathname) && (method === "GET" || method === "PUT" || method === "PATCH")) {
    return allow(["TENANT", "ADMIN", "EMPLOYEE"])
  }
  if (/^\/api\/requests\/[^/]+\/(comments|attachments|status|rating)$/.test(pathname)) {
    return allow(["TENANT", "ADMIN", "EMPLOYEE"])
  }
  if (/^\/api\/requests\/[^/]+\/attachments\/[^/]+$/.test(pathname) && method === "GET") {
    return allow(["TENANT", "ADMIN", "EMPLOYEE"])
  }
  if (pathname === "/api/request-templates" && method === "GET") {
    return allow(["ADMIN", "EMPLOYEE", "TENANT"])
  }
  if (pathname === "/api/request-templates" && method === "POST") {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/admin/reports" && method === "GET") {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/admin/overview" && method === "GET") {
    return allow(["ADMIN", "EMPLOYEE"])
  }
  if (pathname === "/api/admin/contracts" && (method === "GET" || method === "POST")) {
    return allow(["ADMIN"])
  }
  if (/^\/api\/admin\/contracts\/[^/]+$/.test(pathname) && method === "PATCH") {
    return allow(["ADMIN"])
  }
  if (pathname === "/api/tenant-contracts" && method === "GET") {
    return allow(["TENANT"])
  }
  if (/^\/api\/admin\/documents\/[^/]+\/replace$/.test(pathname) && method === "POST") {
    return allow(["ADMIN"])
  }
  if (/^\/api\/request-templates\/[^/]+$/.test(pathname)) {
    return allow(["ADMIN", "EMPLOYEE"])
  }
  return { kind: "notFound" }
}

function classifyPage(pathname: string, method: string): Stage1SurfaceDecision {
  if (method !== "GET") return { kind: "notFound" }

  if (PUBLIC_PAGES.has(pathname)) return allow()
  if (pathname === "/properties" || pathname.startsWith("/properties/")) return allow()
  // 3.1 витрина услуг: страница сама отдаёт 404, пока выключен флаг services
  if (pathname === "/services" || pathname.startsWith("/services/")) return allow()
  if (pathname === "/logout") return allow()

  if (pathname === "/dashboard") return allow(["TENANT"])
  if (pathname === "/admin") return allow(["ADMIN", "EMPLOYEE"])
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

export function getStage1Surface(pathname: string, method: string): Stage1SurfaceDecision {
  const normalizedPath = normalizePathname(pathname)
  const normalizedMethod = normalizeMethod(method)

  if (normalizedPath.startsWith("/api/")) {
    return classifyApi(normalizedPath, normalizedMethod)
  }

  return classifyPage(normalizedPath, normalizedMethod)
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
