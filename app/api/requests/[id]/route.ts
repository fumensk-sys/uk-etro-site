import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeRequest } from "@/lib/request-serializers"
import { requireCapability } from "@/lib/route-guards"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

async function findAccessibleRequest(id: string, userId: string, role: string) {
  return prisma.request.findFirst({
    where: {
      id,
      ...(role === "ADMIN"
        ? {}
        : role === "LANDLORD"
          ? {
              premise: {
                building: {
                  landlordId: userId,
                },
              },
            }
          : {
              authorId: userId,
            }),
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
  const foundRequest = await findAccessibleRequest(id, user.id, user.role)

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
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") {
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
          role: { in: ["ADMIN", "EMPLOYEE"] },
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

  const existing = await prisma.request.findUnique({ where: { id }, select: { id: true } })

  if (!existing) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  await prisma.request.update({ where: { id }, data })

  const updated = await findAccessibleRequest(id, user.id, user.role)

  return NextResponse.json({
    request: updated ? serializeRequest(updated) : null,
  })
}
