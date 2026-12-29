import { buildAuditRow } from "@/lib/audit/log"
import { removeUploadedFilesByUrl, removeUploadFiles } from "@/lib/files/cleanup"
import { prisma } from "@/lib/prisma"
import type { AdminDeleteInput, AdminDeleteOutcome } from "@/lib/admin-delete/handler"

/**
 * Полное удаление заявки администратором: комментарии, вложения, фото «до/после» и подписи,
 * события, платные работы с их документами, уведомления и сама заявка. Файлы удаляются
 * после успешной транзакции; ключи проверяются в `removeUploadFiles` (строго внутри UPLOAD_DIR).
 */
export async function deleteRequest(input: AdminDeleteInput): Promise<AdminDeleteOutcome> {
  const request = await prisma.request.findUnique({
    where: { id: input.id },
    select: {
      id: true,
      subject: true,
      status: true,
      createdAt: true,
      paidWork: { select: { id: true, documents: { select: { fileId: true } } } },
    },
  })
  if (!request) return { found: false }

  const [requestFiles, legacyAttachments] = await Promise.all([
    prisma.storedFile.findMany({
      where: { ownerKind: { in: ["request", "requestPhoto"] }, ownerId: request.id },
      select: { id: true, storageKey: true, variants: { select: { storageKey: true } } },
    }),
    prisma.requestAttachment.findMany({ where: { requestId: request.id }, select: { fileUrl: true } }),
  ])

  const paidDocumentFileIds = request.paidWork?.documents.map((document) => document.fileId) ?? []
  const paidFiles =
    paidDocumentFileIds.length > 0
      ? await prisma.storedFile.findMany({
          where: { id: { in: paidDocumentFileIds } },
          select: { id: true, storageKey: true, variants: { select: { storageKey: true } } },
        })
      : []

  const fileKeys = [...requestFiles, ...paidFiles].flatMap((file) => [
    file.storageKey,
    ...file.variants.map((variant) => variant.storageKey),
  ])
  const storedFileIds = [...requestFiles, ...paidFiles].map((file) => file.id)

  await prisma.$transaction(async (tx) => {
    const events = await tx.notificationEvent.findMany({
      where: { entityType: "request", entityId: request.id },
      select: { id: true },
    })
    const eventIds = events.map((event) => event.id)
    await tx.notification.deleteMany({
      where: {
        OR: [
          ...(eventIds.length > 0 ? [{ eventId: { in: eventIds } }] : []),
          { link: { in: [`/admin/requests/${request.id}`, `/dashboard/requests/${request.id}`] } },
        ],
      },
    })
    if (eventIds.length > 0) {
      await tx.notificationEvent.deleteMany({ where: { id: { in: eventIds } } })
    }

    // Публикации писем арендатору по этой заявке без заявки не имеют смысла.
    await tx.mailTenantPublication.deleteMany({ where: { requestId: request.id } })

    // Документы платных работ держат файл внешним ключом Restrict — сначала строки документов.
    if (request.paidWork) {
      await tx.paidWorkDocument.deleteMany({ where: { approvalId: request.paidWork.id } })
      await tx.paidWorkApproval.delete({ where: { id: request.paidWork.id } })
    }
    if (storedFileIds.length > 0) {
      await tx.storedFile.deleteMany({ where: { id: { in: storedFileIds } } })
    }
    // Комментарии, вложения, события, фото и почтовые связи удаляются каскадом.
    await tx.request.delete({ where: { id: request.id } })
    await tx.auditLog.create({
      data: buildAuditRow({
        actorId: input.actorId,
        action: "request.delete",
        entity: "Request",
        entityId: request.id,
        before: { id: request.id, subject: request.subject, status: request.status, createdAt: request.createdAt },
        after: null,
        reason: "Полное удаление заявки администратором",
        meta: { ip: input.ip, userAgent: input.userAgent },
      }),
    })
  })

  await removeUploadFiles(fileKeys)
  await removeUploadedFilesByUrl(legacyAttachments.map((attachment) => attachment.fileUrl))
  return { found: true, label: `«${request.subject}»` }
}
