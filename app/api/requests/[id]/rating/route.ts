import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { loadRequestScope, requestWhereForScope } from "@/lib/access/requests"
import { requireCurrentUser } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { hashRatingToken, verifyRatingInput } from "@/lib/request-rating"
import { loadRequestCard } from "@/lib/requests/card-loader"
import { requireCapability } from "@/lib/route-guards"
import { getAdminEmails, sendMailSafe } from "@/lib/mailer"

export const dynamic = "force-dynamic"

function notifyAdmins(id: string, rating: number) {
  void getAdminEmails().then((emails) =>
    Promise.all(
      emails.map((to) =>
        sendMailSafe({
          to,
          subject: "Новая оценка заявки",
          text: `Получена оценка ${rating} по заявке ${id}.`,
          html: `<p>Получена оценка ${rating} по заявке ${id}.</p>`,
        }),
      ),
    ),
  )
}

/**
 * Оценка из кабинета (ТЗ 3.1.4, сценарий 2): автор выполненной заявки оценивает её один раз, без
 * ссылки из письма. Ссылка из письма после этого недействительна.
 */
async function rateFromCabinet(request: Request, body: unknown, id: string) {
  if (!getCapability("ratings").enabled) {
    return NextResponse.json({ error: "Оценка заявок недоступна." }, { status: 404 })
  }
  const user = await requireCurrentUser(request)
  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }

  let ratingInput: ReturnType<typeof verifyRatingInput>
  try {
    ratingInput = verifyRatingInput(body)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Некорректная оценка." },
      { status: 400 }
    )
  }

  // Невидимую заявку не раскрываем (404), чужую видимую оценить нельзя (403).
  const scope = await loadRequestScope(user)
  const found = await prisma.request.findFirst({
    where: { AND: [{ id }, requestWhereForScope(user, scope)] },
    select: { authorId: true, status: true, rating: true },
  })
  if (!found) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }
  if (found.authorId !== user.id) {
    return NextResponse.json({ error: "Оценить заявку может только её автор." }, { status: 403 })
  }
  if (found.status !== "DONE") {
    return NextResponse.json({ error: "Оценить можно выполненную заявку." }, { status: 409 })
  }

  const now = new Date()
  const result = await prisma.request.updateMany({
    where: { id, authorId: user.id, status: "DONE", rating: null },
    data: {
      rating: ratingInput.rating,
      ratingComment: ratingInput.comment,
      ratedAt: now,
      ratingTokenHash: null,
    },
  })
  if (result.count !== 1) {
    return NextResponse.json({ error: "Заявка уже оценена." }, { status: 409 })
  }

  notifyAdmins(id, ratingInput.rating)
  return NextResponse.json({ message: "Спасибо за вашу оценку!", request: await loadRequestCard(id, user) })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const body = await request.json().catch(() => null)
  const token =
    body && typeof body === "object"
      ? (body as { token?: unknown }).token
      : undefined

  // Без токена — оценка автора из кабинета по сессии; с токеном — по ссылке из письма, как в Этапе 1.
  if (token === undefined) {
    const { id } = await params
    return rateFromCabinet(request, body, id)
  }

  if (typeof token !== "string" || token.length === 0) {
    return NextResponse.json({ error: "Ссылка для оценки недействительна." }, { status: 400 })
  }

  let ratingInput: ReturnType<typeof verifyRatingInput>
  try {
    ratingInput = verifyRatingInput(body)
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Некорректная оценка." },
      { status: 400 }
    )
  }

  const { id } = await params
  const now = new Date()
  const result = await prisma.request.updateMany({
    where: {
      id,
      ratingTokenHash: hashRatingToken(token),
      ratingTokenUsedAt: null,
      ratingTokenExpiresAt: { gt: now },
    },
    data: {
      rating: ratingInput.rating,
      ratingComment: ratingInput.comment,
      ratedAt: now,
      ratingTokenUsedAt: now,
      ratingTokenHash: null,
    },
  })

  if (result.count !== 1) {
    return NextResponse.json(
      { error: "Ссылка для оценки недействительна или срок её действия истёк." },
      { status: 400 }
    )
  }

  notifyAdmins(id, ratingInput.rating)

  return NextResponse.json({ message: "Спасибо за вашу оценку!" })
}

