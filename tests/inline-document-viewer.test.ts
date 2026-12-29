import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"
import {
  detectDocumentFormatFromBytes,
  detectFileKind,
  detectMimeFromBytes,
  extractFileExtension,
  formatCompactDocumentBadge,
  formatDocumentKindLabel,
  formatDocumentSize,
  parseContentDispositionFileName,
  resolveInlineViewerKind,
  resolveInlineViewerKindFromResponse,
  withInlineQuery,
} from "../lib/documents/file-kind"
import { createFileHandlers } from "../lib/files/files-route"
import { resolveServedMime, serveStoredFile } from "../lib/files/serve"
import type { StoredFileRecord } from "../lib/files/store"
import { createLeaseRoutes } from "../lib/leases/routes"
import {
  isSafeDocxHref,
  isSafeDocxImageSrc,
  sanitizeDocxHtmlPortable,
} from "../lib/documents/sanitize-docx-html"
import {
  exceedsInlineOfficeLimit,
  formatSpreadsheetCell,
  isCompactCellDisplay,
  isNumericCellDisplay,
  MAX_INLINE_OFFICE_BYTES,
  MAX_SPREADSHEET_ROWS,
  parseSpreadsheetPreview,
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
  assert.match(source, /MAX_INLINE_OFFICE_BYTES/)
})

test("SEC-06: порог MAX_INLINE_OFFICE_BYTES = 8 МБ и защита parseSpreadsheetPreview от зависания на больших/разреженных таблицах", async () => {
  assert.equal(MAX_INLINE_OFFICE_BYTES, 8 * 1024 * 1024)
  assert.equal(exceedsInlineOfficeLimit(null), false)
  assert.equal(exceedsInlineOfficeLimit(MAX_INLINE_OFFICE_BYTES), false)
  assert.equal(exceedsInlineOfficeLimit(MAX_INLINE_OFFICE_BYTES + 1), true)

  const XLSX = await import("xlsx")
  let capturedReadOpts: Record<string, unknown> | undefined
  let encodedCellLookups = 0

  // 1. Таблица на 1 048 576 строк (A1:AX1048576) с заполненными первыми 600 строками:
  // XLSX.read вызывается с sheetRows = MAX_SPREADSHEET_ROWS + 1, а цикл обрывается ровно на 500 непустых строках.
  const bigSheet: Record<string, unknown> = {
    "!ref": "A1:C1048576",
    "!fullref": "A1:C1048576",
  }
  for (let r = 0; r < 600; r += 1) {
    bigSheet[XLSX.utils.encode_cell({ r, c: 0 })] = { t: "s", v: `Строка ${r + 1}` }
    bigSheet[XLSX.utils.encode_cell({ r, c: 1 })] = { t: "n", v: r + 1 }
  }

  const fakeXlsx = {
    read: (_data: unknown, opts?: Record<string, unknown>) => {
      capturedReadOpts = opts
      return { SheetNames: ["Лист1"], Sheets: { Лист1: bigSheet } }
    },
    utils: {
      decode_range: XLSX.utils.decode_range,
      encode_cell: (cell: { r: number; c: number }) => {
        encodedCellLookups += 1
        return XLSX.utils.encode_cell(cell)
      },
      sheet_to_json: XLSX.utils.sheet_to_json,
    },
  }

  const parsedBig = parseSpreadsheetPreview(fakeXlsx, { kind: "binary", bytes: new Uint8Array([1, 2, 3]) })
  assert.equal(capturedReadOpts?.sheetRows, MAX_SPREADSHEET_ROWS + 1)
  assert.equal(parsedBig.length, 1)
  assert.equal(parsedBig[0].rows.length, MAX_SPREADSHEET_ROWS)
  assert.equal(parsedBig[0].truncatedRows, true)
  assert.ok(
    encodedCellLookups <= MAX_SPREADSHEET_ROWS * 3,
    `ранний break должен остановить обход на 500 строках (обращений к ячейкам: ${encodedCellLookups})`,
  )

  // 2. Разреженный лист A1:AX1048576 с 3 заполненными строками вверху тоже ограничен и не перебирает миллион строк
  encodedCellLookups = 0
  const sparseSheet: Record<string, unknown> = {
    "!ref": "A1:B1048576",
    A1: { t: "s", v: "Показатель" },
    B1: { t: "s", v: "Значение" },
    A2: { t: "s", v: "Тариф" },
    B2: { t: "n", v: 6.48 },
  }
  const parsedSparse = parseSpreadsheetPreview(
    {
      ...fakeXlsx,
      read: () => ({ SheetNames: ["Разреженный"], Sheets: { Разреженный: sparseSheet } }),
    },
    { kind: "binary", bytes: new Uint8Array([1]) },
  )
  assert.equal(parsedSparse[0].rows.length, 2)
  assert.ok(encodedCellLookups <= (MAX_SPREADSHEET_ROWS * 5 + 1) * 2)

  // 3. Ровно 500 строк не помечаются как обрезанные
  const exact500: Record<string, unknown> = { "!ref": `A1:A${MAX_SPREADSHEET_ROWS}` }
  for (let r = 0; r < MAX_SPREADSHEET_ROWS; r += 1) {
    exact500[XLSX.utils.encode_cell({ r, c: 0 })] = { t: "s", v: `R${r + 1}` }
  }
  const parsedExact = parseSpreadsheetPreview(
    {
      ...fakeXlsx,
      read: () => ({ SheetNames: ["Ровно500"], Sheets: { Ровно500: exact500 } }),
    },
    { kind: "binary", bytes: new Uint8Array([1]) },
  )
  assert.equal(parsedExact[0].rows.length, MAX_SPREADSHEET_ROWS)
  assert.equal(parsedExact[0].truncatedRows, false)
})

function buildZip(entries: Record<string, string>): Uint8Array {
  const parts: Buffer[] = []
  const directory: Buffer[] = []
  let offset = 0
  for (const [name, content] of Object.entries(entries)) {
    const fileName = Buffer.from(name, "latin1")
    const data = Buffer.from(content, "latin1")
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt32LE(data.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(fileName.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50, 0)
    entry.writeUInt32LE(data.length, 20)
    entry.writeUInt32LE(data.length, 24)
    entry.writeUInt16LE(fileName.length, 28)
    entry.writeUInt32LE(offset, 42)
    parts.push(local, fileName, data)
    directory.push(entry, fileName)
    offset += local.length + fileName.length + data.length
  }
  const size = directory.reduce((total, part) => total + part.length, 0)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(directory.length / 2, 8)
  end.writeUInt16LE(directory.length / 2, 10)
  end.writeUInt32LE(size, 12)
  end.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...parts, ...directory, end]))
}

function buildLocalHeaderZip(entryName: string): Uint8Array {
  const fileName = Buffer.from(entryName, "latin1")
  const data = Buffer.from("<x/>", "latin1")
  const local = Buffer.alloc(30)
  local.writeUInt32LE(0x04034b50, 0)
  local.writeUInt32LE(data.length, 18)
  local.writeUInt32LE(data.length, 22)
  local.writeUInt16LE(fileName.length, 26)
  return new Uint8Array(Buffer.concat([local, fileName, data]))
}

test("название с датой и скобками «Договор № 2Б/4 от 09.07.2018 (Ёлка Девелопмент)» не даёт ложного расширения", () => {
  const titleWithDate = "Договор № 2Б/4 от 09.07.2018 (Ёлка Девелопмент)"
  const titleEndingWithYear = "Договор № 2Б/4 от 09.07.2018"

  assert.equal(extractFileExtension(titleWithDate), "")
  assert.equal(extractFileExtension(titleEndingWithYear), "")
  assert.equal(extractFileExtension("Акт сверки v1.2"), "")
  assert.equal(extractFileExtension("Файл.кириллица"), "")
  assert.equal(extractFileExtension("document.superlongext"), "")
  assert.equal(extractFileExtension("archive.7z"), "7z")
  assert.equal(extractFileExtension("скан 2018.PDF"), "pdf")

  assert.equal(formatDocumentKindLabel({ fileName: titleWithDate }), "Документ")
  assert.equal(formatDocumentKindLabel({ fileName: titleWithDate, mimeType: "application/octet-stream" }), "Документ")
  assert.equal(formatDocumentKindLabel({ fileName: titleEndingWithYear }), "Документ")
  assert.equal(formatDocumentKindLabel({ fileName: "неизвестно.foobar" }), "Документ")
  assert.equal(formatDocumentKindLabel({ fileName: "архив.zip" }), "Файл ZIP")

  // Если передан реальный MIME из StoredFile — тип определяется даже без расширения в заголовке
  assert.equal(detectFileKind("application/pdf", titleWithDate), "pdf")
  assert.equal(formatDocumentKindLabel({ fileName: titleWithDate, mimeType: "application/pdf" }), "Документ PDF")
  assert.equal(formatCompactDocumentBadge({ fileName: titleWithDate, mimeType: "application/pdf" }), "PDF")
  assert.equal(formatCompactDocumentBadge({ fileName: "смета.xlsx" }), "Таблица XLSX")
  assert.equal(formatCompactDocumentBadge({ fileName: "акт.docx" }), "Документ DOCX")
  assert.equal(formatCompactDocumentBadge({ fileName: titleWithDate }), "Документ")
})

test("распознавание PDF, PNG, JPEG, WebP, GIF, DOCX и XLSX по magic bytes при пустом mimeType или application/octet-stream", () => {
  const pdfBytes = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n")
  const paddedPdfBytes = new Uint8Array([0xef, 0xbb, 0xbf, 0x20, ...pdfBytes])
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
  const webpBytes = new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBPVP8 ")
  const gifBytes = new TextEncoder().encode("GIF89a\x01\x00")
  const docxBytes = buildZip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document/>" })
  const xlsxBytes = buildZip({ "[Content_Types].xml": "<Types/>", "xl/workbook.xml": "<workbook/>" })
  const docxLocalOnly = buildLocalHeaderZip("word/document.xml")
  const xlsxLocalOnly = buildLocalHeaderZip("xl/workbook.xml")
  const plainZip = buildZip({ "[Content_Types].xml": "<Types/>", "backup/password/list.txt": "x" })
  const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

  assert.deepEqual(detectDocumentFormatFromBytes(pdfBytes), { kind: "pdf", mimeType: "application/pdf" })
  assert.deepEqual(detectDocumentFormatFromBytes(paddedPdfBytes), { kind: "pdf", mimeType: "application/pdf" })
  assert.deepEqual(detectDocumentFormatFromBytes(pngBytes), { kind: "image", mimeType: "image/png" })
  assert.deepEqual(detectDocumentFormatFromBytes(jpegBytes), { kind: "image", mimeType: "image/jpeg" })
  assert.deepEqual(detectDocumentFormatFromBytes(webpBytes), { kind: "image", mimeType: "image/webp" })
  assert.deepEqual(detectDocumentFormatFromBytes(gifBytes), { kind: "image", mimeType: "image/gif" })
  assert.deepEqual(detectDocumentFormatFromBytes(docxBytes), {
    kind: "docx",
    mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  })
  assert.deepEqual(detectDocumentFormatFromBytes(xlsxBytes), {
    kind: "spreadsheet",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  })
  assert.equal(detectDocumentFormatFromBytes(docxLocalOnly)?.kind, "docx")
  assert.equal(detectDocumentFormatFromBytes(xlsxLocalOnly)?.kind, "spreadsheet")
  assert.equal(detectDocumentFormatFromBytes(plainZip), null)
  assert.equal(detectDocumentFormatFromBytes(svgBytes), null)
  assert.equal(detectMimeFromBytes(pdfBytes), "application/pdf")

  const title = "Договор № 2Б/4 от 09.07.2018 (Ёлка Девелопмент)"
  assert.deepEqual(
    resolveInlineViewerKindFromResponse({ fileName: title, contentType: "", bytes: pdfBytes }),
    { kind: "pdf", mimeType: "application/pdf" },
  )
  assert.deepEqual(
    resolveInlineViewerKindFromResponse({ fileName: title, contentType: "application/octet-stream", bytes: pngBytes }),
    { kind: "image", mimeType: "image/png" },
  )
  assert.deepEqual(
    resolveInlineViewerKindFromResponse({ fileName: title, contentType: "application/octet-stream", bytes: docxBytes }),
    {
      kind: "docx",
      mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    },
  )
  assert.deepEqual(
    resolveInlineViewerKindFromResponse({ fileName: title, contentType: null, bytes: xlsxBytes }),
    {
      kind: "spreadsheet",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  )
  assert.deepEqual(
    resolveInlineViewerKindFromResponse({ fileName: "icon.svg", contentType: "image/svg+xml", bytes: svgBytes }),
    { kind: "unsupported", mimeType: null },
  )

  assert.equal(
    parseContentDispositionFileName(`inline; filename="dogovor.pdf"; filename*=UTF-8''%D0%94%D0%BE%D0%B3%D0%BE%D0%B2%D0%BE%D1%80.pdf`),
    "Договор.pdf",
  )
})

test("GET /api/files/[id]?inline=1 нормализует MIME и определяет тип по сигнатуре при application/octet-stream", async () => {
  const pdfBytes = Buffer.from("%PDF-1.7\n1 0 obj\n")
  const docxBytes = Buffer.from(buildZip({ "[Content_Types].xml": "<Types/>", "word/document.xml": "<w:document/>" }))
  const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')

  assert.equal(resolveServedMime("application/octet-stream", pdfBytes), "application/pdf")
  assert.equal(resolveServedMime("", docxBytes), "application/vnd.openxmlformats-officedocument.wordprocessingml.document")
  assert.equal(resolveServedMime("APPLICATION/PDF; charset=binary", pdfBytes), "application/pdf")
  assert.equal(resolveServedMime("image/svg+xml", svgBytes), "image/svg+xml")

  const baseRecord: StoredFileRecord = {
    id: "sf-1",
    ownerKind: "leaseContract",
    ownerId: "lc-1",
    purpose: "import:contract",
    originalName: "Договор 2Б-4.pdf",
    mime: "application/octet-stream",
    size: pdfBytes.byteLength,
    sha256: "abc",
    storageKey: "imports/2026-12/sf-1.pdf",
    visibility: "PRIVATE",
    status: "READY",
    uploadedById: null,
    createdAt: new Date(),
  }

  const handlers = createFileHandlers({
    consumeRateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    loadActor: async () => ({ id: "admin-1", role: "ADMIN", departmentId: null }),
    findFile: async () => baseRecord,
    decideAccess: async () => "allow",
    readBytes: async () => pdfBytes,
    audit: async () => undefined,
  })

  const inlineRes = await handlers.GET(new Request("https://uketro.test/api/files/sf-1?inline=1"), {
    params: Promise.resolve({ id: "sf-1" }),
  })
  assert.equal(inlineRes.status, 200)
  assert.equal(inlineRes.headers.get("content-type"), "application/pdf")
  assert.match(inlineRes.headers.get("content-disposition") ?? "", /^inline;/)

  const svgRes = await serveStoredFile({ ...baseRecord, mime: "image/svg+xml", originalName: "x.svg" }, {
    disposition: "inline",
    readBytes: async () => svgBytes,
  })
  assert.equal(svgRes.headers.get("content-type"), "application/octet-stream")
  assert.match(svgRes.headers.get("content-disposition") ?? "", /^attachment;/)
})

test("GET /api/counterparties/[id] возвращает fileName, mimeType и sizeBytes из StoredFile для ExternalDocument", async () => {
  const routes = createLeaseRoutes({
    loadActor: async () => ({
      id: "admin-1",
      role: "ADMIN",
      email: "admin@uketro.test",
      firstName: "Админ",
      lastName: "Тест",
      departmentId: null,
      sessionId: "s-1",
    }),
    client: {
      counterparty: {
        findUnique: async () => ({
          id: "cp-1",
          name: "Ёлка Девелопмент",
          fullName: "ООО «Ёлка Девелопмент»",
          kind: "LEGAL",
          inn: "5401234567",
          kpp: "540101001",
          ogrn: null,
          legalAddress: "",
          postalAddress: "",
          phones: [],
          emails: [],
          comment: "",
          isArchived: false,
          externalSystem: "ONE_C_DOC",
          portalUserId: null,
          contacts: [],
          leaseContracts: [
            {
              id: "lc-1",
              number: "2Б/4",
              date: new Date("2018-07-09T00:00:00Z"),
              kind: "Аренда",
              title: "Договор № 2Б/4 от 09.07.2018 (Ёлка Девелопмент)",
              startDate: new Date("2018-07-09T00:00:00Z"),
              endDate: null,
              terminationDate: null,
              status: "ACTIVE",
              monthlyAmount: null,
              signingStatus: "NONE",
              premises: [],
              amendments: [],
            },
          ],
          documents: [
            {
              id: "doc-cp-1",
              kind: "other",
              number: "",
              date: null,
              title: "Карточка реквизитов",
              fileId: "file-2",
              signingStatus: "NONE",
              createdAt: new Date("2026-01-01T00:00:00Z"),
            },
          ],
          _count: { mailLinks: 0 },
        }),
      },
      externalDocument: {
        findMany: async () => [
          {
            id: "doc-lc-1",
            kind: "contract",
            number: "2Б/4",
            date: new Date("2018-07-09T00:00:00Z"),
            title: "Договор № 2Б/4 от 09.07.2018 (Ёлка Девелопмент)",
            fileId: "file-1",
            leaseContractId: "lc-1",
            signingStatus: "NONE",
            createdAt: new Date("2026-01-01T00:00:00Z"),
          },
        ],
      },
      storedFile: {
        findMany: async () => [
          { id: "file-1", originalName: "Допсоглашение_3.pdf", mime: "application/pdf", size: 248320 },
          { id: "file-2", originalName: "Реквизиты.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 18432 },
        ],
      },
    } as never,
  })

  const res = await routes.getCounterparty(new Request("https://uketro.test/api/counterparties/cp-1"), {
    params: Promise.resolve({ id: "cp-1" }),
  })
  assert.equal(res.status, 200)
  const payload = (await res.json()) as {
    counterparty: {
      contracts: Array<{ documents: Array<Record<string, unknown>> }>
      documents: Array<Record<string, unknown>>
    }
  }
  assert.equal(payload.counterparty.contracts[0]?.documents[0]?.fileName, "Допсоглашение_3.pdf")
  assert.equal(payload.counterparty.contracts[0]?.documents[0]?.mimeType, "application/pdf")
  assert.equal(payload.counterparty.contracts[0]?.documents[0]?.sizeBytes, 248320)
  assert.equal(payload.counterparty.documents[0]?.fileName, "Реквизиты.xlsx")
  assert.equal(
    payload.counterparty.documents[0]?.mimeType,
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  )
  assert.equal(payload.counterparty.documents[0]?.sizeBytes, 18432)
})
