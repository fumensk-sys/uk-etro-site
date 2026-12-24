import { NextResponse } from "next/server"
import { z } from "zod"
import { appendFeedbackRecord } from "@/lib/feedback-storage"
import {
  PUBLIC_ANTISPAM_ERROR,
  PUBLIC_FORM_HONEYPOT_FIELD,
  PUBLIC_FORM_STARTED_AT_FIELD,
  checkPublicAntispam,
  validateMeaningfulText,
  validatePublicEmail,
  validateRussianPhone,
} from "@/lib/public-form-validation"
import { requireSameOrigin, SameOriginError, makeRateLimiter, RATE_LIMITS, getClientAddress } from "@/lib/security/request-security"
import { createPrismaRateLimitRepository } from "@/lib/security/rate-limit-repository"

const limiter = makeRateLimiter({ repository: createPrismaRateLimitRepository() })

const feedbackSchema = z
  .object({
    name: z.string().trim().max(200),
    company: z.string().trim().max(300).optional().or(z.literal("")),
    email: z.string().trim().max(320).optional().or(z.literal("")),
    phone: z.string().trim().max(32).optional().or(z.literal("")),
    subject: z.string().trim().max(300).optional().or(z.literal("")),
    message: z.string().trim().max(5000),
    consent: z.literal(true, {
      errorMap: () => ({ message: "Подтвердите согласие на обработку персональных данных." }),
    }),
    source: z.string().trim().max(100).optional(),
  })
  .superRefine((data, ctx) => {
    const nameCheck = validateMeaningfulText(data.name, {
      minLength: 2,
      maxLength: 200,
      minLetters: 2,
      tooShortMessage: "Укажите ваше имя (не короче 2 символов).",
    })
    if (!nameCheck.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["name"], message: nameCheck.error })
    }

    const hasEmail = Boolean(data.email)
    const hasPhone = Boolean(data.phone)
    if (!hasEmail && !hasPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["email"],
        message: "Укажите электронную почту или телефон, чтобы мы могли ответить.",
      })
    }
    if (data.email) {
      const emailCheck = validatePublicEmail(data.email)
      if (!emailCheck.ok) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["email"], message: emailCheck.error })
      }
    }
    if (data.phone) {
      const phoneCheck = validateRussianPhone(data.phone)
      if (!phoneCheck.ok) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["phone"], message: phoneCheck.error })
      }
    }
    if (data.subject) {
      const subjectCheck = validateMeaningfulText(data.subject, {
        minLength: 3,
        maxLength: 300,
        minLetters: 3,
        tooShortMessage: "Укажите тему обращения (не короче 3 символов).",
      })
      if (!subjectCheck.ok) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["subject"], message: subjectCheck.error })
      }
    }
    const messageCheck = validateMeaningfulText(data.message, {
      minLength: 10,
      maxLength: 5000,
      tooShortMessage: "Опишите ваш вопрос подробнее (не короче 10 символов).",
      nonsenseMessage: "Напишите осмысленное сообщение (не короче 10 символов).",
    })
    if (!messageCheck.ok) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["message"], message: messageCheck.error })
    }
  })

export async function POST(request: Request) {
  try {
    requireSameOrigin(request)
  } catch (error) {
    if (error instanceof SameOriginError) {
      return NextResponse.json({ error: "Запрос отклонён. Обновите страницу и попробуйте снова." }, { status: 403 })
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
    return NextResponse.json(
      { error: "Слишком много сообщений. Подождите немного и попробуйте снова." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    )
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "Некорректный запрос." }, { status: 400 })
  }

  const raw = body && typeof body === "object" ? (body as Record<string, unknown>) : {}
  const antispam = checkPublicAntispam({
    website: raw[PUBLIC_FORM_HONEYPOT_FIELD],
    formStartedAt: raw[PUBLIC_FORM_STARTED_AT_FIELD],
  })
  if (!antispam.ok) {
    return NextResponse.json({ error: PUBLIC_ANTISPAM_ERROR }, { status: 400 })
  }

  const parsed = feedbackSchema.safeParse(raw)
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
