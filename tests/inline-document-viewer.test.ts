import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  formatDocumentKindLabel,
  formatDocumentSize,
  resolveInlineViewerKind,
  withInlineQuery,
} from "../lib/documents/file-kind"
import {
  isSafeDocxHref,
  isSafeDocxImageSrc,
  sanitizeDocxHtmlPortable,
} from "../lib/documents/sanitize-docx-html"
import {
  formatSpreadsheetCell,
  isCompactCellDisplay,
  isNumericCellDisplay,
} from "../lib/documents/spreadsheet-format"

test("resolveInlineViewerKind определяет PDF, DOCX, таблицы, изображения и блокирует активный веб-контент", () => {
  assert.equal(resolveInlineViewerKind({ fileName: "счёт.pdf", detectedType: "pdf" }), "pdf")
  assert.equal(resolveInlineViewerKind({ fileName: "договор.docx", detectedType: "ooxml" }), "docx")
  assert.equal(resolveInlineViewerKind({ fileName: "реестр.xlsx", detectedType: "ooxml" }), "spreadsheet")
  assert.equal(resolveInlineViewerKind({ fileName: "смета.xls", detectedType: "ole" }), "spreadsheet")
  assert.equal(resolveInlineViewerKind({ fileName: "выгрузка.csv", mimeType: "text/csv" }), "spreadsheet")
  assert.equal(resolveInlineViewerKind({ fileName: "фото.jpg", detectedType: "jpeg" }), "image")
  assert.equal(resolveInlineViewerKind({ fileName: "скан.png", detectedType: "png" }), "image")
  assert.equal(resolveInlineViewerKind({ fileName: "снимок.webp", mimeType: "image/webp" }), "image")

  // Активные типы (SVG, HTML, XML) никогда не рендерятся inline
  assert.equal(resolveInlineViewerKind({ fileName: "vector.svg", mimeType: "image/svg+xml" }), "unsupported")
  assert.equal(resolveInlineViewerKind({ fileName: "page.html", mimeType: "text/html" }), "unsupported")
  assert.equal(resolveInlineViewerKind({ fileName: "data.xml", mimeType: "application/xml" }), "unsupported")

  // Старый формат .doc и архивы — карточка «Скачать»
  assert.equal(resolveInlineViewerKind({ fileName: "старый.doc", detectedType: "ole" }), "unsupported")
  assert.equal(resolveInlineViewerKind({ fileName: "archive.bin", mimeType: "application/octet-stream" }), "unsupported")

  assert.equal(formatDocumentKindLabel({ fileName: "реестр.xlsx", detectedType: "ooxml" }), "Таблица (XLSX)")
  assert.equal(formatDocumentKindLabel({ fileName: "акт.docx", detectedType: "ooxml" }), "Документ (DOCX)")
  assert.equal(formatDocumentKindLabel({ fileName: "презентация.pptx", detectedType: "ooxml" }), "Презентация (PPTX)")
  assert.equal(formatDocumentSize(512), "512 Б")
  assert.equal(formatDocumentSize(2048), "2 КБ")
  assert.equal(withInlineQuery("/api/files/1"), "/api/files/1?inline=1")
  assert.equal(withInlineQuery("/api/files/1?v=2"), "/api/files/1?v=2&inline=1")
})

test("formatSpreadsheetCell форматирует числа по-русски и определяет компактные ячейки", () => {
  assert.equal(formatSpreadsheetCell({ t: "n", v: 234.32, w: "234.32" }), "234,32")
  assert.equal(formatSpreadsheetCell({ t: "n", v: 12345.67, w: "12345.67" }), "12\u00A0345,67")
  assert.equal(formatSpreadsheetCell({ t: "n", v: 5401999727, w: "5401999727" }), "5401999727")
  assert.equal(formatSpreadsheetCell({ t: "n", v: 0.22, w: "22%" }), "22\u00A0%")
  assert.equal(formatSpreadsheetCell({ t: "s", v: "98.5" }), "98,5")
  assert.equal(formatSpreadsheetCell({ t: "b", v: true }), "Да")
  assert.equal(formatSpreadsheetCell({ t: "b", v: false }), "Нет")
  assert.equal(isNumericCellDisplay("12\u00A0345,67"), true)
  assert.equal(isCompactCellDisplay("Корпус 1"), true)
  assert.equal(isCompactCellDisplay("ООО «Сибирская инженерно-строительная компания»"), false)
})

test("sanitizeDocxHtmlPortable вырезает XSS, скрипты, события и внешние трекеры, сохраняя структуру документа", async () => {
  const dirty = [
    "<h1>Акт сверки</h1>",
    "<p>Сумма к оплате: <strong>12 500 ₽</strong></p>",
    "<table><thead><tr><th>№</th><th>Услуга</th></tr></thead><tbody><tr><td>1</td><td>Аренда</td></tr></tbody></table>",
    "<ul><li>Пункт 1</li><li>Пункт 2</li></ul>",
    '<script>alert("xss")</script>',
    '<img src="https://evil.example/tracker.png" onerror="alert(1)" />',
    '<img src="data:image/svg+xml;base64,PHN2Zz4=" />',
    '<img src="data:image/png;base64,iVBORw0KGgo=" alt="Подпись" />',
    '<a href="javascript:alert(1)">Опасная ссылка</a>',
    '<a href="https://uketro.ru/docs">Официальная ссылка</a>',
    '<iframe src="https://evil.example"></iframe>',
    '<svg onload="alert(2)"></svg>',
  ].join("")

  const clean = await sanitizeDocxHtmlPortable(dirty)

  assert.match(clean, /<h1>Акт сверки<\/h1>/)
  assert.match(clean, /<strong>12 500 ₽<\/strong>/)
  assert.match(clean, /<table>/)
  assert.match(clean, /<td>Аренда<\/td>/)
  assert.match(clean, /<li>Пункт 1<\/li>/)
  assert.match(clean, /data:image\/png;base64,iVBORw0KGgo=/)
  assert.match(clean, /href="https:\/\/uketro\.ru\/docs"/)
  assert.match(clean, /rel="noopener noreferrer"/)

  assert.doesNotMatch(clean, /<script/i)
  assert.doesNotMatch(clean, /onerror/i)
  assert.doesNotMatch(clean, /onload/i)
  assert.doesNotMatch(clean, /javascript:/i)
  assert.doesNotMatch(clean, /evil\.example/i)
  assert.doesNotMatch(clean, /<iframe/i)
  assert.doesNotMatch(clean, /<svg/i)
  assert.doesNotMatch(clean, /data:image\/svg/i)

  assert.equal(isSafeDocxImageSrc("data:image/png;base64,AAAA"), true)
  assert.equal(isSafeDocxImageSrc("data:image/svg+xml;base64,AAAA"), false)
  assert.equal(isSafeDocxImageSrc("https://cdn.example/a.png"), false)
  assert.equal(isSafeDocxHref("https://uketro.ru"), true)
  assert.equal(isSafeDocxHref("mailto:arenda@uketro.ru"), true)
  assert.equal(isSafeDocxHref("javascript:void(0)"), false)
})

test("InlineDocumentViewer не обращается к сторонним облачным сервисам (152-ФЗ) и не содержит Word/Excel", () => {
  const source = readFileSync(
    path.resolve(process.cwd(), "components/documents/inline-document-viewer.tsx"),
    "utf8",
  )
  assert.doesNotMatch(source, /docs\.google\.com|view\.officeapps\.live\.com|cdnjs\.cloudflare\.com|unpkg\.com|jsdelivr\.net/i)
  assert.doesNotMatch(source, /\b(Word|Excel)\b/)
  assert.match(source, /overflow-clip/)
  assert.match(source, /pdf\.worker\.min\.mjs/)
})
