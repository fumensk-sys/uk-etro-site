import { NextResponse } from "next/server"
import { z } from "zod"
import { appendFeedbackRecord } from "@/lib/feedback-storage"
import { requireSameOrigin, SameOriginError, makeRateLimiter, RATE_LIMITS, getClientAddress } from "@/lib/security/request-security"
import { createPrismaRateLimitRepository } from "@/lib/security/rate-limit-repository"

const limiter = makeRateLimiter({ repository: createPrismaRateLimitRepository() })

const feedbackSchema = z
  .object({
    name: z.string().trim().min(1, "Укажите имя").max(200),
    company: z.string().trim().max(300).optional().or(z.literal("")),
    email: z.string().trim().email("Некорректный email").max(320).optional().or(z.literal("")),
    phone: z.string().trim().max(32).optional().or(z.literal("")),
    subject: z.string().trim().max(300).optional().or(z.literal("")),
    message: z.string().trim().min(1, "Напишите сообщение").max(5000),
    consent: z.boolean().optional(),
    source: z.string().trim().max(100).optional(),
  })
  .refine((data) => Boolean(data.email) || Boolean(data.phone), {
    message: "Укажите email или телефон, чтобы мы могли ответить",
    path: ["email"],
  })

export async function POST(request: Request) {
  try {
    requireSameOrigin(request)
  } catch (error) {
    if (error instanceof SameOriginError) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 })
    }
    throw error
  }
  const ip = getClientAddress(request) ?? "unknown"
  const limit = await limiter.consumeRateLimit({
    scope: "feedback-ip",
    key: ip,
    limit: RATE_LIMITS.feedbackIp.limit,
    windowSeconds: RATE_LIMITS.feedbackIp.windowSeconds,
  })
  if (!limit.allowed) {
    return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Некорректный запрос." }, { status: 400 })
  }

  const parsed = feedbackSchema.safeParse(body)
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Проверьте поля формы."
    return NextResponse.json({ error: message }, { status: 400 })
  }

  const directory =
    process.env.FEEDBACK_DIR?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : `${process.cwd()}/tmp-feedback`)
  try {
    const { receiptId } = await appendFeedbackRecord({
      directory,
      record: parsed.data,
    })
    return NextResponse.json({ ok: true, receiptId }, { status: 201 })
  } catch {
    return NextResponse.json(
      { error: "Не удалось сохранить сообщение. Позвоните нам или попробуйте позже." },
      { status: 500 },
    )
  }
}
