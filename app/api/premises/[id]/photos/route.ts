import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { saveUploadFile } from "@/lib/file-storage"
import { requireCapability } from "@/lib/route-guards"

export const runtime = "nodejs"

const allowedTypes = new Set(["image/jpeg", "image/png"])
const MAX_SIZE = 15 * 1024 * 1024

function guardStaff(user: { role: string } | null) {
  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }
  if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
  }
  return null
}

function serializePhoto(photo: { id: string; url: string; sortOrder: number }) {
  return { id: photo.id, url: photo.url, sortOrder: photo.sortOrder }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  const guard = guardStaff(user)
  if (guard) return guard

  const { id } = await params
  const photos = await prisma.premisePhoto.findMany({
    where: { premiseId: id },
    orderBy: { sortOrder: "asc" },
  })

  return NextResponse.json({ photos: photos.map(serializePhoto) })
}

/** ТЗ 4.3: загрузка фотографии помещения администратором. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  const guard = guardStaff(user)
  if (guard) return guard

  const { id } = await params
  const premise = await prisma.premise.findUnique({
    where: { id },
    select: { id: true },
  })

  if (!premise) {
    return NextResponse.json({ error: "Помещение не найдено." }, { status: 404 })
  }

  const formData = await request.formData()
  const file = formData.get("file")

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Передайте файл в поле file." }, { status: 400 })
  }

  if (!allowedTypes.has(file.type)) {
    return NextResponse.json({ error: "Допустимы только JPG и PNG." }, { status: 400 })
  }

  if (file.size === 0 || file.size > MAX_SIZE) {
    return NextResponse.json(
      { error: "Размер файла должен быть от 1 байта до 15 МБ." },
      { status: 400 }
    )
  }

  const stored = await saveUploadFile(file)
  const maxOrder = await prisma.premisePhoto.aggregate({
    where: { premiseId: id },
    _max: { sortOrder: true },
  })

  const photo = await prisma.premisePhoto.create({
    data: {
      premiseId: id,
      url: stored.fileUrl,
      sortOrder: (maxOrder._max.sortOrder ?? -1) + 1,
    },
  })

  return NextResponse.json({ photo: serializePhoto(photo) }, { status: 201 })
}

/** ТЗ 4.3: сортировка фотографий — body { order: photoId[] }. */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("adminProperties")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)
  const guard = guardStaff(user)
  if (guard) return guard

  const { id } = await params
  const body = (await request.json().catch(() => null)) as { order?: string[] } | null

  if (!body?.order || !Array.isArray(body.order)) {
    return NextResponse.json({ error: "Передайте order: string[]." }, { status: 400 })
  }

  await prisma.$transaction(
    body.order.map((photoId, index) =>
      prisma.premisePhoto.updateMany({
        where: { id: photoId, premiseId: id },
        data: { sortOrder: index },
      })
    )
  )

  const photos = await prisma.premisePhoto.findMany({
    where: { premiseId: id },
    orderBy: { sortOrder: "asc" },
  })

  return NextResponse.json({ photos: photos.map(serializePhoto) })
}
