import { createHash, randomUUID } from "node:crypto"
import { mkdir, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Prisma, type PrismaClient } from "@prisma/client"
import { logger } from "@/lib/logger"
import { prisma as defaultPrisma } from "@/lib/prisma"
import { readStoredFileBytes, resolveStoragePath, type StoredFileRecord } from "./store"

// Уменьшенные копии изображений (кабинет сотрудника, ТЗ 3.2.4; превью вложений и фото помещений).
// - Автоповорот по EXIF, затем все метаданные удаляются (GPS, модель телефона) — копия не раскрывает геопозицию.
// - WebP до 480×480 по большей стороне без увеличения; лимит входа 40 Мп против «декомпрессионных бомб».
// - Копия — отдельный StoredFile с тем же владельцем (ownerKind/ownerId) и видимостью: права те же, что у оригинала.
// - Пара (оригинал, вариант) уникальна: повтор и параллельная генерация не создают дублей.

export const THUMB_VARIANT = "thumb"
export const THUMB_MAX_SIDE = 480
const THUMB_MIMES = new Set(["image/jpeg", "image/png", "image/webp"])
const MAX_INPUT_PIXELS = 40_000_000

const log = logger.child({ module: "files.thumbnails" })

export function canHaveThumbnail(mime: string): boolean {
  return THUMB_MIMES.has(mime)
}

export function thumbnailUrl(fileId: string): string {
  return `/api/files/${fileId}?variant=${THUMB_VARIANT}`
}

export async function renderThumbnail(input: Buffer, maxSide = THUMB_MAX_SIDE): Promise<Buffer> {
  const { default: sharp } = await import("sharp")
  return sharp(input, { failOn: "error", limitInputPixels: MAX_INPUT_PIXELS })
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 72, effort: 4 })
    .toBuffer()
}

type Db = PrismaClient

export type ThumbnailDeps = {
  db?: Db
  readBytes?: (file: Pick<StoredFileRecord, "storageKey">) => Promise<Buffer | null>
  render?: (input: Buffer) => Promise<Buffer>
}

const fileSelect = {
  id: true,
  ownerKind: true,
  ownerId: true,
  purpose: true,
  originalName: true,
  mime: true,
  size: true,
  sha256: true,
  storageKey: true,
  visibility: true,
  status: true,
  uploadedById: true,
  createdAt: true,
} as const

/**
 * Возвращает уменьшенную копию файла, создавая её при необходимости. null — файл не изображение,
 * не READY или не читается (повреждён): тогда показывается оригинал или заглушка.
 */
export async function ensureThumbnail(original: StoredFileRecord, deps: ThumbnailDeps = {}): Promise<StoredFileRecord | null> {
  const db = deps.db ?? defaultPrisma
  if (!canHaveThumbnail(original.mime) || original.status !== "READY") return null
  const existing = await db.storedFile.findUnique({
    where: { variantOfId_variant: { variantOfId: original.id, variant: THUMB_VARIANT } },
    select: fileSelect,
  })
  if (existing) return existing

  const bytes = await (deps.readBytes ?? readStoredFileBytes)(original)
  if (!bytes) return null
  let thumb: Buffer
  try {
    thumb = await (deps.render ?? renderThumbnail)(bytes)
  } catch (error) {
    log.warn("Не удалось построить уменьшенную копию", { fileId: original.id, error: error instanceof Error ? error.message : String(error) })
    return null
  }

  const now = new Date()
  const storageKey = path.posix.join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, "0"), `${randomUUID()}.webp`)
  const target = resolveStoragePath(storageKey)
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  await writeFile(temporary, thumb, { flag: "wx" })
  await rename(temporary, target)
  try {
    return await db.storedFile.create({
      data: {
        ownerKind: original.ownerKind,
        ownerId: original.ownerId,
        purpose: original.purpose ? `${original.purpose}:${THUMB_VARIANT}` : THUMB_VARIANT,
        originalName: `${path.parse(original.originalName).name || "image"}-preview.webp`,
        mime: "image/webp",
        size: thumb.byteLength,
        sha256: createHash("sha256").update(thumb).digest("hex"),
        storageKey,
        visibility: original.visibility,
        status: "READY",
        uploadedById: original.uploadedById,
        variantOfId: original.id,
        variant: THUMB_VARIANT,
      },
      select: fileSelect,
    })
  } catch (error) {
    await rm(target, { force: true })
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return db.storedFile.findUnique({ where: { variantOfId_variant: { variantOfId: original.id, variant: THUMB_VARIANT } }, select: fileSelect })
    }
    throw error
  }
}

/** Фоновая генерация после загрузки: ошибка не влияет на ответ, копия будет построена при первом показе. */
export async function prepareThumbnail(original: StoredFileRecord, deps: ThumbnailDeps = {}): Promise<void> {
  try {
    await ensureThumbnail(original, deps)
  } catch (error) {
    log.warn("Уменьшенная копия будет построена позже", { fileId: original.id, error: error instanceof Error ? error.message : String(error) })
  }
}
