import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeRequest } from "@/lib/request-serializers"
import { requireCapability } from "@/lib/route-guards"
import { canManageRequest, loadRequestScope, requestWhereForScope } from "@/lib/access/requests"
import { isStaffRole, STAFF_ROLES } from "@/lib/role-policy"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

type RequestUser = { id: string; role: string; departmentId: string | null }

async function findAccessibleRequest(id: string, user: RequestUser) {
  const scope = await loadRequestScope(user)
  return prisma.request.findFirst({
    where: {
      AND: [{ id }, requestWhereForScope(user, scope)],
    },
    include: {
      author: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
        },
      },
      assignedTo: {
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          role: true,
        },
      },
      premise: {
        include: {
          building: {
            select: {
              id: true,
              name: true,
              address: true,
            },
          },
        },
      },
      comments: {
        include: {
          user: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              role: true,
            },
          },
        },
        orderBy: {
          createdAt: "asc",
        },
      },
      attachments: true,
    },
  })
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
  const foundRequest = await findAccessibleRequest(id, user)

  if (!foundRequest) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  return NextResponse.json({
    request: serializeRequest(foundRequest),
  })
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
      return NextResponse.json({ error: "Некорректная дата дедлайна." }, { status: 400 })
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

  await prisma.request.update({ where: { id }, data })

  const updated = await findAccessibleRequest(id, user)

  return NextResponse.json({
    request: updated ? serializeRequest(updated) : null,
  })
}
