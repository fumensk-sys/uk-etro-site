import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { randomUUID } from "node:crypto"

const MAX_FILE_SIZE = 30 * 1024 * 1024

const allowedMimeTypes = new Map<string, string>([
  ["application/pdf", ".pdf"],
  [
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".docx",
  ],
  ["image/jpeg", ".jpeg"],
  ["image/png", ".png"],
])

const extensionContentTypes: Record<string, string> = {
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".doc": "application/msword",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xls": "application/vnd.ms-excel",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".csv": "text/csv",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
}

const requestCopyMimeExtensions: Record<string, string> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/msword": ".doc",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.ms-excel": ".xls",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "text/csv": ".csv",
  "image/jpeg": ".jpeg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
}

function sanitizeBaseName(fileName: string) {
  return path
    .basename(fileName, path.extname(fileName))
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

export function getUploadsDirectory() {
  const configured = process.env.UPLOAD_DIR?.trim()
  if (process.env.NODE_ENV === "production") {
    if (!configured || !path.isAbsolute(configured)) {
      throw new Error("UPLOAD_DIR must be an absolute path in production")
    }
    return configured
  }
  return configured || path.join(process.cwd(), "uploads")
}

export async function ensureUploadsDirectory() {
  await mkdir(getUploadsDirectory(), { recursive: true })
}

export function validateUploadFile(file: File) {
  if (file.size === 0) {
    return "Файл пустой."
  }

  if (file.size > MAX_FILE_SIZE) {
    return "Файл слишком большой. Максимальный размер - 30 МБ."
  }

  if (!allowedMimeTypes.has(file.type)) {
    return "Неподдерживаемый тип файла. Разрешены: документы PDF и Word, изображения JPG и PNG."
  }

  return null
}

export async function saveUploadFile(file: File) {
  await ensureUploadsDirectory()

  const extension = allowedMimeTypes.get(file.type)

  if (!extension) {
    throw new Error("Неподдерживаемый тип файла.")
  }

  const baseName = sanitizeBaseName(file.name) || "document"
  const filename = `${Date.now()}-${randomUUID()}-${baseName}${extension}`
  const filePath = path.join(getUploadsDirectory(), filename)
  const buffer = Buffer.from(await file.arrayBuffer())

  await writeFile(filePath, buffer)

  return {
    filename,
    filePath,
    fileUrl: `/api/uploads/${filename}`,
  }
}

export async function saveRequestAttachmentBuffer(input: {
  bytes: Uint8Array | Buffer
  fileName: string
  mime: string
}) {
  if (input.bytes.byteLength === 0) {
    throw new Error("Файл пустой.")
  }
  if (input.bytes.byteLength > MAX_FILE_SIZE) {
    throw new Error("Файл слишком большой. Максимальный размер - 30 МБ.")
  }
  const normalizedMime = input.mime.split(";")[0]!.trim().toLowerCase()
  const extension = requestCopyMimeExtensions[normalizedMime]
  if (!extension) {
    throw new Error("Неподдерживаемый тип файла для вложения заявки.")
  }
  await ensureUploadsDirectory()
  const baseName = sanitizeBaseName(input.fileName) || "document"
  const filename = `${Date.now()}-${randomUUID()}-${baseName}${extension}`
  const filePath = path.join(getUploadsDirectory(), filename)
  await writeFile(filePath, input.bytes)
  return {
    filename,
    filePath,
    fileUrl: `/api/uploads/${filename}`,
  }
}

export function resolveUploadPath(filename: string) {
  const root = path.resolve(getUploadsDirectory())
  const safeFilename = path.basename(filename)
  const resolved = path.resolve(root, safeFilename)
  const relative = path.relative(root, resolved)
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Invalid upload path")
  }
  return resolved
}

export async function readStoredFile(filename: string) {
  const filePath = resolveUploadPath(filename)
  const fileStats = await stat(filePath)
  const buffer = await readFile(filePath)
  const extension = path.extname(filePath).toLowerCase()

  return {
    filePath,
    buffer,
    size: fileStats.size,
    contentType: extensionContentTypes[extension] || "application/octet-stream",
  }
}
