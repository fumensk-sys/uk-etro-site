import { NextResponse } from "next/server"
import { RequestStatus } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { serializeRequest } from "@/lib/request-serializers"
import { sendMailSafe } from "@/lib/mailer"
import { getRequestStatusLabel } from "@/lib/labels"
import { createFirstCompletionTransition } from "@/lib/request-rating"
import { requireCapability } from "@/lib/route-guards"
import { isStaffRole } from "@/lib/role-policy"
import { requestAccessWhere } from "@/lib/access/requests"
import { ApiError, apiErrorResponse } from "@/lib/api/errors"
import { assertLegacyStatusAllowed, recordLegacyStatus } from "@/lib/requests/state-machine"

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

const requestInclude = {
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
} as const

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) return unauthorized()
  if (!isStaffRole(user.role)) return forbidden()

  const body = await request.json().catch(() => null)
  const nextStatus =
    typeof body?.status === "string" ? statusMap[body.status] : undefined

  if (!nextStatus) {
    return NextResponse.json({ error: "Недопустимый статус заявки." }, { status: 400 })
  }

  const { id } = await params
  const existingRequest = await prisma.request.findFirst({
    where: { AND: [{ id }, await requestAccessWhere(user)] },
    select: { id: true, status: true, paidWorkStatus: true },
  })

  if (!existingRequest) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  // Статус ведут исполнитель, руководитель и администратор. Договорной отдел согласует платные работы
  // и отмечает оплату (ТЗ 3.4) действиями машины состояний, а не сменой статуса (контракт, раздел 7).
  if (user.role === "CONTRACT_OFFICER") return forbidden()

  // Машина состояний (контракт платформы, раздел 7): маршрут не делает того, что она запрещает
  // (согласование, возврат закрытой заявки, завершение в обход кабинета сотрудника, платные работы),
  // каждое изменение пишет RequestEvent «legacy_status» и AuditLog в той же транзакции.
  try {
    assertLegacyStatusAllowed({ request: existingRequest, toStatus: nextStatus, actor: user })
  } catch (error) {
    if (error instanceof ApiError) return apiErrorResponse(error)
    throw error
  }

  const firstCompletion =
    nextStatus === RequestStatus.DONE
      ? createFirstCompletionTransition(new Date())
      : null

  const transitionResult = await prisma.$transaction(async (tx) => {
    const firstCompletionResult = firstCompletion
      ? await tx.request.updateMany({
          where: { id, status: existingRequest.status, paidWorkStatus: existingRequest.paidWorkStatus, ...firstCompletion.where },
          data: { status: nextStatus, ...firstCompletion.data },
        })
      : null
    const completedForFirstTime = firstCompletionResult?.count === 1

    if (!completedForFirstTime) {
      const changed = await tx.request.updateMany({
        where: { id, status: existingRequest.status, paidWorkStatus: existingRequest.paidWorkStatus },
        data: { status: nextStatus },
      })
      if (changed.count !== 1) return null
    }
    await recordLegacyStatus(tx, {
      requestId: id,
      actorId: user.id,
      fromStatus: existingRequest.status,
      toStatus: nextStatus,
    })
    const updatedRequest = await tx.request.findUnique({ where: { id }, include: requestInclude })
    return { updatedRequest, completedForFirstTime }
  })

  if (!transitionResult) {
    return NextResponse.json(
      { error: "Заявку только что изменил кто-то другой. Обновите страницу.", code: "STATE_CONFLICT" },
      { status: 409 },
    )
  }
  const { updatedRequest, completedForFirstTime } = transitionResult

  if (!updatedRequest) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  const appBaseUrl = process.env.APP_BASE_URL?.trim()
  const ratingUrl =
    appBaseUrl && completedForFirstTime && firstCompletion
      ? `${appBaseUrl.replace(/\/+$/, "")}/rate-request?id=${encodeURIComponent(updatedRequest.id)}&token=${encodeURIComponent(firstCompletion.ratingToken.plainToken)}`
      : null

  // ТЗ 5.3: e-mail арендатору при изменении статуса заявки
  if (
    updatedRequest.author?.email &&
    (nextStatus !== RequestStatus.DONE || completedForFirstTime)
  ) {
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
    completedForFirstTime &&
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
