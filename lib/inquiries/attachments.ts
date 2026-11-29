import { FILE_POLICIES } from "@/lib/files/policies"
import { detectMime, type DetectedMime } from "@/lib/files/signature"
import { INQUIRY_ATTACHMENT_LIMITS, formatAttachmentSize } from "./attachment-limits"

/**
 * Проверка вложений публичной формы до создания обращения. Тип определяется по содержимому
 * файла (detectMime), а не по имени и заголовку клиента: SVG, HTML и всё прочее отклоняется.
 */

export type InquiryUpload = { name: string; size: number; bytes: Buffer; mime: DetectedMime }

export type AttachmentFailure = {
  status: 400
  code: "VALIDATION_ERROR" | "ATTACHMENT_TOO_LARGE" | "ATTACHMENT_TYPE_NOT_ALLOWED"
  message: string
  details: Array<{ field: string; message: string }>
}

const ALLOWED = FILE_POLICIES.imagesAndDocuments.mimes
const field = "attachments"

function fail(code: AttachmentFailure["code"], message: string): { ok: false; failure: AttachmentFailure } {
  return { ok: false, failure: { status: 400, code, message, details: [{ field, message }] } }
}

export async function validateAttachments(
  files: File[],
): Promise<{ ok: true; uploads: InquiryUpload[] } | { ok: false; failure: AttachmentFailure }> {
  const { maxFiles, maxFileBytes, maxTotalBytes } = INQUIRY_ATTACHMENT_LIMITS
  if (files.length === 0) return { ok: true, uploads: [] }
  if (files.length > maxFiles) return fail("VALIDATION_ERROR", `Можно приложить не более ${maxFiles} файлов.`)

  let total = 0
  for (const file of files) {
    if (file.size > maxFileBytes) {
      return fail("ATTACHMENT_TOO_LARGE", `Файл «${file.name}» больше ${formatAttachmentSize(maxFileBytes)}.`)
    }
    total += file.size
  }
  if (total > maxTotalBytes) {
    return fail("ATTACHMENT_TOO_LARGE", `Общий размер файлов больше ${formatAttachmentSize(maxTotalBytes)}.`)
  }

  const uploads: InquiryUpload[] = []
  for (const file of files) {
    if (file.size === 0) return fail("VALIDATION_ERROR", `Файл «${file.name}» пустой.`)
    const bytes = Buffer.from(await file.arrayBuffer())
    const mime = detectMime(bytes)
    if (!mime || !ALLOWED.includes(mime)) {
      return fail(
        "ATTACHMENT_TYPE_NOT_ALLOWED",
        `Файл «${file.name}» не подходит. Допустимы изображения JPG, PNG, WebP, документы PDF, Word и Excel.`,
      )
    }
    uploads.push({ name: file.name, size: bytes.byteLength, bytes, mime })
  }
  return { ok: true, uploads }
}
