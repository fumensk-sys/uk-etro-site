import { Prisma, type PrismaClient, type RequestParticipantRole } from "@prisma/client"
import { z } from "zod"
import { canManageRequest, canSeeRequest, loadRequestScope, type RequestScope } from "@/lib/access/requests"
import { ApiError } from "@/lib/api/errors"
import { audit } from "@/lib/audit/log"
import { prisma } from "@/lib/prisma"
import { ASSIGNEE_ROLES } from "@/lib/requests/assignees"
import { STAFF_ROLES } from "@/lib/role-policy"

// Участники заявки / подзадачи (PR-B MVP): только CO_ASSIGNEE и OBSERVER.
// Единственный источник ответственного — Request.assignedToId (без зеркалирования RESPONSIBLE и без APPROVER).

export const PARTICIPANT_ROLES = ["CO_ASSIGNEE", "OBSERVER"] as const satisfies readonly RequestParticipantRole[]

export const addParticipantSchema = z.object({
  userId: z.string().trim().min(1, "Укажите пользователя.").max(191),
  role: z.enum(PARTICIPANT_ROLES, {
    errorMap: () => ({ message: "Допустимы только роли CO_ASSIGNEE и OBSERVER." }),
  }),
})

export type ParticipantActor = { id: string; role: string; departmentId: string | null }

export type ParticipantMeta = { ip?: string | null; userAgent?: string | null }

export type ParticipantDeps = {
  db?: PrismaClient
  loadScope?: (actor: ParticipantActor) => Promise<RequestScope>
}

const requestAccessSelect = {
  id: true,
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
  parent: { select: { id: true, departmentId: true, authorId: true, assignedToId: true } },
  participants: { select: { userId: true } },
  premise: { select: { building: { select: { landlordId: true } } } },
} as const

/**
 * Проверка допустимости роли пользователя для участника задачи:
 * - CO_ASSIGNEE: только EMPLOYEE | DEPT_HEAD;
 * - OBSERVER: любой активный сотрудник УК (ADMIN | DEPT_HEAD | CONTRACT_OFFICER | EMPLOYEE);
 * - TENANT / LANDLORD / LEAD и любые прочие роли — запрещены (400 VALIDATION_ERROR).
 */
export function validateParticipantRole(targetUserRole: string, participantRole: RequestParticipantRole): void {
  if (!(STAFF_ROLES as readonly string[]).includes(targetUserRole)) {
    throw new ApiError(400, "VALIDATION_ERROR", "В участники задачи можно добавлять только сотрудников УК.", [
      { path: "userId", message: "Пользователь не является сотрудником УК." },
    ])
  }
  if (participantRole === "CO_ASSIGNEE" && !(ASSIGNEE_ROLES as readonly string[]).includes(targetUserRole)) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Соисполнителем может быть только сотрудник или руководитель подразделения.",
      [{ path: "userId", message: "Для CO_ASSIGNEE допустимы роли EMPLOYEE и DEPT_HEAD." }],
    )
  }
}

export async function listParticipants(
  requestId: string,
  actor: ParticipantActor,
  deps: ParticipantDeps = {},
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
  return db.requestParticipant.findMany({
    where: { requestId },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: {
      id: true,
      requestId: true,
      userId: true,
      role: true,
      addedById: true,
      createdAt: true,
      user: { select: { id: true, firstName: true, lastName: true, role: true, departmentId: true } },
    },
  })
}

export async function addParticipant(
  requestId: string,
  input: unknown,
  actor: ParticipantActor,
  meta: ParticipantMeta = {},
  deps: ParticipantDeps = {},
) {
  if (actor.role === "TENANT" || actor.role === "LANDLORD") {
    throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
  }
  const parsed = addParticipantSchema.safeParse(input)
  if (!parsed.success) {
    throw new ApiError(
      400,
      "VALIDATION_ERROR",
      "Проверьте данные участника.",
      parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    )
  }

  const db = deps.db ?? prisma
  const scope = await (deps.loadScope ?? loadRequestScope)(actor)
  const { userId, role } = parsed.data

  return db.$transaction(async (tx) => {
    const request = await tx.request.findUnique({ where: { id: requestId }, select: requestAccessSelect })
    if (!request || !canSeeRequest(actor, request, scope)) {
      throw new ApiError(404, "NOT_FOUND", "Заявка не найдена.")
    }
    if (!canManageRequest(actor, request, scope)) {
      throw new ApiError(403, "FORBIDDEN", "Управлять участниками может руководитель подразделения или администратор.")
    }

    const target = await tx.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, isActive: true, firstName: true, lastName: true, departmentId: true },
    })
    if (!target || !target.isActive) {
      throw new ApiError(400, "VALIDATION_ERROR", "Активный сотрудник УК не найден.", [
        { path: "userId", message: "Пользователь не найден или деактивирован." },
      ])
    }
    validateParticipantRole(target.role, role)

    const existing = await tx.requestParticipant.findUnique({
      where: { requestId_userId_role: { requestId, userId, role } },
      select: {
        id: true,
        requestId: true,
        userId: true,
        role: true,
        addedById: true,
        createdAt: true,
        user: { select: { id: true, firstName: true, lastName: true, role: true, departmentId: true } },
      },
    })
    if (existing) return { participant: existing, created: false }

    try {
      const created = await tx.requestParticipant.create({
        data: { requestId, userId, role, addedById: actor.id },
        select: {
          id: true,
          requestId: true,
          userId: true,
          role: true,
          addedById: true,
          createdAt: true,
          user: { select: { id: true, firstName: true, lastName: true, role: true, departmentId: true } },
        },
      })
      await tx.requestEvent.create({
        data: {
          requestId,
          actorId: actor.id,
          action: "participant_added",
          fromStatus: request.status,
          toStatus: request.status,
          payload: { participantId: created.id, userId, role } as Prisma.InputJsonValue,
        },
      })
      await audit(
        {
          actorId: actor.id,
          action: "request.participant.add",
          entity: "Request",
          entityId: requestId,
          after: { participantId: created.id, userId, role },
          meta,
        },
        tx,
      )
      return { participant: created, created: true }
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        const raced = await tx.requestParticipant.findUnique({
          where: { requestId_userId_role: { requestId, userId, role } },
          select: {
            id: true,
            requestId: true,
            userId: true,
            role: true,
            addedById: true,
            createdAt: true,
            user: { select: { id: true, firstName: true, lastName: true, role: true, departmentId: true } },
          },
        })
        if (raced) return { participant: raced, created: false }
      }
      throw error
    }
  })
}

export async function removeParticipant(
  requestId: string,
  participantId: string,
  actor: ParticipantActor,
  meta: ParticipantMeta = {},
  deps: ParticipantDeps = {},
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
    if (!canManageRequest(actor, request, scope)) {
      throw new ApiError(403, "FORBIDDEN", "Управлять участниками может руководитель подразделения или администратор.")
    }
    const participant = await tx.requestParticipant.findFirst({
      where: { id: participantId, requestId },
      select: { id: true, userId: true, role: true },
    })
    if (!participant) {
      throw new ApiError(404, "NOT_FOUND", "Участник не найден.")
    }
    await tx.requestParticipant.delete({ where: { id: participant.id } })
    await tx.requestEvent.create({
      data: {
        requestId,
        actorId: actor.id,
        action: "participant_removed",
        fromStatus: request.status,
        toStatus: request.status,
        payload: { participantId: participant.id, userId: participant.userId, role: participant.role } as Prisma.InputJsonValue,
      },
    })
    await audit(
      {
        actorId: actor.id,
        action: "request.participant.remove",
        entity: "Request",
        entityId: requestId,
        before: { participantId: participant.id, userId: participant.userId, role: participant.role },
        after: null,
        meta,
      },
      tx,
    )
  })
}
