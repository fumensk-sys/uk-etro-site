import { attachmentExtension, formatAttachmentTypeLabel, resolveMailAttachmentMime } from "@/lib/mail/attachment-mime"

export type InlineViewerKind = "pdf" | "docx" | "spreadsheet" | "image" | "unsupported"

const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
const SPREADSHEET_MIMES = new Set([
  XLSX_MIME,
  "application/vnd.ms-excel",
  "text/csv",
  "application/csv",
])
const ACTIVE_WEB_MIMES = new Set([
  "image/svg+xml",
  "text/html",
  "application/xhtml+xml",
  "text/xml",
  "application/xml",
  "application/javascript",
  "text/javascript",
])
const ACTIVE_WEB_EXTENSIONS = new Set(["svg", "svgz", "html", "htm", "xml", "js", "mjs"])

const ZIP_LOCAL_HEADER = 0x04034b50
const ZIP_CENTRAL_ENTRY = 0x02014b50
const ZIP_END = 0x06054b50

function normalizeMimeToken(raw: string | null | undefined): string {
  if (!raw) return ""
  return raw.split(";")[0]!.trim().toLowerCase()
}

export function extractFileExtension(fileName: string | null | undefined): string {
  return attachmentExtension(fileName)
}

export function isActiveWebFile(input: {
  fileName?: string | null
  mimeType?: string | null
  detectedType?: string | null
  declaredType?: string | null
}): boolean {
  const mime =
    normalizeMimeToken(input.mimeType) ||
    normalizeMimeToken(
      resolveMailAttachmentMime({
        detectedType: input.detectedType,
        declaredType: input.declaredType,
        fileName: input.fileName,
      }),
    )
  const ext = extractFileExtension(input.fileName)
  return ACTIVE_WEB_MIMES.has(mime) || ACTIVE_WEB_EXTENSIONS.has(ext)
}

export function resolveInlineViewerKind(input: {
  fileName: string
  mimeType?: string | null
  detectedType?: string | null
  declaredType?: string | null
  hint?: string | null
}): InlineViewerKind {
  const explicitMime = normalizeMimeToken(input.mimeType)
  const mime =
    explicitMime && explicitMime !== "application/octet-stream"
      ? explicitMime
      : normalizeMimeToken(
          resolveMailAttachmentMime({
            detectedType: input.detectedType,
            declaredType: input.declaredType,
            fileName: input.fileName,
          }),
        )

  const ext = extractFileExtension(input.fileName)

  // Активные веб-типы (SVG, HTML, XML, JS) никогда не рендерятся inline.
  if (ACTIVE_WEB_MIMES.has(mime) || ACTIVE_WEB_EXTENSIONS.has(ext)) {
    return "unsupported"
  }

  if (mime === "application/pdf" || ext === "pdf") return "pdf"
  if (mime === DOCX_MIME || ext === "docx") return "docx"
  if (SPREADSHEET_MIMES.has(mime) || ext === "xlsx" || ext === "xls" || ext === "csv") return "spreadsheet"
  if (IMAGE_MIMES.has(mime) || ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "webp" || ext === "gif") {
    return "image"
  }
  if (input.hint === "image") return "image"
  return "unsupported"
}

export function detectFileKind(mimeType?: string | null, fileName?: string | null): InlineViewerKind {
  return resolveInlineViewerKind({
    mimeType,
    fileName: fileName ?? "",
  })
}

function startsWithBytes(bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + prefix.length) return false
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[offset + i] !== prefix[i]) return false
  }
  return true
}

function readLatin1(bytes: Uint8Array, start: number, end: number): string {
  const safeStart = Math.max(0, start)
  const safeEnd = Math.min(bytes.length, end)
  let out = ""
  for (let i = safeStart; i < safeEnd; i += 1) {
    out += String.fromCharCode(bytes[i]!)
  }
  return out
}

function hasActiveMarkupPrefix(bytes: Uint8Array): boolean {
  let offset = 0
  if (startsWithBytes(bytes, [0xef, 0xbb, 0xbf])) offset = 3
  while (offset < bytes.length && offset < 64) {
    const ch = bytes[offset]!
    if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
      offset += 1
    } else {
      break
    }
  }
  const head = readLatin1(bytes, offset, offset + 24).toLowerCase()
  return (
    head.startsWith("<svg") ||
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<script") ||
    head.startsWith("<?xml")
  )
}

function hasPdfSignature(bytes: Uint8Array): boolean {
  if (readLatin1(bytes, 0, 5) === "%PDF-") return true
  let offset = 0
  if (startsWithBytes(bytes, [0xef, 0xbb, 0xbf])) offset = 3
  while (offset < bytes.length && offset < 64) {
    const ch = bytes[offset]!
    if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
      offset += 1
    } else {
      break
    }
  }
  return readLatin1(bytes, offset, offset + 5) === "%PDF-"
}

function zipCentralDirectoryEntryNames(bytes: Uint8Array): string[] | null {
  if (bytes.length < 22) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const lowest = Math.max(0, bytes.length - 22 - 0xffff)
  for (let end = bytes.length - 22; end >= lowest; end -= 1) {
    if (view.getUint32(end, true) !== ZIP_END) continue
    const count = view.getUint16(end + 10, true)
    const size = view.getUint32(end + 12, true)
    const start = view.getUint32(end + 16, true)
    if (start + size !== end) continue
    const names: string[] = []
    let cursor = start
    for (let i = 0; i < count; i += 1) {
      if (cursor + 46 > start + size || view.getUint32(cursor, true) !== ZIP_CENTRAL_ENTRY) return null
      const nameLen = view.getUint16(cursor + 28, true)
      const extraLen = view.getUint16(cursor + 30, true)
      const commentLen = view.getUint16(cursor + 32, true)
      const nameEnd = cursor + 46 + nameLen
      if (nameEnd > start + size) return null
      names.push(readLatin1(bytes, cursor + 46, nameEnd))
      cursor = nameEnd + extraLen + commentLen
    }
    return names
  }
  return null
}

function zipLocalHeaderEntryNames(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const names: string[] = []
  let cursor = 0
  let entries = 0
  while (cursor + 30 <= bytes.length && entries < 512) {
    if (view.getUint32(cursor, true) !== ZIP_LOCAL_HEADER) break
    const flags = view.getUint16(cursor + 6, true)
    const compressedSize = view.getUint32(cursor + 18, true)
    const nameLen = view.getUint16(cursor + 26, true)
    const extraLen = view.getUint16(cursor + 28, true)
    const nameStart = cursor + 30
    const nameEnd = nameStart + nameLen
    if (nameEnd > bytes.length) break
    names.push(readLatin1(bytes, nameStart, nameEnd))
    entries += 1
    // Флаг 0x08 (data descriptor): размер сжатых данных может быть 0, поэтому дальнейший сдвиг по локальным заголовкам ненадёжен.
    if ((flags & 0x08) !== 0 && compressedSize === 0) break
    const nextCursor = nameEnd + extraLen + compressedSize
    if (nextCursor <= cursor || nextCursor > bytes.length) break
    cursor = nextCursor
  }
  return names
}

function detectOoxmlFromZip(bytes: Uint8Array): { kind: "docx" | "spreadsheet"; mimeType: string } | null {
  const central = zipCentralDirectoryEntryNames(bytes)
  const names = central ?? zipLocalHeaderEntryNames(bytes)
  if (names.length === 0) return null
  const normalized = names.map((name) => name.replace(/^\/+/, "").toLowerCase())
  // Если прочитан полноценный центральный каталог, требуем [Content_Types].xml, как в стандарте OOXML.
  if (central !== null && !normalized.includes("[content_types].xml")) return null
  const hasWord = normalized.some((name) => name.startsWith("word/"))
  const hasExcel = normalized.some((name) => name.startsWith("xl/"))
  if (hasWord === hasExcel) return null
  return hasWord
    ? { kind: "docx", mimeType: DOCX_MIME }
    : { kind: "spreadsheet", mimeType: XLSX_MIME }
}

/**
 * Определяет безопасный для встроенного просмотра формат файла по сигнатуре (magic bytes).
 * Работает одинаково в браузере и в Node.js без зависимости от `Buffer`.
 */
export function detectDocumentFormatFromBytes(
  bytes: Uint8Array,
): { kind: Exclude<InlineViewerKind, "unsupported">; mimeType: string } | null {
  if (bytes.length < 4) return null
  if (hasActiveMarkupPrefix(bytes)) return null
  if (hasPdfSignature(bytes)) return { kind: "pdf", mimeType: "application/pdf" }
  if (startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { kind: "image", mimeType: "image/png" }
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return { kind: "image", mimeType: "image/jpeg" }
  }
  if (bytes.length >= 12 && readLatin1(bytes, 0, 4) === "RIFF" && readLatin1(bytes, 8, 12) === "WEBP") {
    return { kind: "image", mimeType: "image/webp" }
  }
  if (bytes.length >= 6) {
    const gifHead = readLatin1(bytes, 0, 6)
    if (gifHead === "GIF87a" || gifHead === "GIF89a") {
      return { kind: "image", mimeType: "image/gif" }
    }
  }
  if (startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    return detectOoxmlFromZip(bytes)
  }
  return null
}

export function detectMimeFromBytes(bytes: Uint8Array): string | null {
  return detectDocumentFormatFromBytes(bytes)?.mimeType ?? null
}

export function parseContentDispositionFileName(header: string | null | undefined): string | null {
  if (!header) return null
  const rfc5987 = /filename\*\s*=\s*(?:utf-8''|UTF-8'')([^;\r\n]+)/i.exec(header)
  if (rfc5987?.[1]) {
    try {
      const decoded = decodeURIComponent(rfc5987[1].trim().replace(/^["']|["']$/g, ""))
      if (decoded) return decoded
    } catch {
      // Игнорируем некорректную percent-кодировку и пробуем обычный filename="..."
    }
  }
  const plain = /filename\s*=\s*"((?:\\.|[^"\\])*)"|filename\s*=\s*([^;\r\n]+)/i.exec(header)
  const raw = plain?.[1]?.replace(/\\(.)/g, "$1") ?? plain?.[2]?.trim()
  return raw ? raw : null
}

export function resolveInlineViewerKindFromResponse(input: {
  fileName?: string | null
  contentType?: string | null
  bytes?: Uint8Array | null
}): { kind: InlineViewerKind; mimeType: string | null } {
  const responseMime = normalizeMimeToken(input.contentType)
  const ext = extractFileExtension(input.fileName)
  if (ACTIVE_WEB_MIMES.has(responseMime) || ACTIVE_WEB_EXTENSIONS.has(ext)) {
    return { kind: "unsupported", mimeType: null }
  }

  if (input.bytes && input.bytes.byteLength > 0) {
    const byBytes = detectDocumentFormatFromBytes(input.bytes)
    if (byBytes) {
      return byBytes
    }
  }

  const byHeader = resolveInlineViewerKind({
    fileName: input.fileName ?? "",
    mimeType: responseMime || null,
  })
  return {
    kind: byHeader,
    mimeType: responseMime && responseMime !== "application/octet-stream" ? responseMime : null,
  }
}

export function formatDocumentKindLabel(input: {
  fileName: string
  mimeType?: string | null
  detectedType?: string | null
  declaredType?: string | null
}): string {
  return formatAttachmentTypeLabel(input)
}

/** Короткая подпись типа файла для бейджа в списке документов (PDF / Таблица / Документ / Изображение). */
export function formatCompactDocumentBadge(input: {
  fileName?: string | null
  mimeType?: string | null
}): string {
  const mime = normalizeMimeToken(input.mimeType)
  const ext = extractFileExtension(input.fileName)
  if (mime === "application/pdf" || ext === "pdf") return "PDF"
  if (mime === XLSX_MIME || ext === "xlsx") return "Таблица XLSX"
  if (mime === "application/vnd.ms-excel" || ext === "xls") return "Таблица XLS"
  if (mime === "text/csv" || mime === "application/csv" || ext === "csv") return "Таблица CSV"
  if (mime === DOCX_MIME || ext === "docx") return "Документ DOCX"
  if (mime === "application/msword" || ext === "doc") return "Документ DOC"
  if (
    mime === "application/vnd.openxmlformats-officedocument.presentationml.presentation" ||
    mime === "application/vnd.ms-powerpoint" ||
    ext === "pptx" ||
    ext === "ppt"
  ) {
    return "Презентация"
  }
  if (IMAGE_MIMES.has(mime) || ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "webp" || ext === "gif") {
    return "Изображение"
  }
  return "Документ"
}

export function formatDocumentSize(bytes?: number | null): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} КБ`
  return `${(bytes / 1024 / 1024).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} МБ`
}

export function withInlineQuery(url: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}inline=1`
}
