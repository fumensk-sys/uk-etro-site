/**
 * Права на приборы учёта и показания (ТЗ 3.5.1, контракт платформы, раздел 4).
 *
 * Сотрудники УК видят реестр целиком; вносят показания администратор, руководитель
 * подразделения и сотрудник; ведут реестр, замены и проверку — администраторы.
 * Арендатор видит приборы своих помещений (привязка помещения или действующий договор)
 * и общие приборы с долей своего помещения; вносит показания только по индивидуальным
 * приборам своих помещений. Чужой прибор для арендатора не существует (404).
 *
 * Персонал определяет isStaffRole платформы (lib/role-policy.ts, контракт 1.3).
 * Изменения журналируются через audit(entry, tx) из lib/audit/log.ts в той же транзакции:
 * порт MeterWriter.audit в meters-store.ts.
 */

import { isStaffRole, STAFF_ROLES } from "@/lib/role-policy"
import type { Actor, AppRole } from "@/lib/api/with-auth"

export { STAFF_ROLES }
export const METER_VIEW_ROLES: readonly AppRole[] = [...STAFF_ROLES, "TENANT"]
export const READING_SUBMIT_ROLES: readonly AppRole[] = ["ADMIN", "DEPT_HEAD", "EMPLOYEE", "TENANT"]
export const METER_MANAGER_ROLES: readonly AppRole[] = ["ADMIN"]
/**
 * Тарифы, расчёты начислений и выгрузки видят администратор, руководители подразделений
 * и договорной отдел; сотрудник-исполнитель денежные данные не видит (ТЗ 3.4.3: доступ к
 * финансовым данным — по роли). Тарифы и расчёты ведёт и подтверждает администратор
 * («уполномоченный сотрудник», ТЗ 3.5.4).
 */
export const BILLING_VIEW_ROLES: readonly AppRole[] = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER"]
export const BILLING_MANAGER_ROLES: readonly AppRole[] = ["ADMIN"]

export type MeterAction = "view" | "submit" | "manage" | "review"

export type AccessDecision = "allow" | "forbidden" | "not_found"

export type MeterAccessTarget = {
  premiseId: string | null
  isShared: boolean
  isArchived: boolean
  sharePremiseIds: readonly string[]
}

export type TenantContractWindow = {
  premiseId: string
  startDate: string
  endDate: string | null
}

export function isStaff(actor: Pick<Actor, "role">): boolean {
  return isStaffRole(actor.role)
}

export function meterAccess(
  actor: Pick<Actor, "role">,
  meter: MeterAccessTarget,
  action: MeterAction,
  tenantPremiseIds: readonly string[] = [],
): AccessDecision {
  if (meter.isArchived && (actor.role === "EMPLOYEE" || actor.role === "TENANT")) {
    return "not_found"
  }
  if (isStaff(actor)) {
    if (action === "view") return "allow"
    if (action === "submit") return READING_SUBMIT_ROLES.includes(actor.role) ? "allow" : "forbidden"
    return METER_MANAGER_ROLES.includes(actor.role) ? "allow" : "forbidden"
  }
  if (actor.role !== "TENANT") return "not_found"

  const own = meter.premiseId !== null && tenantPremiseIds.includes(meter.premiseId)
  const shared = meter.sharePremiseIds.some((premiseId) => tenantPremiseIds.includes(premiseId))
  if (!own && !shared) return "not_found"
  if (action === "view") return "allow"
  if (action === "submit") return own && !meter.isShared ? "allow" : "forbidden"
  return "forbidden"
}

/**
 * Исправить показание может администратор (любую действующую версию, в том числе
 * подтверждённую) и автор — пока его показание не подтверждено.
 */
export function canCorrectReading(
  actor: Pick<Actor, "id" | "role">,
  reading: { submittedBy: { id: string }; status: "SUBMITTED" | "CONFIRMED" | "RETURNED" },
): boolean {
  if (METER_MANAGER_ROLES.includes(actor.role)) return true
  return reading.submittedBy.id === actor.id && reading.status !== "CONFIRMED"
}

/** Фото к показанию обязательно для сотрудника на обходе (ТЗ 3.5.1); администратор и арендатор — по желанию. */
export function photoRequiredFor(actor: Pick<Actor, "role">): boolean {
  return actor.role === "EMPLOYEE" || actor.role === "DEPT_HEAD"
}

/**
 * Видимость исторических показаний и их фото для TENANT (SEC-04):
 * арендатор видит показания, которые передал сам, либо снятые в интервале дат
 * его договоров по помещению прибора, чтобы новый арендатор не видел историю и фото предыдущего.
 */
export function canTenantSeeReading(
  actorId: string,
  reading: { readAt: string; submittedById: string },
  meterPremiseIds: readonly string[],
  contracts: readonly TenantContractWindow[],
): boolean {
  if (reading.submittedById === actorId) return true
  if (meterPremiseIds.length === 0) return false
  return contracts.some(
    (contract) =>
      meterPremiseIds.includes(contract.premiseId) &&
      reading.readAt >= contract.startDate &&
      (contract.endDate === null || reading.readAt <= contract.endDate),
  )
}
