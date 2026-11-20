import { buildContentDisposition } from "@/lib/file-utils"
import { readStoredFileBytes, type StoredFileRecord } from "./store"

// Заголовки отдачи файла (контракт платформы, раздел 6): имя по RFC 5987, без кэша, без угадывания типа
// и в песочнице. Теми же заголовками отдаются вложения заявок старого формата (lib/request-attachments.ts).
//
// Предпросмотр в браузере (inline) — только для безопасных растровых форматов и PDF. SVG, HTML, XML и любые
// другие типы — всегда attachment, даже если вызывающий попросил inline: SVG исполняет скрипты в контексте
// сайта (XSS), поэтому в браузере не открывается никогда.
export const INLINE_SAFE_MIMES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"])

const baseMime = (mime: string) => mime.split(";")[0]!.trim().toLowerCase()

export function isInlineSafe(mime: string): boolean {
  return INLINE_SAFE_MIMES.has(baseMime(mime))
}

// Типы, которые браузер может исполнить или отрисовать как документ: отдаются нейтральным потоком.
const ACTIVE_CONTENT = /^image\/svg|[/+]xml$|html|javascript|ecmascript|^text\/|^multipart\//

export function isActiveContent(mime: string): boolean {
  return ACTIVE_CONTENT.test(baseMime(mime))
}

export function fileResponseHeaders(
  file: { mime: string; size: number; originalName: string },
  requested?: "inline" | "attachment",
): Record<string, string> {
  const safe = isInlineSafe(file.mime)
  const disposition = safe && requested !== "attachment" ? "inline" : "attachment"
  return {
    // Активное содержимое (SVG, HTML, XML, скрипты) не отдаётся со своим MIME: только нейтральный поток.
    "Content-Type": isActiveContent(file.mime) ? "application/octet-stream" : file.mime,
    "Content-Length": String(file.size),
    "Content-Disposition": buildContentDisposition(file.originalName, disposition),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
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
