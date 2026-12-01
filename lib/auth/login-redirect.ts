import { getRoleAccess, homeRouteForRole, isStaffRole, type ProductionRole } from "@/lib/role-policy"
import { canOpenPage } from "@/lib/stage1-surface"

export function getAuthenticatedLoginRedirect(
  role: string,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): "/admin" | "/dashboard" | "/employee" {
  const access = getRoleAccess(role)
  if (role === "EMPLOYEE" && homeRouteForRole(role, env) === "/employee") return "/employee"
  if (access.users || isStaffRole(role)) return "/admin"
  return "/dashboard"
}

export function isCabinetRole(role: string): role is ProductionRole {
  try {
    getRoleAccess(role)
    return true
  } catch {
    return false
  }
}

const LOCAL_ORIGIN = "http://uketro.local"

function isAdminPath(pathname: string): boolean {
  return pathname === "/admin" || pathname.startsWith("/admin/")
}

/**
 * Адрес возврата после входа: `/login?next=…` ставит proxy.ts, когда без сессии открыли
 * страницу кабинета. Принимается только путь этого сайта, который роль может открыть.
 * Иначе null, и вход ведёт на страницу роли. Ссылки на другой сайт (`https://…`, `//…`,
 * `/\…`) отбрасываются, открытого перенаправления нет.
 */
export function safeNextPath(
  next: unknown,
  role: string,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): string | null {
  if (typeof next !== "string" || next.length > 2048) return null
  const value = next.trim()
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return null
  let url: URL
  try {
    url = new URL(value, LOCAL_ORIGIN)
  } catch {
    return null
  }
  // Парсер URL убирает табуляцию и переводы строк и читает «\» как «/»: после разбора
  // путь мог стать адресом другого сайта.
  if (url.origin !== LOCAL_ORIGIN) return null
  if (url.pathname === "/login" || url.pathname.startsWith("/api/")) return null
  if (!isCabinetRole(role)) return null
  if (!canOpenPage(url.pathname, role, env)) return null
  // Мастеру /admin не рабочий экран: после входа он попадает в свой кабинет.
  if (role === "EMPLOYEE" && homeRouteForRole(role, env) === "/employee" && isAdminPath(url.pathname)) return null
  return `${url.pathname}${url.search}${url.hash}`
}
