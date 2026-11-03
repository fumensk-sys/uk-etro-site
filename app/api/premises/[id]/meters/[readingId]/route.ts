import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { requireCapability } from "@/lib/route-guards"

/** Удаление ошибочного показания (администратор/сотрудник). */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; readingId: string }> },
) {
  const disabled = requireCapability("meters")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  if (!user) return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") {
    return NextResponse.json({ error: "Доступ запрещён." }, { status: 403 })
  }

  const { id, readingId } = await params
  const reading = await prisma.legacyMeterReading.findFirst({
    where: { id: readingId, premiseId: id },
    select: { id: true },
  })
  if (!reading) return NextResponse.json({ error: "Показание не найдено." }, { status: 404 })

  await prisma.legacyMeterReading.delete({ where: { id: readingId } })
  return NextResponse.json({ success: true })
}
