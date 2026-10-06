/**
 * Точки подключения к платформе чата 1 (interfaces/01-platform.md).
 *
 * До слияния PR «Фундамент» здесь стабы с безопасным поведением: получатели
 * выбираются по связи с объектом (автор, исполнитель, адресаты события) и по
 * роли администратора, которому доступно всё. После слияния:
 *   - `canRecipientAccess` → `canAccess(actor, { kind, id, action: "view" })` из `lib/access/policy.ts`;
 *   - `departmentHeadIds` → `departmentHeads(departmentId)` из `lib/access/departments.ts`.
 */
import type { NotificationEntity } from "./events"

export type RecipientUser = {
  id: string
  role: string
  email: string
  firstName: string
  lastName: string
}

/** Роли, которые могут войти в кабинет (LANDLORD и LEAD — наследие, вход запрещён). */
export const LOGIN_ROLES = new Set(["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE", "TENANT"])

export type AccessChecker = (user: RecipientUser, entity: NotificationEntity) => Promise<boolean>

export const canRecipientAccess: AccessChecker = async () => true

/** Руководитель и замещающий подразделения (ТЗ 2.3) — из справочника платформы. */
export async function departmentHeadIds(departmentId: string): Promise<string[]> {
  const { departmentHeads } = await import("@/lib/access/departments")
  const { headId, deputyId } = await departmentHeads(departmentId)
  return [...new Set([headId, deputyId].filter((id): id is string => Boolean(id)))]
}
