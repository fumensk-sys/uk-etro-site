import type { Prisma, PrismaClient } from "@prisma/client"
import { fileUrl } from "@/lib/files"
import { thumbnailUrl } from "@/lib/files/thumbnails"
import { prisma } from "@/lib/prisma"
import { stageFromDb, type PhotoStage } from "./photos"

/**
 * Чтение фото задания (ТЗ 3.2.4, 3.2.5). В фотоотчёт попадают только записи, файл которых сохранён
 * целиком и готов к выдаче (StoredFile READY): файл в карантине или отклонённый не считается.
 */

type Db = PrismaClient | Prisma.TransactionClient

export type SavedPhoto = {
  id: string
  stage: PhotoStage
  url: string
  /** Уменьшенная копия (lib/files/thumbnails.ts): строится при загрузке или первом показе. */
  thumbnailUrl: string
  createdAt: Date
  uploadedById: string | null
  completionKey: string | null
}

export async function listSavedPhotos(requestId: string, db: Db = prisma): Promise<SavedPhoto[]> {
  return (await listSavedPhotosFor([requestId], db)).get(requestId) ?? []
}

/** Сохранённые фото нескольких заданий (раздел «Команда»): заявка → фото по возрастанию времени. */
export async function listSavedPhotosFor(requestIds: readonly string[], db: Db = prisma): Promise<Map<string, SavedPhoto[]>> {
  const result = new Map<string, SavedPhoto[]>()
  if (requestIds.length === 0) return result
  const rows = await db.requestPhoto.findMany({
    where: { requestId: { in: [...requestIds] } },
    orderBy: { createdAt: "asc" },
    select: { id: true, requestId: true, stage: true, fileId: true, createdAt: true, uploadedById: true, completionKey: true },
  })
  if (rows.length === 0) return result
  const ready = await db.storedFile.findMany({
    where: { id: { in: rows.map((row) => row.fileId) }, status: "READY" },
    select: { id: true },
  })
  const readyIds = new Set(ready.map((file) => file.id))
  for (const row of rows) {
    if (!readyIds.has(row.fileId)) continue
    const list = result.get(row.requestId) ?? []
    list.push({
      id: row.id,
      stage: stageFromDb(row.stage),
      url: fileUrl(row.fileId),
      thumbnailUrl: thumbnailUrl(row.fileId),
      createdAt: row.createdAt,
      uploadedById: row.uploadedById,
      completionKey: row.completionKey,
    })
    result.set(row.requestId, list)
  }
  return result
}

export type LockedRequest = { status: string; assignedToId: string | null }

/**
 * Блокирует строку заявки до конца транзакции и возвращает её статус и исполнителя. Завершение (охранник
 * complete) и изменение фотоотчёта берут одну и ту же блокировку: фото не убрать и не добавить между
 * проверкой фотоотчёта и сменой статуса на DONE, а после завершения или переназначения запрос на
 * изменение видит уже новый статус и нового исполнителя.
 */
export async function lockRequestForPhotos(tx: Prisma.TransactionClient, requestId: string): Promise<LockedRequest | null> {
  const rows = await tx.$queryRaw<Array<LockedRequest>>`SELECT "status"::text AS "status", "assignedToId" FROM "Request" WHERE "id" = ${requestId} FOR UPDATE`
  return rows[0] ?? null
}

/**
 * Начало действующей доработки: последнее из событий «завершено» и «возвращено на доработку» — возврат.
 * null — задание не возвращали или после возврата уже завершили снова.
 */
export async function reworkSince(requestId: string, db: Db = prisma): Promise<Date | null> {
  const last = await db.requestEvent.findFirst({
    where: { requestId, action: { in: ["complete", "return_for_rework"] } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { action: true, createdAt: true },
  })
  return last?.action === "return_for_rework" ? last.createdAt : null
}

export type SavedPhotoCounts = {
  before: number
  after: number
  /** Фото «после», снятые после возврата на доработку; null — задание не на доработке. */
  freshAfter: number | null
}

/**
 * Сохранённые фото «до» и «после» для проверки завершения. После возврата на доработку прежние фото
 * остаются в отчёте, но для нового завершения нужно хотя бы одно фото «после», снятое после возврата
 * (решение PM 06.11 по ревью #20): его считает freshAfter.
 */
export async function countSavedPhotos(requestId: string, db: Db = prisma): Promise<SavedPhotoCounts> {
  const photos = await listSavedPhotos(requestId, db)
  const since = await reworkSince(requestId, db)
  const after = photos.filter((photo) => photo.stage === "after")
  return {
    before: photos.filter((photo) => photo.stage === "before").length,
    after: after.length,
    freshAfter: since ? after.filter((photo) => photo.createdAt > since).length : null,
  }
}
