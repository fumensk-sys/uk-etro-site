import { buildAuditRow } from "@/lib/audit/log"
import { removeUploadFiles } from "@/lib/files/cleanup"
import { prisma } from "@/lib/prisma"
import type { AdminDeleteInput, AdminDeleteOutcome } from "@/lib/admin-delete/handler"

/**
 * Полное удаление обращения (модель Lead) администратором: уведомления, файлы вложений,
 * события истории (каскад), сама запись и факт удаления в журнале. Одна транзакция БД,
 * затем удаление файлов с диска — путь каждого ключа проверяется в `removeUploadFiles`.
 */
export async function deleteInquiry(input: AdminDeleteInput): Promise<AdminDeleteOutcome> {
  const lead = await prisma.lead.findUnique({
    where: { id: input.id },
    select: { id: true, number: true, status: true, name: true, phone: true, createdAt: true },
  })
  if (!lead) return { found: false }

  const files = await prisma.storedFile.findMany({
    where: { ownerKind: "inquiry", ownerId: lead.id },
    select: { storageKey: true, variants: { select: { storageKey: true } } },
  })

  await prisma.$transaction(async (tx) => {
    const events = await tx.notificationEvent.findMany({
      where: { entityType: "lead", entityId: lead.id },
      select: { id: true },
    })
    const eventIds = events.map((event) => event.id)
    if (eventIds.length > 0) {
      await tx.notification.deleteMany({ where: { eventId: { in: eventIds } } })
      await tx.notificationEvent.deleteMany({ where: { id: { in: eventIds } } })
    }
    // Варианты (миниатюры) удаляются каскадом вместе с оригиналом.
    await tx.storedFile.deleteMany({ where: { ownerKind: "inquiry", ownerId: lead.id } })
    await tx.lead.delete({ where: { id: lead.id } })
    await tx.auditLog.create({
      data: buildAuditRow({
        actorId: input.actorId,
        action: "lead.delete",
        entity: "Lead",
        entityId: lead.id,
        before: {
          id: lead.id,
          number: lead.number,
          status: lead.status,
          name: lead.name,
          phone: lead.phone,
          createdAt: lead.createdAt,
        },
        after: null,
        reason: "Полное удаление обращения администратором",
        meta: { ip: input.ip, userAgent: input.userAgent },
      }),
    })
  })

  await removeUploadFiles(files.flatMap((file) => [file.storageKey, ...file.variants.map((variant) => variant.storageKey)]))
  return { found: true, label: `№ ${lead.number}` }
}
