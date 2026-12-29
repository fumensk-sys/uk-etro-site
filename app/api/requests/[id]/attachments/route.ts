import { rm } from "node:fs/promises"
import { NextResponse } from "next/server"
import { ApiError } from "@/lib/api/errors"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import type { FilePolicy } from "@/lib/files/policies"
import { detectMime, EXTENSION, MIME } from "@/lib/files/signature"
import { fileUrl, readLimited, resolveStoragePath, saveFile, type StoredFileRecord } from "@/lib/files/store"
import { requireCapability } from "@/lib/route-guards"
import { getRequestAttachmentUrl } from "@/lib/request-attachments"
import { CLOSED_REQUEST_STATUSES } from "@/lib/requests/status-view"
import { isStaffRole, ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"
import { requestAccessWhere } from "@/lib/access/requests"

export const runtime = "nodejs"

const MAX_ATTACHMENTS = 10
const MAX_SIZE = 10 * 1024 * 1024
// Фото и документы (ТЗ 4.2 и 3.1.4). Тип определяется по сигнатуре файла, а не по заголовку клиента;
// сохранение выполняется через безопасное хранилище lib/files/ (StoredFile).
const allowedTypes = new Set<string>([MIME.jpeg, MIME.png, MIME.pdf, MIME.docx])
const REQUEST_ATTACHMENT_POLICY: FilePolicy = {
  name: "requestAttachment",
  mimes: [MIME.jpeg, MIME.png, MIME.pdf, MIME.docx],
  maxBytes: MAX_SIZE,
}

/**
 * ТЗ 4.2 и 3.1.4: прикрепление к открытой заявке до 10 файлов — фото JPG/PNG и документов PDF/DOCX.
 * Загружать может автор заявки или уполномоченный сотрудник УК (ADMIN, DEPT_HEAD, CONTRACT_OFFICER).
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

  if (user.role === "EMPLOYEE") {
    return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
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

  if ((CLOSED_REQUEST_STATUSES as readonly string[]).includes(existingRequest.status)) {
    return NextResponse.json(
      { error: "Нельзя добавлять вложения к завершённой, отклонённой или отменённой заявке." },
      { status: 409 }
    )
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

  let bytes: Buffer
  try {
    bytes = await readLimited(file, MAX_SIZE)
  } catch (error) {
    if (error instanceof ApiError && error.status === 413) {
      return NextResponse.json(
        { error: "Размер файла должен быть от 1 байта до 10 МБ." },
        { status: 400 }
      )
    }
    throw error
  }

  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SIZE) {
    return NextResponse.json(
      { error: "Размер файла должен быть от 1 байта до 10 МБ." },
      { status: 400 }
    )
  }

  const detected = detectMime(bytes)
  if (!detected || !allowedTypes.has(detected)) {
    return NextResponse.json(
      { error: "Допустимы фото JPG и PNG и документы PDF и DOCX." },
      { status: 400 }
    )
  }

  let savedOnDisk: StoredFileRecord | null = null
  let txResult:
    | { kind: "not_found" }
    | { kind: "closed" }
    | { kind: "limit_exceeded" }
    | {
        kind: "created"
        attachment: { id: string; fileName: string; createdAt: Date }
        status: typeof existingRequest.status
      }

  try {
    txResult = await prisma.$transaction(async (tx) => {
      const lockedRows = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT "id", "status"::text AS "status"
        FROM "Request"
        WHERE "id" = ${id}
        FOR UPDATE
      `
      const locked = lockedRows[0]
      if (!locked) {
        return { kind: "not_found" as const }
      }
      if ((CLOSED_REQUEST_STATUSES as readonly string[]).includes(locked.status)) {
        return { kind: "closed" as const }
      }

      const currentCount = await tx.requestAttachment.count({
        where: { requestId: id },
      })
      if (currentCount >= MAX_ATTACHMENTS) {
        return { kind: "limit_exceeded" as const }
      }

      const stored = await saveFile(
        {
          data: bytes,
          originalName: file.name,
          ownerKind: "request",
          ownerId: id,
          purpose: "attachment",
          uploadedById: user.id,
          policy: REQUEST_ATTACHMENT_POLICY,
        },
        tx,
      )
      savedOnDisk = stored

      const attachment = await tx.requestAttachment.create({
        data: {
          requestId: id,
          fileUrl: `${fileUrl(stored.id)}?ext=${EXTENSION[detected]}`,
          fileName: file.name,
        },
      })

      return {
        kind: "created" as const,
        attachment,
        status: locked.status as typeof existingRequest.status,
      }
    })
  } catch (error) {
    if (savedOnDisk) {
      await rm(resolveStoragePath((savedOnDisk as StoredFileRecord).storageKey), { force: true }).catch(() => undefined)
    }
    throw error
  }

  if (txResult.kind === "not_found") {
    return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
  }
  if (txResult.kind === "closed") {
    return NextResponse.json(
      { error: "Нельзя добавлять вложения к завершённой, отклонённой или отменённой заявке." },
      { status: 409 }
    )
  }
  if (txResult.kind === "limit_exceeded") {
    return NextResponse.json(
      { error: `К заявке можно прикрепить не более ${MAX_ATTACHMENTS} файлов.` },
      { status: 400 }
    )
  }

  const { attachment, status: lockedStatus } = txResult

  await prisma.requestEvent
    .create({
      data: {
        requestId: id,
        actorId: user.id,
        action: "attachment_added",
        fromStatus: lockedStatus,
        toStatus: lockedStatus,
        payload: {
          attachmentId: attachment.id,
          fileName: attachment.fileName,
          size: bytes.byteLength,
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
