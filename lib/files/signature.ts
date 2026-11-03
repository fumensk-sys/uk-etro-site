// Тип файла по сигнатуре (первые байты и структура), а не по заголовку клиента и не по имени.
// Поддерживаются: JPEG, PNG, WebP, PDF, DOCX, XLSX. Остальное — null.

export const MIME = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
} as const

export type DetectedMime = (typeof MIME)[keyof typeof MIME]

export const EXTENSION: Record<DetectedMime, string> = {
  [MIME.jpeg]: ".jpg",
  [MIME.png]: ".png",
  [MIME.webp]: ".webp",
  [MIME.pdf]: ".pdf",
  [MIME.docx]: ".docx",
  [MIME.xlsx]: ".xlsx",
}

function startsWith(buffer: Uint8Array, bytes: number[], offset = 0): boolean {
  if (buffer.length < offset + bytes.length) return false
  return bytes.every((byte, index) => buffer[offset + index] === byte)
}

function ascii(buffer: Uint8Array, start: number, end: number): string {
  return Buffer.from(buffer.subarray(start, end)).toString("latin1")
}

// DOCX и XLSX — ZIP-архивы OOXML. Имена файлов архива лежат открытым текстом в заголовках
// записей: ищем [Content_Types].xml и корневую часть документа.
function detectOoxml(buffer: Uint8Array): DetectedMime | null {
  const text = Buffer.from(buffer).toString("latin1")
  if (!text.includes("[Content_Types].xml")) return null
  if (text.includes("word/document.xml") || text.includes("word/")) return MIME.docx
  if (text.includes("xl/workbook.xml") || text.includes("xl/")) return MIME.xlsx
  return null
}

export function detectMime(buffer: Uint8Array): DetectedMime | null {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return MIME.jpeg
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return MIME.png
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WEBP") return MIME.webp
  if (ascii(buffer, 0, 5) === "%PDF-") return MIME.pdf
  if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04])) return detectOoxml(buffer)
  return null
}
