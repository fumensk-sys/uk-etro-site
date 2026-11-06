"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Camera, ImagePlus, Loader2, RotateCcw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { readErrorResponse } from "@/lib/employee/client-errors"
import { compressImage } from "@/lib/employee/compress-image"
import { PHOTO_STAGE_LABELS } from "@/lib/employee/photos"
import { cn } from "@/lib/utils"
import { setPendingUploads } from "./upload-store"

type Stage = "before" | "after"
export type ReportPhoto = { id: string; url: string; mine: boolean }

type Item = {
  key: string
  stage: Stage
  name: string
  file: File
  preview: string
  blob?: Blob
  state: "uploading" | "error" | "saved"
  error?: string
  photoId?: string
}

function newKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * Фотоотчёт исполнителя (ТЗ 3.2.4): фото «до» и «после» с камеры или из галереи. Пока фото не сохранено
 * на сервере, плитка показывает «Загружается» или «Не загрузилось» и в отчёт не идёт: кнопка «Завершить»
 * ждёт загрузки (upload-store). Повтор отправляет тот же ключ — фото не задвоится.
 */
export function PhotoReport({
  taskId,
  editable,
  required,
  photos,
  freshAfter = null,
}: {
  taskId: string
  editable: boolean
  required: { before: boolean; after: boolean }
  photos: { before: ReportPhoto[]; after: ReportPhoto[] }
  /** Сохранённые фото «после», снятые после возврата на доработку; null — задание не на доработке. */
  freshAfter?: number | null
}) {
  const router = useRouter()
  const [items, setItems] = useState<Item[]>([])
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busyDelete, setBusyDelete] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  // Доступность (ревью чата 7, п. 13): фокус переходит на «Убрать» в подтверждении, а после «Нет» —
  // обратно на крестик того же фото.
  const sectionRef = useRef<HTMLElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<string | null>(null)
  // Источник правды для плиток: обработчики меняют его и копируют в состояние для отрисовки.
  // Очередь загрузок читает отсюда, а не из замкнутого в функции состояния.
  const itemsRef = useRef<Item[]>([])

  // Сохранённое фото, которое уже пришло с сервера, показываем из props, а локальную плитку прячем.
  const savedIds = new Set([...photos.before, ...photos.after].map((photo) => photo.id))
  const unsaved = items.filter((item) => item.state !== "saved").length

  useEffect(() => {
    setPendingUploads(taskId, unsaved)
  }, [taskId, unsaved])

  useEffect(
    () => () => {
      setPendingUploads(taskId, 0)
      for (const item of itemsRef.current) URL.revokeObjectURL(item.preview)
    },
    [taskId],
  )

  useEffect(() => {
    if (confirm) {
      confirmRef.current?.focus()
      return
    }
    const photoId = returnFocus.current
    returnFocus.current = null
    if (photoId) sectionRef.current?.querySelector<HTMLButtonElement>(`[data-photo-remove="${CSS.escape(photoId)}"]`)?.focus()
  }, [confirm])

  function cancelConfirm(photoId: string) {
    returnFocus.current = photoId
    setConfirm(null)
  }

  function patch(key: string, next: Partial<Item>) {
    itemsRef.current = itemsRef.current.map((item) => (item.key === key ? { ...item, ...next } : item))
    setItems(itemsRef.current)
  }

  async function upload(key: string) {
    const item = itemsRef.current.find((entry) => entry.key === key)
    if (!item) return
    patch(key, { state: "uploading", error: undefined })
    try {
      const blob = item.blob ?? (await compressImage(item.file))
      if (!item.blob) patch(key, { blob })
      const form = new FormData()
      form.set("stage", item.stage)
      form.set("idempotencyKey", item.key)
      form.set("file", blob, item.name)
      const response = await fetch(`/api/employee/tasks/${encodeURIComponent(taskId)}/photos`, { method: "POST", body: form })
      if (!response.ok) {
        patch(key, { state: "error", error: await readErrorResponse(response, "Не удалось загрузить фото.") })
        return
      }
      const data = (await response.json()) as { photo: { id: string } }
      patch(key, { state: "saved", photoId: data.photo.id })
      router.refresh()
    } catch {
      patch(key, { state: "error", error: "Нет связи. Повторите — фото не задвоится." })
    }
  }

  function enqueue(key: string) {
    queue.current = queue.current.then(() => upload(key))
  }

  function add(stage: Stage, files: FileList | null) {
    if (!files || files.length === 0) return
    const added: Item[] = Array.from(files).map((file) => ({
      key: newKey(),
      stage,
      name: file.name || `${stage}.jpg`,
      file,
      preview: URL.createObjectURL(file),
      state: "uploading",
    }))
    itemsRef.current = [...itemsRef.current, ...added]
    setItems(itemsRef.current)
    for (const item of added) enqueue(item.key)
  }

  function drop(key: string) {
    const item = items.find((entry) => entry.key === key)
    if (item) URL.revokeObjectURL(item.preview)
    itemsRef.current = itemsRef.current.filter((entry) => entry.key !== key)
    setItems(itemsRef.current)
  }

  async function remove(photoId: string) {
    setBusyDelete(photoId)
    setDeleteError(null)
    try {
      const response = await fetch(`/api/employee/tasks/${encodeURIComponent(taskId)}/photos/${encodeURIComponent(photoId)}`, { method: "DELETE" })
      if (!response.ok && response.status !== 404) {
        setDeleteError(await readErrorResponse(response, "Не удалось убрать фото."))
        return
      }
      setConfirm(null)
      router.refresh()
    } catch {
      setDeleteError("Нет связи. Попробуйте ещё раз.")
    } finally {
      setBusyDelete(null)
    }
  }

  const needs = [required.before ? "до начала работ" : null, required.after ? "после выполнения" : null].filter(Boolean)
  const rework = freshAfter !== null

  return (
    <section ref={sectionRef} aria-labelledby="photos" data-testid="photo-report" className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4">
      <div>
        <h2 id="photos" className="text-sm font-semibold">
          Фотоотчёт
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {needs.length > 0 ? `Обязательные фото: ${needs.join(" и ")}.` : "Фото по этому виду работ не обязательны."}
          {rework && " После возврата на доработку нужно новое фото «после»: прежние остаются в отчёте."}
          {!editable && " Фото добавляются после принятия задания и до его завершения."}
        </p>
      </div>
      {(["before", "after"] as const).map((stage) => {
        const saved = photos[stage]
        const local = items.filter((item) => item.stage === stage && !(item.photoId && savedIds.has(item.photoId)))
        const total = saved.length + local.filter((item) => item.state === "saved").length
        // Загруженные сейчас фото — новые: снятые после возврата, пока страница не обновилась.
        const fresh = stage === "after" && rework ? (freshAfter ?? 0) + local.filter((item) => item.state === "saved").length : null
        return (
          <div key={stage} data-testid={`photo-stage-${stage}`} className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-medium">
                {PHOTO_STAGE_LABELS[stage]}
                {fresh !== null ? (
                  <span data-testid="photo-rework" className={cn("ml-2 text-xs font-semibold", fresh > 0 ? "text-success" : "text-destructive")}>
                    {fresh > 0 ? "есть новое" : "нужно новое"}
                  </span>
                ) : (
                  required[stage] && (
                    <span className={cn("ml-2 text-xs font-semibold", total > 0 ? "text-success" : "text-destructive")}>
                      {total > 0 ? "есть" : "обязательно"}
                    </span>
                  )
                )}
              </h3>
              <span className="text-xs text-muted-foreground tabular-nums">{total} фото</span>
            </div>
            {(saved.length > 0 || local.length > 0) && (
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2">
                {saved.map((photo, index) => {
                  const name = `${PHOTO_STAGE_LABELS[stage]}: фото ${index + 1}`
                  return (
                    <li key={photo.id} data-testid="photo-saved" className="relative aspect-square overflow-hidden rounded-xl bg-muted">
                      <a href={photo.url} target="_blank" rel="noreferrer" className="block h-full w-full">
                        {/* Превью из закрытого хранилища: next/image не нужен, файл отдаёт /api/files. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photo.url} alt={name} loading="lazy" className="h-full w-full object-cover" />
                      </a>
                      {editable && photo.mine && confirm !== photo.id && (
                        <button
                          type="button"
                          aria-label={`Убрать: ${name.toLowerCase()}`}
                          data-photo-remove={photo.id}
                          className="absolute right-1 top-1 inline-flex h-8 w-8 items-center justify-center rounded-full bg-background/90 text-foreground shadow"
                          onClick={() => setConfirm(photo.id)}
                        >
                          <X className="h-4 w-4" aria-hidden />
                        </button>
                      )}
                      {confirm === photo.id && (
                        <div
                          role="group"
                          aria-label={`Убрать ${name.toLowerCase()}?`}
                          className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-background/90 p-1.5 text-center text-xs"
                          onKeyDown={(event) => {
                            if (event.key === "Escape" && busyDelete !== photo.id) cancelConfirm(photo.id)
                          }}
                        >
                          <span className="font-semibold" aria-hidden>
                            Убрать фото?
                          </span>
                          <div className="flex gap-1.5">
                            <Button
                              ref={confirmRef}
                              type="button"
                              size="sm"
                              variant="destructive"
                              className="h-8 px-2"
                              disabled={busyDelete === photo.id}
                              onClick={() => void remove(photo.id)}
                            >
                              {busyDelete === photo.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : "Убрать"}
                            </Button>
                            <Button type="button" size="sm" variant="outline" className="h-8 px-2" onClick={() => cancelConfirm(photo.id)}>
                              Нет
                            </Button>
                          </div>
                        </div>
                      )}
                    </li>
                  )
                })}
                {local.map((item, index) => (
                  <li
                    key={item.key}
                    data-testid="photo-pending"
                    data-state={item.state}
                    className={cn("relative aspect-square overflow-hidden rounded-xl bg-muted", item.state === "error" && "ring-2 ring-destructive")}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.preview} alt="" className={cn("h-full w-full object-cover", item.state !== "saved" && "opacity-50")} />
                    {item.state === "uploading" && (
                      <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1 bg-background/85 py-1 text-xs font-medium">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                        Загружается
                      </span>
                    )}
                    {item.state === "error" && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-background/85 p-1 text-center">
                        <span role="alert" className="text-[11px] font-semibold leading-tight text-destructive">
                          Не загрузилось
                        </span>
                        <span className="line-clamp-2 text-[11px] leading-tight text-muted-foreground">{item.error}</span>
                        <div className="flex gap-1">
                          <button
                            type="button"
                            aria-label={`Повторить загрузку: ${PHOTO_STAGE_LABELS[stage].toLowerCase()}, новое фото ${index + 1}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-background"
                            onClick={() => enqueue(item.key)}
                          >
                            <RotateCcw className="h-4 w-4" aria-hidden />
                          </button>
                          <button
                            type="button"
                            aria-label={`Убрать незагруженное: ${PHOTO_STAGE_LABELS[stage].toLowerCase()}, новое фото ${index + 1}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-background"
                            onClick={() => drop(item.key)}
                          >
                            <X className="h-4 w-4" aria-hidden />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <div className="grid grid-cols-2 gap-2">
                <label className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                  <Camera className="h-4 w-4" aria-hidden />
                  Снять
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="sr-only"
                    data-testid={`photo-input-${stage}-camera`}
                    aria-label={`${PHOTO_STAGE_LABELS[stage]}: снять на камеру`}
                    onChange={(event) => {
                      add(stage, event.target.files)
                      event.target.value = ""
                    }}
                  />
                </label>
                <label className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-border bg-background px-3 text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                  <ImagePlus className="h-4 w-4" aria-hidden />
                  Из галереи
                  {/* Без image/heic в списке iPhone сам отдаёт фото из галереи в JPEG. */}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    className="sr-only"
                    data-testid={`photo-input-${stage}-gallery`}
                    aria-label={`${PHOTO_STAGE_LABELS[stage]}: выбрать из галереи`}
                    onChange={(event) => {
                      add(stage, event.target.files)
                      event.target.value = ""
                    }}
                  />
                </label>
              </div>
            )}
          </div>
        )
      })}
      {unsaved > 0 && (
        <p className="text-sm font-medium text-destructive" data-testid="photo-unsaved">
          Не сохранено фото: {unsaved}. Пока загрузка не закончена, они не входят в фотоотчёт.
        </p>
      )}
      {/* Живая область есть всегда: экранный диктор сообщает, сколько фото ещё не сохранено, и когда всё сохранено. */}
      <p role="status" aria-live="polite" className="sr-only">
        {unsaved > 0 ? `Не сохранено фото: ${unsaved}.` : items.length > 0 ? "Все фото сохранены." : ""}
      </p>
      {deleteError && (
        <p role="alert" className="text-sm text-destructive">
          {deleteError}
        </p>
      )}
    </section>
  )
}
