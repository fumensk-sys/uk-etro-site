import { createHash, randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { Prisma, type FileStatus, type FileVisibility, type PrismaClient } from "@prisma/client"
import { ApiError } from "@/lib/api/errors"
import { getUploadsDirectory } from "@/lib/file-storage"
import { prisma } from "@/lib/prisma"
import { describePolicy, MAX_STORED_FILE_BYTES, type FilePolicy } from "./policies"
import { detectMime, EXTENSION } from "./signature"

// Хранилище файлов модулей Этапа 2 (контракт платформы, раздел 6). Файлы лежат в UPLOAD_DIR/stored/
// под сгенерированным именем; имя пользователя хранится только в БД.

export type StoredFileRecord = {
  id: string
  ownerKind: string
  ownerId: string | null
  purpose: string | null
  originalName: string
  mime: string
  size: number
  sha256: string
  storageKey: string
  visibility: FileVisibility
  status: FileStatus
  uploadedById: string | null
  createdAt: Date
}

type Db = PrismaClient | Prisma.TransactionClient

export type SaveFileInput = {
  data: File | Blob | Buffer | Uint8Array | ReadableStream<Uint8Array>
  originalName: string
  ownerKind: string
  ownerId?: string | null
  purpose?: string
  uploadedById: string | null
  policy: FilePolicy
  visibility?: FileVisibility
  status?: FileStatus
  idempotencyKey?: string
}

const STORED_DIR = "stored"

export function fileUrl(id: string): string {
  return `/api/files/${id}`
}

export function resolveStoragePath(storageKey: string): string {
  const root = path.resolve(getUploadsDirectory(), STORED_DIR)
  const resolved = path.resolve(root, storageKey)
  const relative = path.relative(root, resolved)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new Error("Invalid storage key")
  return resolved
}

function tooLarge(maxBytes: number): ApiError {
  return new ApiError(413, "FILE_TOO_LARGE", `Файл больше ${Math.round(maxBytes / 1024 / 1024)} МБ.`)
}

// Читает данные с ограничением размера во время приёма: поток обрывается на лимите.
export async function readLimited(data: SaveFileInput["data"], maxBytes: number): Promise<Buffer> {
  if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
    if (data.byteLength > maxBytes) throw tooLarge(maxBytes)
    return Buffer.from(data)
  }
  if (data instanceof Blob && data.size > maxBytes) throw tooLarge(maxBytes)
  const stream = data instanceof Blob ? data.stream() : data
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      throw tooLarge(maxBytes)
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

function cleanName(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/")).replace(/[\x00-\x1f\x7f]/g, "").trim()
  return (base || "file").slice(0, 255)
}

const recordSelect = {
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

export async function saveFile(input: SaveFileInput, tx?: Prisma.TransactionClient): Promise<StoredFileRecord> {
  const db: Db = tx ?? prisma
  const idempotencyKey = input.idempotencyKey?.trim() || undefined
  // Повтор с тем же ключом от того же пользователя возвращает уже сохранённый файл (ТЗ 3.2.3).
  if (idempotencyKey && input.uploadedById) {
    const existing = await db.storedFile.findUnique({
      where: { uploadedById_idempotencyKey: { uploadedById: input.uploadedById, idempotencyKey } },
      select: recordSelect,
    })
    if (existing) return existing
  }

  const maxBytes = Math.min(input.policy.maxBytes, MAX_STORED_FILE_BYTES)
  const buffer = await readLimited(input.data, maxBytes)
  if (buffer.byteLength === 0) throw new ApiError(400, "FILE_EMPTY", "Файл пустой.")
  const mime = detectMime(buffer)
  if (!mime || !input.policy.mimes.includes(mime)) {
    throw new ApiError(415, "FILE_TYPE_NOT_ALLOWED", `Допустимые типы файлов: ${describePolicy(input.policy)}.`)
  }

  const now = new Date()
  const storageKey = path.posix.join(
    String(now.getUTCFullYear()),
    String(now.getUTCMonth() + 1).padStart(2, "0"),
    `${randomUUID()}${EXTENSION[mime]}`,
  )
  const target = resolveStoragePath(storageKey)
  await mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.${randomUUID()}.tmp`
  await writeFile(temporary, buffer, { flag: "wx" })
  await rename(temporary, target)

  try {
    return await db.storedFile.create({
      data: {
        ownerKind: input.ownerKind,
        ownerId: input.ownerId ?? null,
        purpose: input.purpose ?? null,
        originalName: cleanName(input.originalName),
        mime,
        size: buffer.byteLength,
        sha256: createHash("sha256").update(buffer).digest("hex"),
        storageKey,
        visibility: input.visibility ?? "PRIVATE",
        status: input.status ?? "READY",
        uploadedById: input.uploadedById,
        idempotencyKey: input.uploadedById ? idempotencyKey : undefined,
      },
      select: recordSelect,
    })
  } catch (error) {
    await rm(target, { force: true })
    // Параллельный повтор с тем же ключом: отдаём файл, сохранённый первым.
    if (idempotencyKey && input.uploadedById && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.storedFile.findUnique({
        where: { uploadedById_idempotencyKey: { uploadedById: input.uploadedById, idempotencyKey } },
        select: recordSelect,
      })
      if (existing) return existing
    }
    throw error
  }
}

// Привязать загруженные заранее файлы к объекту (например, после создания заявки).
// Привязываются только непривязанные файлы того же вида; чужие и уже привязанные не трогаются.
export async function attachFiles(
  ids: string[],
  owner: { ownerKind: string; ownerId: string },
  tx?: Prisma.TransactionClient,
): Promise<void> {
  if (ids.length === 0) return
  const db: Db = tx ?? prisma
  const result = await db.storedFile.updateMany({
    where: { id: { in: ids }, ownerKind: owner.ownerKind, ownerId: null },
    data: { ownerId: owner.ownerId },
  })
  if (result.count !== new Set(ids).size) {
    throw new ApiError(400, "FILE_NOT_ATTACHABLE", "Часть файлов не найдена или уже привязана.")
  }
}

export async function setFileStatus(id: string, status: FileStatus, tx?: Prisma.TransactionClient): Promise<void> {
  const db: Db = tx ?? prisma
  await db.storedFile.update({ where: { id }, data: { status } })
}

export async function deleteFile(id: string): Promise<void> {
  const row = await prisma.storedFile.findUnique({ where: { id }, select: { storageKey: true, variants: { select: { storageKey: true } } } })
  if (!row) return
  // Записи вариантов (уменьшенных копий) удаляет каскад; их файлы на диске — здесь.
  await prisma.storedFile.delete({ where: { id } })
  for (const key of [row.storageKey, ...row.variants.map((variant) => variant.storageKey)]) {
    await rm(resolveStoragePath(key), { force: true })
  }
}

export async function readStoredFileBytes(file: Pick<StoredFileRecord, "storageKey">): Promise<Buffer | null> {
  try {
    return await readFile(resolveStoragePath(file.storageKey))
  } catch {
    return null
  }
}
