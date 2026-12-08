"use client"

import { useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

type PreviewMeta = {
  available: boolean
  pageCount?: number
  totalPages?: number
  truncated?: boolean
}

const SUPPORTED_PREVIEW_PATHS = [
  /^\/api\/files\/[^/?#]+$/,
  /^\/api\/mail\/messages\/[^/?#]+\/attachments\/[^/?#]+$/,
]

/** Возвращает серверный адрес постраничного WebP-предпросмотра для поддерживаемых маршрутов. */
export function pdfPreviewBaseUrl(fileUrl: string): string | null {
  const pathOnly = fileUrl.split("?")[0]?.split("#")[0] ?? ""
  if (!SUPPORTED_PREVIEW_PATHS.some((pattern) => pattern.test(pathOnly))) return null
  return `${pathOnly}/preview`
}

interface MobilePdfPreviewProps {
  fileName: string
  fileUrl: string
  openHref: string
  sizeLabel?: string
}

/**
 * Мобильный предпросмотр PDF: запрашивает у сервера страницы в WebP (`/preview?meta=1` и `?page=N`).
 * Если серверный рендерер (`poppler-utils`) не установлен или страница не загрузилась,
 * плавно показывает карточку с кнопкой «Открыть PDF» без ошибок в консоли.
 */
export function MobilePdfPreview({ fileName, fileUrl, openHref, sizeLabel }: MobilePdfPreviewProps) {
  const previewBase = useMemo(() => pdfPreviewBaseUrl(fileUrl), [fileUrl])
  const [status, setStatus] = useState<"checking" | "ready" | "fallback">(previewBase ? "checking" : "fallback")
  const [pageCount, setPageCount] = useState(0)
  const [totalPages, setTotalPages] = useState(0)
  const [truncated, setTruncated] = useState(false)
  const [page, setPage] = useState(1)
  const [pageLoading, setPageLoading] = useState(true)

  useEffect(() => {
    if (!previewBase) return
    let cancelled = false
    const controller = new AbortController()

    void (async () => {
      try {
        const response = await fetch(`${previewBase}?meta=1`, {
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
        })
        if (!response.ok) {
          if (!cancelled) setStatus("fallback")
          return
        }
        const data = (await response.json().catch(() => null)) as PreviewMeta | null
        if (cancelled) return
        if (data?.available && typeof data.pageCount === "number" && data.pageCount > 0) {
          setPageCount(data.pageCount)
          setTotalPages(typeof data.totalPages === "number" ? data.totalPages : data.pageCount)
          setTruncated(Boolean(data.truncated))
          setPage(1)
          setPageLoading(true)
          setStatus("ready")
        } else {
          setStatus("fallback")
        }
      } catch {
        if (!cancelled) setStatus("fallback")
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
    }
  }, [previewBase])

  if (status === "checking") {
    return (
      <div className="flex min-h-56 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
        <Spinner aria-label="Подготовка предпросмотра документа" />
        <span>Подготавливаем предпросмотр…</span>
      </div>
    )
  }

  if (status === "ready" && previewBase && pageCount > 0) {
    const pageSrc = `${previewBase}?page=${page}`
    return (
      <div className="flex h-full flex-col gap-3 p-3 sm:p-4" data-testid="pdf-mobile-pages">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-card px-3 py-2">
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="min-h-11 min-w-11"
              disabled={page <= 1}
              aria-label="Предыдущая страница"
              onClick={() => {
                setPageLoading(true)
                setPage((current) => Math.max(1, current - 1))
              }}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden="true" />
            </Button>
            <span className="px-1 text-sm font-medium tabular-nums text-foreground" aria-live="polite">
              Стр. {page} из {pageCount}
            </span>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="min-h-11 min-w-11"
              disabled={page >= pageCount}
              aria-label="Следующая страница"
              onClick={() => {
                setPageLoading(true)
                setPage((current) => Math.min(pageCount, current + 1))
              }}
            >
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button asChild variant="outline" className="min-h-11">
              <a href={openHref} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                Открыть PDF
              </a>
            </Button>
          </div>
        </div>

        <div className="relative flex min-h-64 flex-1 items-center justify-center overflow-auto rounded-xl border border-border bg-surface-sunken/70 p-2">
          {pageLoading ? (
            <div className="absolute inset-0 flex items-center justify-center gap-2 bg-surface-sunken/60 text-sm text-muted-foreground">
              <Spinner aria-label="Загрузка страницы" />
              <span>Загрузка страницы…</span>
            </div>
          ) : null}
          {/* eslint-disable-next-line @next/next/no-img-element -- защищённый серверный WebP-превью */}
          <img
            src={pageSrc}
            alt={`${fileName} — страница ${page} из ${pageCount}`}
            data-testid="pdf-mobile-page-image"
            className="max-h-[60vh] w-full rounded-md object-contain"
            onLoad={() => setPageLoading(false)}
            onError={() => {
              setPageLoading(false)
              setStatus("fallback")
            }}
          />
        </div>

        {truncated ? (
          <p className="text-center text-xs text-muted-foreground tabular-nums">
            В предпросмотре показаны первые {pageCount} из {totalPages} страниц — нажмите «Открыть PDF», чтобы увидеть документ целиком.
          </p>
        ) : null}
      </div>
    )
  }

  return (
    <div
      data-testid="pdf-mobile-fallback"
      className="flex h-full flex-col items-center justify-center gap-4 rounded-xl border border-border bg-background/60 p-6 text-center"
    >
      <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
        <FileText className="size-6" />
      </span>
      <div className="min-w-0 max-w-sm space-y-1">
        <p className="break-words font-medium text-foreground">{fileName}</p>
        {sizeLabel ? (
          <p className="text-sm text-muted-foreground tabular-nums">PDF-документ · {sizeLabel}</p>
        ) : null}
        <p className="pt-1 text-sm text-muted-foreground">
          На мобильных устройствах документ открывается в системном просмотрщике — со всеми страницами, масштабом и печатью.
        </p>
      </div>
      <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
        <Button asChild size="lg" className="min-h-11 w-full sm:w-auto">
          <a href={openHref} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" />
            Открыть PDF
          </a>
        </Button>
        <Button asChild size="lg" variant="outline" className="min-h-11 w-full sm:w-auto">
          <a href={fileUrl} download={fileName}>
            <Download aria-hidden="true" />
            Скачать
          </a>
        </Button>
      </div>
    </div>
  )
}
