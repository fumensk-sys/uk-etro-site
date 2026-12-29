import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { loadRequestCard } from "@/lib/requests/card-loader"
import { requireCapability } from "@/lib/route-guards"
import { canManageRequest, canSeeRequest, loadRequestScope, requestWhereForScope } from "@/lib/access/requests"
import { isStaffRole } from "@/lib/role-policy"
import { canAssignTo } from "@/lib/requests/assignees"
import { getCapability } from "@/lib/capabilities"
import { ApiError, apiErrorResponse } from "@/lib/api/errors"
import { recordRequestEvent, transition } from "@/lib/requests/state-machine"
import { createAdminDeleteHandler } from "@/lib/admin-delete/handler"
import { deleteRequest } from "@/lib/requests/delete"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const { id } = await params
  // Карточка: заявка, история статусов, результат и доступные действия (ТЗ 3.1.4, сценарий 2).
  const card = await loadRequestCard(id, user)

  if (!card) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  return NextResponse.json({ request: card })
}

/**
 * ТЗ 4.3: назначение ответственного исполнителя и установка SLA-дедлайна.
 * Доступно администратору и сотруднику УК.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (!isStaffRole(user.role)) {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
  }

  const { id } = await params
  const body = (await request.json().catch(() => null)) as {
    assignedToId?: string | null
    slaDeadline?: string
  } | null

  if (!body || (body.assignedToId === undefined && body.slaDeadline === undefined)) {
    return NextResponse.json(
      { error: "Передайте assignedToId и/или slaDeadline." },
      { status: 400 }
    )
  }

  const data: { assignedToId?: string | null; slaDeadline?: Date } = {}

  if (body.assignedToId !== undefined) {
    if (body.assignedToId === null || body.assignedToId === "") {
      data.assignedToId = null
    } else {
      data.assignedToId = body.assignedToId
    }
  }

  if (body.slaDeadline !== undefined) {
    const deadline = new Date(body.slaDeadline)

    if (Number.isNaN(deadline.getTime())) {
      return NextResponse.json({ error: "Некорректная дата нормативного срока." }, { status: 400 })
    }

    data.slaDeadline = deadline
  }

  // Чужую заявку не раскрываем (404); видимую, но не своего подразделения, назначать нельзя (403).
  const scope = await loadRequestScope(user)
  const existing = await prisma.request.findFirst({
    where: { AND: [{ id }, requestWhereForScope(user, scope)] },
    select: {
      id: true,
      status: true,
      paidWorkStatus: true,
      departmentId: true,
      parentId: true,
      depth: true,
      authorId: true,
      assignedToId: true,
      isPlanned: true,
      type: true,
      assignedTo: { select: { departmentId: true } },
      parent: { select: { departmentId: true } },
      participants: { select: { userId: true } },
    },
  })

  if (!existing || !canSeeRequest(user, existing, scope)) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }
  // Заявка без подразделения, которую руководитель видит по категории или как автор, переходит
  // в его подразделение при первом назначении (кроме кросс-отдельских подзадач).
  const adoptedDepartmentId =
    user.role === "DEPT_HEAD" && !existing.departmentId && existing.depth === 0
      ? (scope.managedDepartmentIds[0] ?? null)
      : null
  const manageable = adoptedDepartmentId
    ? canManageRequest(user, { departmentId: adoptedDepartmentId }, scope)
    : canManageRequest(user, existing, scope)
  if (!manageable) {
    return NextResponse.json({ error: "Назначать исполнителя может руководитель подразделения заявки." }, { status: 403 })
  }

  if (typeof data.assignedToId === "string") {
    const actor = { id: user.id, role: user.role, departmentId: user.departmentId ?? null }
    const assignableDepartmentIds =
      existing.parentId && existing.departmentId
        ? [...new Set([...scope.managedDepartmentIds, existing.departmentId])]
        : scope.managedDepartmentIds
    if (!(await canAssignTo(actor, assignableDepartmentIds, data.assignedToId))) {
      return NextResponse.json({ error: "Исполнитель не найден среди сотрудников подразделения." }, { status: 400 })
    }
  }

  // До перехода: машина состояний проверяет права по подразделению заявки.
  if (adoptedDepartmentId) await prisma.request.update({ where: { id }, data: { departmentId: adoptedDepartmentId } })

  const actor = { id: user.id, role: user.role, departmentId: user.departmentId ?? null }
  const current = await prisma.request.findUnique({
    where: { id },
    select: { status: true, assignedToId: true, slaDeadline: true },
  })
  const deadlineChanged =
    data.slaDeadline !== undefined &&
    current?.slaDeadline !== undefined &&
    data.slaDeadline.getTime() !== current.slaDeadline.getTime()
  const nextDeadlineIso = deadlineChanged && data.slaDeadline ? data.slaDeadline.toISOString() : undefined
  const previousDeadlineIso = deadlineChanged && current?.slaDeadline ? current.slaDeadline.toISOString() : undefined
  let deadlineLoggedInTransition = false
  let unassignedFromId: string | null = null

  // С кабинетом сотрудника назначение идёт через машину состояний (решение PM 06.11): заявка «Назначена»,
  // событие assign в истории, уведомление исполнителю. Снять исполнителя можно только у «Новой» заявки.
  if (getCapability("employeeCabinet").enabled && data.assignedToId !== undefined) {
    if (data.assignedToId === null) {
      if (current?.assignedToId && current.status !== "NEW") {
        return NextResponse.json(
          { error: "Исполнителя назначенной заявки меняют переназначением, а не снятием.", code: "INVALID_TRANSITION" },
          { status: 409 },
        )
      }
      if (current?.assignedToId) unassignedFromId = current.assignedToId
    } else if (current?.assignedToId !== data.assignedToId || current?.status === "NEW") {
      try {
        await transition(
          id,
          "assign",
          actor,
          {
            assigneeId: data.assignedToId,
            ...(nextDeadlineIso ? { slaDeadline: nextDeadlineIso, previousSlaDeadline: previousDeadlineIso } : {}),
          },
          { meta: { ip: request.headers.get("x-forwarded-for"), userAgent: request.headers.get("user-agent") } },
        )
        deadlineLoggedInTransition = Boolean(nextDeadlineIso)
      } catch (error) {
        if (error instanceof ApiError) return apiErrorResponse(error)
        throw error
      }
      delete data.assignedToId
    } else {
      delete data.assignedToId
    }
  } else if (data.assignedToId === null && current?.assignedToId) {
    unassignedFromId = current.assignedToId
  }

  if (Object.keys(data).length > 0) await prisma.request.update({ where: { id }, data })

  if (unassignedFromId) {
    await recordRequestEvent(id, actor, "unassign", { previousAssigneeId: unassignedFromId }).catch(() => undefined)
  }
  if (nextDeadlineIso && !deadlineLoggedInTransition) {
    await recordRequestEvent(id, actor, "deadline_updated", {
      slaDeadline: nextDeadlineIso,
      previousSlaDeadline: previousDeadlineIso,
    }).catch(() => undefined)
  }

  return NextResponse.json({
    request: await loadRequestCard(id, user),
  })
}

export const DELETE = createAdminDeleteHandler({ capability: "helpdesk", remove: deleteRequest })
