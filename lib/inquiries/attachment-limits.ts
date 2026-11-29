/** Лимиты вложений публичной формы обращения (ТЗ 3.1.2); общие для формы и сервера. */
const MB = 1024 * 1024

export const INQUIRY_ATTACHMENT_LIMITS = {
  maxFiles: 5,
  maxFileBytes: 10 * MB,
  maxTotalBytes: 25 * MB,
} as const

/** Подсказка в форме: только типы, которые принимает сервер (проверка по содержимому). */
export const INQUIRY_ATTACHMENT_HINT = "до 5 файлов, до 10 МБ: изображения, документы PDF, Word и Excel"

/** Расширения для атрибута accept и быстрой проверки в браузере; сервер проверяет сигнатуру файла. */
export const INQUIRY_ATTACHMENT_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp", ".pdf", ".docx", ".xlsx"] as const

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} Б`
  if (bytes < MB) return `${Math.round(bytes / 1024)} КБ`
  return `${(bytes / MB).toFixed(1).replace(".", ",")} МБ`
}
