import type { DepartmentKind, Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { categoriesForKinds } from "@/lib/requests/department-routing"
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
// managedKinds - типы управляемых подразделений: по ним руководитель видит и заявки без подразделения
// своей категории (созданные до привязки заявок к подразделениям).
export type RequestScope = {
  managedDepartmentIds: string[]
  narrowEmployees: boolean
  paidWorkQueue?: boolean
  managedKinds?: DepartmentKind[]
  subtasksEnabled?: boolean
}

// Очередь «Платных работ» (чат 2): маршрут открыт или работы разрешены до оплаты, оплату ещё отмечают.
export const PAID_WORK_QUEUE = ["PENDING", "AWAITING_PAYMENT", "APPROVED_BEFORE_PAYMENT"] as const

export type RequestVisibilityFields = {
  authorId: string
  assignedToId: string | null
  departmentId: string | null
  /** Категория заявки: руководитель видит заявки своего типа подразделения без привязки. */
  type?: string
  /** Подразделение назначенного исполнителя. */
  assignedTo?: { departmentId?: string | null } | null
  isPlanned: boolean
  status?: string
  paidWorkStatus?: string
  parentId?: string | null
  depth?: number
  parent?: {
    departmentId: string | null
    authorId?: string
    assignedToId?: string | null
  } | null
  participants?: Array<{ userId: string }>
  premise?: { building?: { landlordId?: string | null } | null } | null
}

const NOTHING: Prisma.RequestWhereInput = { id: { in: [] } }

export async function loadRequestScope(
  actor: DepartmentActor,
  deps: {
    managedDepartmentIds?: (actor: DepartmentActor) => Promise<string[]>
    managedDepartmentKinds?: (departmentIds: string[]) => Promise<DepartmentKind[]>
    env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  } = {},
): Promise<RequestScope> {
  const env = deps.env ?? process.env
  const narrowEmployees = getCapability("departments", env).enabled
  const paidWorkQueue = getCapability("paidWorks", env).enabled
  const subtasksEnabled = getCapability("requestSubtasks", env).enabled
  const subtasksFlag = subtasksEnabled ? { subtasksEnabled: true } : {}
  if (actor.role === "ADMIN" || actor.role === "TENANT" || actor.role === "LANDLORD") {
    return { managedDepartmentIds: [], narrowEmployees, paidWorkQueue, ...subtasksFlag }
  }
  const ids = await (deps.managedDepartmentIds ?? managedDepartmentIds)(actor)
  if (actor.role !== "DEPT_HEAD") return { managedDepartmentIds: ids, narrowEmployees, paidWorkQueue, ...subtasksFlag }
  // Типы подразделений нужны только руководителю; при подмене списка подразделений (тесты) база не читается.
  const kinds = await (deps.managedDepartmentKinds ?? (deps.managedDepartmentIds ? async () => [] : managedKindsOf))(ids)
  return { managedDepartmentIds: ids, narrowEmployees, paidWorkQueue, ...(kinds.length ? { managedKinds: kinds } : {}), ...subtasksFlag }
}

async function managedKindsOf(departmentIds: string[]): Promise<DepartmentKind[]> {
  if (departmentIds.length === 0) return []
  const rows = await prisma.department.findMany({ where: { id: { in: departmentIds } }, select: { kind: true } })
  return [...new Set(rows.map((row) => row.kind))]
}

export function requestWhereForScope(actor: DepartmentActor, scope: RequestScope): Prisma.RequestWhereInput {
  const subtasksOn = Boolean(scope.subtasksEnabled)
  switch (actor.role) {
    case "ADMIN":
      return {}
    case "TENANT":
      return subtasksOn
        ? { authorId: actor.id, isPlanned: false, parentId: null }
        : { authorId: actor.id, isPlanned: false }
    case "LANDLORD":
      return subtasksOn
        ? { premise: { building: { landlordId: actor.id } }, parentId: null }
        : { premise: { building: { landlordId: actor.id } } }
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
  if (subtasksOn) or.push({ participants: { some: { userId: actor.id } } })
  const departments = new Set(scope.managedDepartmentIds)
  if (actor.role === "CONTRACT_OFFICER") {
    or.push(subtasksOn ? { authorId: actor.id, parentId: null } : { authorId: actor.id }, { status: "ON_APPROVAL" })
    if (scope.paidWorkQueue) {
      or.push(
        subtasksOn
          ? { paidWorkStatus: { in: [...PAID_WORK_QUEUE] }, parentId: null }
          : { paidWorkStatus: { in: [...PAID_WORK_QUEUE] } },
      )
    }
    if (actor.departmentId) departments.add(actor.departmentId)
  }
  if (departments.size > 0) or.push({ departmentId: { in: [...departments] } })
  if (actor.role === "DEPT_HEAD") {
    // Руководитель видит свои корневые задачи (без утечки чужих подзадач через authorId),
    // заявки сотрудников своего подразделения и подзадачи своих родительских заявок.
    or.push(subtasksOn ? { authorId: actor.id, parentId: null } : { authorId: actor.id })
    if (departments.size > 0) {
      or.push({ assignedTo: { is: { departmentId: { in: [...departments] } } } })
      if (subtasksOn) or.push({ parent: { is: { departmentId: { in: [...departments] } } } })
      const categories = categoriesForKinds(scope.managedKinds ?? [])
      if (categories.length > 0) or.push({ departmentId: null, type: { in: categories } })
    }
  }
  return { OR: or }
}

export function canSeeRequest(actor: DepartmentActor, request: RequestVisibilityFields, scope: RequestScope): boolean {
  switch (actor.role) {
    case "ADMIN":
      return true
    case "TENANT":
      return request.parentId == null && request.authorId === actor.id && !request.isPlanned
    case "LANDLORD":
      return request.parentId == null && request.premise?.building?.landlordId === actor.id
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
  if (request.participants?.some((participant) => participant.userId === actor.id)) return true
  if (request.departmentId && scope.managedDepartmentIds.includes(request.departmentId)) return true
  if (actor.role === "DEPT_HEAD") {
    // Исключаем утечку чужих подзадач через authorId: через авторство видны только корневые заявки.
    if (request.authorId === actor.id && request.parentId == null) return true
    if (request.parent?.departmentId && scope.managedDepartmentIds.includes(request.parent.departmentId)) return true
    const assigneeDepartment = request.assignedTo?.departmentId
    if (assigneeDepartment && scope.managedDepartmentIds.includes(assigneeDepartment)) return true
    if (!request.departmentId && request.type !== undefined && categoriesForKinds(scope.managedKinds ?? []).includes(request.type)) return true
  }
  if (actor.role === "CONTRACT_OFFICER") {
    if ((request.authorId === actor.id && request.parentId == null) || request.status === "ON_APPROVAL") return true
    if (scope.paidWorkQueue && request.parentId == null && PAID_WORK_QUEUE.some((status) => status === request.paidWorkStatus)) return true
    if (request.departmentId && request.departmentId === actor.departmentId) return true
  }
  return false
}

// Назначать исполнителя и менять срок: ADMIN и руководитель или замещающий подразделения заявки
// (а для кросс-отдельских подзадач — также руководитель родительской заявки).
// Пока флаг departments выключен, сотрудник Этапа 1 назначает, как раньше.
export function canManageRequest(
  actor: DepartmentActor,
  request: { departmentId: string | null; parent?: { departmentId: string | null } | null },
  scope: RequestScope,
): boolean {
  if (actor.role === "ADMIN") return true
  // Договорной отдел заявку не ведёт: только согласование, отказ и оплата (ТЗ 3.4, контракт, раздел 7).
  if (actor.role === "CONTRACT_OFFICER") return false
  if (actor.role === "EMPLOYEE" && !scope.narrowEmployees) return true
  if (request.departmentId && scope.managedDepartmentIds.includes(request.departmentId)) return true
  return Boolean(request.parent?.departmentId && scope.managedDepartmentIds.includes(request.parent.departmentId))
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
  const scope = await loadRequestScope(actor)
  const where = requestWhereForScope(actor, scope)
  // Даже при откате флага requestSubtasks=false подзадачи не утекают арендаторам и через authorId.
  if (actor.role === "TENANT" || actor.role === "LANDLORD") {
    return { AND: [where, { parentId: null }] }
  }
  if (actor.role === "DEPT_HEAD" || actor.role === "CONTRACT_OFFICER") {
    return requestWhereForScope(actor, { ...scope, subtasksEnabled: true })
  }
  return where
}
