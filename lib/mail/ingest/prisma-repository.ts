import { Prisma, type PrismaClient } from "@prisma/client"
import { UniqueConflictError, type IngestRepository, type MessageView } from "./repository"

const messageSelect = {
  id: true,
  state: true,
  attachments: {
    select: {
      id: true,
      partKey: true,
      fileName: true,
      contentId: true,
      scanStatus: true,
      state: true,
      reason: true,
      sha256: true,
      size: true,
    },
    orderBy: { partKey: "asc" },
  },
} satisfies Prisma.MailMessageSelect

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

export function createPrismaIngestRepository(prisma: PrismaClient): IngestRepository {
  return {
    async ensureSource(key, kind) {
      const select = { id: true, enabled: true } as const
      try {
        return await prisma.mailSource.upsert({ where: { key }, create: { key, kind }, update: {}, select })
      } catch (error) {
        // Два первых письма нового источника одновременно: второй upsert видит уже созданную строку.
        if (!isUniqueViolation(error)) throw error
        return prisma.mailSource.findUniqueOrThrow({ where: { key }, select })
      }
    },

    findSource: (key) => prisma.mailSource.findUnique({ where: { key }, select: { id: true, enabled: true } }),

    async findByOrigin(sourceId, itemKey) {
      const origin = await prisma.mailMessageOrigin.findUnique({
        where: { sourceId_itemKey: { sourceId, itemKey } },
        select: { message: { select: messageSelect } },
      })
      return origin?.message ?? null
    },

    findByDedupKey: (dedupKey) => prisma.mailMessage.findUnique({ where: { dedupKey }, select: messageSelect }),

    async hasMessageId(messageId) {
      return (await prisma.mailMessage.count({ where: { messageId } })) > 0
    },

    async findBlobs(sha256) {
      if (sha256.length === 0) return new Map()
      const rows = await prisma.mailBlob.findMany({
        where: { sha256: { in: [...new Set(sha256)] } },
        select: { sha256: true, size: true, detectedType: true },
      })
      return new Map(rows.map((row) => [row.sha256, { size: row.size, detectedType: row.detectedType }]))
    },

    async createMessage(message, origin): Promise<MessageView> {
      const { participants, attachments, ...fields } = message
      try {
        return await prisma.mailMessage.create({
          data: {
            ...fields,
            completedAt: message.state === "COMPLETE" ? new Date() : null,
            participants: { create: participants },
            attachments: { create: attachments },
            origins: { create: origin },
          },
          select: messageSelect,
        })
      } catch (error) {
        if (isUniqueViolation(error)) throw new UniqueConflictError()
        throw error
      }
    },

    async addOrigin(messageId, origin) {
      try {
        await prisma.mailMessageOrigin.create({ data: { ...origin, messageId } })
      } catch (error) {
        if (!isUniqueViolation(error)) throw error
      }
    },

    async repairAttachments(messageId, updates) {
      if (updates.length === 0) {
        const message = await prisma.mailMessage.findUniqueOrThrow({ where: { id: messageId }, select: messageSelect })
        return { message, completed: false }
      }
      return prisma.$transaction(async (tx) => {
        for (const item of updates) {
          await tx.mailAttachment.updateMany({
            where: {
              id: item.id,
              messageId,
              scanStatus: { in: ["ERROR", "NOT_SCANNED"] },
              state: { not: "STORED" },
            },
            data: {
              detectedType: item.detectedType,
              size: item.size,
              sha256: item.sha256,
              scanStatus: item.scanStatus,
              scanEngine: item.scanEngine,
              scanSignature: item.scanSignature,
              scannedAt: item.scannedAt,
              state: item.state,
              reason: item.reason,
            },
          })
        }
        const awaitingCount = await tx.mailAttachment.count({ where: { messageId, state: "AWAITING_UPLOAD" } })
        let completed = false
        if (awaitingCount > 0) {
          await tx.mailMessage.updateMany({
            where: { id: messageId, state: "COMPLETE" },
            data: { state: "RECEIVING" },
          })
        } else {
          const current = await tx.mailMessage.findUnique({
            where: { id: messageId },
            select: { state: true, completedAt: true },
          })
          if (current?.state === "RECEIVING") {
            const transitioned = await tx.mailMessage.updateMany({
              where: { id: messageId, state: "RECEIVING" },
              data: { state: "COMPLETE", ...(current.completedAt ? {} : { completedAt: new Date() }) },
            })
            completed = transitioned.count > 0
          }
        }
        const message = await tx.mailMessage.findUniqueOrThrow({ where: { id: messageId }, select: messageSelect })
        return { message, completed }
      })
    },

    findAwaiting: (sha256) =>
      prisma.mailAttachment.findMany({
        where: { sha256, state: "AWAITING_UPLOAD" },
        select: { id: true, messageId: true, fileName: true, size: true },
      }),

    async settleBlob({ blob, stored, rejected }) {
      const completedMessageIds: string[] = []
      await prisma.$transaction(async (tx) => {
        if (blob) {
          await tx.mailBlob.upsert({ where: { sha256: blob.sha256 }, create: blob, update: {} })
        }
        const touched = new Set<string>()
        for (const item of stored) {
          const row = await tx.mailAttachment.update({
            where: { id: item.id },
            data: { state: "STORED", detectedType: item.detectedType, reason: null },
            select: { messageId: true },
          })
          touched.add(row.messageId)
        }
        for (const item of rejected) {
          const row = await tx.mailAttachment.update({
            where: { id: item.id },
            data: { state: "REJECTED", detectedType: item.detectedType, reason: item.reason },
            select: { messageId: true },
          })
          touched.add(row.messageId)
        }
        for (const messageId of touched) {
          const waiting = await tx.mailAttachment.count({ where: { messageId, state: "AWAITING_UPLOAD" } })
          if (waiting === 0) {
            const current = await tx.mailMessage.findUnique({
              where: { id: messageId },
              select: { state: true, completedAt: true },
            })
            if (current?.state === "RECEIVING") {
              const updated = await tx.mailMessage.updateMany({
                where: { id: messageId, state: "RECEIVING" },
                data: { state: "COMPLETE", ...(current.completedAt ? {} : { completedAt: new Date() }) },
              })
              if (updated.count > 0) completedMessageIds.push(messageId)
            }
          }
        }
      })
      return completedMessageIds
    },

    async upsertHeartbeat(record) {
      const data = { ...record, sources: record.sources as Prisma.InputJsonValue }
      await prisma.connectorHeartbeat.upsert({ where: { connectorId: record.connectorId }, create: data, update: data })
    },

    async upsertErrors(records) {
      await prisma.$transaction(
        records.map((record) =>
          prisma.connectorError.upsert({
            where: { connectorId_key: { connectorId: record.connectorId, key: record.key } },
            create: record,
            update: record,
          }),
        ),
      )
    },
  }
}
