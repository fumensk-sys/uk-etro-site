import { NextResponse } from "next/server"
import type { RequestStatus } from "@prisma/client"
import { z } from "zod"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { ApiError, apiErrorResponse, errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { managedDepartmentIds } from "@/lib/access/departments"
import { getClientAddress } from "@/lib/security/request-security"
import { acceptanceText, lastResult, type HistoryEvent } from "./history"
import { listSavedPhotosFor } from "./photos-store"
import { canUseEmployeeCabinet } from "./tasks"
import { transition, type TransitionResult } from "./platform"

/**
 * Назначение и переназначение руководителем подразделения или замещающим (ТЗ 3.2.3).
 * Руководитель видит заявки своих подразделений и назначает их сотрудникам этого же подразделения.
 * Переход assign выполняет платформа: история, журнал, уведомление нового исполнителя и
 * сохранение согласования при ON_APPROVAL — её зона (контракт, разделы 7 и 9).
 */

export const ASSIGN_REASONS = [
  "Сотрудник отсутствует",
  "Перераспределение нагрузки",
  "Нужна другая квалификация",
  "Другая причина",
] as const

const ASSIGNABLE_ROLES = ["EMPLOYEE", "DEPT_HEAD"]

const assignSchema = z
  .object({
    assigneeId: z.string().trim().min(1, "Выберите исполнителя").max(100),
    reason: z.enum(ASSIGN_REASONS, { message: "Выберите причину переназначения" }).optional(),
    comment: z.string().trim().max(2000).optional(),
    idempotencyKey: z.string().trim().min(8).max(100).regex(/^[\w-]+$/, "Неверный ключ запроса"),
  })
  .strict()

type Actor = { id: string; role: string; departmentId?: string | null }
type TeamTask = { id: string; status: string; assignedToId: string | null; departmentId: string | null }
type Member = { id: string; role: string; isActive: boolean; departmentId: string | null }

export type AssignDeps = {
  isEnabled: () => boolean
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  managedDepartments: (actor: Actor) => Promise<string[]>
  findTask: (id: string) => Promise<TeamTask | null>
  findMember: (id: string) => Promise<Member | null>
  transition: typeof transition
  clientIp: (request: Request) => string | null
}

export function createAssignHandler(deps: AssignDeps) {
  return async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
    if (!deps.isEnabled()) return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
    const actor = await deps.requireCurrentUser(request)
    if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
    // Роль не из кабинета — 404, как в proxy: маршрут не раскрываем (контракт платформы, раздел 3).
    if (!canUseEmployeeCabinet(actor.role)) return errorResponse(404, "NOT_FOUND", "Задание не найдено.")

    const { id } = await context.params
    const managed = await deps.managedDepartments(actor)
    const task = await deps.findTask(id)
    // Заявку чужого подразделения не раскрываем.
    if (!task || !task.departmentId || !managed.includes(task.departmentId)) {
      return errorResponse(404, "NOT_FOUND", "Задание не найдено.")
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      body = undefined
    }
    const parsed = assignSchema.safeParse(body)
    if (!parsed.success) {
      return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", {
        details: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      })
    }
    const { assigneeId, reason, comment, idempotencyKey } = parsed.data
    const reassign = Boolean(task.assignedToId) && task.assignedToId !== assigneeId
    if (reassign && !reason) {
      return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", {
        details: [{ path: "reason", message: "Выберите причину переназначения" }],
      })
    }
    if (reason === "Другая причина" && (comment?.length ?? 0) < 5) {
      return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", {
        details: [{ path: "comment", message: "Опишите причину" }],
      })
    }

    const member = await deps.findMember(assigneeId)
    if (!member || !member.isActive || !ASSIGNABLE_ROLES.includes(member.role) || member.departmentId !== task.departmentId) {
      return errorResponse(422, "INVALID_ASSIGNEE", "Исполнитель должен быть активным сотрудником этого подразделения.")
    }

    let result: TransitionResult
    try {
      result = await deps.transition(
        id,
        "assign",
        { id: actor.id, role: actor.role, departmentId: actor.departmentId ?? null },
        {
          assigneeId,
          reason: reason ? (comment ? `${reason}: ${comment}` : reason) : undefined,
          comment,
        },
        {
          idempotencyKey: `employee-assign:${idempotencyKey}`,
          meta: { ip: deps.clientIp(request), userAgent: request.headers.get("user-agent") },
        },
      )
    } catch (error) {
      if (error instanceof ApiError) return apiErrorResponse(error)
      throw error
    }
    return NextResponse.json(
      { request: result.request, event: result.event, replayed: result.replayed },
      { headers: { "Cache-Control": "no-store" } },
    )
  }
}

export async function actorDepartmentId(userId: string): Promise<string | null> {
  const row = await prisma.user.findUnique({ where: { id: userId }, select: { departmentId: true } })
  return row?.departmentId ?? null
}

export async function managedDepartmentsFor(actor: Actor): Promise<string[]> {
  return managedDepartmentIds({ id: actor.id, role: actor.role, departmentId: await actorDepartmentId(actor.id) })
}

// Закрытые заявки: в «Команде» не показываются.
const CLOSED: RequestStatus[] = ["DONE", "REJECTED", "CANCELLED"]

export type TeamTaskRow = {
  id: string
  number?: number | null
  subject: string
  status: string
  priority: string
  deadline: Date
  createdAt: Date
  departmentId: string
  assignee: { id: string; name: string } | null
  place: string
}

export type TeamMember = { id: string; name: string; departmentId: string }

export async function listTeam(departmentIds: string[]): Promise<{ tasks: TeamTaskRow[]; members: TeamMember[] }> {
  if (departmentIds.length === 0) return { tasks: [], members: [] }
  const [tasks, members] = await Promise.all([
    prisma.request.findMany({
      where: { departmentId: { in: departmentIds }, status: { notIn: CLOSED } },
      orderBy: { slaDeadline: "asc" },
      take: 300,
      select: {
        id: true,
        number: true,
        subject: true,
        status: true,
        priority: true,
        slaDeadline: true,
        createdAt: true,
        departmentId: true,
        assignedTo: { select: { id: true, firstName: true, lastName: true } },
        externalAddress: true,
        premise: { select: { number: true, building: { select: { name: true } } } },
      },
    }),
    prisma.user.findMany({
      where: { departmentId: { in: departmentIds }, isActive: true, role: { in: ["EMPLOYEE", "DEPT_HEAD"] } },
      orderBy: [{ lastName: "asc" }, { firstName: "asc" }],
      select: { id: true, firstName: true, lastName: true, departmentId: true },
    }),
  ])
  return {
    tasks: tasks.map((row) => ({
      id: row.id,
      number: row.number,
      subject: row.subject,
      status: row.status,
      priority: row.priority,
      deadline: row.slaDeadline,
      createdAt: row.createdAt,
      departmentId: row.departmentId ?? "",
      assignee: row.assignedTo ? { id: row.assignedTo.id, name: `${row.assignedTo.lastName} ${row.assignedTo.firstName}`.trim() } : null,
      // Внешняя заявка (#11) идёт без помещения: место — адрес из заявки.
      place: row.premise ? `${row.premise.building.name} · пом. ${row.premise.number}` : row.externalAddress,
    })),
    members: members.map((user) => ({ id: user.id, name: `${user.lastName} ${user.firstName}`.trim(), departmentId: user.departmentId ?? "" })),
  }
}

export type DoneTaskRow = {
  id: string
  number?: number | null
  subject: string
  departmentId: string
  completedAt: Date
  assignee: { id: string; name: string } | null
  place: string
  /** Приёмка не состоялась (нет на месте, отказ): результат у руководителя (ТЗ 3.2.5). */
  needsDecision: boolean
  /** Закрыто без завершения в кабинете (старый маршрут статуса): ни приёмки, ни подписи нет. */
  withoutReport: boolean
  acceptance: string | null
  comment: string | null
  photosAfter: string[]
  hasSignature: boolean
}

/** Сколько дней «Команда» показывает выполненные задания для возврата на доработку. */
export const DONE_WINDOW_DAYS = 30

/**
 * Выполненные задания подразделений за DONE_WINDOW_DAYS дней (ТЗ 3.2.2, 3.2.5): итог приёмки,
 * фото «после» и подпись — чтобы руководитель решил, принять результат или вернуть на доработку.
 */
export async function listTeamDone(departmentIds: string[], now = new Date()): Promise<DoneTaskRow[]> {
  if (departmentIds.length === 0) return []
  const since = new Date(now.getTime() - DONE_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  const rows = await prisma.request.findMany({
    where: { departmentId: { in: departmentIds }, status: "DONE", completedAt: { gte: since } },
    orderBy: { completedAt: "desc" },
    take: 100,
    select: {
      id: true,
      number: true,
      subject: true,
      departmentId: true,
      completedAt: true,
      createdAt: true,
      assignedTo: { select: { id: true, firstName: true, lastName: true } },
      externalAddress: true,
      premise: { select: { number: true, building: { select: { name: true } } } },
      events: {
        where: { action: "complete" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { id: true, actorId: true, action: true, toStatus: true, payload: true, idempotencyKey: true, createdAt: true },
      },
    },
  })
  const photos = await listSavedPhotosFor(rows.map((row) => row.id))
  return rows.map((row) => {
    const events: HistoryEvent[] = row.events.map((event) => ({ ...event, actorName: "" }))
    const saved = photos.get(row.id) ?? []
    const result = lastResult(
      events,
      saved.filter((photo) => photo.stage === "signature"),
    )
    return {
      id: row.id,
      number: row.number,
      subject: row.subject,
      departmentId: row.departmentId ?? "",
      completedAt: row.completedAt ?? row.createdAt,
      assignee: row.assignedTo ? { id: row.assignedTo.id, name: `${row.assignedTo.lastName} ${row.assignedTo.firstName}`.trim() } : null,
      place: row.premise ? `${row.premise.building.name} · пом. ${row.premise.number}` : row.externalAddress,
      needsDecision: result?.acceptance === "ABSENT" || result?.acceptance === "REFUSED",
      withoutReport: result === null,
      acceptance: result ? acceptanceText(row.events[0]?.payload) : null,
      comment: result?.comment ?? null,
      photosAfter: saved.filter((photo) => photo.stage === "after").map((photo) => photo.url),
      hasSignature: Boolean(result?.signatureUrl),
    }
  })
}

export const POST = createAssignHandler({
  isEnabled: () => getCapability("employeeCabinet").enabled,
  requireCurrentUser,
  managedDepartments: managedDepartmentsFor,
  findTask: (id) => prisma.request.findUnique({ where: { id }, select: { id: true, status: true, assignedToId: true, departmentId: true } }),
  findMember: (id) => prisma.user.findUnique({ where: { id }, select: { id: true, role: true, isActive: true, departmentId: true } }),
  transition,
  clientIp: (request) => getClientAddress(request),
})
