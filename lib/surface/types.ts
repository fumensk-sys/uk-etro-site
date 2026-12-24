import type { Capability } from "../capabilities"
import type { ProductionRole } from "../role-policy"

// Правило поверхности модуля (контракт платформы, раздел 8).
// path: "/api/inquiries/:id" — :param один сегмент; "/employee/*" — всё ниже префикса (и сам префикс).
export type RouteAccess = "public" | "authenticated" | "machine" | readonly ProductionRole[]

export type HttpMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

export type RouteRule = Readonly<{
  path: string
  methods: readonly HttpMethod[]
  access: RouteAccess
  capability?: Capability
}>

export function matchRoutePath(pattern: string, pathname: string): boolean {
  const wildcard = pattern.endsWith("/*")
  const base = wildcard ? pattern.slice(0, -2) : pattern
  const patternParts = base.split("/").filter(Boolean)
  const pathParts = pathname.split("/").filter(Boolean)
  if (wildcard ? pathParts.length < patternParts.length : pathParts.length !== patternParts.length) {
    return false
  }
  return patternParts.every((part, index) => {
    const value = pathParts[index]
    if (part.startsWith(":")) return value.length > 0
    return part === value
  })
}

export function findRouteRule(
  rules: readonly RouteRule[],
  pathname: string,
  method: string,
): RouteRule | null {
  let wildcardMatch: RouteRule | null = null
  for (const rule of rules) {
    if (!matchRoutePath(rule.path, pathname)) continue
    if (!(rule.methods as readonly string[]).includes(method)) continue
    // Точное правило (например /employee/meters за флагом meters) приоритетнее общего /employee/*.
    if (!rule.path.endsWith("/*")) return rule
    wildcardMatch ??= rule
  }
  return wildcardMatch
}
