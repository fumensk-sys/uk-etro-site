import { NextResponse } from "next/server"
import { RequestStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeRequest } from "@/lib/request-serializers"
import { sendMailSafe } from "@/lib/mailer"
import { getRequestStatusLabel } from "@/lib/labels"
import { createRatingToken } from "@/lib/request-rating"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

const statusMap: Record<string, RequestStatus> = {
  new: RequestStatus.NEW,
  in_progress: RequestStatus.IN_PROGRESS,
  done: RequestStatus.DONE,
  clarification: RequestStatus.CLARIFICATION,
  rejected: RequestStatus.REJECTED,
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") return forbidden()

  const body = await request.json().catch(() => null)
  const nextStatus =
    typeof body?.status === "string" ? statusMap[body.status] : undefined

  if (!nextStatus) {
    return NextResponse.json({ error: "Недопустимый статус заявки." }, { status: 400 })
  }

  const { id } = await params
  const existingRequest = await prisma.request.findUnique({
    where: { id },
    select: { id: true, completedAt: true },
  })

  if (!existingRequest) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  const now = new Date()
  const issuedRatingToken =
    nextStatus === RequestStatus.DONE ? createRatingToken(now) : null

  const updatedRequest = await prisma.request.update({
    where: { id },
    data: {
      status: nextStatus,
      ...(issuedRatingToken
        ? {
            completedAt: existingRequest.completedAt ?? now,
            ratingTokenHash: issuedRatingToken.tokenHash,
            ratingTokenExpiresAt: issuedRatingToken.expiresAt,
            ratingTokenUsedAt: null,
          }
        : {}),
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

  const appBaseUrl = process.env.APP_BASE_URL?.trim()
  const ratingUrl =
    appBaseUrl && issuedRatingToken
      ? `${appBaseUrl.replace(/\/+$/, "")}/rate-request?id=${encodeURIComponent(updatedRequest.id)}&token=${encodeURIComponent(issuedRatingToken.plainToken)}`
      : null

  // ТЗ 5.3: e-mail арендатору при изменении статуса заявки
  if (updatedRequest.author?.email) {
    void sendMailSafe({
      to: updatedRequest.author.email,
      subject: `Заявка «${updatedRequest.subject}» — ${getRequestStatusLabel(nextStatus)}`,
      text:
        `Статус вашей заявки изменён на «${getRequestStatusLabel(nextStatus)}».\n` +
        `Тема: ${updatedRequest.subject}\n` +
        `Посмотреть детали можно в личном кабинете.` +
        (ratingUrl
          ? `\n\nОцените качество выполнения заявки: ${ratingUrl}`
          : ""),
    })
  }

  // Повторяющиеся плановые задачи: при завершении создаём следующую итерацию
  if (
    nextStatus === RequestStatus.DONE &&
    updatedRequest.isPlanned &&
    updatedRequest.recurrence !== "NONE"
  ) {
    const next = new Date(updatedRequest.slaDeadline)
    if (updatedRequest.recurrence === "WEEKLY") next.setDate(next.getDate() + 7)
    else if (updatedRequest.recurrence === "MONTHLY") next.setMonth(next.getMonth() + 1)

    await prisma.request.create({
      data: {
        premiseId: updatedRequest.premiseId,
        authorId: updatedRequest.authorId,
        assignedToId: updatedRequest.assignedToId,
        type: updatedRequest.type,
        priority: updatedRequest.priority,
        subject: updatedRequest.subject,
        description: updatedRequest.description,
        status: RequestStatus.NEW,
        slaDeadline: next,
        isPlanned: true,
        recurrence: updatedRequest.recurrence,
      },
    })
  }

  return NextResponse.json({
    request: serializeRequest(updatedRequest),
  })
}
