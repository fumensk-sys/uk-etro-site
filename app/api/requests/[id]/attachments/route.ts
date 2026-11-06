import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { saveUploadFile } from "@/lib/file-storage"
import { requireCapability } from "@/lib/route-guards"
import { getRequestAttachmentUrl } from "@/lib/request-attachments"
import { isStaffRole } from "@/lib/role-policy"
import { requestAccessWhere } from "@/lib/access/requests"

export const runtime = "nodejs"

const MAX_ATTACHMENTS = 5
const MAX_SIZE = 10 * 1024 * 1024
const allowedTypes = new Set(["image/jpeg", "image/png"])

/**
 * ТЗ 4.2: прикрепление до 5 фотографий (JPG/PNG) к заявке.
 * Загружать может автор заявки, администратор или сотрудник.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  const user = await requireCurrentUser(request)

  if (!user) {
    return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
  }

  const { id } = await params
  const existingRequest = await prisma.request.findFirst({
    where: { AND: [{ id }, await requestAccessWhere(user)] },
    select: { id: true, authorId: true },
  })

  if (!existingRequest) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  const isStaff = isStaffRole(user.role)

  if (!isStaff && existingRequest.authorId !== user.id) {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
  }

  const formData = await request.formData()
  const file = formData.get("file")

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Передайте файл в поле file." }, { status: 400 })
  }

  if (!allowedTypes.has(file.type)) {
    return NextResponse.json(
      { error: "Допустимы только изображения JPG и PNG." },
      { status: 400 }
    )
  }

  if (file.size === 0 || file.size > MAX_SIZE) {
    return NextResponse.json(
      { error: "Размер файла должен быть от 1 байта до 10 МБ." },
      { status: 400 }
    )
  }

  const currentCount = await prisma.requestAttachment.count({
    where: { requestId: id },
  })

  if (currentCount >= MAX_ATTACHMENTS) {
    return NextResponse.json(
      { error: `К заявке можно прикрепить не более ${MAX_ATTACHMENTS} фотографий.` },
      { status: 400 }
    )
  }

  const storedFile = await saveUploadFile(file)

  const attachment = await prisma.requestAttachment.create({
    data: {
      requestId: id,
      fileUrl: storedFile.fileUrl,
      fileName: file.name,
    },
  })

  return NextResponse.json(
    {
      attachment: {
        id: attachment.id,
        fileUrl: getRequestAttachmentUrl(id, attachment.id),
        fileName: attachment.fileName,
        createdAt: attachment.createdAt.toISOString(),
      },
    },
    { status: 201 }
  )
}
