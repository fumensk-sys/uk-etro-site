import type { Prisma } from "@prisma/client"

/**
 * Кто видит обращения (контракт платформы, раздел 1; правила обращений — чат 2):
 * - ADMIN — все;
 * - DEPT_HEAD — подразделений, которыми руководит или которые замещает, и назначенные ему;
 * - CONTRACT_OFFICER — своего подразделения и назначенные ему;
 * - EMPLOYEE — только назначенные ему;
 * - остальные роли и посетители сайта — никакие.
 *
 * Роли DEPT_HEAD и CONTRACT_OFFICER и подразделения появляются в PR платформы;
 * до него у актора нет подразделения и правила сводятся к ADMIN и EMPLOYEE.
 */

export type InquiryActor = {
  id: string
  role: string
  departmentId?: string | null
  managedDepartmentIds?: string[]
}

export const INQUIRY_STAFF_ROLES = ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] as const

export function isInquiryStaff(role: string): boolean {
  return (INQUIRY_STAFF_ROLES as readonly string[]).includes(role)
}

export function inquiryAccessWhere(actor: InquiryActor): Prisma.LeadWhereInput | null {
  switch (actor.role) {
    case "ADMIN":
      return {}
    case "DEPT_HEAD": {
      const managed = actor.managedDepartmentIds ?? []
      return managed.length > 0
        ? { OR: [{ assigneeId: actor.id }, { departmentId: { in: managed } }] }
        : { assigneeId: actor.id }
    }
    case "CONTRACT_OFFICER":
      return actor.departmentId
        ? { OR: [{ assigneeId: actor.id }, { departmentId: actor.departmentId }] }
        : { assigneeId: actor.id }
    case "EMPLOYEE":
      return { assigneeId: actor.id }
    default:
      return null
  }
}

/** То же правило для уже загруженного обращения. */
export function canViewInquiry(
  actor: InquiryActor,
  inquiry: { assigneeId: string | null; departmentId: string | null },
): boolean {
  switch (actor.role) {
    case "ADMIN":
      return true
    case "DEPT_HEAD":
      return (
        inquiry.assigneeId === actor.id ||
        (inquiry.departmentId !== null && (actor.managedDepartmentIds ?? []).includes(inquiry.departmentId))
      )
    case "CONTRACT_OFFICER":
      return (
        inquiry.assigneeId === actor.id ||
        (inquiry.departmentId !== null && inquiry.departmentId === actor.departmentId)
      )
    case "EMPLOYEE":
      return inquiry.assigneeId === actor.id
    default:
      return false
  }
}
