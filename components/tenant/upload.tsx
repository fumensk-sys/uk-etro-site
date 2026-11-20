"use client"

import { useEffect, useRef, useState } from "react"
import { Camera, CircleCheck, FileText, Paperclip, RotateCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { cn } from "@/lib/utils"

// Загрузка фото и документов арендатора (ТЗ 3.1.4, 4.2): выбор с камеры или из файлов, проверка до отправки,
// миниатюры, прогресс по каждому файлу и «Повторить» при ошибке. Лимиты — как у POST /api/requests/[id]/attachments:
// до 10 файлов в заявке, до 10 МБ, JPG, PNG, PDF, DOCX; окончательно тип проверяет сервер по содержимому.
export const MAX_FILES = 10
export const MAX_FILE_SIZE = 10 * 1024 * 1024
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
export const FILES_ACCEPT = `image/jpeg,image/png,application/pdf,${DOCX_MIME},.jpg,.jpeg,.png,.pdf,.docx`
const ALLOWED_EXTENSION = /\.(jpe?g|png|pdf|docx)$/i
const isImage = (file: File) => /\.(jpe?g|png)$/i.test(file.name) || file.type === "image/jpeg" || file.type === "image/png"

export type UploadStatus = "ready" | "uploading" | "done" | "failed"

export type UploadItem = {
  key: string
  file: File
  status: UploadStatus
  /** 0-100, только во время загрузки */
  progress: number
  error?: string
}

let counter = 0
export function createUploadItem(file: File): UploadItem {
  counter += 1
  return { key: `${Date.now()}-${counter}-${file.name}`, file, status: "ready", progress: 0 }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024)).toLocaleString("ru-RU")} КБ`
  return `${(bytes / (1024 * 1024)).toLocaleString("ru-RU", { maximumFractionDigits: 1 })} МБ`
}

/** Проверка выбранных файлов до отправки: что не подошло, называем по имени и причине, а не отбрасываем молча. */
export function validateIncoming(incoming: File[], currentCount: number): { accepted: File[]; problems: string[] } {
  const problems: string[] = []
  const valid = incoming.filter((file) => {
    if (!ALLOWED_EXTENSION.test(file.name)) {
      problems.push(`«${file.name}»: допустимы фото JPG и PNG и документы PDF и DOCX.`)
      return false
    }
    if (file.size === 0) {
      problems.push(`«${file.name}»: файл пустой.`)
      return false
    }
    if (file.size > MAX_FILE_SIZE) {
      problems.push(`«${file.name}»: файл больше 10 МБ.`)
      return false
    }
    return true
  })
  const accepted = valid.slice(0, Math.max(MAX_FILES - currentCount, 0))
  const skipped = valid.slice(accepted.length)
  if (skipped.length > 0) {
    problems.push(
      `К заявке можно приложить не больше ${MAX_FILES} файлов. Не добавлены: ${skipped.map((file) => `«${file.name}»`).join(", ")}.`,
    )
  }
  return { accepted, problems }
}

export type UploadResult<T> = { ok: true; data: T } | { ok: false; error: string }

/** Отправка файла с прогрессом (fetch не отдаёт прогресс загрузки). Обрыв связи — ошибка, а не исключение. */
export function uploadFile<T>(
  url: string,
  file: File,
  onProgress: (percent: number) => void,
  options: { fields?: Record<string, string>; headers?: Record<string, string> } = {},
): Promise<UploadResult<T>> {
  return new Promise((resolve) => {
    const request = new XMLHttpRequest()
    request.open("POST", url)
    request.responseType = "text"
    for (const [name, value] of Object.entries(options.headers ?? {})) request.setRequestHeader(name, value)
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)))
    }
    request.onerror = () => resolve({ ok: false, error: "нет связи, файл не загружен" })
    request.ontimeout = () => resolve({ ok: false, error: "сервер не ответил, файл не загружен" })
    request.onload = () => {
      let data: unknown = {}
      try {
        data = JSON.parse(request.responseText || "{}")
      } catch {
        data = {}
      }
      if (request.status >= 200 && request.status < 300) resolve({ ok: true, data: data as T })
      else resolve({ ok: false, error: (data as { error?: string }).error || "не удалось загрузить" })
    }
    const form = new FormData()
    for (const [name, value] of Object.entries(options.fields ?? {})) form.append(name, value)
    form.append("file", file)
    request.send(form)
  })
}

/** Две крупные кнопки: снять на камеру или выбрать файлы. Оба input живут в DOM, чтобы их находили тесты. */
export function FilePicker({
  onPick,
  disabled,
  filesTestId,
  cameraTestId,
  hint,
  compact,
}: {
  onPick: (files: File[]) => void
  disabled?: boolean
  filesTestId?: string
  cameraTestId?: string
  hint?: string
  compact?: boolean
}) {
  const filesInput = useRef<HTMLInputElement>(null)
  const cameraInput = useRef<HTMLInputElement>(null)
  const handle = (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ""
    if (files.length > 0) onPick(files)
  }
  return (
    <div className={cn("rounded-xl border border-dashed bg-card/60 p-4", compact ? "space-y-3" : "space-y-4 sm:p-5")}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Button type="button" variant="outline" size="lg" disabled={disabled} onClick={() => cameraInput.current?.click()}>
          <Camera /> Сфотографировать
        </Button>
        <Button type="button" variant="outline" size="lg" disabled={disabled} onClick={() => filesInput.current?.click()}>
          <Paperclip /> Выбрать файлы
        </Button>
      </div>
      <input
        ref={cameraInput}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Сделать фото камерой"
        disabled={disabled}
        onChange={handle}
        data-testid={cameraTestId}
      />
      <input
        ref={filesInput}
        type="file"
        multiple
        accept={FILES_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-label="Выбрать фото и документы"
        disabled={disabled}
        onChange={handle}
        data-testid={filesTestId}
      />
      <p className="text-xs text-muted-foreground">
        {hint ?? `До ${MAX_FILES} файлов: JPG, PNG, PDF или DOCX, не больше 10 МБ каждый.`}
      </p>
    </div>
  )
}

function Thumb({ file }: { file: File }) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!isImage(file)) return
    const url = URL.createObjectURL(file)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- миниатюра создаётся из выбранного файла
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return (
    <span className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-muted text-muted-foreground">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={`Миниатюра: ${file.name}`} className="size-full object-cover" />
      ) : (
        <FileText className="size-6" aria-hidden="true" />
      )}
    </span>
  )
}

/** Список выбранных или загружаемых файлов: миниатюра, размер, прогресс, ошибка с «Повторить». */
export function UploadList({
  items,
  onRemove,
  onRetry,
  busy,
}: {
  items: UploadItem[]
  onRemove?: (key: string) => void
  onRetry?: (key: string) => void
  busy?: boolean
}) {
  if (items.length === 0) return null
  return (
    <ul className="space-y-2" data-testid="upload-list">
      {items.map((item) => (
        <li
          key={item.key}
          className={cn("flex items-center gap-3 rounded-xl border bg-card p-2", item.status === "failed" && "border-destructive/40")}
          data-status={item.status}
        >
          <Thumb file={item.file} />
          <div className="min-w-0 flex-1 space-y-1">
            <p className="truncate text-sm font-medium">{item.file.name}</p>
            <p className="text-xs tabular-nums text-muted-foreground">{formatFileSize(item.file.size)}</p>
            {item.status === "uploading" ? (
              <div className="flex items-center gap-2">
                <Progress value={item.progress} className="h-1.5 flex-1" aria-label={`Загрузка файла ${item.file.name}`} />
                <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{item.progress}%</span>
              </div>
            ) : null}
            {item.status === "done" ? (
              <p className="flex items-center gap-1 text-xs text-success">
                <CircleCheck className="size-3.5" aria-hidden="true" /> Загружен
              </p>
            ) : null}
            {item.status === "failed" ? (
              <p className="text-xs text-destructive" role="alert">
                Ошибка: {item.error || "не удалось загрузить"}
              </p>
            ) : null}
          </div>
          {item.status === "failed" && onRetry ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onRetry(item.key)} disabled={busy}>
              <RotateCw /> Повторить
            </Button>
          ) : null}
          {onRemove && item.status !== "uploading" && item.status !== "done" ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="min-h-11 min-w-11"
              onClick={() => onRemove(item.key)}
              disabled={busy}
              aria-label={`Убрать файл ${item.file.name}`}
            >
              <X />
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}
