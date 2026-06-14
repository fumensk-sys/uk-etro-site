import { NextResponse } from "next/server"
import { RequestPriority, RequestStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeRequest } from "@/lib/request-serializers"
import { sendMailSafe, getAdminEmails } from "@/lib/mailer"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function mapPriority(priority?: string) {
  if (priority === "high") return RequestPriority.HIGH
  if (priority === "low") return RequestPriority.LOW
  return RequestPriority.MEDIUM
}

export async function GET(request: Request) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()

  const where =
    user.role === "ADMIN"
      ? {}
      : user.role === "LANDLORD"
        ? {
            premise: {
              building: {
                landlordId: user.id,
              },
            },
          }
        : {
            authorId: user.id,
          }

  const requests = await prisma.request.findMany({
    where,
    orderBy: { createdAt: "desc" },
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

    if (user.role === "LANDLORD" && premise.building.landlordId !== user.id) {
      return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
    }

    const createdRequest = await prisma.request.create({
      data: {
        premiseId: premise.id,
        authorId: user.id,
        type: body.type?.trim() || body.category?.trim() || "GENERAL",
        priority: mapPriority(body.priority),
        subject: body.subject.trim(),
        description: body.description.trim(),
        status: RequestStatus.NEW,
        slaDeadline: new Date(Date.now() + 48 * 60 * 60 * 1000),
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
    void getAdminEmails().then((emails) =>
      Promise.all(
        emails.map((to) =>
          sendMailSafe({
            to,
            subject: `Новая заявка: ${createdRequest.subject}`,
            text:
              `Поступила новая заявка от ${user.firstName} ${user.lastName}.\n` +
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
