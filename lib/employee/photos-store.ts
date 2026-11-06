import type { Prisma, PrismaClient } from "@prisma/client"
import { fileUrl } from "@/lib/files"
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
      createdAt: row.createdAt,
      uploadedById: row.uploadedById,
      completionKey: row.completionKey,
    })
    result.set(row.requestId, list)
  }
  return result
}

export async function countSavedPhotos(requestId: string, db: Db = prisma): Promise<{ before: number; after: number }> {
  const photos = await listSavedPhotos(requestId, db)
  return {
    before: photos.filter((photo) => photo.stage === "before").length,
    after: photos.filter((photo) => photo.stage === "after").length,
  }
}
