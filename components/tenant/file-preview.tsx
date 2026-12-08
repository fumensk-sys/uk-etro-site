"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileText, RotateCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { MobilePdfPreview } from "@/components/ui/mobile-pdf-preview"
import { Spinner } from "@/components/ui/spinner"

// Предпросмотр вложений без скачивания (экран 3, ТЗ 3.1.4 и 3.4): фото и PDF открываются в диалоге,
// остальные типы получают кнопку «Скачать». Файлы берём только по адресу из API (downloadUrl / fileUrl),
// сами адреса не собираем. SVG и HTML в DOM не вставляем: тип определяем по имени, MIME и подсказке сервера.
export type PreviewKind = "image" | "pdf" | "other"

export type PreviewFile = {
  id: string
  url: string
  name: string
  kind: PreviewKind
}

const IMAGE_MIMES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif"])

export function previewKindOf(name: string, hint?: string | null, mime?: string | null): PreviewKind {
  const type = (mime ?? "").split(";")[0]!.trim().toLowerCase()
  if (type === "application/pdf") return "pdf"
  if (IMAGE_MIMES.has(type)) return "image"
  if (/\.pdf$/i.test(name)) return "pdf"
  if (/\.(jpe?g|png|webp|gif)$/i.test(name)) return "image"
  // Вложения заявок Этапа 1 отдают kind: "image" только для JPG и PNG.
  if (hint === "image" && !/\.(svg|html?|xml)$/i.test(name)) return "image"
  return "other"
}

/** Адрес для встроенного просмотра: сервер отдаёт PDF и растровые фото inline, остальное всегда вложением. */
function inlineUrl(url: string): string {
  return `${url}${url.includes("?") ? "&" : "?"}inline=1`
}

/**
 * Встроенный просмотр PDF честно работает только на устройствах с точным указателем.
 * iOS/iPadOS (в том числе Chrome — это тот же WebKit) рисует в iframe лишь первую страницу без прокрутки,
 * Android-браузеры часто предлагают скачать файл. На тач-устройствах отдаём карточку с кнопкой «Открыть PDF»:
 * системный просмотрщик покажет все страницы.
 */
function canInlinePdf() {
  const touch = window.matchMedia("(pointer: coarse)").matches
  const ios =
    /iP(hone|ad|od)/.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  const android = /Android/.test(navigator.userAgent)
  return !touch && !ios && !android
}

function PdfFrame({ file }: { file: PreviewFile }) {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading")
  const [blobUrl, setBlobUrl] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [inline, setInline] = useState<boolean | null>(null)
  const created = useRef<string | null>(null)

  // eslint-disable-next-line react-hooks/set-state-in-effect -- решение зависит от navigator, только на клиенте
  useEffect(() => setInline(canInlinePdf()), [])

  // Ответ файла приходит с CSP sandbox: встроенный просмотрщик PDF в браузере его блокирует. Поэтому файл
  // читается тем же запросом с cookie сессии и показывается через blob: своего origin.
  useEffect(() => {
    if (inline !== true) return
    const controller = new AbortController()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- запрос стартует при открытии файла
    setState("loading")
    fetch(inlineUrl(file.url), { credentials: "same-origin", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(String(response.status))
        const blob = await response.blob()
        const next = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }))
        created.current = next
        setBlobUrl(next)
        setState("ready")
      })
      .catch((error: unknown) => {
        if ((error as { name?: string }).name !== "AbortError") setState("failed")
      })
    return () => {
      controller.abort()
      if (created.current) URL.revokeObjectURL(created.current)
      created.current = null
      setBlobUrl(null)
    }
  }, [file.url, attempt, inline])

  // До гидратации — нейтральная заглушка, чтобы десктоп не мигал карточкой
  if (inline === null) {
    return <div className="h-full w-full animate-pulse bg-muted/40" aria-hidden="true" />
  }
  // На телефоне пробуем серверный постраничный WebP-предпросмотр с плавным fallback на «Открыть PDF».
  if (inline !== true) {
    return (
      <div className="h-full overflow-y-auto p-3 sm:p-4">
        <MobilePdfPreview fileName={file.name} fileUrl={file.url} openHref={inlineUrl(file.url)} />
      </div>
    )
  }
  if (state === "failed") {
    return (
      <PreviewMessage
        title="Не удалось открыть PDF"
        text="Проверьте соединение и повторите. Файл можно скачать и открыть на устройстве."
        onRetry={() => setAttempt((value) => value + 1)}
        file={file}
      />
    )
  }
  return (
    <div className="relative h-full w-full">
      {state === "loading" ? (
        <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <Spinner aria-label="Загрузка документа" /> Загружаем документ
        </div>
      ) : null}
      {blobUrl ? <iframe src={blobUrl} title={`Предпросмотр: ${file.name}`} className="h-full w-full border-0 bg-card" data-testid="file-preview-pdf" /> : null}
    </div>
  )
}

function PreviewMessage({
  title,
  text,
  onRetry,
  openHref,
  file,
}: {
  title: string
  text: string
  onRetry?: () => void
  /** Прямой inline-адрес файла: открыть в системном просмотрщике (телефон). */
  openHref?: string
  file: PreviewFile
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-6 text-center" role={onRetry ? "alert" : undefined}>
      <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <FileText className="size-6" aria-hidden="true" />
      </span>
      <div className="max-w-sm space-y-1">
        <p className="font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      <div className="flex flex-wrap justify-center gap-2">
        {onRetry ? (
          <Button type="button" variant="outline" size="lg" onClick={onRetry}>
            <RotateCw /> Повторить
          </Button>
        ) : null}
        {openHref ? (
          <Button asChild size="lg">
            <a href={openHref} target="_blank" rel="noopener">
              <ExternalLink /> Открыть PDF
            </a>
          </Button>
        ) : null}
        <Button asChild size="lg" variant={openHref ? "outline" : "default"}>
          <a href={file.url} download={file.name}>
            <Download /> Скачать
          </a>
        </Button>
      </div>
    </div>
  )
}

function ImageView({ file }: { file: PreviewFile }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return <PreviewMessage title="Не удалось показать фото" text="Файл можно скачать и открыть на устройстве." file={file} />
  }
  return (
    <div className="flex h-full w-full items-center justify-center overflow-auto p-2 sm:p-4">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={file.url}
        alt={file.name}
        className="max-h-full max-w-full rounded-md object-contain"
        onError={() => setFailed(true)}
        data-testid="file-preview-image"
      />
    </div>
  )
}

/**
 * Диалог просмотра. files — все файлы блока (листание стрелками и кнопками), index — открытый (null — закрыт).
 * Закрытие: Esc, клик вне диалога и кнопка «Закрыть»; фокус возвращается на кнопку, открывшую просмотр.
 */
export function FilePreviewDialog({
  files,
  index,
  onIndexChange,
}: {
  files: PreviewFile[]
  index: number | null
  onIndexChange: (index: number | null) => void
}) {
  const file = index === null ? null : (files[index] ?? null)
  const move = useCallback(
    (step: number) => {
      if (index === null || files.length < 2) return
      onIndexChange((index + step + files.length) % files.length)
    },
    [files.length, index, onIndexChange],
  )

  useEffect(() => {
    if (!file) return
    const handler = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") move(-1)
      if (event.key === "ArrowRight") move(1)
    }
    window.addEventListener("keydown", handler)
    return () => window.removeEventListener("keydown", handler)
  }, [file, move])

  return (
    <Dialog open={file !== null} onOpenChange={(open) => (open ? undefined : onIndexChange(null))}>
      {file ? (
        <DialogContent
          showCloseButton={false}
          className="flex h-[88dvh] w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
          data-testid="file-preview"
        >
          <div className="flex items-center gap-2 border-b bg-background/90 p-2 backdrop-blur-md sm:px-4">
            <div className="min-w-0 flex-1">
              <DialogTitle className="truncate text-base">{file.name}</DialogTitle>
              <DialogDescription className="text-xs tabular-nums">
                {files.length > 1 ? `Файл ${(index ?? 0) + 1} из ${files.length}` : "Предпросмотр файла"}
              </DialogDescription>
            </div>
            {files.length > 1 ? (
              <>
                <Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" onClick={() => move(-1)} aria-label="Предыдущий файл">
                  <ChevronLeft />
                </Button>
                <Button type="button" variant="outline" size="icon" className="min-h-11 min-w-11" onClick={() => move(1)} aria-label="Следующий файл">
                  <ChevronRight />
                </Button>
              </>
            ) : null}
            <Button asChild variant="outline" size="icon" className="min-h-11 min-w-11">
              <a href={file.url} download={file.name} aria-label={`Скачать ${file.name}`} title="Скачать">
                <Download />
              </a>
            </Button>
            <DialogClose asChild>
              <Button type="button" size="icon" className="min-h-11 min-w-11" aria-label="Закрыть просмотр">
                <X />
              </Button>
            </DialogClose>
          </div>
          <div className="min-h-0 flex-1 bg-muted/50">
            {file.kind === "image" ? <ImageView key={file.id} file={file} /> : null}
            {file.kind === "pdf" ? <PdfFrame key={file.id} file={file} /> : null}
            {file.kind === "other" ? (
              <PreviewMessage title="Просмотр недоступен" text="Документы этого типа открываются на устройстве после скачивания." file={file} />
            ) : null}
          </div>
        </DialogContent>
      ) : null}
    </Dialog>
  )
}
