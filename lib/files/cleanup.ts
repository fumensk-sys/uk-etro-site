import { rm } from "node:fs/promises"
import path from "node:path"
import { getUploadsDirectory } from "@/lib/file-storage"

/**
 * Удаление файлов, привязанных к удаляемым объектам (обращение, заявка, письмо).
 *
 * Ключи хранилища (`2026/11/<uuid>.jpg`, `mail/<2>/<sha256>`) разрешаются только внутри
 * `UPLOAD_DIR`: `..`, абсолютные пути и пустые ключи отклоняются (защита от обхода каталога).
 * Отсутствующий файл не считается ошибкой — на диске он мог быть удалён раньше.
 */
export function resolveUploadKey(storageKey: string): string {
  const root = path.resolve(getUploadsDirectory())
  const parts = storageKey.split("/").filter(Boolean)
  if (parts.length === 0 || parts.some((part) => part === ".." || part === ".")) {
    throw new Error("Invalid storage key")
  }
  const resolved = path.resolve(root, ...parts)
  const relative = path.relative(root, resolved)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Invalid storage key")
  }
  return resolved
}

/** Файл этапа 1 лежит прямо в UPLOAD_DIR; имя всегда берётся как basename. */
export function resolveUploadedFileName(fileName: string): string | null {
  const safe = path.basename(fileName)
  if (!safe || safe === "." || safe === ".." || safe.startsWith(".")) return null
  return path.resolve(getUploadsDirectory(), safe)
}

export async function removeUploadFiles(storageKeys: Iterable<string>): Promise<void> {
  for (const key of new Set(storageKeys)) {
    try {
      await rm(resolveUploadKey(key), { force: true })
    } catch (error) {
      console.warn(`[files.cleanup] не удалён файл ${key}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

export async function removeUploadedFilesByUrl(fileUrls: Iterable<string>): Promise<void> {
  const paths: string[] = []
  for (const url of fileUrls) {
    const name = url.split("/").filter(Boolean).pop()
    const resolved = name ? resolveUploadedFileName(name) : null
    if (resolved) paths.push(resolved)
  }
  for (const filePath of paths) {
    try {
      await rm(filePath, { force: true })
    } catch (error) {
      console.warn(`[files.cleanup] не удалён файл: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
}
