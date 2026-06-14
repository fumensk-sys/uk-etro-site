import { NextResponse } from "next/server"
import { promises as fs } from "fs"
import path from "path"
import { z } from "zod"

// Лиды сохраняются в data/feedback.jsonl — каждая строка отдельная заявка.
// При подключении CRM/SMTP замените appendToStorage на интеграцию.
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

async function appendToStorage(entry: Record<string, unknown>) {
  const dir = path.join(process.cwd(), "data")
  await fs.mkdir(dir, { recursive: true })
  await fs.appendFile(
    path.join(dir, "feedback.jsonl"),
    JSON.stringify(entry) + "\n",
    "utf8",
  )
}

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

  const entry = {
    ...parsed.data,
    receivedAt: new Date().toISOString(),
  }

  try {
    await appendToStorage(entry)
  } catch (error) {
    console.error("[api/feedback] storage error", error)
    return NextResponse.json(
      { error: "Не удалось сохранить сообщение. Позвоните нам или попробуйте позже." },
      { status: 500 },
    )
  }

  console.info("[api/feedback] new message", { subject: entry.subject, source: entry.source })

  return NextResponse.json({ ok: true })
}
