import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { loadRequestCard } from "@/lib/requests/card-loader"
import { requireCapability } from "@/lib/route-guards"
import { canManageRequest, loadRequestScope, requestWhereForScope } from "@/lib/access/requests"
import { isStaffRole, STAFF_ROLES } from "@/lib/role-policy"
import { getCapability } from "@/lib/capabilities"
import { ApiError, apiErrorResponse } from "@/lib/api/errors"
import { transition } from "@/lib/requests/state-machine"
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
      const assignee = await prisma.user.findFirst({
        where: {
          id: body.assignedToId,
          isActive: true,
          role: { in: [...STAFF_ROLES] },
        },
        select: { id: true },
      })

      if (!assignee) {
        return NextResponse.json(
          { error: "Исполнитель не найден среди сотрудников." },
          { status: 400 }
        )
      }

      data.assignedToId = assignee.id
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
    select: { id: true, departmentId: true },
  })

  if (!existing) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }
  if (!canManageRequest(user, existing, scope)) {
    return NextResponse.json({ error: "Назначать исполнителя может руководитель подразделения заявки." }, { status: 403 })
  }

  // С кабинетом сотрудника назначение идёт через машину состояний (решение PM 06.11): заявка «Назначена»,
  // событие assign в истории, уведомление исполнителю. Снять исполнителя можно только у «Новой» заявки.
  if (getCapability("employeeCabinet").enabled && data.assignedToId !== undefined) {
    const current = await prisma.request.findUnique({ where: { id }, select: { status: true, assignedToId: true } })
    if (data.assignedToId === null) {
      if (current?.assignedToId && current.status !== "NEW") {
        return NextResponse.json(
          { error: "Исполнителя назначенной заявки меняют переназначением, а не снятием.", code: "INVALID_TRANSITION" },
          { status: 409 },
        )
      }
    } else if (current?.assignedToId !== data.assignedToId || current?.status === "NEW") {
      try {
        await transition(
          id,
          "assign",
          { id: user.id, role: user.role, departmentId: user.departmentId ?? null },
          { assigneeId: data.assignedToId },
          { meta: { ip: request.headers.get("x-forwarded-for"), userAgent: request.headers.get("user-agent") } },
        )
      } catch (error) {
        if (error instanceof ApiError) return apiErrorResponse(error)
        throw error
      }
    }
    delete data.assignedToId
  }

  if (Object.keys(data).length > 0) await prisma.request.update({ where: { id }, data })

  return NextResponse.json({
    request: await loadRequestCard(id, user),
  })
}

export const DELETE = createAdminDeleteHandler({ capability: "helpdesk", remove: deleteRequest })
