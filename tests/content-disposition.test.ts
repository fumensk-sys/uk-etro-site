import assert from "node:assert/strict"
import test from "node:test"
import {
  buildContentDisposition,
  encodeRFC5987,
  sanitizeFilename,
  toAsciiFallback,
} from "../lib/file-utils"

test("encodeRFC5987 encodes spaces strictly as %20, not +", () => {
  const result = encodeRFC5987("hello world 2026")
  assert.equal(result.includes("%20"), true)
  assert.equal(result.includes("+"), false)
  assert.equal(result, "hello%20world%202026")
})

test("encodeRFC5987 encodes RFC 5987 special characters: single quotes, asterisks, parens", () => {
  const result = encodeRFC5987("doc's (final)*.pdf")
  assert.equal(result.includes("%27"), true)
  assert.equal(result.includes("%28"), true)
  assert.equal(result.includes("%29"), true)
  assert.equal(result.includes("%2A"), true)
  assert.doesNotMatch(result, /['()*]/)
})

test("sanitizeFilename strips POSIX and Windows path components", () => {
  assert.equal(sanitizeFilename("../../../etc/passwd"), "passwd")
  assert.equal(sanitizeFilename("..\\..\\Windows\\System32\\cmd.exe"), "cmd.exe")
  assert.equal(sanitizeFilename("/var/uploads/договор 2026.pdf"), "договор 2026.pdf")
  assert.equal(sanitizeFilename("C:\\Users\\User\\Документы\\акт.pdf"), "акт.pdf")
})

test("sanitizeFilename strips CR, LF and control characters", () => {
  assert.equal(sanitizeFilename("doc\r\nSet-Cookie: evil\r\n.pdf"), "docSet-Cookie: evil.pdf")
  assert.equal(sanitizeFilename("hello\x00\x08\x1fworld.pdf"), "helloworld.pdf")
})

test("toAsciiFallback ensures valid ASCII without raw Unicode and preserves extension", () => {
  const fallback = toAsciiFallback("договор 2026.pdf")
  assert.equal(/^[a-zA-Z0-9 _.-]+$/.test(fallback), true)
  assert.equal(/[^\x20-\x7e]/.test(fallback), false)
  assert.equal(fallback.endsWith(".pdf"), true)
  assert.equal(fallback, "dogovor 2026.pdf")
})

test("toAsciiFallback falls back deterministically when name contains no Latin or Cyrillic characters", () => {
  const fallback = toAsciiFallback("中文文档.pdf")
  assert.equal(fallback, "document.pdf")
  assert.equal(/[^\x20-\x7e]/.test(fallback), false)
})

test("toAsciiFallback escapes double quotes for quoted-string", () => {
  const fallback = toAsciiFallback('contract "draft" v1.pdf')
  assert.equal(fallback.includes('\\"'), true)
  assert.equal(fallback, 'contract \\"draft\\" v1.pdf')
})

test("buildContentDisposition formats договор 2026.pdf correctly with both filename and filename*", () => {
  const header = buildContentDisposition("договор 2026.pdf")

  // Must have attachment disposition
  assert.equal(header.startsWith("attachment;"), true)

  // Must have both parameters
  assert.match(header, /filename="[^"]+"/)
  assert.match(header, /filename\*=UTF-8''/)

  // RFC 5987 parameter must contain %20 for space (never +) and percent-encoded Cyrillic
  assert.equal(header.includes("%20"), true)
  assert.equal(header.includes("+"), false)
  assert.equal(
    header.includes("filename*=UTF-8''%D0%B4%D0%BE%D0%B3%D0%BE%D0%B2%D0%BE%D1%80%202026.pdf"),
    true,
  )

  // ASCII fallback must NOT contain raw Unicode
  const match = header.match(/filename="([^"]+)"/)
  assert.ok(match)
  const asciiParam = match[1]
  assert.equal(/[^\x20-\x7e]/.test(asciiParam), false)
  assert.equal(asciiParam.endsWith(".pdf"), true)
})

test("buildContentDisposition handles quotes, semicolons, and CRLF safely preventing injection", () => {
  const injectionAttempt = 'evil"; dummy="val\r\nSet-Cookie: session=pwned\r\n; real.pdf'
  const header = buildContentDisposition(injectionAttempt)

  // No unencoded CRLF in header
  assert.equal(header.includes("\r"), false)
  assert.equal(header.includes("\n"), false)

  // filename* must percent-encode quotes and semicolons
  assert.match(header, /filename\*=UTF-8''/)
  const starPart = header.split("filename*=")[1]
  assert.equal(starPart.includes(';"'), false)
  assert.equal(starPart.includes("; "), false)
  assert.equal(starPart.includes("%22"), true)
  assert.equal(starPart.includes("%3B"), true)

  // filename quoted-string must be escaped
  assert.equal(header.includes('\\"'), true)
})

test("buildContentDisposition handles path-like input by stripping directory prefixes", () => {
  const header = buildContentDisposition("/secret/system/path/договор 2026.pdf")
  assert.equal(header.includes("/secret"), false)
  assert.equal(
    header.includes("filename*=UTF-8''%D0%B4%D0%BE%D0%B3%D0%BE%D0%B2%D0%BE%D1%80%202026.pdf"),
    true,
  )
})

test("buildContentDisposition supports inline type and custom fallback name", () => {
  const header = buildContentDisposition("фото 1.jpg", { type: "inline", fallback: "photo" })
  assert.equal(header.startsWith("inline;"), true)
  assert.equal(header.includes("photo.jpg") || header.includes("foto 1.jpg"), true)
  assert.match(header, /filename\*=UTF-8''%D1%84%D0%BE%D1%82%D0%BE%201\.jpg/)
})

test("buildContentDisposition handles empty and edge inputs gracefully", () => {
  const emptyHeader = buildContentDisposition("")
  assert.match(emptyHeader, /filename="document"/)

  const dotHeader = buildContentDisposition(".pdf")
  assert.match(dotHeader, /filename="document\.pdf"/)

  const whitespaceHeader = buildContentDisposition("   ")
  assert.match(whitespaceHeader, /filename="document"/)
})