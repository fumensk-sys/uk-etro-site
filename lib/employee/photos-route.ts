import { NextResponse } from "next/server"
import { Prisma, type RequestStatus } from "@prisma/client"
import { requireCurrentUser } from "@/lib/auth-server"
import { ApiError, apiErrorResponse, errorResponse } from "@/lib/api/errors"
import { getCapability } from "@/lib/capabilities"
import { deleteFile, FILE_POLICIES, fileUrl, saveFile, type SaveFileInput, type StoredFileRecord } from "@/lib/files"
import { prepareThumbnail, thumbnailUrl } from "@/lib/files/thumbnails"
import { logger } from "@/lib/logger"
import { prisma } from "@/lib/prisma"
import { canChangePhotos, DB_STAGE, isUploadKey, MAX_PHOTOS_PER_STAGE, parsePhotoStage, parseSignerName, stageFromDb, type DbPhotoStage } from "./photos"
import { lockRequestForPhotos } from "./photos-store"
import { canUseEmployeeCabinet } from "./tasks"

/**
 * POST /api/employee/tasks/:id/photos — фото «до», «после» или подпись принимающего (ТЗ 3.2.4, 3.2.5).
 * DELETE /api/employee/tasks/:id/photos/:photoId — убрать своё фото, пока задание не завершено.
 *
 * Тело POST — multipart: stage (before | after | signature), idempotencyKey, file; у подписи ещё signerName —
 * имя и фамилия принимающего. Файл ложится в общее хранилище платформы (saveFile, FILE_POLICIES.images,
 * ownerKind "requestPhoto"), запись RequestPhoto создаётся только после того, как файл сохранён целиком.
 * Повтор с тем же ключом возвращает ту же запись, в том числе после смены статуса задания.
 *
 * Запись создаётся и удаляется в транзакции с блокировкой строки заявки, как и завершение (охранник
 * complete): статус и исполнитель проверяются заново под блокировкой, поэтому фото не меняются после DONE
 * и после переназначения. Лимит MAX_PHOTOS_PER_STAGE — для фото «до» и «после»; подпись не копится:
 * новая заменяет прежние непривязанные подписи этого исполнителя к заданию, их файлы удаляются после
 * фиксации.
 */

type Actor = { id: string; role: string }
type Task = { id: string; status: string; assignedToId: string | null }
type PhotoRow = {
  id: string
  requestId: string
  stage: DbPhotoStage
  fileId: string
  uploadedById: string | null
  completionKey: string | null
  signerName: string | null
  createdAt: Date
}
type NewPhoto = { requestId: string; stage: DbPhotoStage; fileId: string; uploadedById: string; signerName: string | null }

/** replayed — запись с этим файлом уже создал параллельный повтор с тем же ключом, пока этот ждал блокировку. */
export type Created = { photo: PhotoRow; replacedFileIds: string[]; replayed?: boolean }

export type PhotoStore = {
  findTask: (id: string) => Promise<Task | null>
  findByFile: (fileId: string) => Promise<PhotoRow | null>
  /** Запись фото, файл которой этот сотрудник загрузил с ключом fileKey (повтор уже сохранённой загрузки). */
  findByKey: (uploadedById: string, fileKey: string) => Promise<PhotoRow | null>
  find: (id: string) => Promise<PhotoRow | null>
  /**
   * Под блокировкой заявки: задание всё ещё у этого исполнителя (иначе "gone"), статус позволяет (allowed,
   * иначе "locked"), у фото «до» и «после» не исчерпан лимит этапа (иначе "limit") — запись создаётся.
   * Подпись заменяет прежние непривязанные подписи этого исполнителя: replacedFileIds — их файлы.
   */
  createLocked: (data: NewPhoto, allowed: (status: string) => boolean) => Promise<Created | "locked" | "limit" | "gone">
  /** Под блокировкой заявки: своё непривязанное фото убирается, пока задание у этого исполнителя и статус позволяет. */
  removeLocked: (photo: { id: string; requestId: string; uploadedById: string }) => Promise<"removed" | "locked" | "missing">
}

export type PhotoDeps = {
  isEnabled: () => boolean
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  store: PhotoStore
  saveFile: (input: SaveFileInput) => Promise<StoredFileRecord>
  deleteFile: (id: string) => Promise<void>
  /** Уменьшенная копия сразу после загрузки (lib/files/thumbnails.ts); без неё копия строится при первом показе. */
  prepareThumbnail?: (file: StoredFileRecord) => Promise<void>
}

function serialize(row: PhotoRow) {
  return { id: row.id, stage: stageFromDb(row.stage), url: fileUrl(row.fileId), thumbnailUrl: thumbnailUrl(row.fileId), createdAt: row.createdAt.toISOString() }
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

const LOCKED = "Фото добавляются после принятия задания и до его завершения."
const log = logger.child({ module: "employee-photos" })

export const REQUEST_PHOTO_OWNER_KIND = "requestPhoto"

/** Ключ файла в общем хранилище: тот же ключ загрузки — тот же файл. */
export function photoFileKey(key: string): string {
  return `employee-photo:${key}`
}

export function createPhotoHandlers(deps: PhotoDeps) {
  // Общие проверки: флаг, вход, роль, задание назначено этому сотруднику (чужое — 404).
  async function load(request: Request, id: string): Promise<{ actor: Actor; task: Task } | Response> {
    if (!deps.isEnabled()) return errorResponse(404, "FEATURE_DISABLED", "Раздел недоступен.")
    const actor = await deps.requireCurrentUser(request)
    if (!actor) return errorResponse(401, "UNAUTHORIZED", "Требуется авторизация.")
    // Роль не из кабинета — 404, как в proxy: маршрут не раскрываем (контракт платформы, раздел 3).
    if (!canUseEmployeeCabinet(actor.role)) return errorResponse(404, "NOT_FOUND", "Задание не найдено.")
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
    const signerName = stage === "signature" ? parseSignerName(form.get("signerName")) : null
    const issues: Array<{ path: string; message: string }> = []
    if (!stage) issues.push({ path: "stage", message: "Укажите, к чему фото: before, after или signature" })
    if (!isUploadKey(key)) issues.push({ path: "idempotencyKey", message: "Неверный ключ запроса" })
    if (!(file instanceof Blob) || file.size === 0) issues.push({ path: "file", message: "Выберите фото" })
    if (stage === "signature" && !signerName) issues.push({ path: "signerName", message: "Укажите имя и фамилию принимающего" })
    if (issues.length > 0 || !stage || !isUploadKey(key) || !(file instanceof Blob)) {
      return errorResponse(400, "VALIDATION_ERROR", "Проверьте поля формы.", { details: issues })
    }
    // Подпись ставится в момент завершения: к заданию «в работе» (ТЗ 3.2.5).
    const allowed = (status: string) => (stage === "signature" ? status === "IN_PROGRESS" : canChangePhotos(status))
    const lockedMessage = stage === "signature" ? "Подпись ставится при завершении задания в работе." : LOCKED
    const dbStage = DB_STAGE[stage]
    const sameUpload = (row: PhotoRow) => row.requestId === task.id && row.stage === dbStage && row.signerName === signerName
    const replay = (row: PhotoRow) => NextResponse.json({ photo: serialize(row), replayed: true }, { headers: { "Cache-Control": "no-store" } })
    if (!allowed(task.status)) {
      // Ответ на загрузку потерялся, а задание тем временем завершили: повтор получает прежний ответ.
      const previous = await deps.store.findByKey(actor.id, photoFileKey(key))
      if (previous && sameUpload(previous)) return replay(previous)
      return errorResponse(409, "PHOTOS_LOCKED", lockedMessage)
    }

    try {
      const stored = await deps.saveFile({
        data: file,
        originalName: file instanceof File && file.name ? file.name : `${stage}.jpg`,
        ownerKind: REQUEST_PHOTO_OWNER_KIND,
        ownerId: task.id,
        purpose: `employee-${stage}`,
        uploadedById: actor.id,
        policy: FILE_POLICIES.images,
        idempotencyKey: photoFileKey(key),
      })
      // Ключ уже использован для файла другого задания — не привязываем чужой файл (совместимо с историческим ownerKind "request").
      if ((stored.ownerKind !== REQUEST_PHOTO_OWNER_KIND && stored.ownerKind !== "request") || stored.ownerId !== task.id) {
        return errorResponse(409, "IDEMPOTENCY_CONFLICT", "Этот ключ уже использован для другого файла.")
      }
      const existing = await deps.store.findByFile(stored.id)
      if (existing) {
        // Тот же ключ с другим этапом или за другое имя — это уже другая подпись, а не повтор.
        if (!sameUpload(existing)) return errorResponse(409, "IDEMPOTENCY_CONFLICT", "Этот ключ уже использован для другого файла.")
        return replay(existing)
      }
      let created: Created | "locked" | "limit" | "gone"
      try {
        created = await deps.store.createLocked({ requestId: task.id, stage: dbStage, fileId: stored.id, uploadedById: actor.id, signerName }, allowed)
      } catch (error) {
        // Параллельный повтор с тем же ключом: запись уже создал первый запрос.
        const raced = isUniqueViolation(error) ? await deps.store.findByFile(stored.id) : null
        if (!raced) throw error
        created = { photo: raced, replacedFileIds: [] }
      }
      if (typeof created === "string") {
        await removeFile(stored.id)
        if (created === "gone") return errorResponse(404, "NOT_FOUND", "Задание не найдено.")
        return created === "locked"
          ? errorResponse(409, "PHOTOS_LOCKED", lockedMessage)
          : errorResponse(409, "PHOTO_LIMIT", `Не больше ${MAX_PHOTOS_PER_STAGE} фото на этап. Уберите лишние.`)
      }
      if (created.replayed) {
        if (!sameUpload(created.photo)) return errorResponse(409, "IDEMPOTENCY_CONFLICT", "Этот ключ уже использован для другого файла.")
        return replay(created.photo)
      }
      // Прежняя подпись заменена новой: её файл больше ни к чему не относится.
      for (const fileId of created.replacedFileIds) await removeFile(fileId)
      if (stage !== "signature") await deps.prepareThumbnail?.(stored)
      return NextResponse.json({ photo: serialize(created.photo), replayed: false }, { status: 201, headers: { "Cache-Control": "no-store" } })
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
    // Статус проверяется ещё раз под блокировкой заявки: завершение могло пройти после чтения выше.
    const removed = await deps.store.removeLocked({ id: photo.id, requestId: task.id, uploadedById: actor.id })
    if (removed === "missing") return errorResponse(404, "NOT_FOUND", "Фото не найдено.")
    if (removed === "locked") return errorResponse(409, "PHOTOS_LOCKED", LOCKED)
    await removeFile(photo.fileId)
    return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } })
  }

  // Файл без записи фото: удаляем после фиксации. Сбой удаления ответ не меняет, но остаётся в журнале.
  async function removeFile(fileId: string) {
    await deps.deleteFile(fileId).catch((error: unknown) => {
      log.warn("Файл фото не удалён", { fileId, error: error instanceof Error ? error.message : String(error) })
    })
  }

  return { POST, DELETE }
}

const photoSelect = { id: true, requestId: true, stage: true, fileId: true, uploadedById: true, completionKey: true, signerName: true, createdAt: true } as const

export const prismaPhotoStore: PhotoStore = {
  findTask: (id) => prisma.request.findUnique({ where: { id }, select: { id: true, status: true, assignedToId: true } }),
  findByFile: (fileId) => prisma.requestPhoto.findUnique({ where: { fileId }, select: photoSelect }),
  findByKey: async (uploadedById, fileKey) => {
    const file = await prisma.storedFile.findUnique({
      where: { uploadedById_idempotencyKey: { uploadedById, idempotencyKey: fileKey } },
      select: { id: true },
    })
    return file ? prisma.requestPhoto.findUnique({ where: { fileId: file.id }, select: photoSelect }) : null
  },
  find: (id) => prisma.requestPhoto.findUnique({ where: { id }, select: photoSelect }),
  createLocked: (data, allowed) =>
    prisma.$transaction(async (tx) => {
      const locked = await lockRequestForPhotos(tx, data.requestId)
      // Параллельный повтор с тем же ключом создал запись, пока этот запрос ждал блокировку: тот же ответ,
      // а не замена подписи самой собой (её файл иначе удалился бы после фиксации).
      const same = await tx.requestPhoto.findUnique({ where: { fileId: data.fileId }, select: photoSelect })
      if (same) return { photo: same, replacedFileIds: [], replayed: true }
      if (!locked || locked.assignedToId !== data.uploadedById) return "gone" as const
      if (!allowed(locked.status)) return "locked" as const
      let replacedFileIds: string[] = []
      if (data.stage === "SIGNATURE") {
        const previous = await tx.requestPhoto.findMany({
          where: { requestId: data.requestId, stage: "SIGNATURE", uploadedById: data.uploadedById, completionKey: null, fileId: { not: data.fileId } },
          select: { id: true, fileId: true },
        })
        if (previous.length > 0) await tx.requestPhoto.deleteMany({ where: { id: { in: previous.map((row) => row.id) }, completionKey: null } })
        replacedFileIds = previous.map((row) => row.fileId)
      } else if ((await tx.requestPhoto.count({ where: { requestId: data.requestId, stage: data.stage } })) >= MAX_PHOTOS_PER_STAGE) {
        return "limit" as const
      }
      const photo = await tx.requestPhoto.create({ data, select: photoSelect })
      if (data.stage === "BEFORE" || data.stage === "AFTER") {
        const status = locked.status as RequestStatus
        await tx.requestEvent.createMany({
          data: [
            {
              requestId: data.requestId,
              actorId: data.uploadedById,
              action: "photo_uploaded",
              fromStatus: status,
              toStatus: status,
              payload: {
                photoId: photo.id,
                stage: stageFromDb(data.stage),
                fileId: photo.fileId,
              } as Prisma.InputJsonValue,
              idempotencyKey: `photo:${photo.fileId}`,
            },
          ],
          skipDuplicates: true,
        })
      }
      return { photo, replacedFileIds }
    }),
  removeLocked: ({ id, requestId, uploadedById }) =>
    prisma.$transaction(async (tx) => {
      const locked = await lockRequestForPhotos(tx, requestId)
      if (!locked || locked.assignedToId !== uploadedById) return "missing" as const
      if (!canChangePhotos(locked.status)) return "locked" as const
      const removed = await tx.requestPhoto.deleteMany({ where: { id, requestId, uploadedById, completionKey: null } })
      return removed.count === 1 ? ("removed" as const) : ("missing" as const)
    }),
}

export const { POST, DELETE } = createPhotoHandlers({
  isEnabled: () => getCapability("employeeCabinet").enabled,
  requireCurrentUser,
  store: prismaPhotoStore,
  saveFile: (input) => saveFile(input),
  deleteFile,
  prepareThumbnail: (file) => prepareThumbnail(file),
})
