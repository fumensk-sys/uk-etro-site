import { Prisma, RequestPriority, RequestStatus, type PrismaClient } from "@prisma/client"
import { z } from "zod"
import { canManageRequest, canSeeRequest, loadRequestScope, type RequestScope } from "@/lib/access/requests"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { publishDomainEvent, type DomainEvent } from "@/lib/events/publish"
import { prisma } from "@/lib/prisma"
import { ASSIGNEE_ROLES } from "@/lib/requests/assignees"
import { addDependenciesInTx, unblockDependentsAfterDone } from "@/lib/requests/dependencies"
import { resolveRequestDepartment } from "@/lib/requests/department-routing"
import { loadModuleGuardsForTransition, transitionInTx, type TransitionActor } from "@/lib/requests/state-machine"

// Доменный слой 1-уровневых подзадач (PR-B MVP).
// slaDeadline остаётся DateTime NOT NULL — всегда наследуется от родителя или передаётся явно не-null датой.

export const EXCLUDED_ACTIVE_SUBTASK_STATUSES: readonly RequestStatus[] = ["CANCELLED", "REJECTED"]
export const CLOSED_SUBTASK_STATUSES: readonly RequestStatus[] = ["DONE", "CANCELLED", "REJECTED"]

export type SubtaskProgressSummary = {
  total: number
  active: number
  done: number
  open: number
  cancelled: number
  subtasksMaxDeadline: Date | null
}

export type TenantProgress = { done: number; total: number } | null

export type SubtaskActor = TransitionActor
export type SubtaskMeta = { ip?: string | null; userAgent?: string | null }

export type SubtaskDeps = {
  db?: PrismaClient
  loadScope?: (actor: SubtaskActor) => Promise<RequestScope>
  publish?: (event: DomainEvent) => Promise<void>
  now?: () => Date
}

export function formatSubtaskNumber(parentNumber: number, subtaskSeq: number): string {
  return `№ ${parentNumber}.${subtaskSeq}`
}

/**
 * Агрегация прогресса родительской заявки на чтении (без денормализации):
 * - active = все подзадачи кроме CANCELLED и REJECTED
 * - done = DONE среди активных
 * - subtasksMaxDeadline = MAX(slaDeadline) по открытым активным подзадачам
 */
export function aggregateSubtaskProgress(
  subtasks: ReadonlyArray<{ status: RequestStatus; slaDeadline: Date }>,
): SubtaskProgressSummary {
  const active = subtasks.filter((item) => !EXCLUDED_ACTIVE_SUBTASK_STATUSES.includes(item.status))
  const done = active.filter((item) => item.status === "DONE")
  const open = active.filter((item) => item.status !== "DONE")
  const cancelled = subtasks.length - active.length

  let subtasksMaxDeadline: Date | null = null
  for (const item of open) {
    if (!subtasksMaxDeadline || item.slaDeadline.getTime() > subtasksMaxDeadline.getTime()) {
      subtasksMaxDeadline = item.slaDeadline
    }
  }

  return {
    total: subtasks.length,
    active: active.length,
    done: done.length,
    open: open.length,
    cancelled,
    subtasksMaxDeadline,
  }
}

/**
 * Безопасная проекция прогресса для арендатора: без названий этапов, подразделений и исполнителей.
 * Показывается только если активных этапов ≥ 2.
 */
export function toTenantProgress(progress: Pick<SubtaskProgressSummary, "active" | "done">): TenantProgress {
  if (progress.active < 2) return null
  return { done: progress.done, total: progress.active }
}

const optionalDeadlineSchema = z
  .unknown()
  .optional()
  .superRefine((value, ctx) => {
    if (value === undefined) return
    if (value === null || (typeof value !== "string" && !(value instanceof Date))) {
      ctx.addIssue({ code: "custom", message: "Срок исполнения не может быть пустым (null)." })
      return
    }
    const parsed = value instanceof Date ? value : new Date(value)
    if (Number.isNaN(parsed.getTime())) {
      ctx.addIssue({ code: "custom", message: "Некорректная дата срока исполнения." })
    }
  })
  .transform((value): Date | undefined => {
    if (value === undefined) return undefined
    return value instanceof Date ? value : new Date(value as string)
  })

export const createSubtaskSchema = z.object({
  subject: z.string().trim().min(1, "Укажите тему подзадачи.").max(200),
  description: z.string().trim().max(4000).optional().default(""),
  type: z.string().trim().min(1).max(64).optional().default("GENERAL"),
  priority: z.nativeEnum(RequestPriority).optional(),
  slaDeadline: optionalDeadlineSchema,
  assignedToId: z.string().trim().min(1).max(191).nullish(),
  departmentId: z.string().trim().min(1).max(191).nullish(),
  workTypeId: z.string().trim().min(1).max(191).nullish(),
  blockedByIds: z.array(z.string().trim().min(1).max(191)).max(20).optional().default([]),
  recurrence: z.string().trim().optional(),
})

const parentSelect = {
  id: true,
  number: true,
  status: true,
  depth: true,
  parentId: true,
  authorId: true,
  assignedToId: true,
  departmentId: true,
  premiseId: true,
  externalAddress: true,
  externalAddressNote: true,
  isPlanned: true,
  priority: true,
  slaDeadline: true,
  type: true,
  assignedTo: { select: { departmentId: true } },
  participants: { select: { userId: true } },
  paidWorkStatus: true,
  premise: { select: { building: { select: { landlordId: true } } } },
} as const

/** Вычисление следующего subtaskSeq под блокировкой строки родительской заявки. */
export async function nextSubtaskSeq(tx: Prisma.TransactionClient, parentId: string): Promise<number> {
  await tx.$queryRaw`SELECT id FROM "Request" WHERE id = ${parentId} FOR UPDATE`
  const maxRow = await tx.request.aggregate({
    where: { parentId },
    _max: { subtaskSeq: true },
  })
  return (maxRow._max.subtaskSeq ?? 0) + 1
}

export async function countOpenSubtasks(
  db: PrismaClient | Prisma.TransactionClient,
  parentId: string,
): Promise<number> {
  return db.request.count({
    where: { parentId, status: { notIn: [...CLOSED_SUBTASK_STATUSES] } },
  })
}

export async function listSubtasks(
  parentId: string,
  actor: SubtaskActor,
  deps: SubtaskDeps = {},
) {
  if (actor.role === "TENANT" || actor.role === "LANDLORD") {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  const parent = await db.request.findUnique({ where: { id: parentId }, select: parentSelect })
  if (!parent || !canSeeRequest(actor, parent, scope)) {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  if (parent.depth !== 0 || parent.parentId !== null) {
    throw new ApiError(400, "SUBTASK_DEPTH_EXCEEDED", "У подзадачи не может быть собственных подзадач.")
  }

  const [subtasks, dependencies] = await Promise.all([
    db.request.findMany({
      where: { parentId },
      orderBy: [{ subtaskSeq: "asc" }, { createdAt: "asc" }],
      select: {
        id: true,
        number: true,
        subtaskSeq: true,
        parentId: true,
        depth: true,
        subject: true,
        description: true,
        type: true,
        priority: true,
        status: true,
        slaDeadline: true,
        blockedAt: true,
        completedAt: true,
        createdAt: true,
        departmentId: true,
        assignedToId: true,
        workTypeId: true,
        premiseId: true,
        externalAddress: true,
        isPlanned: true,
        department: { select: { id: true, name: true } },
        assignedTo: { select: { id: true, firstName: true, lastName: true, role: true, departmentId: true } },
        participants: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            id: true,
            userId: true,
            role: true,
            user: { select: { id: true, firstName: true, lastName: true, role: true } },
          },
        },
      },
    }),
    db.requestDependency.findMany({
      where: { parentRequestId: parentId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        parentRequestId: true,
        fromRequestId: true,
        toRequestId: true,
        createdAt: true,
      },
    }),
  ])

  const progress = aggregateSubtaskProgress(subtasks)
  return {
    parentId,
    parentNumber: parent.number,
    parentSlaDeadline: parent.slaDeadline,
    progress: {
      ...progress,
      subtasksMaxDeadline: progress.subtasksMaxDeadline?.toISOString() ?? null,
    },
    subtasks: subtasks.map((subtask) => ({
      ...subtask,
      displayNumber: subtask.subtaskSeq !== null ? formatSubtaskNumber(parent.number, subtask.subtaskSeq) : `№ ${subtask.number}`,
      isBlocked: subtask.blockedAt !== null,
    })),
    dependencies,
  }
}

export async function createSubtask(
  parentId: string,
  input: unknown,
  actor: SubtaskActor,
  meta: SubtaskMeta = {},
  deps: SubtaskDeps = {},
) {
  if (actor.role === "TENANT" || actor.role === "LANDLORD") {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const parsed = createSubtaskSchema.safeParse(input)
  if (!parsed.success) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Проверьте данные подзадачи.",
      parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    )
  }
  const data = parsed.data
  if (data.recurrence && data.recurrence.toUpperCase() !== "NONE") {
    throw new ApiError(400, "SUBTASK_RECURRENCE_FORBIDDEN", "Повторяемость недоступна для подзадач.")
  }

  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  const now = (deps.now ?? (() => new Date()))()
  const publish = deps.publish ?? publishDomainEvent

  const committed = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Request" WHERE id = ${parentId} FOR UPDATE`
    const parent = await tx.request.findUnique({ where: { id: parentId }, select: parentSelect })
    if (!parent || !canSeeRequest(actor, parent, scope)) {
      throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
    }
    if (!canManageRequest(actor, parent, scope)) {
      throw new ApiError(403, "FORBIDDEN", "Создавать подзадачи может руководитель заявки или администратор.")
    }
    if (parent.depth !== 0 || parent.parentId !== null) {
      throw new ApiError(400, "SUBTASK_DEPTH_EXCEEDED", "Подзадачи допускаются только на одном уровне вложенности.")
    }
    if (CLOSED_SUBTASK_STATUSES.includes(parent.status)) {
      throw new ApiError(409, "INVALID_TRANSITION", "Нельзя добавить подзадачу к закрытой заявке.")
    }

    const slaDeadline = data.slaDeadline ?? parent.slaDeadline
    if (!(slaDeadline instanceof Date) || Number.isNaN(slaDeadline.getTime())) {
      throw new ApiError(400, "VALIDATION_ERROR", "Срок исполнения подзадачи обязателен.")
    }

    let departmentId = data.departmentId ?? null
    if (!departmentId) {
      departmentId = await resolveRequestDepartment(
        {
          type: data.type,
          // Маршрутизируем по категории подзадачи (а не по отделу автора), чтобы подзадачи
          // электриков/сантехников/строителей попадали в профильный отдел.
          author: { id: actor.id, role: "ADMIN", departmentId: null },
          assignedToId: data.assignedToId ?? null,
        },
        tx as never,
      )
    }
    if (!departmentId) departmentId = parent.departmentId

    let assignedToId: string | null = null
    if (data.assignedToId) {
      const assignee = await tx.user.findFirst({
        where: { id: data.assignedToId, isActive: true, role: { in: [...ASSIGNEE_ROLES] } },
        select: { id: true, departmentId: true },
      })
      if (!assignee) {
        throw new ApiError(400, "VALIDATION_ERROR", "Исполнитель не найден среди активных сотрудников.", [
          { path: "assignedToId", message: "Допустимы активные пользователи EMPLOYEE и DEPT_HEAD." },
        ])
      }
      if (actor.role !== "ADMIN") {
        const allowedDepts = new Set(scope.managedDepartmentIds)
        if (departmentId) allowedDepts.add(departmentId)
        const inAllowedDept = assignee.id === actor.id || (assignee.departmentId !== null && allowedDepts.has(assignee.departmentId))
        if (!inAllowedDept) {
          throw new ApiError(400, "VALIDATION_ERROR", "Исполнитель не относится к подразделению подзадачи.", [
            { path: "assignedToId", message: "Выберите сотрудника подразделения." },
          ])
        }
      }
      assignedToId = assignee.id
    }

    const subtaskSeq = await nextSubtaskSeq(tx, parentId)
    const status: RequestStatus = assignedToId ? "ASSIGNED" : "NEW"

    const created = await tx.request.create({
      data: {
        parentId: parent.id,
        depth: 1,
        subtaskSeq,
        premiseId: parent.premiseId,
        externalAddress: parent.externalAddress,
        externalAddressNote: parent.externalAddressNote,
        isPlanned: parent.isPlanned,
        slaDeadline,
        recurrence: "NONE",
        paidWorkStatus: "NOT_REQUIRED",
        authorId: actor.id,
        assignedToId,
        departmentId,
        workTypeId: data.workTypeId ?? null,
        type: data.type,
        priority: data.priority ?? parent.priority,
        subject: data.subject,
        description: data.description,
        status,
        createdAt: now,
      },
      select: {
        id: true,
        number: true,
        subtaskSeq: true,
        parentId: true,
        depth: true,
        subject: true,
        description: true,
        type: true,
        priority: true,
        status: true,
        slaDeadline: true,
        blockedAt: true,
        premiseId: true,
        externalAddress: true,
        isPlanned: true,
        departmentId: true,
        assignedToId: true,
        workTypeId: true,
        createdAt: true,
      },
    })

    const depsResult = await addDependenciesInTx(tx, {
      parentRequestId: parent.id,
      toRequestId: created.id,
      blockedByIds: data.blockedByIds,
      actorId: actor.id,
      now,
      meta,
    })

    await tx.requestEvent.create({
      data: {
        requestId: created.id,
        actorId: actor.id,
        action: "create",
        toStatus: status,
        payload: {
          parentId: parent.id,
          subtaskSeq,
          slaDeadline: slaDeadline.toISOString(),
          ...(assignedToId ? { assignedToId } : {}),
        } as Prisma.InputJsonValue,
        createdAt: now,
      },
    })
    await audit(
      {
        actorId: actor.id,
        action: "request.subtask.create",
        entity: "Request",
        entityId: created.id,
        after: {
          parentId: parent.id,
          subtaskSeq,
          status,
          departmentId,
          assignedToId,
          slaDeadline: slaDeadline.toISOString(),
        },
        meta,
      },
      tx,
    )

    return {
      subtask: {
        ...created,
        displayNumber: formatSubtaskNumber(parent.number, subtaskSeq),
        blockedAt: depsResult.isBlocked ? now : null,
        isBlocked: depsResult.isBlocked,
      },
      event: depsResult.isBlocked
        ? null
        : ({
            type: assignedToId ? "request.assigned" : "request.created",
            requestId: created.id,
            actorId: actor.id,
            fromStatus: null,
            toStatus: status,
            assigneeId: assignedToId,
            previousAssigneeId: null,
            departmentId,
            occurredAt: now.toISOString(),
          } satisfies DomainEvent),
    }
  })

  if (committed.event) await publish(committed.event)
  return committed.subtask
}

/**
 * Каскадная отмена родительской заявки и всех её незакрытых подзадач (в т.ч. IN_PROGRESS / RETURNED)
 * в единой транзакции через transitionInTx.
 */
export async function cancelParentWithSubtasks(
  parentId: string,
  actor: SubtaskActor,
  reason: string,
  options: { idempotencyKey?: string; meta?: SubtaskMeta } = {},
  deps: SubtaskDeps = {},
) {
  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  const now = (deps.now ?? (() => new Date()))()
  const publish = deps.publish ?? publishDomainEvent
  await loadModuleGuardsForTransition()

  const committed = await db.$transaction(async (tx) => {
    const parent = await transitionInTx(tx, {
      requestId: parentId,
      action: "cancel",
      actor,
      scope,
      payload: { reason },
      idempotencyKey: options.idempotencyKey,
      meta: options.meta,
      now,
      cascadeSubtasks: true,
    })
    return parent
  })

  for (const event of committed.domainEvents) {
    await publish(event)
  }
  if (committed.result.request.status === "DONE") {
    await unblockDependentsAfterDone(parentId, deps).catch(() => undefined)
  }
  return committed.result
}
