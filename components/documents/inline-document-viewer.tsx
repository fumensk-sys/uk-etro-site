"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Maximize2,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import {
  extractFileExtension,
  formatDocumentKindLabel,
  formatDocumentSize,
  isActiveWebFile,
  parseContentDispositionFileName,
  resolveInlineViewerKind,
  resolveInlineViewerKindFromResponse,
  withInlineQuery,
  type InlineViewerKind,
} from "@/lib/documents/file-kind"
import { sanitizeDocxHtmlClient } from "@/lib/documents/sanitize-docx-html"
import {
  exceedsInlineOfficeLimit,
  formatSpreadsheetCell,
  isCompactCellDisplay,
  isNumericCellDisplay,
  MAX_INLINE_OFFICE_BYTES,
  MAX_SPREADSHEET_COLS,
  MAX_SPREADSHEET_ROWS,
  parseSpreadsheetPreview,
  type ParsedSpreadsheetSheet,
} from "@/lib/documents/spreadsheet-format"
import { formatBreakableText } from "@/components/mail/mail-shared"
import { cn } from "@/lib/utils"

export type InlineDocumentFile = {
  id: string
  url: string
  name: string
  /** Человекочитаемый заголовок документа для шапки просмотрщика (отдельно от имени файла). */
  title?: string | null
  /** Реальное имя файла с расширением (например, из StoredFile.originalName). */
  fileName?: string | null
  mimeType?: string | null
  detectedType?: string | null
  declaredType?: string | null
  hint?: string | null
  size?: number | null
}

type ResolvedDocumentMeta = {
  mimeType?: string | null
  fileName?: string | null
  size?: number | null
}

function viewerDisplayTitle(file: InlineDocumentFile): string {
  return file.title?.trim() || file.name || file.fileName?.trim() || "Документ"
}

function viewerSourceFileName(file: InlineDocumentFile): string {
  return file.fileName?.trim() || file.name
}

function viewerDownloadAttribute(file: InlineDocumentFile): string {
  const explicit = file.fileName?.trim()
  if (explicit) return explicit
  return extractFileExtension(file.name) ? file.name : ""
}

export { MAX_INLINE_OFFICE_BYTES }
const MIN_ZOOM = 0.5
const MAX_ZOOM = 2.5
const ZOOM_STEP = 0.25

type OfficeReadResult = { kind: "ok"; bytes: Uint8Array } | { kind: "too_large" }

async function readOfficeResponseWithinLimit(response: Response, maxBytes = MAX_INLINE_OFFICE_BYTES): Promise<OfficeReadResult> {
  const declaredLength = Number(response.headers.get("content-length") ?? "")
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body?.cancel().catch(() => undefined)
    return { kind: "too_large" }
  }
  if (!response.body) {
    const buffer = await response.arrayBuffer()
    if (buffer.byteLength > maxBytes) return { kind: "too_large" }
    return { kind: "ok", bytes: new Uint8Array(buffer) }
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (value && value.byteLength > 0) {
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined)
          return { kind: "too_large" }
        }
        chunks.push(value)
      }
    }
  } finally {
    reader.releaseLock()
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { kind: "ok", bytes: merged }
}

type PdfModule = typeof import("pdfjs-dist")
type PdfDocumentProxy = Awaited<ReturnType<PdfModule["getDocument"]>["promise"]>

let pdfWorkerConfigured = false

async function loadPdfJs(): Promise<PdfModule> {
  const pdfjs = await import("pdfjs-dist")
  if (!pdfWorkerConfigured) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString()
    pdfWorkerConfigured = true
  }
  return pdfjs
}

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100))
}

function decodeCsvText(bytes: Uint8Array): string {
  const utf8 = new TextDecoder("utf-8", { fatal: false }).decode(bytes)
  if (!utf8.includes("\uFFFD")) return utf8
  try {
    return new TextDecoder("windows-1251").decode(bytes)
  } catch {
    return utf8
  }
}

/* ────────────────────── Общие состояния загрузки/ошибки/неподдерживаемого формата ────────────────────── */

function ViewerLoading({ label }: { label: string }) {
  return (
    <div className="flex h-full min-h-56 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground" role="status">
      <Spinner aria-label={label} />
      <span>{label}</span>
    </div>
  )
}

function ViewerMessage({
  file,
  title,
  text,
  kind,
  onRetry,
  isError = false,
}: {
  file: InlineDocumentFile
  title: string
  text: string
  kind?: InlineViewerKind
  onRetry?: () => void
  isError?: boolean
}) {
  const sourceFileName = viewerSourceFileName(file)
  const downloadName = viewerDownloadAttribute(file)
  const typeLabel = formatDocumentKindLabel({
    fileName: sourceFileName,
    mimeType: file.mimeType,
    detectedType: file.detectedType,
    declaredType: file.declaredType,
  })
  const sizeLabel = formatDocumentSize(file.size)
  const Icon = kind === "spreadsheet" ? FileSpreadsheet : kind === "image" ? ImageIcon : FileText

  return (
    <div
      className="flex h-full min-h-64 flex-col items-center justify-center gap-4 p-6 text-center"
      role={isError ? "alert" : undefined}
      data-testid={isError ? "doc-viewer-error" : "doc-viewer-unsupported"}
    >
      <span className="flex size-14 items-center justify-center rounded-2xl border border-border bg-card text-primary shadow-xs">
        <Icon className="size-7" aria-hidden="true" />
      </span>
      <div className="max-w-md space-y-1.5">
        <p className="break-words text-base font-semibold text-foreground">{title}</p>
        <p className="break-words text-sm text-muted-foreground">
          {typeLabel}
          {sizeLabel ? ` · ${sizeLabel}` : ""}
        </p>
        <p className="pt-1 text-sm text-muted-foreground">{text}</p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2">
        {onRetry ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={onRetry}>
            <RotateCw aria-hidden="true" />
            Повторить
          </Button>
        ) : null}
        <Button asChild className="min-h-11">
          <a href={file.url} download={downloadName}>
            <Download aria-hidden="true" />
            Скачать файл
          </a>
        </Button>
      </div>
    </div>
  )
}

/* ────────────────────── 1. PDF (pdfjs-dist с локальным worker, единый рендер для десктопа и iOS/Android) ────────────────────── */

function PdfInlineView({ file, initialBytes }: { file: InlineDocumentFile; initialBytes?: Uint8Array | null }) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [errorText, setErrorText] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [pageCount, setPageCount] = useState(0)
  const [page, setPage] = useState(1)
  const [zoomMode, setZoomMode] = useState<"fit" | "custom">("fit")
  const [zoom, setZoom] = useState(1)
  const [effectiveScale, setEffectiveScale] = useState(1)
  const [renderingPage, setRenderingPage] = useState(false)
  const [containerWidth, setContainerWidth] = useState(0)

  const docRef = useRef<PdfDocumentProxy | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const updateWidth = () => {
      const next = Math.max(0, Math.floor(el.clientWidth - 32))
      setContainerWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev))
    }
    updateWidth()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(updateWidth)
    observer.observe(el)
    return () => observer.disconnect()
  }, [status])

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    let loadedDoc: PdfDocumentProxy | null = null

    void (async () => {
      setStatus("loading")
      setErrorText("")
      setPageCount(0)
      setPage(1)
      setZoomMode("fit")
      setZoom(1)

      try {
        let bytes: Uint8Array
        if (attempt === 0 && initialBytes && initialBytes.byteLength > 0) {
          // Копия буфера нужна, потому что pdfjs передаёт ArrayBuffer в worker (transfer/detach).
          bytes = initialBytes.slice()
        } else {
          const response = await fetch(withInlineQuery(file.url), {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          })
          if (!response.ok) {
            throw new Error(response.status === 404 ? "Файл не найден или недоступен." : "Не удалось загрузить PDF-документ.")
          }
          bytes = new Uint8Array(await response.arrayBuffer())
        }
        if (cancelled) return

        const pdfjs = await loadPdfJs()
        const task = pdfjs.getDocument({
          data: bytes,
          isEvalSupported: false,
          useSystemFonts: true,
        })
        loadedDoc = await task.promise
        if (cancelled) {
          await loadedDoc.destroy().catch(() => undefined)
          return
        }
        docRef.current = loadedDoc
        setPageCount(loadedDoc.numPages)
        setPage(1)
        setStatus("ready")
      } catch (error: unknown) {
        if (cancelled || (error as { name?: string })?.name === "AbortError") return
        setErrorText(error instanceof Error && error.message ? error.message : "Не удалось открыть PDF-документ.")
        setStatus("error")
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
      const current = docRef.current ?? loadedDoc
      docRef.current = null
      if (current) {
        void current.destroy().catch(() => undefined)
      }
    }
  }, [file.url, attempt, initialBytes])

  useEffect(() => {
    if (status !== "ready") return
    const pdfDoc = docRef.current
    const canvas = canvasRef.current
    if (!pdfDoc || !canvas) return

    let cancelled = false
    let renderTask: { cancel: () => void; promise: Promise<unknown> } | null = null

    void (async () => {
      setRenderingPage(true)
      try {
        const pdfPage = await pdfDoc.getPage(page)
        if (cancelled) return

        const baseViewport = pdfPage.getViewport({ scale: 1 })
        const availableWidth = containerWidth > 120 ? containerWidth : Math.max(280, (viewportRef.current?.clientWidth ?? 640) - 32)
        const fitScale = Math.min(2, Math.max(0.45, availableWidth / baseViewport.width))
        const scale = zoomMode === "fit" ? fitScale : zoom
        setEffectiveScale(scale)

        const viewport = pdfPage.getViewport({ scale })
        const dpr = Math.min(window.devicePixelRatio || 1, 2)
        const context = canvas.getContext("2d")
        if (!context) return

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
        canvas.style.width = `${Math.floor(viewport.width)}px`
        canvas.style.height = `${Math.floor(viewport.height)}px`

        context.setTransform(dpr, 0, 0, dpr, 0, 0)
        renderTask = pdfPage.render({ canvasContext: context, viewport })
        await renderTask.promise
        if (!cancelled) setRenderingPage(false)
      } catch (error: unknown) {
        if (cancelled) return
        if ((error as { name?: string })?.name === "RenderingCancelledException") return
        setRenderingPage(false)
        setErrorText("Не удалось отобразить страницу PDF. Попробуйте скачать файл.")
        setStatus("error")
      }
    })()

    return () => {
      cancelled = true
      if (renderTask) {
        try {
          renderTask.cancel()
        } catch {
          // Игнорируем отмену уже завершённого рендера
        }
      }
    }
  }, [status, page, zoomMode, zoom, containerWidth])

  if (status === "loading") return <ViewerLoading label="Загружаем PDF-документ…" />
  if (status === "error") {
    return (
      <ViewerMessage
        file={file}
        kind="pdf"
        title="Не удалось открыть PDF"
        text={errorText || "Проверьте соединение и повторите. Файл также можно скачать на устройство."}
        onRetry={() => setAttempt((value) => value + 1)}
        isError
      />
    )
  }

  const percent = Math.round(effectiveScale * 100)

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="doc-viewer-pdf">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:px-4">
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={page <= 1}
            aria-label="Предыдущая страница"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft className="size-4" aria-hidden="true" />
          </Button>
          <span
            className="inline-flex min-w-[7rem] items-center justify-center gap-1.5 text-center text-sm font-medium tabular-nums text-foreground"
            aria-live="polite"
            data-testid="doc-viewer-pdf-page"
          >
            {renderingPage ? (
              <>
                <Spinner className="size-3.5 shrink-0" aria-hidden="true" />
                <span className="text-muted-foreground">Отрисовка…</span>
              </>
            ) : (
              `Стр. ${page} из ${pageCount}`
            )}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={page >= pageCount}
            aria-label="Следующая страница"
            onClick={() => setPage((current) => Math.min(pageCount, current + 1))}
          >
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={effectiveScale <= MIN_ZOOM}
            aria-label="Уменьшить масштаб"
            onClick={() => {
              setZoomMode("custom")
              setZoom(clampZoom(effectiveScale - ZOOM_STEP))
            }}
          >
            <ZoomOut className="size-4" aria-hidden="true" />
          </Button>
          <span className="min-w-[3.5rem] text-center text-sm tabular-nums text-muted-foreground" data-testid="doc-viewer-zoom-label">
            {percent}%
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={effectiveScale >= MAX_ZOOM}
            aria-label="Увеличить масштаб"
            onClick={() => {
              setZoomMode("custom")
              setZoom(clampZoom(effectiveScale + ZOOM_STEP))
            }}
          >
            <ZoomIn className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant={zoomMode === "fit" ? "secondary" : "outline"}
            className="min-h-11 gap-1.5 px-3 text-sm"
            aria-pressed={zoomMode === "fit"}
            onClick={() => setZoomMode("fit")}
          >
            <Maximize2 className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">По ширине</span>
          </Button>
        </div>
      </div>

      <div
        ref={viewportRef}
        tabIndex={0}
        role="region"
        aria-label={`Страница ${page} из ${pageCount} документа ${viewerDisplayTitle(file)}`}
        className="relative min-h-0 flex-1 overflow-auto overscroll-contain p-3 sm:p-4"
      >
        <div className="flex min-w-full justify-center">
          <canvas
            ref={canvasRef}
            data-testid="doc-viewer-pdf-canvas"
            className="rounded-lg border border-border bg-card shadow-sm"
          />
        </div>
      </div>
    </div>
  )
}

/* ────────────────────── 2. DOCX (mammoth + жёсткая XSS-санитизация) ────────────────────── */

function DocxInlineView({ file, initialBytes }: { file: InlineDocumentFile; initialBytes?: Uint8Array | null }) {
  const [status, setStatus] = useState<"loading" | "ready" | "empty" | "too_large" | "error">("loading")
  const [errorText, setErrorText] = useState("")
  const [html, setHtml] = useState("")
  const [attempt, setAttempt] = useState(0)
  const [fontScale, setFontScale] = useState(1)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()

    void (async () => {
      setStatus("loading")
      setErrorText("")
      setHtml("")

      try {
        if (exceedsInlineOfficeLimit(file.size)) {
          if (!cancelled) setStatus("too_large")
          return
        }
        let arrayBuffer: ArrayBuffer
        if (attempt === 0 && initialBytes && initialBytes.byteLength > 0) {
          if (exceedsInlineOfficeLimit(initialBytes.byteLength)) {
            if (!cancelled) setStatus("too_large")
            return
          }
          arrayBuffer = initialBytes.slice().buffer
        } else {
          const response = await fetch(withInlineQuery(file.url), {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          })
          if (!response.ok) {
            throw new Error(response.status === 404 ? "Документ не найден или недоступен." : "Не удалось загрузить документ DOCX.")
          }
          const readResult = await readOfficeResponseWithinLimit(response, MAX_INLINE_OFFICE_BYTES)
          if (cancelled) return
          if (readResult.kind === "too_large") {
            setStatus("too_large")
            return
          }
          arrayBuffer = readResult.bytes.slice().buffer
        }
        if (cancelled) return

        const mammoth = await import("mammoth")
        const converted = await mammoth.convertToHtml({ arrayBuffer })
        if (cancelled) return

        const sanitized = await sanitizeDocxHtmlClient(converted.value)
        if (cancelled) return

        if (!sanitized.trim()) {
          setStatus("empty")
          return
        }
        setHtml(sanitized)
        setStatus("ready")
      } catch (error: unknown) {
        if (cancelled || (error as { name?: string })?.name === "AbortError") return
        setErrorText(error instanceof Error && error.message ? error.message : "Не удалось прочитать документ DOCX.")
        setStatus("error")
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [file.url, file.size, attempt, initialBytes])

  if (status === "loading") return <ViewerLoading label="Открываем документ…" />
  if (status === "too_large") {
    return (
      <ViewerMessage
        file={file}
        kind="docx"
        title="Файл слишком большой для встроенного просмотра"
        text="Встроенный просмотр документов ограничен файлами до 8 МБ. Скачайте файл, чтобы открыть его на устройстве."
      />
    )
  }
  if (status === "error") {
    return (
      <ViewerMessage
        file={file}
        kind="docx"
        title="Не удалось открыть документ"
        text={errorText || "Попробуйте скачать файл и открыть его в редакторе."}
        onRetry={() => setAttempt((value) => value + 1)}
        isError
      />
    )
  }
  if (status === "empty") {
    return (
      <ViewerMessage
        file={file}
        kind="docx"
        title="Документ пуст или содержит только графику"
        text="Текстовое содержимое не обнаружено. Скачайте файл, чтобы открыть его в редакторе."
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="doc-viewer-docx">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:px-4">
        <span className="text-sm text-muted-foreground">Документ (DOCX) · локальный просмотр</span>
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={fontScale <= 0.8}
            aria-label="Уменьшить шрифт"
            onClick={() => setFontScale((value) => Math.max(0.8, Math.round((value - 0.1) * 10) / 10))}
          >
            <ZoomOut className="size-4" aria-hidden="true" />
          </Button>
          <span className="min-w-[3.5rem] text-center text-sm tabular-nums text-muted-foreground">
            {Math.round(fontScale * 100)}%
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={fontScale >= 1.5}
            aria-label="Увеличить шрифт"
            onClick={() => setFontScale((value) => Math.min(1.5, Math.round((value + 0.1) * 10) / 10))}
          >
            <ZoomIn className="size-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-label={`Содержимое документа ${viewerDisplayTitle(file)}`}
        className="min-h-0 flex-1 overflow-auto overscroll-contain p-3 sm:p-6"
      >
        <div
          className={cn(
            "mx-auto max-w-3xl rounded-xl border border-border bg-card p-5 text-foreground shadow-sm sm:p-8",
            "[&_h1]:mb-3 [&_h1]:mt-5 [&_h1]:text-xl [&_h1]:font-semibold [&_h1]:leading-snug",
            "[&_h2]:mb-2.5 [&_h2]:mt-5 [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:leading-snug",
            "[&_h3]:mb-2 [&_h3]:mt-4 [&_h3]:text-base [&_h3]:font-semibold",
            "[&_p]:mb-3 [&_p]:leading-relaxed [&_p]:break-words",
            "[&_ul]:mb-3 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-6",
            "[&_ol]:mb-3 [&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-6",
            "[&_blockquote]:my-3 [&_blockquote]:border-l-2 [&_blockquote]:border-brass [&_blockquote]:bg-[var(--surface-sunken)]/60 [&_blockquote]:px-4 [&_blockquote]:py-2",
            "[&_a]:text-primary [&_a]:underline [&_a]:underline-offset-4",
            "[&_img]:my-3 [&_img]:max-w-full [&_img]:rounded-lg [&_img]:border [&_img]:border-border",
            "[&_table]:my-4 [&_table]:block [&_table]:max-w-full [&_table]:overflow-x-auto [&_table]:border-collapse [&_table]:text-sm",
            "[&_th]:border [&_th]:border-border [&_th]:bg-[var(--surface-sunken)] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_th]:font-semibold",
            "[&_td]:border [&_td]:border-border [&_td]:px-3 [&_td]:py-2 [&_td]:align-top",
          )}
          style={{ fontSize: `${Math.round(fontScale * 16)}px` }}
          dangerouslySetInnerHTML={{ __html: html }}
        />
      </div>
    </div>
  )
}

/* ────────────────────── 3. XLSX / XLS / CSV (переиспользуем установленный xlsx) ────────────────────── */

type ParsedSheet = ParsedSpreadsheetSheet

function SpreadsheetInlineView({ file, initialBytes }: { file: InlineDocumentFile; initialBytes?: Uint8Array | null }) {
  const [status, setStatus] = useState<"loading" | "ready" | "too_large" | "error">("loading")
  const [errorText, setErrorText] = useState("")
  const [sheets, setSheets] = useState<ParsedSheet[]>([])
  const [activeSheet, setActiveSheet] = useState(0)
  const [attempt, setAttempt] = useState(0)
  const sourceFileName = viewerSourceFileName(file)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()

    void (async () => {
      setStatus("loading")
      setErrorText("")
      setSheets([])
      setActiveSheet(0)

      try {
        if (exceedsInlineOfficeLimit(file.size)) {
          if (!cancelled) setStatus("too_large")
          return
        }
        let bytes: Uint8Array
        if (attempt === 0 && initialBytes && initialBytes.byteLength > 0) {
          if (exceedsInlineOfficeLimit(initialBytes.byteLength)) {
            if (!cancelled) setStatus("too_large")
            return
          }
          bytes = initialBytes
        } else {
          const response = await fetch(withInlineQuery(file.url), {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          })
          if (!response.ok) {
            throw new Error(response.status === 404 ? "Таблица не найдена или недоступна." : "Не удалось загрузить таблицу.")
          }
          const readResult = await readOfficeResponseWithinLimit(response, MAX_INLINE_OFFICE_BYTES)
          if (cancelled) return
          if (readResult.kind === "too_large") {
            setStatus("too_large")
            return
          }
          bytes = readResult.bytes
        }
        if (cancelled) return

        const XLSX = await import("xlsx")
        const isCsv =
          extractFileExtension(sourceFileName) === "csv" || (file.mimeType ?? "").toLowerCase().includes("csv")
        const parsed = parseSpreadsheetPreview(
          XLSX,
          isCsv ? { kind: "csv", text: decodeCsvText(bytes) } : { kind: "binary", bytes },
        )

        if (cancelled) return
        setSheets(parsed)
        setActiveSheet(0)
        setStatus("ready")
      } catch (error: unknown) {
        if (cancelled || (error as { name?: string })?.name === "AbortError") return
        setErrorText(error instanceof Error && error.message ? error.message : "Не удалось прочитать таблицу.")
        setStatus("error")
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [file.url, file.size, sourceFileName, file.mimeType, attempt, initialBytes])

  if (status === "loading") return <ViewerLoading label="Открываем таблицу…" />
  if (status === "too_large") {
    return (
      <ViewerMessage
        file={file}
        kind="spreadsheet"
        title="Таблица слишком большая для встроенного просмотра"
        text="Встроенный просмотр таблиц ограничен файлами до 8 МБ. Скачайте файл, чтобы открыть таблицу целиком."
      />
    )
  }
  if (status === "error") {
    return (
      <ViewerMessage
        file={file}
        kind="spreadsheet"
        title="Не удалось открыть таблицу"
        text={errorText || "Скачайте файл, чтобы открыть его в табличном редакторе."}
        onRetry={() => setAttempt((value) => value + 1)}
        isError
      />
    )
  }

  const current = sheets[activeSheet] ?? null
  const headerRow = current?.rows[0] ?? []
  const bodyRows = current ? current.rows.slice(1) : []

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="doc-viewer-spreadsheet">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border bg-card px-3 py-2 sm:px-4">
        {sheets.length > 1 ? (
          <div
            role="tablist"
            aria-label="Листы книги"
            className="scroll-fade-x flex min-w-0 flex-1 snap-x snap-proximity items-center gap-1.5 pb-0.5"
          >
            {sheets.map((sheet, idx) => {
              const selected = idx === activeSheet
              return (
                <button
                  key={`${sheet.name}-${idx}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  data-testid={`doc-viewer-sheet-${idx}`}
                  onClick={() => setActiveSheet(idx)}
                  className={cn(
                    "inline-flex min-h-11 shrink-0 snap-start items-center whitespace-nowrap rounded-full border px-3.5 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 [@media(hover:hover)_and_(pointer:fine)]:min-h-10",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-background text-muted-foreground hover:bg-accent hover:text-foreground",
                  )}
                >
                  {sheet.name}
                </button>
              )
            })}
          </div>
        ) : (
          <span className="truncate text-sm font-medium text-foreground">{current?.name || "Таблица"}</span>
        )}
        {current ? (
          <span className="hidden shrink-0 text-xs text-muted-foreground tabular-nums sm:inline">
            Строк: {current.totalRows.toLocaleString("ru-RU")} · столбцов: {current.totalCols.toLocaleString("ru-RU")}
          </span>
        ) : null}
      </div>

      {!current || current.rows.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">
          На этом листе нет данных.
        </div>
      ) : (
        <div
          tabIndex={0}
          role="region"
          aria-label={`Лист «${current.name}» таблицы ${viewerDisplayTitle(file)}`}
          className="min-h-0 flex-1 overflow-auto overscroll-contain bg-card"
        >
          <div className="inline-block min-w-full overflow-clip bg-card">
            <table className="w-full border-separate border-spacing-0 text-sm">
              <thead>
                <tr>
                  <th
                    scope="col"
                    className="sticky left-0 top-0 z-30 w-12 border-b border-r border-border bg-[var(--surface-sunken)] px-2.5 py-2.5 text-right text-xs font-semibold tabular-nums text-muted-foreground"
                  >
                    №
                  </th>
                  {headerRow.map((cell, colIndex) => {
                    const label = cell || `Столбец ${colIndex + 1}`
                    const compactHeader = isNumericCellDisplay(label) || label.trim().length <= 18
                    return (
                      <th
                        key={colIndex}
                        scope="col"
                        className={cn(
                          "sticky top-0 z-20 border-b border-r border-border/80 bg-[var(--surface-sunken)] px-3 py-2.5 text-left font-semibold text-foreground last:border-r-0",
                          compactHeader ? "whitespace-nowrap" : "min-w-[9rem] max-w-[18rem]",
                          isNumericCellDisplay(label) && "text-right tabular-nums",
                        )}
                      >
                        <span className="block break-words">{label}</span>
                      </th>
                    )
                  })}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rowIndex) => (
                  <tr key={rowIndex} className="even:bg-[var(--surface-sunken)]/30">
                    <th
                      scope="row"
                      className="sticky left-0 z-10 border-b border-r border-border/80 bg-[var(--surface-sunken)] px-2.5 py-2 text-right text-xs font-normal tabular-nums text-muted-foreground"
                    >
                      {rowIndex + 2}
                    </th>
                    {row.map((cell, colIndex) => {
                      const numeric = isNumericCellDisplay(cell)
                      const compact = isCompactCellDisplay(cell)
                      return (
                        <td
                          key={colIndex}
                          className={cn(
                            "border-b border-r border-border/60 px-3 py-2 align-top text-foreground last:border-r-0",
                            numeric && "whitespace-nowrap text-right tabular-nums",
                            !numeric && (compact ? "whitespace-nowrap" : "min-w-[12rem] max-w-[20rem]"),
                          )}
                        >
                          <span className="block break-words">{cell}</span>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {current && (current.truncatedRows || current.truncatedCols) ? (
        <div className="shrink-0 border-t border-border bg-card px-3 py-2 text-xs text-muted-foreground tabular-nums sm:px-4">
          <span className="sm:hidden">
            Строк: {current.totalRows.toLocaleString("ru-RU")} · столбцов: {current.totalCols.toLocaleString("ru-RU")}.{" "}
          </span>
          Показаны первые {Math.min(current.totalRows, MAX_SPREADSHEET_ROWS)} строк и {Math.min(current.totalCols, MAX_SPREADSHEET_COLS)} столбцов. Скачайте файл, чтобы открыть таблицу целиком.
        </div>
      ) : current ? (
        <div className="shrink-0 border-t border-border bg-card px-3 py-1.5 text-xs text-muted-foreground tabular-nums sm:hidden">
          Строк: {current.totalRows.toLocaleString("ru-RU")} · столбцов: {current.totalCols.toLocaleString("ru-RU")}
        </div>
      ) : null}
    </div>
  )
}

/* ────────────────────── 4. Изображения (PNG, JPG, WEBP, GIF) с масштабом ────────────────────── */

function ImageInlineView({ file, initialBytes }: { file: InlineDocumentFile; initialBytes?: Uint8Array | null }) {
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading")
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [zoomMode, setZoomMode] = useState<"fit" | "custom">("fit")
  const [zoom, setZoom] = useState(1)
  const displayTitle = viewerDisplayTitle(file)
  const sourceFileName = viewerSourceFileName(file)

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()
    let createdUrl: string | null = null

    void (async () => {
      setStatus("loading")
      setZoomMode("fit")
      setZoom(1)

      try {
        let blob: Blob
        if (attempt === 0 && initialBytes && initialBytes.byteLength > 0) {
          const copy = initialBytes.slice()
          blob = new Blob([copy], { type: file.mimeType || "application/octet-stream" })
        } else {
          const response = await fetch(withInlineQuery(file.url), {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          })
          if (!response.ok) throw new Error(String(response.status))
          blob = await response.blob()
        }
        if (cancelled) return
        createdUrl = URL.createObjectURL(blob)
        setObjectUrl(createdUrl)
        setStatus("ready")
      } catch (error: unknown) {
        if (cancelled || (error as { name?: string })?.name === "AbortError") return
        setStatus("error")
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
      if (createdUrl) URL.revokeObjectURL(createdUrl)
      setObjectUrl(null)
    }
  }, [file.url, file.mimeType, attempt, initialBytes])

  if (status === "loading") return <ViewerLoading label="Загружаем изображение…" />
  if (status === "error" || !objectUrl) {
    return (
      <ViewerMessage
        file={file}
        kind="image"
        title="Не удалось показать изображение"
        text="Проверьте соединение и повторите. Файл можно скачать и открыть на устройстве."
        onRetry={() => setAttempt((value) => value + 1)}
        isError
      />
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="doc-viewer-image">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-card px-3 py-2 sm:px-4">
        <span className="text-sm text-muted-foreground">
          {formatDocumentKindLabel({ fileName: sourceFileName, mimeType: file.mimeType, detectedType: file.detectedType })}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={zoomMode === "custom" && zoom <= MIN_ZOOM}
            aria-label="Уменьшить масштаб"
            onClick={() => {
              setZoomMode("custom")
              setZoom((current) => clampZoom((zoomMode === "fit" ? 1 : current) - ZOOM_STEP))
            }}
          >
            <ZoomOut className="size-4" aria-hidden="true" />
          </Button>
          <span className="min-w-[4.5rem] text-center text-sm tabular-nums text-muted-foreground">
            {zoomMode === "fit" ? "По ширине" : `${Math.round(zoom * 100)}%`}
          </span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11"
            disabled={zoomMode === "custom" && zoom >= MAX_ZOOM}
            aria-label="Увеличить масштаб"
            onClick={() => {
              setZoomMode("custom")
              setZoom((current) => clampZoom((zoomMode === "fit" ? 1 : current) + ZOOM_STEP))
            }}
          >
            <ZoomIn className="size-4" aria-hidden="true" />
          </Button>
          <Button
            type="button"
            variant={zoomMode === "fit" ? "secondary" : "outline"}
            className="min-h-11 gap-1.5 px-3 text-sm"
            aria-pressed={zoomMode === "fit"}
            onClick={() => {
              setZoomMode("fit")
              setZoom(1)
            }}
          >
            <Maximize2 className="size-4" aria-hidden="true" />
            <span className="hidden sm:inline">По ширине</span>
          </Button>
        </div>
      </div>

      <div
        tabIndex={0}
        role="region"
        aria-label={`Изображение ${displayTitle}`}
        className="flex min-h-0 flex-1 items-center justify-center overflow-auto overscroll-contain p-3 sm:p-4"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- файл загружен защищённым запросом через blob: URL */}
        <img
          src={objectUrl}
          alt={displayTitle}
          data-testid="file-preview-image"
          className={cn(
            "rounded-lg border border-border bg-card shadow-xs",
            zoomMode === "fit" ? "max-h-full max-w-full object-contain" : "max-w-none",
          )}
          style={zoomMode === "custom" ? { width: `${Math.round(zoom * 100)}%`, height: "auto" } : undefined}
          onError={() => setStatus("error")}
        />
      </div>
    </div>
  )
}

/* ────────────────────── 5. Fallback-определение формата по Content-Type и magic bytes ────────────────────── */

type ProbeState =
  | { status: "probing" }
  | { status: "error"; message: string }
  | { status: "resolved"; kind: InlineViewerKind; file: InlineDocumentFile; bytes: Uint8Array }

function ProbedInlineView({
  file,
  onResolvedMeta,
}: {
  file: InlineDocumentFile
  onResolvedMeta?: (meta: ResolvedDocumentMeta) => void
}) {
  const [state, setState] = useState<ProbeState>({ status: "probing" })
  const [attempt, setAttempt] = useState(0)
  const onResolvedMetaRef = useRef(onResolvedMeta)

  useEffect(() => {
    onResolvedMetaRef.current = onResolvedMeta
  }, [onResolvedMeta])

  useEffect(() => {
    let cancelled = false
    const controller = new AbortController()

    void (async () => {
      setState({ status: "probing" })
      try {
        const response = await fetch(withInlineQuery(file.url), {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error(response.status === 404 ? "Файл не найден или недоступен." : "Не удалось загрузить файл.")
        }
        const contentType = response.headers.get("content-type")
        const headerFileName = parseContentDispositionFileName(response.headers.get("content-disposition"))
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (cancelled) return

        const effectiveFileName = file.fileName?.trim() || headerFileName || file.name
        const resolved = resolveInlineViewerKindFromResponse({
          fileName: effectiveFileName,
          contentType,
          bytes,
        })
        const enrichedFile: InlineDocumentFile = {
          ...file,
          fileName: file.fileName?.trim() || headerFileName || file.fileName,
          mimeType: resolved.mimeType || file.mimeType,
          size: typeof file.size === "number" ? file.size : bytes.byteLength,
        }
        onResolvedMetaRef.current?.({
          mimeType: enrichedFile.mimeType,
          fileName: enrichedFile.fileName,
          size: enrichedFile.size,
        })
        setState({ status: "resolved", kind: resolved.kind, file: enrichedFile, bytes })
      } catch (error: unknown) {
        if (cancelled || (error as { name?: string })?.name === "AbortError") return
        setState({
          status: "error",
          message: error instanceof Error && error.message ? error.message : "Не удалось загрузить файл.",
        })
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [file, attempt])

  if (state.status === "probing") {
    return <ViewerLoading label="Определяем формат документа…" />
  }
  if (state.status === "error") {
    return (
      <ViewerMessage
        file={file}
        kind="unsupported"
        title="Не удалось открыть документ"
        text={state.message}
        onRetry={() => setAttempt((value) => value + 1)}
        isError
      />
    )
  }

  if (state.kind === "pdf") return <PdfInlineView key={`${file.id}:pdf`} file={state.file} initialBytes={state.bytes} />
  if (state.kind === "docx") return <DocxInlineView key={`${file.id}:docx`} file={state.file} initialBytes={state.bytes} />
  if (state.kind === "spreadsheet") {
    return <SpreadsheetInlineView key={`${file.id}:spreadsheet`} file={state.file} initialBytes={state.bytes} />
  }
  if (state.kind === "image") return <ImageInlineView key={`${file.id}:image`} file={state.file} initialBytes={state.bytes} />

  return (
    <ViewerMessage
      file={state.file}
      kind="unsupported"
      title={viewerDisplayTitle(state.file)}
      text="Встроенный просмотр для этого формата не поддерживается. Вы можете скачать файл и открыть его на устройстве."
    />
  )
}

/* ────────────────────── Единый переиспользуемый компонент просмотра ────────────────────── */

export function InlineDocumentViewer({
  file,
  onResolvedMeta,
}: {
  file: InlineDocumentFile
  onResolvedMeta?: (meta: ResolvedDocumentMeta) => void
}) {
  const sourceFileName = viewerSourceFileName(file)
  const kind = useMemo(
    () =>
      resolveInlineViewerKind({
        fileName: sourceFileName,
        mimeType: file.mimeType,
        detectedType: file.detectedType,
        declaredType: file.declaredType,
        hint: file.hint,
      }),
    [sourceFileName, file.mimeType, file.detectedType, file.declaredType, file.hint],
  )
  const blockedActive = useMemo(
    () =>
      isActiveWebFile({
        fileName: sourceFileName,
        mimeType: file.mimeType,
        detectedType: file.detectedType,
        declaredType: file.declaredType,
      }),
    [sourceFileName, file.mimeType, file.detectedType, file.declaredType],
  )

  if (kind === "pdf") return <PdfInlineView key={file.id} file={file} />
  if (kind === "docx") return <DocxInlineView key={file.id} file={file} />
  if (kind === "spreadsheet") return <SpreadsheetInlineView key={file.id} file={file} />
  if (kind === "image") return <ImageInlineView key={file.id} file={file} />

  if (!blockedActive) {
    return <ProbedInlineView key={`${file.id}:${file.url}`} file={file} onResolvedMeta={onResolvedMeta} />
  }

  return (
    <ViewerMessage
      file={file}
      kind="unsupported"
      title={viewerDisplayTitle(file)}
      text="Встроенный просмотр для этого формата не поддерживается. Вы можете скачать файл и открыть его на устройстве."
    />
  )
}

/* ────────────────────── Единая модалка предпросмотра (с закреплённой шапкой и листанием) ────────────────────── */

export function InlineDocumentViewerDialog({
  files,
  index,
  onIndexChange,
}: {
  files: InlineDocumentFile[]
  index: number | null
  onIndexChange: (index: number | null) => void
}) {
  const file = index === null ? null : (files[index] ?? null)
  const [resolvedEntry, setResolvedEntry] = useState<{ key: string; meta: ResolvedDocumentMeta } | null>(null)
  const currentKey = file ? `${file.id}:${file.url}` : null
  const activeMeta = currentKey && resolvedEntry?.key === currentKey ? resolvedEntry.meta : null

  const effectiveFile = useMemo<InlineDocumentFile | null>(() => {
    if (!file) return null
    if (!activeMeta) return file
    return {
      ...file,
      mimeType: activeMeta.mimeType || file.mimeType,
      fileName: file.fileName?.trim() || activeMeta.fileName || file.fileName,
      size: typeof file.size === "number" ? file.size : activeMeta.size,
    }
  }, [file, activeMeta])

  const handleResolvedMeta = useCallback(
    (meta: ResolvedDocumentMeta) => {
      if (!currentKey) return
      setResolvedEntry({ key: currentKey, meta })
    },
    [currentKey],
  )

  const move = useCallback(
    (step: number) => {
      if (index === null || files.length < 2) return
      onIndexChange((index + step + files.length) % files.length)
    },
    [files.length, index, onIndexChange],
  )

  useEffect(() => {
    if (!file || files.length < 2) return
    const handler = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return
      if (event.key === "ArrowLeft") move(-1)
      if (event.key === "ArrowRight") move(1)
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [file, files.length, move])

  const displayTitle = effectiveFile ? viewerDisplayTitle(effectiveFile) : ""
  const downloadName = effectiveFile ? viewerDownloadAttribute(effectiveFile) : ""

  const subtitle = useMemo(() => {
    if (!effectiveFile) return ""
    const parts: string[] = []
    if (files.length > 1 && index !== null) {
      parts.push(`Файл ${index + 1} из ${files.length}`)
    }
    parts.push(
      formatDocumentKindLabel({
        fileName: viewerSourceFileName(effectiveFile),
        mimeType: effectiveFile.mimeType,
        detectedType: effectiveFile.detectedType,
        declaredType: effectiveFile.declaredType,
      }),
    )
    const size = formatDocumentSize(effectiveFile.size)
    if (size) parts.push(size)
    return parts.join(" · ")
  }, [effectiveFile, files.length, index])

  return (
    <Dialog open={file !== null} onOpenChange={(open) => (!open ? onIndexChange(null) : undefined)}>
      {file && effectiveFile ? (
        <DialogContent
          showCloseButton={false}
          className="flex h-[90dvh] w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl"
          data-testid="file-preview"
        >
          <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card px-3 py-2.5 sm:px-5">
            <div className="min-w-0 flex-1">
              <DialogTitle
                className="line-clamp-2 break-words [overflow-wrap:anywhere] text-sm font-semibold leading-snug text-foreground sm:line-clamp-1 sm:text-base"
                title={displayTitle}
              >
                {formatBreakableText(displayTitle)}
              </DialogTitle>
              <DialogDescription className="truncate text-xs text-muted-foreground tabular-nums">
                {subtitle}
              </DialogDescription>
            </div>
            {files.length > 1 ? (
              <div className="hidden shrink-0 items-center gap-1.5 sm:flex">
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="min-h-11 min-w-11"
                  onClick={() => move(-1)}
                  aria-label="Предыдущий файл"
                >
                  <ChevronLeft className="size-4" aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="min-h-11 min-w-11"
                  onClick={() => move(1)}
                  aria-label="Следующий файл"
                >
                  <ChevronRight className="size-4" aria-hidden="true" />
                </Button>
              </div>
            ) : null}
            <Button asChild variant="outline" className="min-h-11 min-w-11 shrink-0 gap-1.5 px-3">
              <a href={effectiveFile.url} download={downloadName} aria-label={`Скачать ${displayTitle}`} title="Скачать">
                <Download className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">Скачать</span>
              </a>
            </Button>
            <DialogClose asChild>
              <Button type="button" size="icon" variant="outline" className="min-h-11 min-w-11 shrink-0" aria-label="Закрыть просмотр">
                <X className="size-4" aria-hidden="true" />
              </Button>
            </DialogClose>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden bg-[var(--surface-sunken)]/55">
            <InlineDocumentViewer file={file} onResolvedMeta={handleResolvedMeta} />
          </div>
          {files.length > 1 && index !== null ? (
            <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-3 py-2 sm:hidden">
              <Button
                type="button"
                variant="outline"
                className="min-h-11 gap-1 px-3"
                onClick={() => move(-1)}
                aria-label="Предыдущий файл"
              >
                <ChevronLeft className="size-4" aria-hidden="true" />
                <span>Назад</span>
              </Button>
              <span className="text-xs font-medium text-muted-foreground tabular-nums">
                Файл {index + 1} из {files.length}
              </span>
              <Button
                type="button"
                variant="outline"
                className="min-h-11 gap-1 px-3"
                onClick={() => move(1)}
                aria-label="Следующий файл"
              >
                <span>Далее</span>
                <ChevronRight className="size-4" aria-hidden="true" />
              </Button>
            </div>
          ) : null}
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
