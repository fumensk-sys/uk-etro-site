import { buildAuditRow } from "@/lib/audit/log"
import { removeUploadFiles } from "@/lib/files/cleanup"
import { prisma } from "@/lib/prisma"
import type { AdminDeleteInput, AdminDeleteOutcome } from "@/lib/admin-delete/handler"

/**
 * Полное удаление письма администратором: участники, происхождения, связи, публикации и
 * вложения удаляются каскадом. Содержимое вложений лежит в общем хранилище (`mail/<2>/<sha256>`);
 * блоб удаляется только если на него не ссылается другое письмо. Факт удаления — в журнале.
 */
export async function deleteMailMessage(input: AdminDeleteInput): Promise<AdminDeleteOutcome> {
  const message = await prisma.mailMessage.findUnique({
    where: { id: input.id },
    select: {
      id: true,
      subject: true,
      fromAddress: true,
      receivedAt: true,
      attachments: { select: { sha256: true } },
    },
  })
  if (!message) return { found: false }

  const hashes = [...new Set(message.attachments.map((attachment) => attachment.sha256))]
  const blobs =
    hashes.length > 0
      ? await prisma.mailBlob.findMany({ where: { sha256: { in: hashes } }, select: { sha256: true, storageKey: true } })
      : []

  let orphanKeys: string[] = []
  await prisma.$transaction(async (tx) => {
    await tx.mailMessage.delete({ where: { id: message.id } })
    // Вложения письма удалены каскадом: оставшиеся ссылки показывают, какие блобы ещё нужны.
    const stillUsed =
      hashes.length > 0
        ? await tx.mailAttachment.findMany({
            where: { sha256: { in: hashes } },
            select: { sha256: true },
            distinct: ["sha256"],
          })
        : []
    const used = new Set(stillUsed.map((attachment) => attachment.sha256))
    const orphanHashes = hashes.filter((hash) => !used.has(hash))
    orphanKeys = blobs.filter((blob) => orphanHashes.includes(blob.sha256)).map((blob) => blob.storageKey)
    if (orphanHashes.length > 0) {
      await tx.mailBlob.deleteMany({ where: { sha256: { in: orphanHashes } } })
    }
    await tx.auditLog.create({
      data: buildAuditRow({
        actorId: input.actorId,
        action: "mailMessage.delete",
        entity: "MailMessage",
        entityId: message.id,
        before: { id: message.id, subject: message.subject, fromAddress: message.fromAddress, receivedAt: message.receivedAt },
        after: null,
        reason: "Полное удаление письма администратором",
        meta: { ip: input.ip, userAgent: input.userAgent },
      }),
    })
  })

  await removeUploadFiles(orphanKeys)
  return { found: true, label: message.subject || message.fromAddress }
}
