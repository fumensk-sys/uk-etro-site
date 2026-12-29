import { NextResponse } from "next/server"
import { RequestPriority, RequestStatus, RequestRecurrence, type Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { canAuthorCreateRequestOnPremise, requireCurrentUser } from "@/lib/auth-server"
import { serializeRequest } from "@/lib/request-serializers"
import { sendMailSafe, getAdminEmails } from "@/lib/mailer"
import { requireCapability } from "@/lib/route-guards"
import { loadRequestScope, requestAccessWhere } from "@/lib/access/requests"
import { canAssignRequests, canAssignTo } from "@/lib/requests/assignees"
import { resolveRequestDepartment } from "@/lib/requests/department-routing"
import { pageResult } from "@/lib/api/pagination"
import { formatRequestNumber } from "@/lib/requests/number"
import { parseRequestListRequest, requestListOrderBy, requestListWhere } from "@/lib/requests/request-list-query"
import { isStaffRole } from "@/lib/role-policy"

const UK_PHONE = "+7 (383) 278-72-51"

const recurrenceValues = new Set<string>(Object.values(RequestRecurrence))

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function mapPriority(priority?: string) {
  if (priority === "high") return RequestPriority.HIGH
  if (priority === "low") return RequestPriority.LOW
  return RequestPriority.MEDIUM
}

// Связи заявки для списка: одинаковы для полного и постраничного ответа (serializeRequest).
const requestListInclude = {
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
  department: {
    select: {
      id: true,
      name: true,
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
} satisfies Prisma.RequestInclude

export async function GET(request: Request) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  // Без параметров — весь видимый список, как раньше; с page, pageSize, q или фильтрами — страница
  // (lib/requests/request-list-query.ts). Права пользователя действуют в обоих случаях.
  const list = parseRequestListRequest(request)
  if (list.kind === "invalid") return NextResponse.json({ error: list.error }, { status: 400 })

  const accessWhere: Prisma.RequestWhereInput = { AND: [await requestAccessWhere(user), { parentId: null }] }

  if (list.kind === "page") {
    const where = { AND: [accessWhere, requestListWhere(list.filters)] }
    const [items, total] = await Promise.all([
      prisma.request.findMany({
        where,
        orderBy: requestListOrderBy,
        skip: list.pagination.skip,
        take: list.pagination.take,
        include: requestListInclude,
      }),
      prisma.request.count({ where }),
    ])
    return NextResponse.json(pageResult(items.map(serializeRequest), total, list.pagination))
  }

  const requests = await prisma.request.findMany({
    where: accessWhere,
    orderBy: requestListOrderBy,
    include: requestListInclude,
  })

  console.log("[api/requests][GET]", {
    userId: user.id,
    role: user.role,
    count: requests.length,
  })

  return NextResponse.json({
    requests: requests.map(serializeRequest),
  })
}

export async function POST(request: Request) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  try {
    const body = (await request.json()) as {
      premiseId?: string
      type?: string
      category?: string
      priority?: string
      subject?: string
      description?: string
      // Поля плановых задач — только для администратора/сотрудника
      assignedToId?: string
      slaDeadline?: string
      isPlanned?: boolean
      recurrence?: string
    }

    if (!body.premiseId || !body.subject?.trim() || !body.description?.trim()) {
      return NextResponse.json(
        { error: "Требуются premiseId, subject и description." },
        { status: 400 }
      )
    }

    const premise = await prisma.premise.findUnique({
      where: { id: body.premiseId },
      include: {
        building: true,
      },
    })

    if (!premise) {
      return NextResponse.json({ error: "Помещение не найдено." }, { status: 404 })
    }

    const canCreate = await canAuthorCreateRequestOnPremise(prisma, user, {
      id: premise.id,
      landlordId: premise.building.landlordId,
      tenantId: premise.tenantId,
    })

    if (!canCreate) {
      const error =
        user.role === "TENANT"
          ? `По выбранному помещению нет действующего договора. Обратитесь в УК: ${UK_PHONE}`
          : "Доступ запрещен."
      return NextResponse.json({ error }, { status: 403 })
    }

    const isStaff = isStaffRole(user.role)

    // SLA: по умолчанию 48 часов; администратор может задать явный дедлайн
    let slaDeadline = new Date(Date.now() + 48 * 60 * 60 * 1000)
    if (isStaff && body.slaDeadline) {
      const parsed = new Date(body.slaDeadline)
      if (!Number.isNaN(parsed.getTime())) slaDeadline = parsed
    }

    // Назначение исполнителя: сотрудник или руководитель подразделения; руководитель — только своего подразделения.
    let assignedToId: string | undefined
    if (isStaff && body.assignedToId) {
      const actor = { id: user.id, role: user.role, departmentId: user.departmentId ?? null }
      if (!canAssignRequests(user.role)) {
        return NextResponse.json({ error: "Назначать исполнителя может руководитель подразделения." }, { status: 403 })
      }
      const scope = await loadRequestScope(actor)
      if (!(await canAssignTo(actor, scope.managedDepartmentIds, body.assignedToId))) {
        return NextResponse.json({ error: "Исполнитель не найден среди сотрудников подразделения." }, { status: 400 })
      }
      assignedToId = body.assignedToId
    }

    const type = body.type?.trim() || body.category?.trim() || "GENERAL"
    const departmentId = await resolveRequestDepartment({
      type,
      author: { id: user.id, role: user.role, departmentId: user.departmentId ?? null },
      assignedToId,
    })

    const recurrence =
      isStaff && body.recurrence && recurrenceValues.has(body.recurrence.toUpperCase())
        ? (body.recurrence.toUpperCase() as RequestRecurrence)
        : RequestRecurrence.NONE

    const createdRequest = await prisma.request.create({
      data: {
        premiseId: premise.id,
        authorId: user.id,
        assignedToId,
        departmentId,
        type,
        priority: mapPriority(body.priority),
        subject: body.subject.trim(),
        description: body.description.trim(),
        status: RequestStatus.NEW,
        slaDeadline,
        isPlanned: isStaff ? Boolean(body.isPlanned) : false,
        recurrence,
        events: {
          create: {
            actorId: user.id,
            action: "create",
            toStatus: RequestStatus.NEW,
            payload: {
              ...(assignedToId ? { assignedToId } : {}),
              slaDeadline: slaDeadline.toISOString(),
              isPlanned: isStaff ? Boolean(body.isPlanned) : false,
            },
          },
        },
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
        department: {
          select: {
            id: true,
            name: true,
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
        },
        attachments: true,
      },
    })

    console.log("[api/requests][POST] created", {
      id: createdRequest.id,
      authorId: createdRequest.authorId,
      premiseId: createdRequest.premiseId,
      status: createdRequest.status,
    })

    // ТЗ 5.3: e-mail администратору при создании новой заявки
    const formattedNumber = formatRequestNumber(createdRequest.number, createdRequest.id)
    void getAdminEmails().then((emails) =>
      Promise.all(
        emails.map((to) =>
          sendMailSafe({
            to,
            subject: `Новая заявка ${formattedNumber}: ${createdRequest.subject}`,
            text:
              `Поступила новая заявка ${formattedNumber} от ${user.firstName} ${user.lastName}.\n` +
              `Объект: ${premise.building.name}, помещение ${premise.number}.\n` +
              `Тема: ${createdRequest.subject}\n\n${createdRequest.description}`,
          }),
        ),
      ),
    )

    return NextResponse.json(
      { request: serializeRequest(createdRequest) },
      { status: 201 }
    )
  } catch (error) {
    console.error("[api/requests][POST]", error)
    return NextResponse.json(
      { error: "Не удалось создать заявку." },
      { status: 500 }
    )
  }
}
