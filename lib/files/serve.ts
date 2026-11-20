import { buildContentDisposition } from "@/lib/file-utils"
import { readStoredFileBytes, type StoredFileRecord } from "./store"

// Заголовки отдачи файла (контракт платформы, раздел 6): имя по RFC 5987, без кэша, без угадывания типа
// и в песочнице. Картинки и PDF открываются в браузере, остальное скачивается. Теми же заголовками
// отдаются вложения заявок старого формата (lib/request-attachments.ts).
export function fileResponseHeaders(
  file: { mime: string; size: number; originalName: string },
  disposition: "inline" | "attachment" = file.mime.startsWith("image/") || file.mime === "application/pdf" ? "inline" : "attachment",
): Record<string, string> {
  return {
    "Content-Type": file.mime,
    "Content-Length": String(file.size),
    "Content-Disposition": buildContentDisposition(file.originalName, disposition),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
  }
}

// Отдать файл с безопасными заголовками. Права проверяет вызывающий: /api/files/[id] или маршрут
// модуля через assertCanAccess. Отдаются только файлы READY.
export async function serveStoredFile(
  file: Pick<StoredFileRecord, "storageKey" | "mime" | "originalName" | "status">,
  options: { disposition?: "inline" | "attachment"; readBytes?: typeof readStoredFileBytes } = {},
): Promise<Response> {
  const notFound = () =>
    Response.json({ error: "Файл не найден.", code: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } })
  if (file.status !== "READY") return notFound()
  const bytes = await (options.readBytes ?? readStoredFileBytes)(file)
  if (!bytes) return notFound()
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: fileResponseHeaders({ mime: file.mime, size: bytes.byteLength, originalName: file.originalName }, options.disposition),
  })
}
