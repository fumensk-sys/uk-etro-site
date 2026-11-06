import type { Prisma } from "@prisma/client"
import { getCapability } from "@/lib/capabilities"
import { managedDepartmentIds, type DepartmentActor } from "./departments"

// Кто какие заявки видит (контракт платформы, раздел 1; ТЗ 2.4). Одно правило в двух видах:
// фильтр Prisma для списков (requestWhereForScope) и проверка загруженной заявки (canSeeRequest).
//
// ADMIN — все. DEPT_HEAD — заявки подразделений, которыми руководит или где замещает, и назначенные
// ему. CONTRACT_OFFICER — заявки своего подразделения, созданные им, назначенные ему, все заявки
// на согласовании (ON_APPROVAL), иначе он не может их согласовать, и при включённых платных работах
// вся их очередь (PAID_WORK_QUEUE) независимо от подразделения (ТЗ 3.4.2, контракт 1.5). EMPLOYEE —
// назначенные ему сейчас и заявки подразделений, где он замещающий. TENANT — свои, кроме плановых.
//
// Пока флаг departments выключен (линия Этапа 1 в production), EMPLOYEE видит все заявки, как раньше:
// сужение включается вместе с подразделениями, чтобы не менять работу сотрудников до релиза Этапа 2.

// paidWorkQueue — включён модуль платных работ: договорной отдел видит всю их очередь.
export type RequestScope = { managedDepartmentIds: string[]; narrowEmployees: boolean; paidWorkQueue?: boolean }

// Очередь «Платных работ» (чат 2): маршрут открыт или работы разрешены до оплаты, оплату ещё отмечают.
export const PAID_WORK_QUEUE = ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"] as const

export type RequestVisibilityFields = {
  authorId: string
  assignedToId: string | null
  departmentId: string | null
  isPlanned: boolean
  status?: string
  paidWorkStatus?: string
  premise?: { building?: { landlordId?: string | null } | null } | null
}

const NOTHING: Prisma.RequestWhereInput = { id: { in: [] } }

export async function loadRequestScope(
  actor: DepartmentActor,
  deps: {
    managedDepartmentIds?: (actor: DepartmentActor) => Promise<string[]>
    env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  } = {},
): Promise<RequestScope> {
  const env = deps.env ?? process.env
  const narrowEmployees = getCapability("departments", env).enabled
  const paidWorkQueue = getCapability("paidWorks", env).enabled
  if (actor.role === "ADMIN" || actor.role === "TENANT" || actor.role === "LANDLORD") {
    return { managedDepartmentIds: [], narrowEmployees, paidWorkQueue }
  }
  return { managedDepartmentIds: await (deps.managedDepartmentIds ?? managedDepartmentIds)(actor), narrowEmployees, paidWorkQueue }
}

export function requestWhereForScope(actor: DepartmentActor, scope: RequestScope): Prisma.RequestWhereInput {
  switch (actor.role) {
    case "ADMIN":
      return {}
    case "TENANT":
      return { authorId: actor.id, isPlanned: false }
    case "LANDLORD":
      return { premise: { building: { landlordId: actor.id } } }
    case "EMPLOYEE":
      if (!scope.narrowEmployees) return {}
      break
    case "DEPT_HEAD":
    case "CONTRACT_OFFICER":
      break
    default:
      return NOTHING
  }
  const or: Prisma.RequestWhereInput[] = [{ assignedToId: actor.id }]
  const departments = new Set(scope.managedDepartmentIds)
  if (actor.role === "CONTRACT_OFFICER") {
    or.push({ authorId: actor.id }, { status: "ON_APPROVAL" })
    if (scope.paidWorkQueue) or.push({ paidWorkStatus: { in: [...PAID_WORK_QUEUE] } })
    if (actor.departmentId) departments.add(actor.departmentId)
  }
  if (departments.size > 0) or.push({ departmentId: { in: [...departments] } })
  return { OR: or }
}

export function canSeeRequest(actor: DepartmentActor, request: RequestVisibilityFields, scope: RequestScope): boolean {
  switch (actor.role) {
    case "ADMIN":
      return true
    case "TENANT":
      return request.authorId === actor.id && !request.isPlanned
    case "LANDLORD":
      return request.premise?.building?.landlordId === actor.id
    case "EMPLOYEE":
      if (!scope.narrowEmployees) return true
      break
    case "DEPT_HEAD":
    case "CONTRACT_OFFICER":
      break
    default:
      return false
  }
  if (request.assignedToId === actor.id) return true
  if (request.departmentId && scope.managedDepartmentIds.includes(request.departmentId)) return true
  if (actor.role === "CONTRACT_OFFICER") {
    if (request.authorId === actor.id || request.status === "ON_APPROVAL") return true
    if (scope.paidWorkQueue && PAID_WORK_QUEUE.some((status) => status === request.paidWorkStatus)) return true
    if (request.departmentId && request.departmentId === actor.departmentId) return true
  }
  return false
}

// Назначать исполнителя и менять срок: ADMIN и руководитель или замещающий подразделения заявки.
// Пока флаг departments выключен, сотрудник Этапа 1 назначает, как раньше.
export function canManageRequest(
  actor: DepartmentActor,
  request: { departmentId: string | null },
  scope: RequestScope,
): boolean {
  if (actor.role === "ADMIN") return true
  // Договорной отдел заявку не ведёт: только согласование, отказ и оплата (ТЗ 3.4, контракт, раздел 7).
  if (actor.role === "CONTRACT_OFFICER") return false
  if (actor.role === "EMPLOYEE" && !scope.narrowEmployees) return true
  return Boolean(request.departmentId && scope.managedDepartmentIds.includes(request.departmentId))
}

// Отказ договорного отдела (reject): заявки своего подразделения и тех, где он руководит или замещает,
// созданные им и назначенные ему, то есть те, что он видел бы и без очереди платных работ. Очередь даёт
// видимость чужих заявок, но не право их отклонить (контракт платформы 1.5, раздел 4).
export function canContractsReject(
  actor: DepartmentActor,
  request: { authorId: string; assignedToId: string | null; departmentId: string | null },
  scope: RequestScope,
): boolean {
  if (actor.role !== "CONTRACT_OFFICER") return false
  if (request.authorId === actor.id || request.assignedToId === actor.id) return true
  if (!request.departmentId) return false
  return request.departmentId === actor.departmentId || scope.managedDepartmentIds.includes(request.departmentId)
}

export async function requestAccessWhere(actor: DepartmentActor): Promise<Prisma.RequestWhereInput> {
  return requestWhereForScope(actor, await loadRequestScope(actor))
}
