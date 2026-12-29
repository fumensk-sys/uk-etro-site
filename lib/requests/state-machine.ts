import { Prisma, type PaidWorkStatus, type PrismaClient, type RequestStatus } from "@prisma/client"
import { z } from "zod"
import { canContractsReject, canManageRequest, canSeeRequest, loadRequestScope, type RequestScope } from "@/lib/access/requests"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { getCapability } from "@/lib/capabilities"
import { publishDomainEvent, type DomainEvent, type RequestEventType } from "@/lib/events/publish"
import { logger } from "@/lib/logger"
import { prisma } from "@/lib/prisma"
import { isStaffRole } from "@/lib/role-policy"

// Машина состояний заявки (контракт платформы, раздел 7; ТЗ 3.2.2–3.2.5).
// Таблицу переходов меняет чат 1 малым PR; модули добавляют проверки через registerTransitionGuard.

export type RequestAction =
  | "assign"
  | "accept"
  | "start"
  | "submit_for_approval"
  | "approve"
  | "decline_approval"
  | "pause"
  | "resume"
  | "complete"
  | "return_for_rework"
  | "cancel"
  | "reject"
  | "reopen"

export type TransitionActor = { id: string; role: string; departmentId: string | null }

// Кто выполняет действие: manager — ADMIN, руководитель или замещающий подразделения заявки;
// assignee — назначенный исполнитель; approver — ADMIN и CONTRACT_OFFICER; contracts — CONTRACT_OFFICER
// по заявкам своего подразделения, созданным им или назначенным ему (canContractsReject);
// tenantAuthor — автор-арендатор, пока заявка NEW или ASSIGNED; admin — только ADMIN.
type Who = "manager" | "assignee" | "approver" | "contracts" | "tenantAuthor" | "admin"

type Rule = {
  from: readonly RequestStatus[]
  who: readonly Who[]
  event: RequestEventType
  reasonRequired?: boolean
}

export const TRANSITIONS: Record<RequestAction, Rule> = {
  assign: {
    from: ["NEW", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "PAUSED", "CLARIFICATION", "RETURNED", "ON_APPROVAL"],
    who: ["manager"],
    event: "request.assigned",
  },
  accept: { from: ["ASSIGNED"], who: ["assignee"], event: "request.accepted" },
  start: { from: ["ACCEPTED", "RETURNED"], who: ["assignee"], event: "request.started" },
  submit_for_approval: { from: ["ACCEPTED", "IN_PROGRESS"], who: ["assignee"], event: "request.approvalRequested" },
  approve: { from: ["ON_APPROVAL"], who: ["approver"], event: "request.approved" },
  decline_approval: { from: ["ON_APPROVAL"], who: ["approver"], event: "request.approvalDeclined", reasonRequired: true },
  pause: { from: ["ACCEPTED", "IN_PROGRESS"], who: ["assignee", "manager"], event: "request.paused", reasonRequired: true },
  resume: { from: ["PAUSED", "CLARIFICATION"], who: ["assignee", "manager"], event: "request.resumed" },
  complete: { from: ["IN_PROGRESS"], who: ["assignee"], event: "request.completed" },
  return_for_rework: { from: ["DONE"], who: ["manager"], event: "request.returned", reasonRequired: true },
  cancel: {
    from: ["NEW", "ASSIGNED", "ACCEPTED", "PAUSED", "CLARIFICATION"],
    who: ["manager", "tenantAuthor"],
    event: "request.cancelled",
    reasonRequired: true,
  },
  reject: { from: ["NEW", "ASSIGNED"], who: ["manager", "contracts"], event: "request.rejected", reasonRequired: true },
  reopen: { from: ["CANCELLED", "REJECTED"], who: ["admin"], event: "request.reopened" },
}

export const REQUEST_ACTIONS = Object.keys(TRANSITIONS) as RequestAction[]

const reason = z.string().trim().min(3, "Укажите причину (не короче 3 символов).").max(2000)
const comment = z.string().trim().max(2000).optional()

const completeSchema = z
  .object({
    acceptance: z.enum(["ACCEPTED", "ABSENT", "REFUSED"], {
      errorMap: () => ({ message: "Укажите результат приёмки: принято, отсутствовал или отказ." }),
    }),
    acceptedByName: z.string().trim().max(200).optional(),
    acceptedAt: z.string().datetime({ offset: true }).optional(),
    acceptanceReason: z.string().trim().max(2000).optional(),
    comment,
  })
  .passthrough()
  .superRefine((value, ctx) => {
    if (value.acceptance === "ACCEPTED" && !value.acceptedByName) {
      ctx.addIssue({ code: "custom", path: ["acceptedByName"], message: "Укажите, кто принял работу." })
    }
    if (value.acceptance !== "ACCEPTED" && !value.acceptanceReason) {
      ctx.addIssue({ code: "custom", path: ["acceptanceReason"], message: "Укажите причину, почему работу не приняли." })
    }
  })

export type TransitionPayload = {
  assigneeId?: string
  reason?: string
  pauseReason?: string
  comment?: string
  [key: string]: unknown
}

export type PlannedRequest = {
  status: RequestStatus
  assignedToId: string | null
  authorId: string
  departmentId: string | null
  parentId?: string | null
  depth?: number
  hasSubtasks?: boolean
  openSubtasksCount?: number
  parent?: { id: string; departmentId: string | null; authorId: string; assignedToId: string | null } | null
}

export type TransitionPlan = {
  toStatus: RequestStatus
  assignedToId: string | null
  eventType: RequestEventType
  eventPayload: Record<string, unknown>
}

function validationError(error: z.ZodError): ApiError {
  return new ApiError(
    400,
    "VALIDATION_ERROR",
    "Проверьте данные действия.",
    error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
  )
}

function actorCan(who: Who, actor: TransitionActor, request: PlannedRequest, scope: RequestScope): boolean {
  switch (who) {
    case "manager":
      return isStaffRole(actor.role) && canManageRequest(actor, request, scope)
    case "assignee":
      return request.assignedToId !== null && request.assignedToId === actor.id
    case "approver":
      return actor.role === "ADMIN" || actor.role === "CONTRACT_OFFICER"
    case "contracts":
      return canContractsReject(actor, request, scope)
    case "tenantAuthor":
      return actor.role === "TENANT" && request.authorId === actor.id && (request.status === "NEW" || request.status === "ASSIGNED")
    case "admin":
      return actor.role === "ADMIN"
  }
}

// Решение без БД: куда переходит заявка и что пишется в событие. Бросает ApiError:
// 403 TRANSITION_FORBIDDEN — действие не для этой роли, 409 INVALID_TRANSITION — неподходящий статус,
// 400 VALIDATION_ERROR — нет причины, исполнителя или данных приёмки.
export function planTransition(input: {
  request: PlannedRequest
  action: string
  actor: TransitionActor
  scope: RequestScope
  payload?: TransitionPayload
  // исполнитель в момент отправки на согласование (для approve)
  assigneeAtSubmission?: string | null
  // внутренний флаг каскадной отмены подзадачи от родительской заявки
  cascadeFromParent?: boolean
  authorizedByParentCascade?: boolean
}): TransitionPlan {
  const rule = TRANSITIONS[input.action as RequestAction]
  if (!rule) throw new ApiError(403, "TRANSITION_FORBIDDEN", "Такое действие с заявкой недоступно.")
  const { request, actor, scope } = input
  const payload = input.payload ?? {}
  const action = input.action as RequestAction
  const isComplexParent = request.depth === 0 && Boolean(request.hasSubtasks)
  const isSubtask = request.depth === 1

  let allowedFrom: readonly RequestStatus[] = rule.from
  let allowedWho: readonly Who[] = rule.who
  if (action === "start" && isSubtask) {
    // 2-таповый цикл подзадачи: ASSIGNED -> start -> IN_PROGRESS -> complete -> DONE.
    allowedFrom = ["ASSIGNED", "ACCEPTED", "RETURNED"]
  } else if (action === "complete" && isComplexParent) {
    // Комплексный родитель: закрытие руководителем или ответственным из рабочих статусов без accept -> start.
    allowedFrom = ["NEW", "ASSIGNED", "ACCEPTED", "IN_PROGRESS"]
    allowedWho = ["manager", "assignee"]
  } else if (action === "cancel" && isSubtask && input.cascadeFromParent) {
    // Каскадная отмена подзадачи при отмене родителя допускает IN_PROGRESS и RETURNED.
    allowedFrom = ["NEW", "ASSIGNED", "ACCEPTED", "IN_PROGRESS", "PAUSED", "CLARIFICATION", "RETURNED"]
  }

  if (!allowedFrom.includes(request.status)) {
    throw new ApiError(409, "INVALID_TRANSITION", "Это действие недоступно в текущем статусе заявки.", {
      status: request.status,
      action,
    })
  }
  const authorized =
    (action === "cancel" && isSubtask && input.cascadeFromParent && input.authorizedByParentCascade) ||
    allowedWho.some((who) => actorCan(who, actor, request, scope))
  if (!authorized) {
    throw new ApiError(403, "TRANSITION_FORBIDDEN", "Недостаточно прав для этого действия с заявкой.")
  }
  if (action === "complete" && isComplexParent && (request.openSubtasksCount ?? 0) > 0) {
    throw new ApiError(
      409,
      "SUBTASKS_INCOMPLETE",
      "Нельзя завершить заявку, пока есть незакрытые подзадачи.",
      { openSubtasksCount: request.openSubtasksCount },
    )
  }

  const eventPayload: Record<string, unknown> = {}
  if (rule.reasonRequired) {
    const parsed = reason.safeParse(payload.reason)
    if (!parsed.success) throw validationError(new z.ZodError(parsed.error.issues.map((issue) => ({ ...issue, path: ["reason"] }))))
    eventPayload.reason = parsed.data
  }
  const parsedComment = comment.safeParse(payload.comment)
  if (parsedComment.success && parsedComment.data) eventPayload.comment = parsedComment.data

  let toStatus: RequestStatus
  let assignedToId = request.assignedToId
  let eventType = rule.event

  switch (action) {
    case "assign": {
      const assigneeId = typeof payload.assigneeId === "string" ? payload.assigneeId.trim() : ""
      if (!assigneeId) {
        throw new ApiError(400, "VALIDATION_ERROR", "Укажите исполнителя.", [{ path: "assigneeId", message: "Обязательное поле." }])
      }
      eventPayload.assigneeId = assigneeId
      eventPayload.previousAssigneeId = request.assignedToId
      if (typeof payload.reason === "string" && payload.reason.trim()) {
        eventPayload.reason = payload.reason.trim().slice(0, 2000)
      }
      if (typeof payload.slaDeadline === "string" && !Number.isNaN(Date.parse(payload.slaDeadline))) {
        eventPayload.slaDeadline = new Date(payload.slaDeadline).toISOString()
      }
      if (typeof payload.previousSlaDeadline === "string" && !Number.isNaN(Date.parse(payload.previousSlaDeadline))) {
        eventPayload.previousSlaDeadline = new Date(payload.previousSlaDeadline).toISOString()
      }
      if (request.assignedToId) eventType = "request.reassigned"
      assignedToId = assigneeId
      // Во время согласования назначение не снимает его (ТЗ 3.2.3).
      toStatus = request.status === "ON_APPROVAL" ? "ON_APPROVAL" : "ASSIGNED"
      break
    }
    case "accept":
      if (request.assignedToId) eventPayload.assigneeId = request.assignedToId
      toStatus = "ACCEPTED"
      break
    case "start":
    case "resume":
      if (request.assignedToId) eventPayload.assigneeId = request.assignedToId
      toStatus = "IN_PROGRESS"
      break
    case "submit_for_approval":
      eventPayload.assigneeId = request.assignedToId
      toStatus = "ON_APPROVAL"
      break
    case "approve": {
      if (typeof payload.decision === "string" && payload.decision.trim()) {
        eventPayload.decision = payload.decision.trim().slice(0, 64)
      }
      if (typeof payload.paidWorkStatus === "string" && payload.paidWorkStatus.trim()) {
        eventPayload.paidWorkStatus = payload.paidWorkStatus.trim().slice(0, 64)
      }
      // Если исполнителя сменили во время согласования, новый должен принять заявку заново.
      toStatus =
        input.assigneeAtSubmission !== undefined && input.assigneeAtSubmission !== request.assignedToId
          ? "ASSIGNED"
          : "ACCEPTED"
      break
    }
    case "decline_approval":
      if (typeof payload.decision === "string" && payload.decision.trim()) {
        eventPayload.decision = payload.decision.trim().slice(0, 64)
      }
      if (typeof payload.paidWorkStatus === "string" && payload.paidWorkStatus.trim()) {
        eventPayload.paidWorkStatus = payload.paidWorkStatus.trim().slice(0, 64)
      }
      toStatus = "ACCEPTED"
      break
    case "pause": {
      // Код причины из справочника кабинета сотрудника (чат 3) рядом с текстом reason.
      const pauseReason = typeof payload.pauseReason === "string" ? payload.pauseReason.trim().slice(0, 100) : ""
      if (pauseReason) eventPayload.pauseReason = pauseReason
      toStatus = "PAUSED"
      break
    }
    case "complete": {
      const relaxedComplete = isComplexParent || isSubtask
      if (relaxedComplete && payload.acceptance === undefined) {
        if (isComplexParent) eventPayload.complexParent = true
        if (isSubtask) eventPayload.subtaskQuickComplete = true
        toStatus = "DONE"
        break
      }
      const parsed = completeSchema.safeParse(payload)
      if (!parsed.success) throw validationError(parsed.error)
      eventPayload.acceptance = parsed.data.acceptance
      if (parsed.data.acceptedByName) eventPayload.acceptedByName = parsed.data.acceptedByName
      if (parsed.data.acceptanceReason) eventPayload.acceptanceReason = parsed.data.acceptanceReason
      eventPayload.acceptedAt = parsed.data.acceptedAt ?? null
      if (typeof payload.signatureId === "string" && payload.signatureId.trim()) {
        eventPayload.hasSignature = true
      }
      toStatus = "DONE"
      break
    }
    case "return_for_rework":
      toStatus = "RETURNED"
      break
    case "cancel":
      if (isSubtask && input.cascadeFromParent && request.parentId) {
        eventPayload.cascadedFromParentId = request.parentId
      }
      toStatus = "CANCELLED"
      break
    case "reject":
      toStatus = "REJECTED"
      break
    case "reopen":
      toStatus = "NEW"
      break
  }

  return { toStatus, assignedToId, eventType, eventPayload }
}

// ===== Проверки модулей =====

export type TransitionGuardContext = {
  requestId: string
  action: RequestAction
  actor: TransitionActor
  request: PlannedRequest
  plan: TransitionPlan
  payload: TransitionPayload
  tx: Prisma.TransactionClient
}
export type TransitionGuard = (ctx: TransitionGuardContext) => Promise<void> | void

const guards = new Map<RequestAction, TransitionGuard[]>()

// Файлы проверок модулей перечислены в ./transition-guards и загружаются перед первым переходом
// (статический импорт дал бы цикл: файлы модулей сами импортируют registerTransitionGuard).
let moduleGuards: Promise<unknown> | null = null
const loadModuleGuards = () => (moduleGuards ??= import("./transition-guards"))
export const loadModuleGuardsForTransition = loadModuleGuards

// Проверка модуля перед переходом (например, обязательные фото, чат 3). Отказ — throw ApiError.
export function registerTransitionGuard(action: RequestAction, guard: TransitionGuard): () => void {
  const list = guards.get(action) ?? []
  list.push(guard)
  guards.set(action, list)
  return () => guards.set(action, (guards.get(action) ?? []).filter((item) => item !== guard))
}

// ===== Транзакция =====

export type TransitionResult = {
  request: { id: string; status: RequestStatus; assignedToId: string | null }
  event: { id: string; action: string }
  replayed: boolean
}

type Meta = { ip?: string | null; userAgent?: string | null }

export type StateMachineDeps = {
  db?: PrismaClient
  loadScope?: (actor: TransitionActor) => Promise<RequestScope>
  publish?: (event: DomainEvent) => Promise<void>
  now?: () => Date
}

const requestSelect = {
  id: true,
  number: true,
  status: true,
  assignedToId: true,
  authorId: true,
  departmentId: true,
  type: true,
  assignedTo: { select: { departmentId: true } },
  isPlanned: true,
  recurrence: true,
  paidWorkStatus: true,
  parentId: true,
  depth: true,
  parent: { select: { id: true, departmentId: true, authorId: true, assignedToId: true } },
  participants: { select: { userId: true } },
  _count: { select: { subtasks: true } },
  premise: { select: { building: { select: { landlordId: true } } } },
} as const

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

// Повтор по ключу отдаёт прежний результат только тому, кто видит заявку: чужая заявка с совпавшим
// ключом — 404, как и без ключа.
async function replay(
  db: PrismaClient,
  requestId: string,
  idempotencyKey: string,
  actor: TransitionActor,
  scope: RequestScope,
): Promise<TransitionResult | null> {
  const event = await db.requestEvent.findUnique({
    where: { requestId_idempotencyKey: { requestId, idempotencyKey } },
    select: { id: true, action: true },
  })
  if (!event) return null
  const request = await db.request.findUnique({ where: { id: requestId }, select: requestSelect })
  if (!request || !canSeeRequest(actor, request, scope)) {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  return {
    request: { id: request.id, status: request.status, assignedToId: request.assignedToId },
    event,
    replayed: true,
  }
}

export type CommittedTransition = {
  result: TransitionResult
  domainEvent: DomainEvent
  domainEvents: DomainEvent[]
  isRecurring: boolean
  completedSubtask: boolean
}

export async function transitionInTx(
  tx: Prisma.TransactionClient,
  input: {
    requestId: string
    action: RequestAction
    actor: TransitionActor
    scope: RequestScope
    payload?: TransitionPayload
    idempotencyKey?: string
    meta?: Meta
    now?: Date
    cascadeFromParent?: boolean
    cascadeSubtasks?: boolean
    skipVisibilityForCascade?: boolean
    authorizedByParentCascade?: boolean
  },
): Promise<CommittedTransition> {
  const { requestId, action, actor, scope } = input
  const payload = input.payload ?? {}
  const key = input.idempotencyKey?.trim() || undefined
  const now = input.now ?? new Date()

  const request = await tx.request.findUnique({ where: { id: requestId }, select: requestSelect })
  if (!request || (!input.skipVisibilityForCascade && !canSeeRequest(actor, request, scope))) {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }

  let assigneeAtSubmission: string | null | undefined
  if (action === "approve" && request.status === "ON_APPROVAL") {
    const submitted = await tx.requestEvent.findFirst({
      where: { requestId, action: "submit_for_approval" },
      orderBy: { createdAt: "desc" },
      select: { payload: true },
    })
    const value = (submitted?.payload as { assigneeId?: string | null } | null)?.assigneeId
    assigneeAtSubmission = value === undefined ? undefined : value
  }

  const hasSubtasks = request.depth === 0 && (request._count?.subtasks ?? 0) > 0
  let openSubtasks: Array<{ id: string; number: number; subtaskSeq: number | null }> = []
  if (action === "complete" && hasSubtasks) {
    openSubtasks = await tx.request.findMany({
      where: { parentId: requestId, status: { notIn: ["DONE", "CANCELLED", "REJECTED"] } },
      select: { id: true, number: true, subtaskSeq: true },
      orderBy: [{ subtaskSeq: "asc" }, { createdAt: "asc" }],
    })
  }

  const plannedRequest: PlannedRequest = {
    ...request,
    hasSubtasks,
    ...(action === "complete" && hasSubtasks ? { openSubtasksCount: openSubtasks.length } : {}),
  }

  let plan: TransitionPlan
  try {
    plan = planTransition({
      request: plannedRequest,
      action,
      actor,
      scope,
      payload,
      assigneeAtSubmission,
      cascadeFromParent: input.cascadeFromParent,
      authorizedByParentCascade: input.authorizedByParentCascade,
    })
  } catch (error) {
    if (error instanceof ApiError && error.code === "SUBTASKS_INCOMPLETE" && openSubtasks.length > 0) {
      throw new ApiError(409, "SUBTASKS_INCOMPLETE", error.message, {
        openSubtasksCount: openSubtasks.length,
        openSubtasks: openSubtasks.map((item) => ({
          id: item.id,
          number: item.number,
          subtaskSeq: item.subtaskSeq,
        })),
      })
    }
    throw error
  }

  if (request.depth === 1 && (action === "start" || action === "resume")) {
    const { assertNotBlocked } = await import("./dependencies")
    await assertNotBlocked(tx, requestId)
  }

  if (action === "assign" && plan.assignedToId) {
    const assignee = await tx.user.findFirst({
      where: { id: plan.assignedToId, isActive: true, role: { in: ["ADMIN", "DEPT_HEAD", "CONTRACT_OFFICER", "EMPLOYEE"] } },
      select: { id: true },
    })
    if (!assignee) {
      throw new ApiError(400, "VALIDATION_ERROR", "Исполнитель не найден среди сотрудников.", [
        { path: "assigneeId", message: "Нужен активный сотрудник УК." },
      ])
    }
  }

  for (const guard of guards.get(action) ?? []) {
    await guard({ requestId, action, actor, request: plannedRequest, plan, payload, tx })
  }

  // Гонка: статус или исполнитель изменились после чтения → 409 STATE_CONFLICT.
  const updated = await tx.request.updateMany({
    where: { id: requestId, status: request.status, assignedToId: request.assignedToId },
    data: {
      status: plan.toStatus,
      assignedToId: plan.assignedToId,
      ...(plan.toStatus === "DONE" ? { completedAt: now } : {}),
    },
  })
  if (updated.count !== 1) {
    throw new ApiError(409, "STATE_CONFLICT", "Заявку только что изменил кто-то другой. Обновите страницу.")
  }

  const event = await tx.requestEvent.create({
    data: {
      requestId,
      actorId: actor.id,
      action,
      fromStatus: request.status,
      toStatus: plan.toStatus,
      payload: plan.eventPayload as Prisma.InputJsonValue,
      idempotencyKey: key,
      createdAt: now,
    },
    select: { id: true, action: true },
  })

  await audit(
    {
      actorId: actor.id,
      action: `request.${action}`,
      entity: "Request",
      entityId: requestId,
      before: { status: request.status, assignedToId: request.assignedToId },
      after: { status: plan.toStatus, assignedToId: plan.assignedToId },
      reason: typeof plan.eventPayload.reason === "string" ? plan.eventPayload.reason : null,
      meta: input.meta,
    },
    tx,
  )

  const domainEvent: DomainEvent = {
    type: plan.eventType,
    requestId,
    actorId: actor.id,
    fromStatus: request.status,
    toStatus: plan.toStatus,
    assigneeId: plan.assignedToId,
    previousAssigneeId: request.assignedToId,
    departmentId: request.departmentId,
    occurredAt: now.toISOString(),
    ...(action === "complete" && plan.eventPayload.acceptance !== undefined
      ? {
          acceptance: plan.eventPayload.acceptance as DomainEvent["acceptance"],
          acceptanceReason: (plan.eventPayload.acceptanceReason as string | undefined) ?? null,
        }
      : {}),
  }
  const domainEvents: DomainEvent[] = [domainEvent]

  // Каскадная отмена всех незакрытых подзадач (в т.ч. IN_PROGRESS / RETURNED) в общей транзакции.
  if (action === "cancel" && request.depth === 0 && (input.cascadeSubtasks ?? true) && hasSubtasks) {
    const openChildren = await tx.request.findMany({
      where: { parentId: requestId, status: { notIn: ["DONE", "CANCELLED", "REJECTED"] } },
      select: { id: true },
      orderBy: [{ id: "asc" }],
    })
    for (const child of openChildren) {
      const childCommitted = await transitionInTx(tx, {
        requestId: child.id,
        action: "cancel",
        actor,
        scope,
        payload: { reason: plan.eventPayload.reason as string },
        idempotencyKey: key ? `${key}:sub:${child.id}` : undefined,
        meta: input.meta,
        now,
        cascadeFromParent: true,
        cascadeSubtasks: false,
        skipVisibilityForCascade: true,
        authorizedByParentCascade: true,
      })
      domainEvents.push(...childCommitted.domainEvents)
    }
  }

  // Если завершена последняя активная подзадача, уведомляем руководителя родительской заявки.
  if (action === "complete" && request.depth === 1 && request.parentId) {
    const remainingOpen = await tx.request.count({
      where: { parentId: request.parentId, status: { notIn: ["DONE", "CANCELLED", "REJECTED"] } },
    })
    if (remainingOpen === 0) {
      domainEvents.push({
        type: "request.allSubtasksDone",
        requestId: request.parentId,
        actorId: actor.id,
        fromStatus: null,
        toStatus: null,
        assigneeId: request.parent?.assignedToId ?? null,
        previousAssigneeId: null,
        departmentId: request.parent?.departmentId ?? null,
        occurredAt: now.toISOString(),
      })
    }
  }

  // Прямая отмена/отклонение блокирующей подзадачи: не снимаем блок автоматически, а шлём сигнал руководителю.
  if ((action === "cancel" || action === "reject") && request.depth === 1 && !input.cascadeFromParent) {
    const { findBlockedDependentsOnCancel } = await import("./dependencies")
    const dependents = await findBlockedDependentsOnCancel(tx, requestId)
    for (const dependent of dependents) {
      domainEvents.push({
        type: "request.dependencyAttention",
        requestId: dependent.id,
        actorId: actor.id,
        fromStatus: null,
        toStatus: null,
        assigneeId: dependent.assignedToId,
        previousAssigneeId: null,
        departmentId: dependent.departmentId ?? request.parent?.departmentId ?? null,
        occurredAt: now.toISOString(),
      })
    }
  }

  return {
    result: {
      request: { id: requestId, status: plan.toStatus, assignedToId: plan.assignedToId },
      event,
      replayed: false,
    },
    domainEvent,
    domainEvents,
    isRecurring: request.depth === 0 && request.parentId === null && request.isPlanned && request.recurrence !== "NONE",
    completedSubtask: request.depth === 1 && plan.toStatus === "DONE",
  }
}

export async function transition(
  requestId: string,
  action: RequestAction,
  actor: TransitionActor,
  payload: TransitionPayload = {},
  options: { idempotencyKey?: string; meta?: Meta; cascadeSubtasks?: boolean } = {},
  deps: StateMachineDeps = {},
): Promise<TransitionResult> {
  const db = deps.db ?? prisma
  const key = options.idempotencyKey?.trim() || undefined
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  if (key) {
    const previous = await replay(db, requestId, key, actor, scope)
    if (previous) return previous
  }
  await loadModuleGuards()
  const now = (deps.now ?? (() => new Date()))()

  let committed: CommittedTransition
  try {
    committed = await db.$transaction((tx) =>
      transitionInTx(tx, {
        requestId,
        action,
        actor,
        scope,
        payload,
        idempotencyKey: key,
        meta: options.meta,
        now,
        cascadeSubtasks: options.cascadeSubtasks,
      }),
    )
  } catch (error) {
    // Параллельный повтор с тем же ключом: вторая транзакция упала на уникальном индексе.
    if (key && isUniqueViolation(error)) {
      const previous = await replay(db, requestId, key, actor, scope)
      if (previous) return previous
    }
    throw error
  }

  const publish = deps.publish ?? publishDomainEvent
  for (const event of committed.domainEvents) {
    await publish(event)
  }
  if (committed.completedSubtask) {
    try {
      const { unblockDependentsAfterDone } = await import("./dependencies")
      await unblockDependentsAfterDone(requestId, { db, publish: deps.publish, now: deps.now })
    } catch (error) {
      logger.error("Не удалось разблокировать зависимые подзадачи", {
        module: "requests",
        requestId,
        error: error instanceof Error ? error : String(error),
      })
    }
  }
  if (committed.result.request.status === "DONE" && committed.isRecurring) {
    // Следующая итерация плановой задачи (lib/requests/recurrence.ts). Сбой не отменяет завершение:
    // пропуск подберёт задание планировщика requests.recurrence.reconcile.
    try {
      const { spawnNextIteration } = await import("./recurrence")
      await spawnNextIteration(requestId, { actorId: actor.id, mode: "platform" }, { db, publish: deps.publish, now: deps.now })
    } catch (error) {
      logger.error("Следующая итерация плановой задачи не создана", { module: "requests", requestId, error: error instanceof Error ? error : String(error) })
    }
  }
  return committed.result
}

// Событие без смены статуса. "view" — просмотр карточки исполнителем (ТЗ 3.2.2): не больше одного
// на исполнителя после каждого назначения, поэтому вызывать можно при каждом открытии карточки.
export async function recordRequestEvent(
  requestId: string,
  actor: TransitionActor,
  action: "view" | (string & {}),
  payload: Record<string, unknown> = {},
  deps: Pick<StateMachineDeps, "db" | "loadScope"> = {},
): Promise<void> {
  const db = deps.db ?? prisma
  if (REQUEST_ACTIONS.includes(action as RequestAction) || action === "legacy_status") {
    throw new Error(`Действие «${action}» меняет статус: используйте transition()`)
  }
  const request = await db.request.findUnique({ where: { id: requestId }, select: requestSelect })
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  if (!request || !canSeeRequest(actor, request, scope)) throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")

  let idempotencyKey: string | undefined
  if (action === "view") {
    if (request.assignedToId !== actor.id) return
    const assigned = await db.requestEvent.findFirst({
      where: { requestId, action: "assign" },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    })
    idempotencyKey = `view:${assigned?.id ?? "initial"}:${actor.id}`
  }
  const data = {
    requestId,
    actorId: actor.id,
    action,
    fromStatus: request.status,
    toStatus: request.status,
    payload: payload as Prisma.InputJsonValue,
    idempotencyKey,
  }
  if (idempotencyKey) {
    // INSERT … ON CONFLICT DO NOTHING: повторный просмотр не даёт нарушения уникального ключа,
    // которое Prisma пишет в лог как ошибку, даже если приложение его перехватывает.
    await db.requestEvent.createMany({ data: [data], skipDuplicates: true })
    return
  }
  await db.requestEvent.create({ data })
}

// ===== Старый маршрут статуса =====

export type LegacyStatusCheck = {
  request: { status: RequestStatus; paidWorkStatus: PaidWorkStatus; depth?: number }
  toStatus: RequestStatus
  actor: { role: string }
  openSubtasksCount?: number
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
}

const CLOSED_STATUSES: readonly RequestStatus[] = ["CANCELLED", "REJECTED"]
const EXECUTION_STATUSES: readonly RequestStatus[] = ["IN_PROGRESS", "DONE"]
// Маршрут платных работ открыт, решения нет (ТЗ 3.4.4); то же правило у проверок чата 2 для start и resume.
const PAID_WORK_UNDECIDED: readonly PaidWorkStatus[] = ["PENDING", "AWAITING_PAYMENT"]

// Старый маршрут PATCH /api/requests/[id]/status (экран заявок Этапа 1) пишет историю и журнал в той же
// транзакции, что и смену статуса, и не делает того, что запрещает машина состояний (контракт, раздел 7):
// - заявку на согласовании не меняет: 409 INVALID_TRANSITION;
// - отменённую или отклонённую заявку возвращает только ADMIN, как reopen: 403 TRANSITION_FORBIDDEN;
// - при включённом кабинете сотрудника EMPLOYEE ведёт заявку только там, а завершает её исполнитель
//   в кабинете, с фото и данными приёмки (ТЗ 3.2.4–3.2.5); здесь DONE ставит только ADMIN: иначе 403;
// - пока платные работы не согласованы, заявку не переводят в работу и не завершают: 409;
// - родительскую заявку с открытыми подзадачами нельзя перевести в DONE: 409 SUBTASKS_INCOMPLETE.
export function assertLegacyStatusAllowed({
  request,
  toStatus,
  actor,
  openSubtasksCount = 0,
  env = process.env,
}: LegacyStatusCheck): void {
  if (request.status === "ON_APPROVAL") {
    throw new ApiError(409, "INVALID_TRANSITION", "Заявка на согласовании: статус меняется после решения по согласованию.")
  }
  if (CLOSED_STATUSES.includes(request.status) && actor.role !== "ADMIN") {
    throw new ApiError(403, "TRANSITION_FORBIDDEN", "Вернуть отменённую или отклонённую заявку может только администратор.")
  }
  if (getCapability("employeeCabinet", env).enabled) {
    if (actor.role === "EMPLOYEE") {
      throw new ApiError(403, "TRANSITION_FORBIDDEN", "Статус заявки сотрудник меняет в кабинете сотрудника.")
    }
    if (toStatus === "DONE" && actor.role !== "ADMIN") {
      throw new ApiError(
        403,
        "TRANSITION_FORBIDDEN",
        "Заявку завершает исполнитель в кабинете сотрудника, с фото и данными приёмки.",
      )
    }
  }
  if (toStatus === "DONE" && openSubtasksCount > 0) {
    throw new ApiError(
      409,
      "SUBTASKS_INCOMPLETE",
      "Нельзя завершить заявку, пока есть незакрытые подзадачи.",
      { openSubtasksCount },
    )
  }
  if (
    getCapability("paidWorks", env).enabled &&
    PAID_WORK_UNDECIDED.includes(request.paidWorkStatus) &&
    EXECUTION_STATUSES.includes(toStatus)
  ) {
    throw new ApiError(
      409,
      "PAID_WORK_NOT_APPROVED",
      "Платные работы ещё не согласованы: выполнять их можно после решения договорного отдела.",
    )
  }
}

export async function recordLegacyStatus(
  tx: Prisma.TransactionClient,
  input: { requestId: string; actorId: string; fromStatus: RequestStatus; toStatus: RequestStatus; meta?: Meta },
): Promise<void> {
  await tx.requestEvent.create({
    data: {
      requestId: input.requestId,
      actorId: input.actorId,
      action: "legacy_status",
      fromStatus: input.fromStatus,
      toStatus: input.toStatus,
    },
  })
  await audit(
    {
      actorId: input.actorId,
      action: "request.legacyStatus",
      entity: "Request",
      entityId: input.requestId,
      before: { status: input.fromStatus },
      after: { status: input.toStatus },
      meta: input.meta,
    },
    tx,
  )
}
