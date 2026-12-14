import { attachmentExtension, formatAttachmentTypeLabel, resolveMailAttachmentMime } from "@/lib/mail/attachment-mime"

export type InlineViewerKind = "pdf" | "docx" | "spreadsheet" | "image" | "unsupported"

const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])
const SPREADSHEET_MIMES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/csv",
  "application/csv",
])
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

export function resolveInlineViewerKind(input: {
  fileName: string
  mimeType?: string | null
  detectedType?: string | null
  declaredType?: string | null
  hint?: string | null
}): InlineViewerKind {
  const mime = (
    input.mimeType?.trim() ||
    resolveMailAttachmentMime({
      detectedType: input.detectedType,
      declaredType: input.declaredType,
      fileName: input.fileName,
    })
  )
    .split(";")[0]!
    .trim()
    .toLowerCase()

  const ext = attachmentExtension(input.fileName)

  // Активные веб-типы (SVG, HTML, XML, JS) никогда не рендерятся inline.
  if (
    mime === "image/svg+xml" ||
    mime === "text/html" ||
    mime === "application/xhtml+xml" ||
    mime === "text/xml" ||
    mime === "application/xml" ||
    ext === "svg" ||
    ext === "svgz" ||
    ext === "html" ||
    ext === "htm" ||
    ext === "xml"
  ) {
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

export function formatDocumentKindLabel(input: {
  fileName: string
  mimeType?: string | null
  detectedType?: string | null
  declaredType?: string | null
}): string {
  return formatAttachmentTypeLabel(input)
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
