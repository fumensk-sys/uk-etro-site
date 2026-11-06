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

const ZIP_END = 0x06054b50
const ZIP_CENTRAL_ENTRY = 0x02014b50

// Имена записей ZIP по центральному каталогу: конец каталога (EOCD, 22 байта) ищем с конца файла
// в пределах комментария архива (до 65535 байт), затем читаем записи каталога по 46 байт и имя.
// Не ZIP, обрезанный архив или ZIP64 (OOXML до 30 МБ его не пишет) — null.
function zipEntryNames(buffer: Uint8Array): string[] | null {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength)
  const lowest = Math.max(0, buffer.length - 22 - 0xffff)
  for (let end = buffer.length - 22; end >= lowest; end -= 1) {
    if (view.getUint32(end, true) !== ZIP_END) continue
    const count = view.getUint16(end + 10, true)
    const size = view.getUint32(end + 12, true)
    const start = view.getUint32(end + 16, true)
    // Каталог лежит сразу перед своим концом: подпись EOCD в комментарии или в хвосте файла не подходит.
    if (start + size !== end) continue
    const names: string[] = []
    let cursor = start
    for (let index = 0; index < count; index += 1) {
      if (cursor + 46 > start + size || view.getUint32(cursor, true) !== ZIP_CENTRAL_ENTRY) return null
      const nameEnd = cursor + 46 + view.getUint16(cursor + 28, true)
      if (nameEnd > start + size) return null
      names.push(ascii(buffer, cursor + 46, nameEnd))
      cursor = nameEnd + view.getUint16(cursor + 30, true) + view.getUint16(cursor + 32, true)
    }
    return names
  }
  return null
}

// DOCX и XLSX — ZIP-архивы OOXML: [Content_Types].xml и части документа в word/ или в xl/.
// Смотрим имена записей каталога, а не текст всего файла: иначе «password/» в любом архиве
// засчитывался бы как «word/» (замечание чата 7 к #18).
function detectOoxml(buffer: Uint8Array): DetectedMime | null {
  const names = zipEntryNames(buffer)
  if (!names?.includes("[Content_Types].xml")) return null
  const word = names.some((name) => name.startsWith("word/"))
  const excel = names.some((name) => name.startsWith("xl/"))
  if (word === excel) return null
  return word ? MIME.docx : MIME.xlsx
}

export function detectMime(buffer: Uint8Array): DetectedMime | null {
  if (startsWith(buffer, [0xff, 0xd8, 0xff])) return MIME.jpeg
  if (startsWith(buffer, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return MIME.png
  if (ascii(buffer, 0, 4) === "RIFF" && ascii(buffer, 8, 12) === "WEBP") return MIME.webp
  if (ascii(buffer, 0, 5) === "%PDF-") return MIME.pdf
  if (startsWith(buffer, [0x50, 0x4b, 0x03, 0x04])) return detectOoxml(buffer)
  return null
}
