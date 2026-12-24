import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { saveUploadFile } from "@/lib/file-storage"
import { detectMime, MIME } from "@/lib/files/signature"
import { requireCapability } from "@/lib/route-guards"
import { getRequestAttachmentUrl } from "@/lib/request-attachments"
import { isStaffRole, ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"
import { requestAccessWhere } from "@/lib/access/requests"

export const runtime = "nodejs"

const MAX_ATTACHMENTS = 10
const MAX_SIZE = 10 * 1024 * 1024
// Фото и документы (ТЗ 4.2 и 3.1.4). Тип определяется по сигнатуре файла, а не по заголовку клиента;
// хранилище вложений Этапа 1 (lib/file-storage.ts) принимает именно эти четыре типа.
const allowedTypes = new Set<string>([MIME.jpeg, MIME.png, MIME.pdf, MIME.docx])

/**
 * ТЗ 4.2 и 3.1.4: прикрепление к заявке до 10 файлов — фото JPG/PNG и документов PDF/DOCX.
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
    select: { id: true, authorId: true, status: true },
  })

  if (!existingRequest) {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }

  const isStaff = isStaffRole(user.role)

  if (!isStaff && existingRequest.authorId !== user.id) {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
  }

  // Тело не multipart/form-data (или оборвано) — ошибка клиента, а не сервера.
  const formData = await request.formData().catch(() => null)
  if (!formData) {
    return NextResponse.json({ error: "Ожидается форма multipart/form-data с полем file." }, { status: 400 })
  }
  const file = formData.get("file")

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Передайте файл в поле file." }, { status: 400 })
  }

  if (file.size === 0 || file.size > MAX_SIZE) {
    return NextResponse.json(
      { error: "Размер файла должен быть от 1 байта до 10 МБ." },
      { status: 400 }
    )
  }

  const bytes = new Uint8Array(await file.arrayBuffer())
  const detected = detectMime(bytes)
  if (!detected || !allowedTypes.has(detected)) {
    return NextResponse.json(
      { error: "Допустимы фото JPG и PNG и документы PDF и DOCX." },
      { status: 400 }
    )
  }

  const currentCount = await prisma.requestAttachment.count({
    where: { requestId: id },
  })

  if (currentCount >= MAX_ATTACHMENTS) {
    return NextResponse.json(
      { error: `К заявке можно прикрепить не более ${MAX_ATTACHMENTS} файлов.` },
      { status: 400 }
    )
  }

  // Тип для хранилища — определённый по содержимому: от него зависят расширение и Content-Type выдачи.
  const storedFile = await saveUploadFile(new File([bytes], file.name, { type: detected }))

  const attachment = await prisma.requestAttachment.create({
    data: {
      requestId: id,
      fileUrl: storedFile.fileUrl,
      fileName: file.name,
    },
  })

  await prisma.requestEvent
    .create({
      data: {
        requestId: id,
        actorId: user.id,
        action: "attachment_added",
        fromStatus: existingRequest.status,
        toStatus: existingRequest.status,
        payload: {
          attachmentId: attachment.id,
          fileName: attachment.fileName,
          size: file.size,
        },
      },
    })
    .catch(() => undefined)

  const uploaderName = `${user.firstName} ${user.lastName}`.trim() || "Сотрудник УК"
  const roleLabel = ROLE_LABELS[user.role as ProductionRole] ?? null

  return NextResponse.json(
    {
      attachment: {
        id: attachment.id,
        fileUrl: getRequestAttachmentUrl(id, attachment.id),
        fileName: attachment.fileName,
        kind: detected === MIME.jpeg || detected === MIME.png ? "image" : "document",
        mimeType: detected,
        size: file.size,
        createdAt: attachment.createdAt.toISOString(),
        ...(isStaff
          ? {
              uploadedBy: { id: user.id, name: uploaderName, role: user.role, roleLabel },
              source: "staff" as const,
              sourceLabel: roleLabel ?? "Сотрудник УК",
            }
          : {
              uploadedBy: { id: user.id, name: uploaderName, role: user.role, roleLabel },
              source: "author" as const,
              sourceLabel: roleLabel ?? "Арендатор",
            }),
      },
    },
    { status: 201 }
  )
}
