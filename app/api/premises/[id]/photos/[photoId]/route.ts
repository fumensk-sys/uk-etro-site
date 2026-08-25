import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { requireCapability } from "@/lib/route-guards"

/** ТЗ 4.3: удаление фотографии помещения. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; photoId: string }> }
) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
  }

  const { id, photoId } = await params
  const photo = await prisma.premisePhoto.findFirst({
    where: { id: photoId, premiseId: id },
    select: { id: true },
  })

  if (!photo) {
    return NextResponse.json({ error: "Фотография не найдена." }, { status: 404 })
  }

  await prisma.premisePhoto.delete({ where: { id: photoId } })

  return NextResponse.json({ success: true })
}
