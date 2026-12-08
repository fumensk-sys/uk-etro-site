import { execFile as execFileCallback } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { promisify } from "node:util"
import { getUploadsDirectory } from "@/lib/file-storage"

/**
 * Серверный рендер страниц PDF в WebP для мобильного предпросмотра (без shell-инъекций).
 *
 * Безопасность и отказоустойчивость:
 * - используется только `execFile` (без `shell: true`), аргументы передаются массивом;
 * - путь к исходному PDF проверяется на строгое нахождение внутри `UPLOAD_DIR` и сигнатуру `%PDF-`;
 * - лимит страниц (`MAX_PDF_PREVIEW_PAGES = 20`) и жёсткий таймаут (`10 с`) защищают от DoS;
 * - при отсутствии бинарника `pdftoppm`/`pdfinfo` (`ENOENT`, пакет `poppler-utils`) возвращается
 *   структурированный отказ `PDF_RENDERER_UNAVAILABLE`, а мобильный UI плавно показывает fallback «Открыть PDF».
 */

const execFileAsync = promisify(execFileCallback)

export const MAX_PDF_PREVIEW_PAGES = 20
export const PDF_RENDER_TIMEOUT_MS = 10_000
export const PDF_RENDER_DPI = 144
const PDF_EXEC_MAX_BUFFER = 512 * 1024
const SHA256_RE = /^[a-f0-9]{64}$/i
const PAGE_PARAM_RE = /^\d{1,3}$/

export type ExecFileFn = (
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number; windowsHide?: boolean },
) => Promise<{ stdout: string; stderr: string }>

export type PdfPreviewDeps = {
  execFile?: ExecFileFn
  toWebp?: (pngBytes: Buffer) => Promise<Buffer>
  cacheDir?: string
  allowedRoot?: string
}

export type PdfPreviewMetaResult =
  | {
      available: true
      pageCount: number
      totalPages: number
      truncated: boolean
      maxPages: number
      format: "webp"
    }
  | {
      available: false
      reason: "PDF_RENDERER_UNAVAILABLE" | "INVALID_PDF"
    }

export type PdfPreviewPageResult =
  | {
      ok: true
      bytes: Buffer
      contentType: "image/webp" | "image/png"
      cached: boolean
    }
  | {
      ok: false
      reason: "PDF_RENDERER_UNAVAILABLE" | "INVALID_PDF" | "PAGE_OUT_OF_RANGE" | "RENDER_FAILED"
    }

export type ParsedPreviewQuery =
  | { mode: "meta" }
  | { mode: "page"; page: number }
  | { mode: "invalid"; error: string }

function defaultExecFile(
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number; windowsHide?: boolean },
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(file, [...args], { ...options, encoding: "utf8" })
}

async function defaultEncodePreview(pngBytes: Buffer): Promise<{ bytes: Buffer; contentType: "image/webp" | "image/png" }> {
  try {
    // Ленивый импорт sharp (как в lib/files/thumbnails.ts): не валит standalone-бандл при загрузке модуля.
    const { default: sharp } = await import("sharp")
    const webp = await sharp(pngBytes).webp({ quality: 82 }).toBuffer()
    return { bytes: webp, contentType: "image/webp" }
  } catch {
    // Если нативный sharp/libvips недоступен, отдаём исходный PNG от pdftoppm.
    return { bytes: pngBytes, contentType: "image/png" }
  }
}

function detectPreviewContentType(bytes: Buffer): "image/webp" | "image/png" {
  if (bytes.byteLength >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") {
    return "image/webp"
  }
  return "image/png"
}

export function getPdfPreviewCacheDir(override?: string): string {
  if (override) return path.resolve(override)
  const configured = process.env.CACHE_DIR?.trim()
  if (configured) return path.resolve(configured, "pdf-preview")
  return path.resolve(getUploadsDirectory(), ".pdf-preview-cache")
}

/** Строгая проверка нахождения пути внутри разрешённого корня (защита от path traversal). */
export function assertPathInside(targetPath: string, rootDir: string): string {
  const root = path.resolve(rootDir)
  const resolved = path.resolve(targetPath)
  const relative = path.relative(root, resolved)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("Path escapes allowed root")
  }
  return resolved
}

export function resolvePdfCachePath(cacheRoot: string, sha256: string, page: number): string {
  if (!SHA256_RE.test(sha256)) throw new Error("Invalid sha256")
  if (!Number.isInteger(page) || page < 1 || page > MAX_PDF_PREVIEW_PAGES) {
    throw new Error("Invalid page number")
  }
  const cleanHash = sha256.toLowerCase()
  const target = path.join(cacheRoot, cleanHash.slice(0, 2), cleanHash, `page-${page}.webp`)
  return assertPathInside(target, cacheRoot)
}

export function parsePreviewQuery(url: URL): ParsedPreviewQuery {
  if (url.searchParams.get("meta") === "1") {
    return { mode: "meta" }
  }
  const rawPage = (url.searchParams.get("page") ?? "1").trim()
  if (!PAGE_PARAM_RE.test(rawPage)) {
    return { mode: "invalid", error: `Номер страницы должен быть числом от 1 до ${MAX_PDF_PREVIEW_PAGES}.` }
  }
  const page = Number.parseInt(rawPage, 10)
  if (!Number.isInteger(page) || page < 1 || page > MAX_PDF_PREVIEW_PAGES) {
    return { mode: "invalid", error: `Поддерживается предпросмотр страниц с 1 по ${MAX_PDF_PREVIEW_PAGES}.` }
  }
  return { mode: "page", page }
}

function isBinaryMissing(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const code = (error as NodeJS.ErrnoException).code
  return code === "ENOENT" || code === "EACCES"
}

/** Проверка сигнатуры PDF в первых байтах файла до запуска внешнего рендерера. */
export async function hasPdfSignature(filePath: string): Promise<boolean> {
  let handle: Awaited<ReturnType<typeof open>> | null = null
  try {
    handle = await open(filePath, "r")
    const buf = Buffer.alloc(5)
    const { bytesRead } = await handle.read(buf, 0, 5, 0)
    return bytesRead === 5 && buf.toString("latin1") === "%PDF-"
  } catch {
    return false
  } finally {
    await handle?.close().catch(() => undefined)
  }
}

export function parsePdfInfoPageCount(stdout: string): number | null {
  const match = /^Pages:\s*(\d+)/m.exec(stdout)
  if (!match) return null
  const count = Number.parseInt(match[1], 10)
  return Number.isInteger(count) && count > 0 ? count : null
}

/**
 * Определяет доступность рендерера и число страниц PDF.
 * При отсутствии `pdfinfo`/`pdftoppm` (`poppler-utils`) возвращает `{ available: false, reason: "PDF_RENDERER_UNAVAILABLE" }`.
 */
export async function probePdfPreview(
  pdfPath: string,
  deps: PdfPreviewDeps = {},
): Promise<PdfPreviewMetaResult> {
  const allowedRoot = deps.allowedRoot ?? getUploadsDirectory()
  let safePdfPath: string
  try {
    safePdfPath = assertPathInside(pdfPath, allowedRoot)
  } catch {
    return { available: false, reason: "INVALID_PDF" }
  }
  if (!(await hasPdfSignature(safePdfPath))) {
    return { available: false, reason: "INVALID_PDF" }
  }

  const execFile = deps.execFile ?? defaultExecFile
  try {
    const { stdout } = await execFile("pdfinfo", [safePdfPath], {
      timeout: PDF_RENDER_TIMEOUT_MS,
      maxBuffer: PDF_EXEC_MAX_BUFFER,
      windowsHide: true,
    })
    const totalPages = parsePdfInfoPageCount(stdout)
    if (!totalPages) return { available: false, reason: "INVALID_PDF" }
    // Дополнительно проверяем наличие pdftoppm, чтобы meta не обещал рендер без бинарника.
    await execFile("pdftoppm", ["-v"], {
      timeout: 3_000,
      maxBuffer: 64 * 1024,
      windowsHide: true,
    })
    return {
      available: true,
      pageCount: Math.min(totalPages, MAX_PDF_PREVIEW_PAGES),
      totalPages,
      truncated: totalPages > MAX_PDF_PREVIEW_PAGES,
      maxPages: MAX_PDF_PREVIEW_PAGES,
      format: "webp",
    }
  } catch (error) {
    if (isBinaryMissing(error)) {
      return { available: false, reason: "PDF_RENDERER_UNAVAILABLE" }
    }
    return { available: false, reason: "INVALID_PDF" }
  }
}

/**
 * Рендерит одну страницу PDF в WebP с безопасным файловым кэшем по `sha256 + page`.
 */
export async function renderPdfPreviewPage(
  input: { pdfPath: string; sha256: string; page: number },
  deps: PdfPreviewDeps = {},
): Promise<PdfPreviewPageResult> {
  if (!Number.isInteger(input.page) || input.page < 1 || input.page > MAX_PDF_PREVIEW_PAGES) {
    return { ok: false, reason: "PAGE_OUT_OF_RANGE" }
  }
  const allowedRoot = deps.allowedRoot ?? getUploadsDirectory()
  const cacheRoot = getPdfPreviewCacheDir(deps.cacheDir)
  let safePdfPath: string
  let cachePath: string
  try {
    safePdfPath = assertPathInside(input.pdfPath, allowedRoot)
    cachePath = resolvePdfCachePath(cacheRoot, input.sha256, input.page)
  } catch {
    return { ok: false, reason: "INVALID_PDF" }
  }

  // Сначала проверяем кэш (быстрый путь без запуска внешних процессов).
  const cachedBytes = await readFile(cachePath).catch(() => null)
  if (cachedBytes && cachedBytes.byteLength > 0) {
    return { ok: true, bytes: cachedBytes, contentType: detectPreviewContentType(cachedBytes), cached: true }
  }

  if (!(await hasPdfSignature(safePdfPath))) {
    return { ok: false, reason: "INVALID_PDF" }
  }

  const execFile = deps.execFile ?? defaultExecFile
  const tempDir = path.join(cacheRoot, ".tmp")
  const tempPrefix = path.join(tempDir, `${randomUUID()}-p${input.page}`)
  const tempPngPath = `${tempPrefix}.png`

  try {
    await mkdir(tempDir, { recursive: true })
    await execFile(
      "pdftoppm",
      [
        "-png",
        "-r",
        String(PDF_RENDER_DPI),
        "-f",
        String(input.page),
        "-l",
        String(input.page),
        "-singlefile",
        safePdfPath,
        tempPrefix,
      ],
      {
        timeout: PDF_RENDER_TIMEOUT_MS,
        maxBuffer: PDF_EXEC_MAX_BUFFER,
        windowsHide: true,
      },
    )

    const pngBytes = await readFile(tempPngPath).catch(() => null)
    if (!pngBytes || pngBytes.byteLength === 0) {
      return { ok: false, reason: "PAGE_OUT_OF_RANGE" }
    }

    const encoded = deps.toWebp
      ? { bytes: await deps.toWebp(pngBytes), contentType: "image/webp" as const }
      : await defaultEncodePreview(pngBytes)
    await mkdir(path.dirname(cachePath), { recursive: true })
    const cacheTmp = `${cachePath}.${randomUUID()}.tmp`
    await writeFile(cacheTmp, encoded.bytes, { flag: "wx" })
    await rename(cacheTmp, cachePath).catch(async () => {
      await rm(cacheTmp, { force: true }).catch(() => undefined)
    })

    return { ok: true, bytes: encoded.bytes, contentType: encoded.contentType, cached: false }
  } catch (error) {
    if (isBinaryMissing(error)) {
      return { ok: false, reason: "PDF_RENDERER_UNAVAILABLE" }
    }
    return { ok: false, reason: "RENDER_FAILED" }
  } finally {
    await rm(tempPngPath, { force: true }).catch(() => undefined)
  }
}

export function pdfPreviewMetaResponse(result: PdfPreviewMetaResult): Response {
  return Response.json(result, {
    status: 200,
    headers: {
      "Cache-Control": result.available ? "private, max-age=60" : "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  })
}

export function pdfPreviewPageResponse(result: PdfPreviewPageResult): Response {
  if (result.ok) {
    return new Response(new Uint8Array(result.bytes), {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Content-Length": String(result.bytes.byteLength),
        "Cache-Control": "private, max-age=300",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Cross-Origin-Resource-Policy": "same-origin",
      },
    })
  }
  if (result.reason === "PDF_RENDERER_UNAVAILABLE") {
    return Response.json(
      {
        error: "Предпросмотр страниц PDF временно недоступен. Откройте документ целиком.",
        code: "PDF_RENDERER_UNAVAILABLE",
      },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    )
  }
  if (result.reason === "PAGE_OUT_OF_RANGE") {
    return Response.json(
      { error: "Запрошенная страница документа не найдена.", code: "NOT_FOUND" },
      { status: 404, headers: { "Cache-Control": "no-store" } },
    )
  }
  return Response.json(
    { error: "Не удалось сформировать предпросмотр PDF. Откройте документ целиком.", code: "RENDER_FAILED" },
    { status: 422, headers: { "Cache-Control": "no-store" } },
  )
}
