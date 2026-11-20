/**
 * Доступ к экранам учёта ресурсов (флаг METERS): без флага или чужой роли страница не существует (404),
 * как и API модуля. Права на действия внутри экрана проверяет API; здесь — что показывать.
 */

import { notFound } from "next/navigation"
import { getCurrentUserFromCookies } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import type { AppRole } from "@/lib/api/with-auth"
import { BILLING_MANAGER_ROLES, BILLING_VIEW_ROLES, METER_MANAGER_ROLES, photoRequiredFor, READING_SUBMIT_ROLES } from "./access"

export type MeterScreenAccess = {
  role: AppRole
  userId: string
  /** Реестр, замены, проверка показаний. */
  canManage: boolean
  canSubmit: boolean
  /** Тарифы, начисления и выгрузки. */
  canViewBilling: boolean
  canManageBilling: boolean
  photoRequired: boolean
}

export async function requireMeterScreen(roles: readonly AppRole[]): Promise<MeterScreenAccess> {
  if (!getCapability("meters").enabled) notFound()
  const user = await getCurrentUserFromCookies()
  const role = user?.role as AppRole | undefined
  if (!user || !role || !roles.includes(role)) notFound()
  return {
    role,
    userId: user.id,
    canManage: METER_MANAGER_ROLES.includes(role),
    canSubmit: READING_SUBMIT_ROLES.includes(role),
    canViewBilling: BILLING_VIEW_ROLES.includes(role),
    canManageBilling: BILLING_MANAGER_ROLES.includes(role),
    photoRequired: photoRequiredFor({ role }),
  }
}
