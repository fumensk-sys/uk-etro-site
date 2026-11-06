import { NextResponse } from "next/server"
import { Prisma } from "@prisma/client"
import { requireCurrentUser } from "@/lib/auth-server"
import { ApiError, apiErrorResponse, errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { deleteFile, FILE_POLICIES, fileUrl, saveFile, type SaveFileInput, type StoredFileRecord } from "@/lib/files"
import { prisma } from "@/lib/prisma"
import { canChangePhotos, DB_STAGE, isUploadKey, MAX_PHOTOS_PER_STAGE, parsePhotoStage, stageFromDb, type DbPhotoStage } from "./photos"
import { canUseEmployeeCabinet } from "./tasks"

/**
 * POST /api/employee/tasks/:id/photos — фото «до», «после» или подпись принимающего (ТЗ 3.2.4, 3.2.5).
 * DELETE /api/employee/tasks/:id/photos/:photoId — убрать своё фото, пока задание не завершено.
 *
 * Тело POST — multipart: stage (before | after | signature), idempotencyKey, file. Файл ложится в общее
 * хранилище платформы (saveFile, FILE_POLICIES.images, ownerKind "request"), запись RequestPhoto
 * создаётся только после того, как файл сохранён целиком. Повтор с тем же ключом возвращает ту же запись.
 */

type Actor = { id: string; role: string }
type Task = { id: string; status: string; assignedToId: string | null }
type PhotoRow = { id: string; requestId: string; stage: DbPhotoStage; fileId: string; uploadedById: string | null; completionKey: string | null; createdAt: Date }

export type PhotoStore = {
  findTask: (id: string) => Promise<Task | null>
  countStage: (requestId: string, stage: DbPhotoStage) => Promise<number>
  findByFile: (fileId: string) => Promise<PhotoRow | null>
  create: (data: { requestId: string; stage: DbPhotoStage; fileId: string; uploadedById: string }) => Promise<PhotoRow>
  find: (id: string) => Promise<PhotoRow | null>
  remove: (id: string) => Promise<void>
}

export type PhotoDeps = {
  isEnabled: () => boolean
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  store: PhotoStore
  saveFile: (input: SaveFileInput) => Promise<StoredFileRecord>
  deleteFile: (id: string) => Promise<void>
}

function serialize(row: PhotoRow) {
  return { id: row.id, stage: stageFromDb(row.stage), url: fileUrl(row.fileId), createdAt: row.createdAt.toISOString() }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

const LOCKED = "Фото добавляются после принятия задания и до его завершения."

export function createPhotoHandlers(deps: PhotoDeps) {
  // Общие проверки: флаг, вход, роль, задание назначено этому сотруднику (чужое — 404).
  async function load(request: Request, id: string): Promise<{ actor: Actor; task: Task } | Response> {
    if (!deps.isEnabled()) return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
    const actor = await deps.requireCurrentUser(request)
    if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
    if (!canUseEmployeeCabinet(actor.role)) return errorResponse(403, "FORBIDDEN", "Доступ запрещён.")
    const task = await deps.store.findTask(id)
    if (!task || task.assignedToId !== actor.id) return errorResponse(404, "NOT_FOUND", "Задание не найдено.")
    return { actor, task }
  }

  async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<Response> {
    const { id } = await context.params
    const loaded = await load(request, id)
    if (loaded instanceof Response) return loaded
    const { actor, task } = loaded

    let form: FormData
    try {
      form = await request.formData()
    } catch {
      return errorResponse(400, "VALIDATION_ERROR", "Отправьте фото формой с полями stage, idempotencyKey и file.")
    }
    const stage = parsePhotoStage(form.get("stage"))
    const key = form.get("idempotencyKey")
    const file = form.get("file")
    const issues: Array<{ path: string; message: string }> = []
    if (!stage) issues.push({ path: "stage", message: "Укажите, к чему фото: before, after или signature" })
    if (!isUploadKey(key)) issues.push({ path: "idempotencyKey", message: "Неверный ключ запроса" })
    if (!(file instanceof Blob) || file.size === 0) issues.push({ path: "file", message: "Выберите фото" })
    if (issues.length > 0 || !stage || !isUploadKey(key) || !(file instanceof Blob)) {
      return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", { details: issues })
    }
    // Подпись ставится в момент завершения: к заданию «в работе» (ТЗ 3.2.5).
    const allowed = stage === "signature" ? task.status === "IN_PROGRESS" : canChangePhotos(task.status)
    if (!allowed) {
      return errorResponse(409, "PHOTOS_LOCKED", stage === "signature" ? "Подпись ставится при завершении задания в работе." : LOCKED)
    }

    const dbStage = DB_STAGE[stage]
    try {
      const stored = await deps.saveFile({
        data: file,
        originalName: file instanceof File && file.name ? file.name : `${stage}.jpg`,
        ownerKind: "request",
        ownerId: task.id,
        purpose: `employee-${stage}`,
        uploadedById: actor.id,
        policy: FILE_POLICIES.images,
        idempotencyKey: `employee-photo:${key}`,
      })
      // Ключ уже использован для файла другого задания — не привязываем чужой файл.
      if (stored.ownerKind !== "request" || stored.ownerId !== task.id) {
        return errorResponse(409, "IDEMPOTENCY_CONFLICT", "Этот ключ уже использован для другого файла.")
      }
      const existing = await deps.store.findByFile(stored.id)
      if (existing) {
        if (existing.requestId !== task.id || existing.stage !== dbStage) {
          return errorResponse(409, "IDEMPOTENCY_CONFLICT", "Этот ключ уже использован для другого файла.")
        }
        return NextResponse.json({ photo: serialize(existing), replayed: true }, { headers: { "Cache-Control": "no-store" } })
      }
      if ((await deps.store.countStage(task.id, dbStage)) >= MAX_PHOTOS_PER_STAGE) {
        await deps.deleteFile(stored.id).catch(() => undefined)
        return errorResponse(409, "PHOTO_LIMIT", `Не больше ${MAX_PHOTOS_PER_STAGE} фото на этап. Уберите лишние.`)
      }
      let row: PhotoRow
      try {
        row = await deps.store.create({ requestId: task.id, stage: dbStage, fileId: stored.id, uploadedById: actor.id })
      } catch (error) {
        // Параллельный повтор с тем же ключом: запись уже создал первый запрос.
        const raced = isUniqueViolation(error) ? await deps.store.findByFile(stored.id) : null
        if (!raced) throw error
        row = raced
      }
      return NextResponse.json({ photo: serialize(row), replayed: false }, { status: 201, headers: { "Cache-Control": "no-store" } })
    } catch (error) {
      if (error instanceof ApiError) return apiErrorResponse(error)
      throw error
    }
  }

  async function DELETE(request: Request, context: { params: Promise<{ id: string; photoId: string }> }): Promise<Response> {
    const { id, photoId } = await context.params
    const loaded = await load(request, id)
    if (loaded instanceof Response) return loaded
    const { actor, task } = loaded
    const photo = await deps.store.find(photoId)
    if (!photo || photo.requestId !== task.id || photo.uploadedById !== actor.id) {
      return errorResponse(404, "NOT_FOUND", "Фото не найдено.")
    }
    if (!canChangePhotos(task.status) || photo.completionKey) return errorResponse(409, "PHOTOS_LOCKED", LOCKED)
    await deps.store.remove(photo.id)
    await deps.deleteFile(photo.fileId).catch(() => undefined)
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  }

  return { POST, DELETE }
}

const photoSelect = { id: true, requestId: true, stage: true, fileId: true, uploadedById: true, completionKey: true, createdAt: true } as const

export const prismaPhotoStore: PhotoStore = {
  findTask: (id) => prisma.request.findUnique({ where: { id }, select: { id: true, status: true, assignedToId: true } }),
  countStage: (requestId, stage) => prisma.requestPhoto.count({ where: { requestId, stage } }),
  findByFile: (fileId) => prisma.requestPhoto.findUnique({ where: { fileId }, select: photoSelect }),
  create: (data) => prisma.requestPhoto.create({ data, select: photoSelect }),
  find: (id) => prisma.requestPhoto.findUnique({ where: { id }, select: photoSelect }),
  remove: async (id) => {
    await prisma.requestPhoto.delete({ where: { id } })
  },
}

export const { POST, DELETE } = createPhotoHandlers({
  isEnabled: () => getCapability("employeeCabinet").enabled,
  requireCurrentUser,
  store: prismaPhotoStore,
  saveFile: (input) => saveFile(input),
  deleteFile,
})
