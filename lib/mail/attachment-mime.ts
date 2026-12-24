/**
 * Единое преобразование `detectedType` почтового вложения в валидный MIME-тип.
 *
 * При приёме почты коннектором (`lib/mail/ingest/attachment-policy.ts`) в БД
 * записывается короткий код сигнатуры (`"pdf"`, `"jpeg"`, `"png"`, `"ooxml"`, `"ole"`),
 * а не полный MIME-тип. Прямая передача этого кода в заголовок `Content-Type` вместе с
 * `X-Content-Type-Options: nosniff` ломает открытие и предпросмотр вложений в браузере.
 */

export const MAIL_ATTACHMENT_MIME = {
  pdf: "application/pdf",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  doc: "application/msword",
  xls: "application/vnd.ms-excel",
  ppt: "application/vnd.ms-powerpoint",
  csv: "text/csv",
  octetStream: "application/octet-stream",
} as const

const OOXML_BY_EXTENSION: Record<string, string> = {
  docx: MAIL_ATTACHMENT_MIME.docx,
  xlsx: MAIL_ATTACHMENT_MIME.xlsx,
  pptx: MAIL_ATTACHMENT_MIME.pptx,
}

const OLE_BY_EXTENSION: Record<string, string> = {
  doc: MAIL_ATTACHMENT_MIME.doc,
  xls: MAIL_ATTACHMENT_MIME.xls,
  ppt: MAIL_ATTACHMENT_MIME.ppt,
}

const SAFE_EXTENSION_MIME: Record<string, string> = {
  pdf: MAIL_ATTACHMENT_MIME.pdf,
  jpg: MAIL_ATTACHMENT_MIME.jpeg,
  jpeg: MAIL_ATTACHMENT_MIME.jpeg,
  png: MAIL_ATTACHMENT_MIME.png,
  webp: MAIL_ATTACHMENT_MIME.webp,
  gif: MAIL_ATTACHMENT_MIME.gif,
  docx: MAIL_ATTACHMENT_MIME.docx,
  xlsx: MAIL_ATTACHMENT_MIME.xlsx,
  pptx: MAIL_ATTACHMENT_MIME.pptx,
  doc: MAIL_ATTACHMENT_MIME.doc,
  xls: MAIL_ATTACHMENT_MIME.xls,
  ppt: MAIL_ATTACHMENT_MIME.ppt,
  csv: MAIL_ATTACHMENT_MIME.csv,
}

const SAFE_OOXML_DECLARED_MIMES = new Set<string>([
  MAIL_ATTACHMENT_MIME.docx,
  MAIL_ATTACHMENT_MIME.xlsx,
  MAIL_ATTACHMENT_MIME.pptx,
])

const SAFE_OLE_DECLARED_MIMES = new Set<string>([
  MAIL_ATTACHMENT_MIME.doc,
  MAIL_ATTACHMENT_MIME.xls,
  MAIL_ATTACHMENT_MIME.ppt,
])

const VALID_EXTENSION_RE = /^[a-z0-9]{1,8}$/i
const DIGITS_ONLY_RE = /^\d+$/

const KNOWN_GENERIC_EXTENSIONS = new Set([
  "zip",
  "rar",
  "7z",
  "rtf",
  "odt",
  "ods",
  "txt",
  "xml",
  "sig",
  "p7s",
  "tif",
  "tiff",
  "bmp",
  "heic",
  "eml",
  "msg",
  "svg",
  "html",
  "htm",
  "bin",
])

function cleanBaseToken(raw: string | null | undefined): string {
  if (!raw) return ""
  return raw.split(";")[0]!.trim().toLowerCase()
}

export function attachmentExtension(fileName: string | null | undefined): string {
  if (!fileName) return ""
  const clean = fileName.trim()
  const base = clean.split(/[\\/]/).pop() ?? ""
  const dot = base.lastIndexOf(".")
  if (dot <= 0 || dot === base.length - 1) return ""
  const candidate = base.slice(dot + 1)
  if (!VALID_EXTENSION_RE.test(candidate)) return ""
  // 4-значный год в названии документа («от 09.07.2018») и чисто числовые хвосты — не расширение файла.
  if (DIGITS_ONLY_RE.test(candidate)) return ""
  return candidate.toLowerCase()
}

/**
 * Возвращает валидный MIME-тип почтового вложения.
 * Активное содержимое (`image/svg+xml`, `text/html`, `application/javascript` и т. д.)
 * никогда не «улучшается» до безопасного — его по-прежнему режет `fileResponseHeaders`.
 */
export function resolveMailAttachmentMime(input: {
  detectedType?: string | null
  declaredType?: string | null
  fileName?: string | null
}): string {
  const detected = cleanBaseToken(input.detectedType)
  const declared = cleanBaseToken(input.declaredType)
  const ext = attachmentExtension(input.fileName)

  if (detected) {
    if (detected === "pdf") return MAIL_ATTACHMENT_MIME.pdf
    if (detected === "jpeg" || detected === "jpg") return MAIL_ATTACHMENT_MIME.jpeg
    if (detected === "png") return MAIL_ATTACHMENT_MIME.png
    if (detected === "webp") return MAIL_ATTACHMENT_MIME.webp
    if (detected === "gif") return MAIL_ATTACHMENT_MIME.gif
    if (detected === "ooxml") {
      if (ext && OOXML_BY_EXTENSION[ext]) return OOXML_BY_EXTENSION[ext]
      if (declared && SAFE_OOXML_DECLARED_MIMES.has(declared)) return declared
      return MAIL_ATTACHMENT_MIME.octetStream
    }
    if (detected === "ole") {
      if (ext && OLE_BY_EXTENSION[ext]) return OLE_BY_EXTENSION[ext]
      if (declared && SAFE_OLE_DECLARED_MIMES.has(declared)) return declared
      return MAIL_ATTACHMENT_MIME.octetStream
    }
    if (detected.includes("/")) {
      return detected
    }
  }

  if (ext && SAFE_EXTENSION_MIME[ext]) {
    return SAFE_EXTENSION_MIME[ext]
  }

  if (declared && declared.includes("/")) {
    return declared
  }

  return MAIL_ATTACHMENT_MIME.octetStream
}

/** Короткая человекочитаемая подпись формата файла для карточки письма и диалогов. */
export function formatAttachmentTypeLabel(input: {
  mimeType?: string | null
  detectedType?: string | null
  declaredType?: string | null
  fileName?: string | null
}): string {
  const mime = cleanBaseToken(input.mimeType) || resolveMailAttachmentMime(input)
  const ext = attachmentExtension(input.fileName)

  if (mime === MAIL_ATTACHMENT_MIME.pdf || ext === "pdf") return "Документ PDF"
  if (mime === MAIL_ATTACHMENT_MIME.docx || ext === "docx") return "Документ (DOCX)"
  if (mime === MAIL_ATTACHMENT_MIME.doc || ext === "doc") return "Документ (DOC)"
  if (mime === MAIL_ATTACHMENT_MIME.xlsx || ext === "xlsx") return "Таблица (XLSX)"
  if (mime === MAIL_ATTACHMENT_MIME.xls || ext === "xls") return "Таблица (XLS)"
  if (mime === MAIL_ATTACHMENT_MIME.csv || ext === "csv") return "Таблица CSV"
  if (mime === MAIL_ATTACHMENT_MIME.pptx || ext === "pptx") return "Презентация (PPTX)"
  if (mime === MAIL_ATTACHMENT_MIME.ppt || ext === "ppt") return "Презентация (PPT)"
  if (mime === MAIL_ATTACHMENT_MIME.jpeg || ext === "jpg" || ext === "jpeg") return "Изображение JPEG"
  if (mime === MAIL_ATTACHMENT_MIME.png || ext === "png") return "Изображение PNG"
  if (mime === MAIL_ATTACHMENT_MIME.webp || ext === "webp") return "Изображение WebP"
  if (mime === MAIL_ATTACHMENT_MIME.gif || ext === "gif") return "Изображение GIF"
  if (ext && KNOWN_GENERIC_EXTENSIONS.has(ext)) return `Файл ${ext.toUpperCase()}`
  return "Документ"
}
