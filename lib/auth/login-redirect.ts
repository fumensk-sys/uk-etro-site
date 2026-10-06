import { getRoleAccess, isStaffRole, type ProductionRole } from "@/lib/role-policy"

export function getAuthenticatedLoginRedirect(role: string): "/admin" | "/dashboard" {
  const access = getRoleAccess(role)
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
