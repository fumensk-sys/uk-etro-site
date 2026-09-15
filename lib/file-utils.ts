const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh",
  з: "z", и: "i", й: "y", к: "k", л: "l", м: "m", н: "n", о: "o",
  п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts",
  ч: "ch", ш: "sh", щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya",
  А: "A", Б: "B", В: "V", Г: "G", Д: "D", Е: "E", Ё: "Yo", Ж: "Zh",
  З: "Z", И: "I", Й: "Y", К: "K", Л: "L", М: "M", Н: "N", О: "O",
  П: "P", Р: "R", С: "S", Т: "T", У: "U", Ф: "F", Х: "Kh", Ц: "Ts",
  Ч: "Ch", Ш: "Sh", Щ: "Shch", Ъ: "", Ы: "Y", Ь: "", Э: "E", Ю: "Yu", Я: "Ya",
}

/**
 * Strips directory paths (/ and \), control characters (0x00-0x1F, 0x7F),
 * and carriage returns/newlines to prevent path traversal and header injection.
 */
export function sanitizeFilename(raw: string): string {
  if (!raw) return ""
  // Strip path components (POSIX and Windows)
  const segments = raw.split(/[/\\]+/).filter(Boolean)
  const base = segments.length > 0 ? segments[segments.length - 1] : ""
  // Strip ASCII control characters including CR, LF, NULL, TAB, DEL
  const withoutControls = base.replace(/[\x00-\x1f\x7f]/g, "")
  return withoutControls.trim()
}

/**
 * Encodes a string according to RFC 5987 / RFC 8187 for use in header parameters (filename*=UTF-8''...).
 * Spaces are strictly encoded as %20 (not +).
 * Characters ' ( ) * are also percent-encoded as required by RFC 5987 attr-char rules.
 */
export function encodeRFC5987(str: string): string {
  return encodeURIComponent(str).replace(/['()*]/g, (char) => {
    return `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  })
}

/**
 * Converts a filename to a safe ASCII-only fallback string for the `filename="..."` parameter.
 * - Transliterates Cyrillic characters to Latin
 * - Removes non-ASCII characters (> 0x7E or < 0x20)
 * - Escapes double quotes and backslashes for HTTP quoted-string
 * - Preserves file extension; falls back deterministically to fallbackBase if name is empty
 */
export function toAsciiFallback(fileName: string, fallbackBase = "document"): string {
  const sanitized = sanitizeFilename(fileName)
  const lastDot = sanitized.lastIndexOf(".")
  let namePart = sanitized
  let extPart = ""

  if (lastDot > 0 && lastDot < sanitized.length - 1) {
    namePart = sanitized.slice(0, lastDot)
    extPart = sanitized.slice(lastDot)
  } else if (lastDot === 0 && sanitized.length > 1) {
    namePart = fallbackBase
    extPart = sanitized
  }

  // Transliterate Cyrillic to Latin
  const transliterated = namePart.replace(/[а-яёА-ЯЁ]/g, (ch) => CYRILLIC_TO_LATIN[ch] || ch)

  // Keep only printable ASCII, replace any remaining non-ASCII with ''
  let asciiBase = transliterated.replace(/[^\x20-\x7e]/g, "").trim()

  // If asciiBase is empty or contains no alphanumeric characters, use fallbackBase
  if (!asciiBase || !/[a-zA-Z0-9]/.test(asciiBase)) {
    asciiBase = fallbackBase
  }

  // Sanitize extension to ensure it is valid ASCII
  const safeExt = extPart.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 16)

  const combined = safeExt ? `${asciiBase}${safeExt}` : asciiBase

  // Escape backslash and double quote for HTTP quoted-string
  return combined.replace(/\\/g, "\\\\").replace(/"/g, '\\"')
}

export interface ContentDispositionOptions {
  type?: "attachment" | "inline"
  fallback?: string
}

/**
 * Generates an RFC 6266 and RFC 5987 compliant Content-Disposition header value:
 * attachment; filename="<ascii_fallback>"; filename*=UTF-8''<encoded_utf8>
 *
 * Guaranteed properties:
 * - Rejects path traversal components (strips directories)
 * - Strips control characters and CRLF (prevents HTTP response splitting / header injection)
 * - Spaces encoded as %20 in filename*=, never as '+'
 * - filename="..." contains ONLY valid printable ASCII characters, never raw Unicode
 * - Quoted-string properly escapes '"' and '\'
 * - Preserves reasonable file extension
 */
export function buildContentDisposition(
  rawFileName: string,
  optionsOrType: "attachment" | "inline" | ContentDispositionOptions = "attachment",
  fallbackBase = "document"
): string {
  const options: ContentDispositionOptions =
    typeof optionsOrType === "string"
      ? { type: optionsOrType, fallback: fallbackBase }
      : { type: "attachment", fallback: fallbackBase, ...optionsOrType }

  const dispositionType = options.type || "attachment"
  const defaultBase = options.fallback || "document"

  const sanitized = sanitizeFilename(rawFileName)
  const lastDot = sanitized.lastIndexOf(".")
  let namePart = sanitized
  let extPart = ""

  if (lastDot > 0 && lastDot < sanitized.length - 1) {
    namePart = sanitized.slice(0, lastDot)
    extPart = sanitized.slice(lastDot)
  } else if (lastDot === 0 && sanitized.length > 1) {
    namePart = defaultBase
    extPart = sanitized
  }

  const safeExt = extPart.replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 16)
  const effectiveUtf8Name = (namePart.trim() ? namePart.trim() : defaultBase) + safeExt

  const asciiFallback = toAsciiFallback(rawFileName, defaultBase)
  const encodedUtf8 = encodeRFC5987(effectiveUtf8Name)

  return `${dispositionType}; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8}`
}

export const formatContentDisposition = buildContentDisposition