import { NextResponse } from "next/server"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { loadRequestScope, requestWhereForScope } from "@/lib/access/requests"
import { audit } from "@/lib/audit/log"
import { requireCurrentUser } from "@/lib/auth-server"
import { getCapability } from "@/lib/capabilities"
import { hashRatingToken, verifyRatingInput } from "@/lib/request-rating"
import { loadRequestCard } from "@/lib/requests/card-loader"
import { requireCapability } from "@/lib/route-guards"
import { getAdminEmails, sendMailSafe } from "@/lib/mailer"
import { getClientAddress } from "@/lib/security/request-security"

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

type RatingInput = ReturnType<typeof verifyRatingInput>

/**
 * Оценка одной транзакцией с историей и журналом (контракт платформы, разделы 5 и 7): условное
 * обновление гарантирует одну оценку, событие «rate» в RequestEvent и запись «request.rate» в
 * AuditLog пишутся только вместе с ней. false — условие не выполнено, ничего не записано.
 */
async function saveRating(
  request: Request,
  id: string,
  where: Prisma.RequestWhereInput,
  data: Prisma.RequestUpdateManyMutationInput,
  input: RatingInput,
  rater: { actorId: string | null; source: "cabinet" | "email" },
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const result = await tx.request.updateMany({ where: { AND: [{ id }, where] }, data })
    if (result.count !== 1) return false
    const { status } = await tx.request.findUniqueOrThrow({ where: { id }, select: { status: true } })
    await tx.requestEvent.create({
      data: {
        requestId: id,
        actorId: rater.actorId,
        action: "rate",
        fromStatus: status,
        toStatus: status,
        payload: { rating: input.rating, source: rater.source },
      },
    })
    await audit(
      {
        actorId: rater.actorId,
        action: "request.rate",
        entity: "Request",
        entityId: id,
        before: { rating: null },
        after: { rating: input.rating, ratingComment: input.comment, source: rater.source },
        meta: { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") },
      },
      tx,
    )
    return true
  })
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

  let ratingInput: RatingInput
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

  const saved = await saveRating(
    request,
    id,
    { authorId: user.id, status: "DONE", rating: null },
    { rating: ratingInput.rating, ratingComment: ratingInput.comment, ratedAt: new Date(), ratingTokenHash: null },
    ratingInput,
    { actorId: user.id, source: "cabinet" },
  )
  if (!saved) {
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

  let ratingInput: RatingInput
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
  // Ссылку из письма открывают без входа: кто оценил, неизвестно, поэтому actorId пустой.
  const saved = await saveRating(
    request,
    id,
    { ratingTokenHash: hashRatingToken(token), ratingTokenUsedAt: null, ratingTokenExpiresAt: { gt: now } },
    {
      rating: ratingInput.rating,
      ratingComment: ratingInput.comment,
      ratedAt: now,
      ratingTokenUsedAt: now,
      ratingTokenHash: null,
    },
    ratingInput,
    { actorId: null, source: "email" },
  )

  if (!saved) {
    return NextResponse.json(
      { error: "Ссылка для оценки недействительна или срок её действия истёк." },
      { status: 400 }
    )
  }

  notifyAdmins(id, ratingInput.rating)

  return NextResponse.json({ message: "Спасибо за вашу оценку!" })
}

