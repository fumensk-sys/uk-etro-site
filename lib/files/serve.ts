import { buildContentDisposition } from "@/lib/file-utils"
import { readStoredFileBytes, type StoredFileRecord } from "./store"

// Отдать файл с безопасными заголовками (контракт платформы, раздел 6). Права проверяет вызывающий:
// /api/files/[id] или маршрут модуля через assertCanAccess. Отдаются только файлы READY.
export async function serveStoredFile(
  file: Pick<StoredFileRecord, "storageKey" | "mime" | "originalName" | "status">,
  options: { disposition?: "inline" | "attachment"; readBytes?: typeof readStoredFileBytes } = {},
): Promise<Response> {
  const notFound = () =>
    Response.json({ error: "Файл не найден.", code: "NOT_FOUND" }, { status: 404, headers: { "Cache-Control": "no-store" } })
  if (file.status !== "READY") return notFound()
  const bytes = await (options.readBytes ?? readStoredFileBytes)(file)
  if (!bytes) return notFound()
  const disposition = options.disposition ?? (file.mime.startsWith("image/") || file.mime === "application/pdf" ? "inline" : "attachment")
  return new Response(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": file.mime,
      "Content-Length": String(bytes.byteLength),
      "Content-Disposition": buildContentDisposition(file.originalName, disposition),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  })
}
