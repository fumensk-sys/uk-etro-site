import { Prisma, type PrismaClient, type RequestStatus } from "@prisma/client"
import { z } from "zod"
import { canManageRequest, canSeeRequest, loadRequestScope, type RequestScope } from "@/lib/access/requests"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { publishDomainEvent, type DomainEvent } from "@/lib/events/publish"
import { logger } from "@/lib/logger"
import { prisma } from "@/lib/prisma"

// Зависимости BLOCKS строго между подзадачами одного непустого parentId (PR-B MVP).
// Без RELATED, без WITH RECURSIVE, без slaMode: AFTER_UNBLOCK и без forceUnblockReason.

export type DependencyEdge = { fromRequestId: string; toRequestId: string }
export type DependencyActor = { id: string; role: string; departmentId: string | null }
export type DependencyMeta = { ip?: string | null; userAgent?: string | null }

export type DependencyDeps = {
  db?: PrismaClient
  loadScope?: (actor: DependencyActor) => Promise<RequestScope>
  publish?: (event: DomainEvent) => Promise<void>
  now?: () => Date
}

export const addDependencySchema = z.object({
  fromRequestId: z.string().trim().min(1, "Укажите блокирующую подзадачу.").max(191),
  toRequestId: z.string().trim().min(1, "Укажите зависимую подзадачу.").max(191),
})

const CLOSED_SUBTASK_STATUSES: readonly RequestStatus[] = ["DONE", "CANCELLED", "REJECTED"]

const requestAccessSelect = {
  id: true,
  number: true,
  subtaskSeq: true,
  status: true,
  assignedToId: true,
  authorId: true,
  departmentId: true,
  type: true,
  assignedTo: { select: { departmentId: true } },
  isPlanned: true,
  paidWorkStatus: true,
  parentId: true,
  depth: true,
  blockedAt: true,
  parent: { select: { id: true, departmentId: true, authorId: true, assignedToId: true } },
  participants: { select: { userId: true } },
  premise: { select: { building: { select: { landlordId: true } } } },
} as const

/**
 * Блокирует все подзадачи родительской заявки в детерминированном порядке id,
 * сериализуя параллельные изменения графа зависимостей внутри одного parentId без deadlock.
 */
export async function lockSiblingSubtasks(tx: Prisma.TransactionClient, parentId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Request" WHERE "parentId" = ${parentId} ORDER BY id FOR UPDATE`
}

/**
 * Проверка цикла в памяти (BFS/DFS):
 * добавление направленного ребра fromRequestId -> toRequestId образует цикл
 * тогда и только тогда, когда из toRequestId уже достижим fromRequestId.
 */
export function wouldCreateCycle(
  edges: readonly DependencyEdge[],
  fromRequestId: string,
  toRequestId: string,
): boolean {
  if (fromRequestId === toRequestId) return true
  const adjacency = new Map<string, string[]>()
  for (const edge of edges) {
    const next = adjacency.get(edge.fromRequestId)
    if (next) next.push(edge.toRequestId)
    else adjacency.set(edge.fromRequestId, [edge.toRequestId])
  }
  const visited = new Set<string>()
  const queue: string[] = [toRequestId]
  while (queue.length > 0) {
    const current = queue.shift()!
    if (current === fromRequestId) return true
    if (visited.has(current)) continue
    visited.add(current)
    const neighbors = adjacency.get(current)
    if (!neighbors) continue
    for (const neighbor of neighbors) {
      if (!visited.has(neighbor)) queue.push(neighbor)
    }
  }
  return false
}

export async function addDependenciesInTx(
  tx: Prisma.TransactionClient,
  input: {
    parentRequestId: string
    toRequestId: string
    blockedByIds: readonly string[]
    actorId: string
    now: Date
    meta?: DependencyMeta
  },
): Promise<{ createdIds: string[]; isBlocked: boolean }> {
  const uniqueBlockers = [...new Set(input.blockedByIds.map((id) => id.trim()).filter(Boolean))]
  if (uniqueBlockers.length === 0) return { createdIds: [], isBlocked: false }

  for (const fromRequestId of uniqueBlockers) {
    if (fromRequestId === input.toRequestId) {
      throw new ApiError(400, "VALIDATION_ERROR", "Подзадача не может блокировать саму себя.")
    }
  }

  await lockSiblingSubtasks(tx, input.parentRequestId)

  const blockers = await tx.request.findMany({
    where: { id: { in: uniqueBlockers }, parentId: input.parentRequestId, depth: 1 },
    select: { id: true, status: true },
  })
  if (blockers.length !== uniqueBlockers.length) {
    throw new ApiError(
      400,
      "DEPENDENCY_INVALID_SCOPE",
      "Зависимости допустимы только между подзадачами одной родительской заявки.",
    )
  }

  const existingEdges = await tx.requestDependency.findMany({
    where: { parentRequestId: input.parentRequestId },
    select: { id: true, fromRequestId: true, toRequestId: true },
  })
  const workingEdges: DependencyEdge[] = existingEdges.map((edge) => ({
    fromRequestId: edge.fromRequestId,
    toRequestId: edge.toRequestId,
  }))
  const existingPairs = new Set(existingEdges.map((edge) => `${edge.fromRequestId}:${edge.toRequestId}`))
  const createdIds: string[] = []

  for (const fromRequestId of uniqueBlockers) {
    const pairKey = `${fromRequestId}:${input.toRequestId}`
    if (existingPairs.has(pairKey)) continue
    if (wouldCreateCycle(workingEdges, fromRequestId, input.toRequestId)) {
      throw new ApiError(409, "DEPENDENCY_CYCLE", "Нельзя добавить связь: образуется замкнутый круг зависимостей.")
    }
    const created = await tx.requestDependency.create({
      data: {
        parentRequestId: input.parentRequestId,
        fromRequestId,
        toRequestId: input.toRequestId,
        createdById: input.actorId,
        createdAt: input.now,
      },
      select: { id: true },
    })
    createdIds.push(created.id)
    workingEdges.push({ fromRequestId, toRequestId: input.toRequestId })
    existingPairs.add(pairKey)
  }

  const isBlocked = blockers.some((blocker) => blocker.status !== "DONE")
  if (isBlocked) {
    await tx.request.updateMany({
      where: { id: input.toRequestId, blockedAt: null },
      data: { blockedAt: input.now },
    })
  }
  return { createdIds, isBlocked }
}

export async function addDependency(
  input: unknown,
  actor: DependencyActor,
  meta: DependencyMeta = {},
  deps: DependencyDeps = {},
  options: { expectedRequestId?: string } = {},
) {
  if (actor.role === "TENANT" || actor.role === "LANDLORD") {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const parsed = addDependencySchema.safeParse(input)
  if (!parsed.success) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Проверьте данные зависимости.",
      parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    )
  }
  const { fromRequestId, toRequestId } = parsed.data
  if (fromRequestId === toRequestId) {
    throw new ApiError(400, "VALIDATION_ERROR", "Подзадача не может блокировать саму себя.")
  }

  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  const now = (deps.now ?? (() => new Date()))()

  return db.$transaction(async (tx) => {
    const [from, to] = await Promise.all([
      tx.request.findUnique({ where: { id: fromRequestId }, select: requestAccessSelect }),
      tx.request.findUnique({ where: { id: toRequestId }, select: requestAccessSelect }),
    ])
    if (!from || !to || !canSeeRequest(actor, from, scope) || !canSeeRequest(actor, to, scope)) {
      throw new ApiError(404, "NOT_FOUND", "Подзадача не найдена.")
    }
    if (
      from.depth !== 1 ||
      to.depth !== 1 ||
      !from.parentId ||
      !to.parentId ||
      from.parentId !== to.parentId
    ) {
      throw new ApiError(
        400,
        "DEPENDENCY_INVALID_SCOPE",
        "Зависимость BLOCKS допустима только между подзадачами одной родительской заявки.",
      )
    }
    if (!canManageRequest(actor, from, scope) && !canManageRequest(actor, to, scope)) {
      throw new ApiError(403, "FORBIDDEN", "Управлять зависимостями может руководитель родительской заявки или администратор.")
    }

    const parentRequestId = from.parentId
    if (
      options.expectedRequestId &&
      options.expectedRequestId !== parentRequestId &&
      options.expectedRequestId !== fromRequestId &&
      options.expectedRequestId !== toRequestId
    ) {
      throw new ApiError(400, "DEPENDENCY_INVALID_SCOPE", "Зависимость не относится к указанной заявке.")
    }
    await lockSiblingSubtasks(tx, parentRequestId)

    // Перечитываем статусы и существующие рёбра под блокировкой строк подзадач.
    const [freshFrom, freshTo, existingEdges] = await Promise.all([
      tx.request.findUniqueOrThrow({ where: { id: fromRequestId }, select: { id: true, status: true } }),
      tx.request.findUniqueOrThrow({ where: { id: toRequestId }, select: { id: true, status: true, blockedAt: true } }),
      tx.requestDependency.findMany({
        where: { parentRequestId },
        select: { id: true, parentRequestId: true, fromRequestId: true, toRequestId: true, createdById: true, createdAt: true },
      }),
    ])

    const existing = existingEdges.find(
      (edge) => edge.fromRequestId === fromRequestId && edge.toRequestId === toRequestId,
    )
    if (existing) {
      return { dependency: existing, created: false }
    }

    if (wouldCreateCycle(existingEdges, fromRequestId, toRequestId)) {
      throw new ApiError(409, "DEPENDENCY_CYCLE", "Нельзя добавить связь: образуется замкнутый круг зависимостей.")
    }

    const created = await tx.requestDependency.create({
      data: {
        parentRequestId,
        fromRequestId,
        toRequestId,
        createdById: actor.id,
        createdAt: now,
      },
      select: { id: true, parentRequestId: true, fromRequestId: true, toRequestId: true, createdById: true, createdAt: true },
    })

    if (freshFrom.status !== "DONE" && freshTo.blockedAt === null && !CLOSED_SUBTASK_STATUSES.includes(freshTo.status)) {
      await tx.request.updateMany({
        where: { id: toRequestId, blockedAt: null },
        data: { blockedAt: now },
      })
    }

    await tx.requestEvent.create({
      data: {
        requestId: toRequestId,
        actorId: actor.id,
        action: "dependency_added",
        fromStatus: freshTo.status,
        toStatus: freshTo.status,
        payload: { dependencyId: created.id, fromRequestId, toRequestId, parentRequestId } as Prisma.InputJsonValue,
        createdAt: now,
      },
    })
    await audit(
      {
        actorId: actor.id,
        action: "request.dependency.add",
        entity: "Request",
        entityId: toRequestId,
        after: { dependencyId: created.id, parentRequestId, fromRequestId, toRequestId },
        meta,
      },
      tx,
    )

    return { dependency: created, created: true }
  })
}

export async function removeDependency(
  requestId: string,
  dependencyId: string,
  actor: DependencyActor,
  meta: DependencyMeta = {},
  deps: DependencyDeps = {},
): Promise<void> {
  if (actor.role === "TENANT" || actor.role === "LANDLORD") {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)

  await db.$transaction(async (tx) => {
    const request = await tx.request.findUnique({ where: { id: requestId }, select: requestAccessSelect })
    if (!request || !canSeeRequest(actor, request, scope)) {
      throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
    }
    const dependency = await tx.requestDependency.findFirst({
      where: {
        id: dependencyId,
        OR: [{ parentRequestId: requestId }, { fromRequestId: requestId }, { toRequestId: requestId }],
      },
      select: { id: true, parentRequestId: true, fromRequestId: true, toRequestId: true },
    })
    if (!dependency) {
      throw new ApiError(404, "NOT_FOUND", "Зависимость не найдена.")
    }
    const target = await tx.request.findUnique({ where: { id: dependency.toRequestId }, select: requestAccessSelect })
    if (!canManageRequest(actor, request, scope) && !(target && canManageRequest(actor, target, scope))) {
      throw new ApiError(403, "FORBIDDEN", "Управлять зависимостями может руководитель родительской заявки или администратор.")
    }

    await lockSiblingSubtasks(tx, dependency.parentRequestId)
    await tx.requestDependency.delete({ where: { id: dependency.id } })

    const remainingBlockers = await tx.requestDependency.count({
      where: {
        toRequestId: dependency.toRequestId,
        fromRequest: { status: { not: "DONE" } },
      },
    })
    if (remainingBlockers === 0) {
      await tx.request.updateMany({
        where: { id: dependency.toRequestId, blockedAt: { not: null } },
        data: { blockedAt: null },
      })
    }

    await tx.requestEvent.create({
      data: {
        requestId: dependency.toRequestId,
        actorId: actor.id,
        action: "dependency_removed",
        fromStatus: target?.status ?? request.status,
        toStatus: target?.status ?? request.status,
        payload: {
          dependencyId: dependency.id,
          fromRequestId: dependency.fromRequestId,
          toRequestId: dependency.toRequestId,
        } as Prisma.InputJsonValue,
      },
    })
    await audit(
      {
        actorId: actor.id,
        action: "request.dependency.remove",
        entity: "Request",
        entityId: dependency.toRequestId,
        before: dependency,
        after: null,
        meta,
      },
      tx,
    )
  })
}

export async function listDependencies(
  requestId: string,
  actor: DependencyActor,
  deps: DependencyDeps = {},
) {
  if (actor.role === "TENANT" || actor.role === "LANDLORD") {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  const request = await db.request.findUnique({ where: { id: requestId }, select: requestAccessSelect })
  if (!request || !canSeeRequest(actor, request, scope)) {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const edgeSelect = {
    id: true,
    parentRequestId: true,
    fromRequestId: true,
    toRequestId: true,
    createdById: true,
    createdAt: true,
    fromRequest: { select: { id: true, number: true, subtaskSeq: true, subject: true, status: true } },
    toRequest: { select: { id: true, number: true, subtaskSeq: true, subject: true, status: true, blockedAt: true } },
  } as const

  if (request.depth === 0) {
    const edges = await db.requestDependency.findMany({
      where: { parentRequestId: requestId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: edgeSelect,
    })
    return { blocks: edges, blockedBy: [] as typeof edges }
  }

  const [blocks, blockedBy] = await Promise.all([
    db.requestDependency.findMany({
      where: { fromRequestId: requestId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: edgeSelect,
    }),
    db.requestDependency.findMany({
      where: { toRequestId: requestId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: edgeSelect,
    }),
  ])
  return { blocks, blockedBy }
}

/**
 * Проверка блокирующих предшественников перед start / resume на подзадаче (depth = 1).
 * Если есть хотя бы один BLOCKS со статусом != DONE, бросает 409 DEPENDENCY_BLOCKED.
 */
export async function assertNotBlocked(tx: Prisma.TransactionClient, requestId: string): Promise<void> {
  const openBlockers = await tx.requestDependency.findMany({
    where: {
      toRequestId: requestId,
      fromRequest: { status: { not: "DONE" } },
    },
    select: {
      fromRequestId: true,
      fromRequest: { select: { number: true, subtaskSeq: true, status: true } },
    },
  })
  if (openBlockers.length > 0) {
    throw new ApiError(409, "DEPENDENCY_BLOCKED", "Этап ожидает завершения предыдущего этапа.", {
      blockers: openBlockers.map((item) => ({
        id: item.fromRequestId,
        number: item.fromRequest.number,
        subtaskSeq: item.fromRequest.subtaskSeq,
        status: item.fromRequest.status,
      })),
    })
  }
}

/**
 * Находит открытые зависимые подзадачи при прямой отмене/отклонении блокирующей подзадачи
 * (без автоснятия блокировки — руководитель получает request.dependencyAttention).
 */
export async function findBlockedDependentsOnCancel(
  tx: Prisma.TransactionClient,
  cancelledSubtaskId: string,
): Promise<Array<{ id: string; departmentId: string | null; assignedToId: string | null }>> {
  const rows = await tx.requestDependency.findMany({
    where: {
      fromRequestId: cancelledSubtaskId,
      toRequest: { status: { notIn: [...CLOSED_SUBTASK_STATUSES] } },
    },
    select: {
      toRequest: { select: { id: true, departmentId: true, assignedToId: true } },
    },
  })
  return rows.map((row) => row.toRequest)
}

/**
 * Идемпотентная разблокировка зависимых подзадач ПОСЛЕ коммита DONE.
 * Сбрасывает blockedAt = null, пишет событие unblocked и публикует request.unblocked.
 */
export async function unblockDependentsAfterDone(
  completedSubtaskId: string,
  deps: Pick<DependencyDeps, "db" | "publish" | "now"> = {},
): Promise<string[]> {
  const db = deps.db ?? prisma
  const now = (deps.now ?? (() => new Date()))()
  const publish = deps.publish ?? publishDomainEvent

  const completed = await db.request.findUnique({
    where: { id: completedSubtaskId },
    select: { id: true, parentId: true, status: true, assignedToId: true },
  })
  if (!completed || !completed.parentId || completed.status !== "DONE") return []

  const unblockedEvents: DomainEvent[] = []
  const unblockedIds: string[] = []

  await db.$transaction(async (tx) => {
    const outgoing = await tx.requestDependency.findMany({
      where: { fromRequestId: completedSubtaskId },
      select: { toRequestId: true },
    })
    if (outgoing.length === 0) return

    await lockSiblingSubtasks(tx, completed.parentId!)

    const targetIds = [...new Set(outgoing.map((edge) => edge.toRequestId))]
    for (const toRequestId of targetIds) {
      const remainingOpen = await tx.requestDependency.count({
        where: { toRequestId, fromRequest: { status: { not: "DONE" } } },
      })
      if (remainingOpen > 0) continue

      const target = await tx.request.findUnique({
        where: { id: toRequestId },
        select: { id: true, status: true, assignedToId: true, departmentId: true, blockedAt: true },
      })
      if (!target || target.blockedAt === null) continue

      const cleared = await tx.request.updateMany({
        where: { id: toRequestId, blockedAt: { not: null } },
        data: { blockedAt: null },
      })
      if (cleared.count !== 1) continue

      // Закрытой задаче просто тихо сбрасываем blockedAt без уведомления.
      if (CLOSED_SUBTASK_STATUSES.includes(target.status)) continue

      const idempotencyKey = `unblock:${completedSubtaskId}:${toRequestId}`
      await tx.requestEvent.createMany({
        data: [
          {
            requestId: toRequestId,
            actorId: completed.assignedToId,
            action: "unblocked",
            fromStatus: target.status,
            toStatus: target.status,
            payload: { unblockedByRequestId: completedSubtaskId } as Prisma.InputJsonValue,
            idempotencyKey,
            createdAt: now,
          },
        ],
        skipDuplicates: true,
      })
      unblockedIds.push(toRequestId)
      unblockedEvents.push({
        type: "request.unblocked",
        requestId: toRequestId,
        actorId: completed.assignedToId,
        fromStatus: target.status,
        toStatus: target.status,
        assigneeId: target.assignedToId,
        previousAssigneeId: null,
        departmentId: target.departmentId,
        occurredAt: now.toISOString(),
      })
    }
  })

  for (const event of unblockedEvents) {
    try {
      await publish(event)
    } catch (error) {
      logger.error("Ошибка публикации request.unblocked", {
        module: "requests.dependencies",
        requestId: event.requestId,
        error: error instanceof Error ? error : String(error),
      })
    }
  }

  return unblockedIds
}
