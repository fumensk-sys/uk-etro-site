import { NextResponse } from "next/server"
import { z } from "zod"
import { appendFeedbackRecord } from "@/lib/feedback-storage"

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
    return NextResponse.json({ ok: true, receiptId })
  } catch {
    return NextResponse.json(
      { error: "Не удалось сохранить сообщение. Позвоните нам или попробуйте позже." },
      { status: 500 },
    )
  }
}
