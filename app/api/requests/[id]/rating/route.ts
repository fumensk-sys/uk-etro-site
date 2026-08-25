import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { hashRatingToken, verifyRatingInput } from "@/lib/request-rating"
import { requireCapability } from "@/lib/route-guards"
import { getAdminEmails, sendMailSafe } from "@/lib/mailer"

export const dynamic = "force-dynamic"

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

  void getAdminEmails().then((emails) =>
    Promise.all(
      emails.map((to) =>
        sendMailSafe({
          to,
          subject: "Новая оценка заявки",
          text: `Получена оценка ${ratingInput.rating} по заявке ${id}.`,
          html: `<p>Получена оценка ${ratingInput.rating} по заявке ${id}.</p>`,
        }),
      ),
    ),
  )

  return NextResponse.json({ message: "Спасибо за вашу оценку!" })
}

