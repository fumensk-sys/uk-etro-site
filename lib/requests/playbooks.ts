import { Prisma, RequestPriority, type PrismaClient, type RequestStatus } from "@prisma/client"
import { z } from "zod"
import { canManageRequest, canSeeRequest, loadRequestScope, type RequestScope } from "@/lib/access/requests"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { publishDomainEvent, type DomainEvent } from "@/lib/events/publish"
import { prisma } from "@/lib/prisma"
import { wouldCreateCycle, type DependencyEdge } from "@/lib/requests/dependencies"
import { resolveRequestDepartment } from "@/lib/requests/department-routing"
import { CLOSED_SUBTASK_STATUSES, formatSubtaskNumber, nextSubtaskSeq } from "@/lib/requests/subtasks"

// Типизированный реестр стартовых плейбуков в коде (PR-B MVP).
// Без таблицы TaskPlaybook и без CRUD API. Все шаги наследуют slaDeadline = parent.slaDeadline (NOT NULL).

export const playbookStepSchema = z.object({
  key: z.string().trim().min(1).max(64),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(2000).optional().default(""),
  category: z.string().trim().min(1).max(64),
  priority: z.nativeEnum(RequestPriority).optional(),
  dependsOn: z.array(z.string().trim().min(1).max(64)).max(12).default([]),
})

export const playbookDefinitionSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(200),
    description: z.string().trim().max(1000).default(""),
    steps: z.array(playbookStepSchema).min(1).max(12),
  })
  .superRefine((playbook, ctx) => {
    const keys = new Set<string>()
    for (let i = 0; i < playbook.steps.length; i += 1) {
      const step = playbook.steps[i]
      if (keys.has(step.key)) {
        ctx.addIssue({
          code: "custom",
          path: ["steps", i, "key"],
          message: `Дублируется ключ шага «${step.key}».`,
        })
      }
      keys.add(step.key)
    }

    const edges: DependencyEdge[] = []
    for (let i = 0; i < playbook.steps.length; i += 1) {
      const step = playbook.steps[i]
      for (const dep of step.dependsOn) {
        if (!keys.has(dep)) {
          ctx.addIssue({
            code: "custom",
            path: ["steps", i, "dependsOn"],
            message: `Неизвестная зависимость «${dep}» в шаге «${step.key}».`,
          })
          continue
        }
        if (wouldCreateCycle(edges, dep, step.key)) {
          ctx.addIssue({
            code: "custom",
            path: ["steps", i, "dependsOn"],
            message: `Циклическая зависимость при добавлении связи «${dep} → ${step.key}».`,
          })
          continue
        }
        edges.push({ fromRequestId: dep, toRequestId: step.key })
      }
    }
  })

export type PlaybookStep = z.infer<typeof playbookStepSchema>
export type PlaybookDefinition = z.infer<typeof playbookDefinitionSchema>

const RAW_PLAYBOOKS: readonly PlaybookDefinition[] = [
  {
    id: "move-renovation",
    name: "Ремонт помещения при съезде / заезде",
    description: "Параллельная связка работ электриков, сантехников и строителей после осмотра и дефектовки.",
    steps: [
      {
        key: "inspect",
        title: "Осмотр помещения и дефектовка (фото «до»)",
        description: "Зафиксировать состояние помещения и составить перечень работ.",
        category: "INSPECTION",
        dependsOn: [],
      },
      {
        key: "electric",
        title: "Проверка и ремонт электрики (светильники, розетки)",
        description: "Проверить освещение, розетки, щиток; устранить замечания после осмотра.",
        category: "ELECTRICAL",
        dependsOn: ["inspect"],
      },
      {
        key: "plumbing",
        title: "Проверка и ремонт сантехники",
        description: "Проверить узлы водоснабжения, канализации и санприборы после осмотра.",
        category: "PLUMBING",
        dependsOn: ["inspect"],
      },
      {
        key: "build",
        title: "Строительные и отделочные работы (пол, стены)",
        description: "Выполнить ремонт полов, стен и дверей согласно дефектовке.",
        category: "CONSTRUCTION",
        dependsOn: ["inspect"],
      },
    ],
  },
  {
    id: "lamp-procurement-mount",
    name: "Закупка и монтаж светильника",
    description: "Последовательная цепочка: диагностика, закупка с доставкой, монтаж и фотоотчёт «после».",
    steps: [
      {
        key: "diag",
        title: "Диагностика, замер и спецификация светильника",
        description: "Определить тип, мощность, крепление и количество светильников.",
        category: "ELECTRICAL",
        dependsOn: [],
      },
      {
        key: "buy",
        title: "Закупка и доставка материала на склад",
        description: "Приобрести и доставить светильник согласно спецификации.",
        category: "GENERAL",
        dependsOn: ["diag"],
      },
      {
        key: "mount",
        title: "Монтаж, проверка и фотоотчёт «после»",
        description: "Установить светильник, проверить работу и загрузить итоговое фото.",
        category: "ELECTRICAL",
        dependsOn: ["buy"],
      },
    ],
  },
]

export const PLAYBOOKS: readonly PlaybookDefinition[] = RAW_PLAYBOOKS.map((playbook) =>
  playbookDefinitionSchema.parse(playbook),
)

export function listPlaybooks(): readonly PlaybookDefinition[] {
  return PLAYBOOKS
}

export function getPlaybook(playbookId: string): PlaybookDefinition | null {
  return PLAYBOOKS.find((playbook) => playbook.id === playbookId) ?? null
}

export type PlaybookActor = { id: string; role: string; departmentId: string | null }
export type PlaybookMeta = { ip?: string | null; userAgent?: string | null }

export type PlaybookDeps = {
  db?: PrismaClient
  loadScope?: (actor: PlaybookActor) => Promise<RequestScope>
  publish?: (event: DomainEvent) => Promise<void>
  now?: () => Date
  registry?: readonly PlaybookDefinition[]
}

export type ApplyPlaybookResult = {
  playbookId: string
  playbookName: string
  parentId: string
  createdIds: string[]
  replayed: boolean
}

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
  paidWorkStatus: true,
  assignedTo: { select: { departmentId: true } },
  participants: { select: { userId: true } },
  premise: { select: { building: { select: { landlordId: true } } } },
} as const

export async function applyPlaybook(
  input: {
    parentId: string
    playbookId: string
    actor: PlaybookActor
    idempotencyKey?: string
    meta?: PlaybookMeta
  },
  deps: PlaybookDeps = {},
): Promise<ApplyPlaybookResult> {
  if (input.actor.role === "TENANT" || input.actor.role === "LANDLORD") {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const sourceRegistry = deps.registry ?? PLAYBOOKS
  const rawPlaybook = sourceRegistry.find((item) => item.id === input.playbookId)
  if (!rawPlaybook) {
    throw new ApiError(404, "PLAYBOOK_NOT_FOUND", "Типовой сценарий не найден.")
  }
  const parsedPlaybook = playbookDefinitionSchema.safeParse(rawPlaybook)
  if (!parsedPlaybook.success) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Сценарий содержит некорректные шаги или циклические зависимости.",
      parsedPlaybook.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    )
  }
  const playbook = parsedPlaybook.data

  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(input.actor)
  const now = (deps.now ?? (() => new Date()))()
  const publish = deps.publish ?? publishDomainEvent
  const eventKey = input.idempotencyKey?.trim() ? `playbook:${input.idempotencyKey.trim()}` : undefined

  const committed = await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Request" WHERE id = ${input.parentId} FOR UPDATE`
    const parent = await tx.request.findUnique({ where: { id: input.parentId }, select: parentSelect })
    if (!parent || !canSeeRequest(input.actor, parent, scope)) {
      throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
    }
    if (!canManageRequest(input.actor, parent, scope)) {
      throw new ApiError(403, "FORBIDDEN", "Применять сценарий может руководитель заявки или администратор.")
    }
    if (parent.depth !== 0 || parent.parentId !== null) {
      throw new ApiError(400, "SUBTASK_DEPTH_EXCEEDED", "Нельзя применить сценарий к подзадаче.")
    }
    if (CLOSED_SUBTASK_STATUSES.includes(parent.status)) {
      throw new ApiError(409, "INVALID_TRANSITION", "Нельзя применить сценарий к закрытой заявке.")
    }

    if (eventKey) {
      const previous = await tx.requestEvent.findUnique({
        where: { requestId_idempotencyKey: { requestId: parent.id, idempotencyKey: eventKey } },
        select: { payload: true },
      })
      if (previous) {
        const prevPayload = (previous.payload ?? {}) as { createdIds?: unknown }
        const createdIds = Array.isArray(prevPayload.createdIds)
          ? prevPayload.createdIds.filter((id): id is string => typeof id === "string")
          : []
        return {
          result: {
            playbookId: playbook.id,
            playbookName: playbook.name,
            parentId: parent.id,
            createdIds,
            replayed: true,
          },
          events: [] as DomainEvent[],
        }
      }
    }

    const startSeq = await nextSubtaskSeq(tx, parent.id)
    const idByKey = new Map<string, string>()
    const createdIds: string[] = []
    const events: DomainEvent[] = []

    for (let i = 0; i < playbook.steps.length; i += 1) {
      const step = playbook.steps[i]
      const subtaskSeq = startSeq + i
      const departmentId =
        (await resolveRequestDepartment(
          {
            type: step.category,
            author: { id: input.actor.id, role: "ADMIN", departmentId: null },
            assignedToId: null,
          },
          tx as never,
        )) ?? parent.departmentId
      const isBlocked = step.dependsOn.length > 0

      const created = await tx.request.create({
        data: {
          parentId: parent.id,
          depth: 1,
          subtaskSeq,
          premiseId: parent.premiseId,
          externalAddress: parent.externalAddress,
          externalAddressNote: parent.externalAddressNote,
          isPlanned: parent.isPlanned,
          // Жёсткое правило PR-B: slaDeadline всегда не null и равен сроку родителя.
          slaDeadline: parent.slaDeadline,
          recurrence: "NONE",
          paidWorkStatus: "NOT_REQUIRED",
          authorId: input.actor.id,
          departmentId,
          type: step.category,
          priority: step.priority ?? parent.priority,
          subject: step.title,
          description: step.description,
          status: "NEW" as RequestStatus,
          blockedAt: isBlocked ? now : null,
          createdAt: now,
        },
        select: { id: true, departmentId: true },
      })
      idByKey.set(step.key, created.id)
      createdIds.push(created.id)

      await tx.requestEvent.create({
        data: {
          requestId: created.id,
          actorId: input.actor.id,
          action: "create",
          toStatus: "NEW",
          payload: {
            parentId: parent.id,
            subtaskSeq,
            displayNumber: formatSubtaskNumber(parent.number, subtaskSeq),
            playbookId: playbook.id,
            playbookStepKey: step.key,
            slaDeadline: parent.slaDeadline.toISOString(),
          } as Prisma.InputJsonValue,
          createdAt: now,
        },
      })

      if (!isBlocked) {
        events.push({
          type: "request.created",
          requestId: created.id,
          actorId: input.actor.id,
          fromStatus: null,
          toStatus: "NEW",
          assigneeId: null,
          previousAssigneeId: null,
          departmentId: created.departmentId,
          occurredAt: now.toISOString(),
        })
      }
    }

    for (const step of playbook.steps) {
      const toRequestId = idByKey.get(step.key)!
      for (const depKey of step.dependsOn) {
        const fromRequestId = idByKey.get(depKey)!
        await tx.requestDependency.create({
          data: {
            parentRequestId: parent.id,
            fromRequestId,
            toRequestId,
            createdById: input.actor.id,
            createdAt: now,
          },
        })
      }
    }

    await tx.requestEvent.create({
      data: {
        requestId: parent.id,
        actorId: input.actor.id,
        action: "playbook_applied",
        fromStatus: parent.status,
        toStatus: parent.status,
        payload: {
          playbookId: playbook.id,
          playbookName: playbook.name,
          createdIds,
        } as Prisma.InputJsonValue,
        idempotencyKey: eventKey,
        createdAt: now,
      },
    })

    await audit(
      {
        actorId: input.actor.id,
        action: "request.playbook.apply",
        entity: "Request",
        entityId: parent.id,
        after: { playbookId: playbook.id, createdIds },
        meta: input.meta,
      },
      tx,
    )

    return {
      result: {
        playbookId: playbook.id,
        playbookName: playbook.name,
        parentId: parent.id,
        createdIds,
        replayed: false,
      },
      events,
    }
  })

  for (const event of committed.events) {
    await publish(event)
  }

  return committed.result
}
