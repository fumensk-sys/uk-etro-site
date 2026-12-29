import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import {
  assertPathInside,
  MAX_PDF_PREVIEW_PAGES,
  parsePreviewQuery,
  probePdfPreview,
  renderPdfPreviewPage,
  resolvePdfCachePath,
  type ExecFileFn,
} from "../lib/files/pdf-preview"
import type { AuditEntry } from "../lib/audit/log"
import { createFilePreviewHandlers } from "../lib/files/pdf-preview-route"
import type { StoredFileRecord } from "../lib/files/store"
import { pdfPreviewBaseUrl } from "../components/ui/mobile-pdf-preview"

const SAMPLE_PDF_BYTES = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n")
const SAMPLE_SHA256 = createHash("sha256").update(SAMPLE_PDF_BYTES).digest("hex")

async function makeTempDir() {
  return mkdtemp(path.join(tmpdir(), "uketro-pdf-preview-"))
}

function makeStoredPdf(overrides: Partial<StoredFileRecord> = {}): StoredFileRecord {
  return {
    id: "file-pdf-1",
    ownerKind: "paidWork",
    ownerId: "pw-1",
    purpose: "INVOICE",
    originalName: "invoice.pdf",
    mime: "application/pdf",
    size: SAMPLE_PDF_BYTES.byteLength,
    sha256: SAMPLE_SHA256,
    storageKey: "2026/12/sample.pdf",
    visibility: "PRIVATE",
    status: "READY",
    uploadedById: "user-1",
    createdAt: new Date("2026-12-01T10:00:00Z"),
    ...overrides,
  }
}

test("parsePreviewQuery и resolvePdfCachePath защищают границы страниц и path traversal", () => {
  assert.deepEqual(parsePreviewQuery(new URL("http://x/api/files/1/preview?meta=1")), { mode: "meta" })
  assert.deepEqual(parsePreviewQuery(new URL("http://x/api/files/1/preview?page=1")), { mode: "page", page: 1 })
  assert.deepEqual(parsePreviewQuery(new URL(`http://x/api/files/1/preview?page=${MAX_PDF_PREVIEW_PAGES}`)), {
    mode: "page",
    page: MAX_PDF_PREVIEW_PAGES,
  })
  assert.equal(parsePreviewQuery(new URL("http://x/api/files/1/preview?page=0")).mode, "invalid")
  assert.equal(parsePreviewQuery(new URL(`http://x/api/files/1/preview?page=${MAX_PDF_PREVIEW_PAGES + 1}`)).mode, "invalid")
  assert.equal(parsePreviewQuery(new URL("http://x/api/files/1/preview?page=1;rm")).mode, "invalid")

  assert.throws(() => assertPathInside("/etc/passwd", "/srv/uploads"))
  assert.throws(() => resolvePdfCachePath("/srv/cache", "../../etc/passwd", 1))
  assert.throws(() => resolvePdfCachePath("/srv/cache", SAMPLE_SHA256, 0))
  assert.throws(() => resolvePdfCachePath("/srv/cache", SAMPLE_SHA256, MAX_PDF_PREVIEW_PAGES + 1))

  assert.equal(pdfPreviewBaseUrl("/api/files/abc123?inline=1"), "/api/files/abc123/preview")
  assert.equal(
    pdfPreviewBaseUrl("/api/mail/messages/m1/attachments/a1"),
    "/api/mail/messages/m1/attachments/a1/preview",
  )
  assert.equal(pdfPreviewBaseUrl("/api/requests/r1/attachments/a1"), null)
})

test("probePdfPreview и renderPdfPreviewPage корректно откатываются при отсутствии pdftoppm (ENOENT)", async (t) => {
  const root = await makeTempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  const pdfPath = path.join(root, "sample.pdf")
  await writeFile(pdfPath, SAMPLE_PDF_BYTES)

  const missingBinary: ExecFileFn = async () => {
    const error = new Error("spawn ENOENT") as NodeJS.ErrnoException
    error.code = "ENOENT"
    throw error
  }

  const meta = await probePdfPreview(pdfPath, { allowedRoot: root, execFile: missingBinary })
  assert.deepEqual(meta, { available: false, reason: "PDF_RENDERER_UNAVAILABLE" })

  const page = await renderPdfPreviewPage(
    { pdfPath, sha256: SAMPLE_SHA256, page: 1 },
    { allowedRoot: root, cacheDir: path.join(root, "cache"), execFile: missingBinary },
  )
  assert.deepEqual(page, { ok: false, reason: "PDF_RENDERER_UNAVAILABLE" })
})

test("renderPdfPreviewPage рендерит страницу в WebP и кеширует её по sha256 + page", async (t) => {
  const root = await makeTempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  const pdfPath = path.join(root, "sample.pdf")
  const cacheDir = path.join(root, "cache")
  await writeFile(pdfPath, SAMPLE_PDF_BYTES)

  const samplePng = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  )

  let pdftoppmCalls = 0
  const fakeExec: ExecFileFn = async (file, args) => {
    if (file === "pdfinfo") {
      return { stdout: "Title: Act\nPages: 25\n", stderr: "" }
    }
    if (file === "pdftoppm" && args[0] === "-v") {
      return { stdout: "", stderr: "pdftoppm version 24.02.0" }
    }
    if (file === "pdftoppm") {
      pdftoppmCalls += 1
      const prefix = args[args.length - 1]
      await writeFile(`${prefix}.png`, samplePng)
      return { stdout: "", stderr: "" }
    }
    throw new Error(`Unexpected binary: ${file}`)
  }

  const meta = await probePdfPreview(pdfPath, { allowedRoot: root, execFile: fakeExec })
  assert.deepEqual(meta, {
    available: true,
    pageCount: MAX_PDF_PREVIEW_PAGES,
    totalPages: 25,
    truncated: true,
    maxPages: MAX_PDF_PREVIEW_PAGES,
    format: "webp",
  })

  const first = await renderPdfPreviewPage(
    { pdfPath, sha256: SAMPLE_SHA256, page: 1 },
    { allowedRoot: root, cacheDir, execFile: fakeExec },
  )
  assert.equal(first.ok, true)
  if (first.ok) {
    assert.equal(first.cached, false)
    assert.equal(first.contentType, "image/webp")
    assert.equal(first.bytes.subarray(0, 4).toString("ascii"), "RIFF")
    assert.equal(first.bytes.subarray(8, 12).toString("ascii"), "WEBP")
  }
  assert.equal(pdftoppmCalls, 1)

  const second = await renderPdfPreviewPage(
    { pdfPath, sha256: SAMPLE_SHA256, page: 1 },
    { allowedRoot: root, cacheDir, execFile: fakeExec },
  )
  assert.equal(second.ok, true)
  if (second.ok) {
    assert.equal(second.cached, true)
  }
  assert.equal(pdftoppmCalls, 1, "повторный запрос должен браться из кеша без запуска pdftoppm")
})

test("GET /api/files/[id]/preview соблюдает RBAC (404 без сессии/чужим, 403 при запрете) и отдаёт 200 fallback JSON при ENOENT", async (t) => {
  const root = await makeTempDir()
  t.after(() => rm(root, { recursive: true, force: true }))
  const pdfPath = path.join(root, "stored.pdf")
  await writeFile(pdfPath, SAMPLE_PDF_BYTES)

  const missingBinary: ExecFileFn = async () => {
    const error = new Error("spawn ENOENT") as NodeJS.ErrnoException
    error.code = "ENOENT"
    throw error
  }

  const file = makeStoredPdf()
  const audited: AuditEntry[] = []
  const baseDeps = {
    findFile: async (id: string) => (id === file.id ? file : null),
    resolvePath: () => pdfPath,
    consumeRateLimit: async () => ({ allowed: true, remaining: 99, retryAfterSeconds: 0 }),
    audit: async (entry: AuditEntry) => {
      audited.push(entry)
    },
    preview: { allowedRoot: root, cacheDir: path.join(root, "cache"), execFile: missingBinary },
  }

  const ctx = { params: Promise.resolve({ id: file.id }) }

  // Без сессии → 404 (не раскрываем id)
  const anon = createFilePreviewHandlers({ ...baseDeps, loadActor: async () => null })
  assert.equal((await anon.GET(new Request("http://x/api/files/file-pdf-1/preview?meta=1"), ctx)).status, 404)

  // Чужой пользователь (decideAccess = not_found) → 404
  const stranger = createFilePreviewHandlers({
    ...baseDeps,
    loadActor: async () => ({ id: "t-2", role: "TENANT", departmentId: null }),
    decideAccess: async () => "not_found",
  })
  assert.equal((await stranger.GET(new Request("http://x/api/files/file-pdf-1/preview?meta=1"), ctx)).status, 404)

  // Запрещено (decideAccess = forbidden) → 403
  const forbidden = createFilePreviewHandlers({
    ...baseDeps,
    loadActor: async () => ({ id: "e-1", role: "EMPLOYEE", departmentId: null }),
    decideAccess: async () => "forbidden",
  })
  assert.equal((await forbidden.GET(new Request("http://x/api/files/file-pdf-1/preview?meta=1"), ctx)).status, 403)

  // Авторизованный владелец / договорной отдел → meta=1 возвращает 200 { available: false } без ошибки в консоли
  const allowed = createFilePreviewHandlers({
    ...baseDeps,
    loadActor: async () => ({ id: "co-1", role: "CONTRACT_OFFICER", departmentId: null }),
    decideAccess: async () => "allow",
  })
  const metaRes = await allowed.GET(new Request("http://x/api/files/file-pdf-1/preview?meta=1"), ctx)
  assert.equal(metaRes.status, 200)
  assert.deepEqual(await metaRes.json(), { available: false, reason: "PDF_RENDERER_UNAVAILABLE" })

  // Прямой запрос страницы без pdftoppm → 503 с русским сообщением
  const pageRes = await allowed.GET(new Request("http://x/api/files/file-pdf-1/preview?page=1"), ctx)
  assert.equal(pageRes.status, 503)
  const pageBody = await pageRes.json()
  assert.equal(pageBody.code, "PDF_RENDERER_UNAVAILABLE")
  assert.match(pageBody.error, /Предпросмотр страниц PDF временно недоступен/)

  // Некорректный номер страницы → 400
  const badPage = await allowed.GET(new Request("http://x/api/files/file-pdf-1/preview?page=99"), ctx)
  assert.equal(badPage.status, 400)

  // SEC-02: чувствительный файл (paidWork) залогирован на meta=1 и page=1, но не на 404/403/400 и не на page=2
  assert.deepEqual(
    audited.map((entry) => [entry.actorId, entry.action, entry.entity, entry.entityId, (entry.after as Record<string, unknown>)?.mode, (entry.after as Record<string, unknown>)?.page]),
    [
      ["co-1", "file.preview", "StoredFile", "file-pdf-1", "meta", null],
      ["co-1", "file.preview", "StoredFile", "file-pdf-1", "page", 1],
    ],
  )

  await allowed.GET(new Request("http://x/api/files/file-pdf-1/preview?page=2"), ctx)
  assert.equal(audited.length, 2, "последующие страницы page>=2 не должны дублировать запись в AuditLog")

  for (const sensitiveKind of ["leaseContract", "counterparty"] as const) {
    const sensAudits: AuditEntry[] = []
    const sensFile = makeStoredPdf({ id: `f-${sensitiveKind}`, ownerKind: sensitiveKind, ownerId: `o-${sensitiveKind}` })
    const sensHandler = createFilePreviewHandlers({
      ...baseDeps,
      findFile: async () => sensFile,
      loadActor: async () => ({ id: "co-2", role: "CONTRACT_OFFICER", departmentId: null }),
      decideAccess: async () => "allow",
      audit: async (entry) => void sensAudits.push(entry),
    })
    await sensHandler.GET(new Request(`http://x/api/files/${sensFile.id}/preview?meta=1`), {
      params: Promise.resolve({ id: sensFile.id }),
    })
    assert.equal(sensAudits.length, 1)
    assert.equal(sensAudits[0].action, "file.preview")
    assert.equal((sensAudits[0].after as Record<string, unknown>)?.ownerKind, sensitiveKind)
  }

  const nonSensitiveAudits: AuditEntry[] = []
  const nonSensitiveFile = makeStoredPdf({ id: "f-req", ownerKind: "request", ownerId: "req-1" })
  const nonSensitiveHandler = createFilePreviewHandlers({
    ...baseDeps,
    findFile: async () => nonSensitiveFile,
    loadActor: async () => ({ id: "co-1", role: "CONTRACT_OFFICER", departmentId: null }),
    decideAccess: async () => "allow",
    audit: async (entry) => void nonSensitiveAudits.push(entry),
  })
  await nonSensitiveHandler.GET(new Request("http://x/api/files/f-req/preview?meta=1"), {
    params: Promise.resolve({ id: "f-req" }),
  })
  await nonSensitiveHandler.GET(new Request("http://x/api/files/f-req/preview?page=1"), {
    params: Promise.resolve({ id: "f-req" }),
  })
  assert.equal(nonSensitiveAudits.length, 0, "нечувствительные файлы не пишут file.preview")
})
