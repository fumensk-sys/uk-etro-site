"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { Camera, CheckCircle2, CircleAlert, ImagePlus, Loader2, Lock, RotateCcw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { readErrorResponse } from "@/lib/employee/client-errors"
import { compressImage } from "@/lib/employee/compress-image"
import { PHOTO_STAGE_LABELS } from "@/lib/employee/photos"
import { MAX_QUEUED_PHOTOS_PER_TASK, planTaskQueueAdmission } from "@/lib/employee/pwa-guards"
import { cn } from "@/lib/utils"
import { PHOTO_REPORT_ID } from "./task-parts"
import {
  enqueueQueuedTaskPhoto,
  listQueuedTaskPhotos,
  markQueuedTaskPhotoFailed,
  removeQueuedTaskPhoto,
  setPendingUploads,
} from "./upload-store"

type Stage = "before" | "after"
export type ReportPhoto = { id: string; url: string; thumbnailUrl: string; mine: boolean }

/** before-accept — задание ещё не принято; active — фото можно менять; closed — отчёт только для просмотра. */
export type PhotoPhase = "before-accept" | "active" | "closed"

type Item = {
  key: string
  stage: Stage
  name: string
  file: Blob
  preview: string
  blob?: Blob
  state: "uploading" | "error" | "saved"
  error?: string
  photoId?: string
  nextRetryAt?: number
}

function newKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

const PILL = "inline-flex flex-none items-center gap-1.5 rounded-full px-3 py-1 text-sm font-semibold"
// Графит пилюли «Приостановлено» из status-pill.tsx: нейтральное «ещё нет», без красного.
const PILL_NEUTRAL = "bg-[#e9e6dc] text-[#4d5348]"

/**
 * Фотоотчёт исполнителя (ТЗ 3.2.4, Полевой PWA 2.0):
 * - сжатие до 2048 px (JPEG 0.8) через один переиспользуемый canvas;
 * - персистентная очередь в IndexedDB (до 20 фото на заявку, fallback в память);
 * - автоповтор с экспоненциальным backoff при online и visibilitychange под тем же idempotencyKey.
 */
export function PhotoReport({
  taskId,
  phase,
  required,
  photos,
  freshAfter = null,
}: {
  taskId: string
  phase: PhotoPhase
  required: { before: boolean; after: boolean }
  photos: { before: ReportPhoto[]; after: ReportPhoto[] }
  freshAfter?: number | null
}) {
  const router = useRouter()
  const editable = phase === "active"
  const [items, setItems] = useState<Item[]>([])
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busyDelete, setBusyDelete] = useState<string | null>(null)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [queueError, setQueueError] = useState<string | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const inFlightKeys = useRef<Set<string>>(new Set())
  const sectionRef = useRef<HTMLElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef<string | null>(null)
  const itemsRef = useRef<Item[]>([])
  const retryTimerRef = useRef<number | null>(null)

  const savedIds = new Set([...photos.before, ...photos.after].map((photo) => photo.id))
  const unsaved = items.filter((item) => item.state !== "saved").length

  const patch = useCallback((key: string, next: Partial<Item>) => {
    itemsRef.current = itemsRef.current.map((item) => (item.key === key ? { ...item, ...next } : item))
    setItems(itemsRef.current)
  }, [])

  const uploadRef = useRef<(key: string) => Promise<void>>(async () => undefined)

  const enqueue = useCallback((key: string) => {
    if (inFlightKeys.current.has(key)) return
    inFlightKeys.current.add(key)
    queue.current = queue.current
      .then(() => uploadRef.current(key))
      .finally(() => {
        inFlightKeys.current.delete(key)
      })
  }, [])

  const scheduleNextRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current)
      retryTimerRef.current = null
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) return
    const pendingErrors = itemsRef.current.filter((item) => item.state === "error")
    if (pendingErrors.length === 0) return
    const now = Date.now()
    const earliest = Math.min(...pendingErrors.map((item) => item.nextRetryAt ?? now))
    const delay = Math.max(250, earliest - now)
    retryTimerRef.current = window.setTimeout(() => {
      retryTimerRef.current = null
      if (typeof navigator !== "undefined" && !navigator.onLine) return
      const due = itemsRef.current.filter((item) => item.state === "error" && (item.nextRetryAt ?? 0) <= Date.now())
      for (const item of due) enqueue(item.key)
    }, delay)
  }, [enqueue])

  const upload = useCallback(
    async (key: string) => {
      const item = itemsRef.current.find((entry) => entry.key === key)
      if (!item || item.state === "saved") return
      patch(key, { state: "uploading", error: undefined })
      try {
        let blob = item.blob
        if (!blob) {
          blob = await compressImage(item.file)
          patch(key, { blob })
          const persisted = await enqueueQueuedTaskPhoto({
            key: item.key,
            taskId,
            stage: item.stage,
            fileName: item.name,
            mime: blob.type || item.file.type || "image/jpeg",
            blob,
            createdAt: Date.now(),
          })
          if (!persisted.ok) {
            patch(key, { state: "error", error: persisted.error })
            setQueueError(persisted.error)
            return
          }
        }
        const form = new FormData()
        form.set("stage", item.stage)
        form.set("idempotencyKey", item.key)
        form.set("file", blob, item.name)
        const response = await fetch(`/api/employee/tasks/${encodeURIComponent(taskId)}/photos`, { method: "POST", body: form })
        if (!response.ok) {
          const message = await readErrorResponse(response, "Не удалось загрузить фото.")
          const failed = await markQueuedTaskPhotoFailed(item.key, taskId, message)
          patch(key, { state: "error", error: message, nextRetryAt: failed?.nextRetryAt })
          if (response.status >= 500 || response.status === 429) scheduleNextRetry()
          return
        }
        const data = (await response.json()) as { photo: { id: string } }
        await removeQueuedTaskPhoto(item.key, taskId)
        patch(key, { state: "saved", photoId: data.photo.id, nextRetryAt: undefined })
        router.refresh()
      } catch {
        const message = "Нет связи. Фото сохранено в очереди и отправится автоматически."
        const failed = await markQueuedTaskPhotoFailed(item.key, taskId, message)
        patch(key, { state: "error", error: message, nextRetryAt: failed?.nextRetryAt })
        scheduleNextRetry()
      }
    },
    [patch, router, scheduleNextRetry, taskId],
  )

  useEffect(() => {
    uploadRef.current = upload
  }, [upload])

  // Восстанавливаем очередь фото из IndexedDB при открытии карточки задания.
  useEffect(() => {
    let cancelled = false
    void listQueuedTaskPhotos(taskId).then((records) => {
      if (cancelled || records.length === 0) return
      const existingKeys = new Set(itemsRef.current.map((item) => item.key))
      const restored: Item[] = []
      for (const record of records) {
        if (existingKeys.has(record.key)) continue
        restored.push({
          key: record.key,
          stage: record.stage,
          name: record.fileName,
          file: record.blob,
          blob: record.blob,
          preview: URL.createObjectURL(record.blob),
          state: typeof navigator !== "undefined" && navigator.onLine ? "uploading" : "error",
          error: record.error ?? "Ждёт отправки при восстановлении связи.",
          nextRetryAt: record.nextRetryAt || undefined,
        })
      }
      if (restored.length === 0) return
      itemsRef.current = [...itemsRef.current, ...restored]
      setItems(itemsRef.current)
      if (typeof navigator === "undefined" || navigator.onLine) {
        for (const item of restored) enqueue(item.key)
      }
    })
    return () => {
      cancelled = true
    }
  }, [enqueue, taskId])

  // Автоповтор отложенных загрузок при возвращении сети (online) и фокуса вкладки (visibilitychange).
  useEffect(() => {
    const retryAllPending = () => {
      if (typeof navigator !== "undefined" && !navigator.onLine) return
      const failed = itemsRef.current.filter((item) => item.state === "error")
      for (const item of failed) enqueue(item.key)
    }
    const onVisibility = () => {
      if (document.visibilityState === "visible") retryAllPending()
    }
    window.addEventListener("online", retryAllPending)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.removeEventListener("online", retryAllPending)
      document.removeEventListener("visibilitychange", onVisibility)
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }
    }
  }, [enqueue])

  useEffect(() => {
    setPendingUploads(taskId, unsaved)
  }, [taskId, unsaved])

  useEffect(
    () => () => {
      for (const item of itemsRef.current) URL.revokeObjectURL(item.preview)
    },
    [],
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

  function add(stage: Stage, files: FileList | null) {
    if (!files || files.length === 0) return
    setQueueError(null)
    const currentQueued = itemsRef.current.filter((item) => item.state !== "saved").length
    const incoming = Array.from(files)
    const admission = planTaskQueueAdmission(currentQueued, incoming.length, MAX_QUEUED_PHOTOS_PER_TASK)
    if (admission.rejectedCount > 0) {
      setQueueError(
        `В очереди по заданию может быть не больше ${MAX_QUEUED_PHOTOS_PER_TASK} фото. Лишних пропущено: ${admission.rejectedCount}.`,
      )
    }
    const accepted = incoming.slice(0, admission.allowedCount)
    if (accepted.length === 0) return

    const added: Item[] = accepted.map((file) => ({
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
    const item = itemsRef.current.find((entry) => entry.key === key)
    if (item) URL.revokeObjectURL(item.preview)
    itemsRef.current = itemsRef.current.filter((entry) => entry.key !== key)
    setItems(itemsRef.current)
    void removeQueuedTaskPhoto(key, taskId)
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

  const rework = freshAfter !== null
  const stats = Object.fromEntries(
    (["before", "after"] as const).map((stage) => {
      const local = items.filter((item) => item.stage === stage && !(item.photoId && savedIds.has(item.photoId)))
      const localSaved = local.filter((item) => item.state === "saved").length
      return [stage, { local, total: photos[stage].length + localSaved, localSaved }]
    }),
  ) as Record<Stage, { local: Item[]; total: number; localSaved: number }>
  const fresh = rework ? (freshAfter ?? 0) + stats.after.localSaved : null
  const needs = [required.before ? "до начала работ" : null, required.after ? "после выполнения" : null].filter(Boolean)
  const steps = (["before", "after"] as const)
    .filter((stage) => required[stage])
    .map((stage) => ({ stage, done: stage === "after" && fresh !== null ? fresh > 0 : stats[stage].total > 0 }))
  const stepsDone = steps.filter((step) => step.done).length

  return (
    <section
      ref={sectionRef}
      id={PHOTO_REPORT_ID}
      aria-labelledby="photos"
      data-testid="photo-report"
      className="flex scroll-mt-16 flex-col gap-3 rounded-xl border border-border bg-card p-4 shadow-sm"
    >
      <div>
        <h2 id="photos" className="text-lg font-semibold">
          Фото до / после
        </h2>
        <p className="mt-1 text-base text-muted-foreground">
          {needs.length > 0 ? `Обязательные фото: ${needs.join(" и ")}.` : "Фото по этому виду работ не обязательны."}
          {phase === "active" && rework && " После возврата на доработку нужно новое фото «после»: прежние остаются в отчёте."}
        </p>
      </div>

      {steps.length > 0 && (
        <div data-testid="photo-progress">
          <div
            role="progressbar"
            aria-label="Обязательные фото"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={stepsDone}
            aria-valuetext={`${stepsDone} из ${steps.length} обязательных`}
            className="flex gap-1.5"
          >
            {steps.map((step) => (
              <span
                key={step.stage}
                className={cn("h-2 flex-1 rounded-full transition-colors duration-[200ms]", step.done ? "bg-success" : "bg-border")}
              />
            ))}
          </div>
          <p className="mt-1.5 flex flex-wrap justify-between gap-x-3 text-sm text-muted-foreground tabular-nums">
            <span>
              {steps.map((step) => `${step.stage === "before" ? "до" : "после"}: ${step.done ? "есть" : "нет"}`).join(" · ")}
            </span>
            <span className="font-medium text-foreground">
              {stepsDone} из {steps.length} обязательных
            </span>
          </p>
        </div>
      )}

      {phase === "before-accept" && (
        <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2.5 text-base">
          <Lock className="mt-0.5 size-4 flex-none text-muted-foreground" aria-hidden />
          <span>Фото можно будет добавить, когда вы примете задание.</span>
        </p>
      )}

      {queueError && (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning">
          {queueError}
        </p>
      )}

      {(["before", "after"] as const).map((stage) => {
        const saved = photos[stage]
        const { local, total } = stats[stage]
        const isRequired = required[stage]
        let badge: React.ReactNode
        if (stage === "after" && fresh !== null) {
          badge =
            fresh > 0 ? (
              <span data-testid="photo-rework" className={cn(PILL, "bg-success/10 text-success")}>
                <CheckCircle2 className="size-4" aria-hidden />
                Новое есть
              </span>
            ) : (
              <span data-testid="photo-rework" className={cn(PILL, "bg-destructive/10 text-destructive")}>
                <CircleAlert className="size-4" aria-hidden />
                Нужно новое
              </span>
            )
        } else if (isRequired || total > 0) {
          badge =
            total > 0 ? (
              <span className={cn(PILL, "bg-success/10 text-success")}>
                <CheckCircle2 className="size-4" aria-hidden />
                Есть
              </span>
            ) : phase === "active" ? (
              <span className={cn(PILL, "bg-warning/10 text-warning")}>
                <CircleAlert className="size-4" aria-hidden />
                Не хватает
              </span>
            ) : (
              <span className={cn(PILL, PILL_NEUTRAL)}>Не добавлено</span>
            )
        } else {
          badge = <span className={cn(PILL, "bg-muted text-muted-foreground")}>Не обязательно</span>
        }
        return (
          <div key={stage} data-testid={`photo-stage-${stage}`} className="flex flex-col gap-3 border-t border-border pt-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold">{PHOTO_STAGE_LABELS[stage]}</h3>
                {total > 0 && <p className="text-sm text-muted-foreground tabular-nums">Фото: {total}</p>}
              </div>
              {badge}
            </div>
            {saved.length > 0 || local.length > 0 ? (
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {saved.map((photo, index) => {
                  const name = `${PHOTO_STAGE_LABELS[stage]}: фото ${index + 1}`
                  return (
                    <li key={photo.id} data-testid="photo-saved" className="relative aspect-[4/3] overflow-hidden rounded-lg bg-muted">
                      <a href={photo.url} target="_blank" rel="noreferrer" className="block h-full w-full">
                        {/* Превью из закрытого хранилища отдаёт /api/files: next/image не нужен. */}
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={photo.thumbnailUrl} alt={name} loading="lazy" className="h-full w-full object-cover" />
                      </a>
                      {editable && photo.mine && confirm !== photo.id && (
                        <button
                          type="button"
                          aria-label={`Убрать: ${name.toLowerCase()}`}
                          data-photo-remove={photo.id}
                          className="absolute right-1 top-1 inline-flex size-11 items-center justify-center rounded-full bg-background/95 text-foreground shadow"
                          onClick={() => setConfirm(photo.id)}
                        >
                          <X className="size-5" aria-hidden />
                        </button>
                      )}
                      {confirm === photo.id && (
                        <div
                          role="group"
                          aria-label={`Убрать ${name.toLowerCase()}?`}
                          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/95 p-2 text-center text-sm"
                          onKeyDown={(event) => {
                            if (event.key === "Escape" && busyDelete !== photo.id) cancelConfirm(photo.id)
                          }}
                        >
                          <span className="font-semibold" aria-hidden>
                            Убрать фото?
                          </span>
                          <div className="flex gap-2">
                            <Button ref={confirmRef} type="button" variant="destructive" className="h-11 px-4" disabled={busyDelete === photo.id} onClick={() => void remove(photo.id)}>
                              {busyDelete === photo.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : "Убрать"}
                            </Button>
                            <Button type="button" variant="outline" className="h-11 px-4" onClick={() => cancelConfirm(photo.id)}>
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
                    className={cn("relative aspect-[4/3] overflow-hidden rounded-lg bg-muted", item.state === "error" && "ring-2 ring-destructive")}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.preview} alt="" className={cn("h-full w-full object-cover", item.state !== "saved" && "opacity-50")} />
                    {item.state === "uploading" && (
                      <span className="absolute inset-x-0 bottom-0 flex items-center justify-center gap-1.5 bg-background/90 py-1.5 text-sm font-medium">
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                        Загружается
                      </span>
                    )}
                    {item.state === "error" && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-background/90 p-2 text-center">
                        <span role="alert" className="text-sm font-semibold leading-tight text-destructive">
                          Ждёт отправки
                        </span>
                        <span className="line-clamp-2 text-sm leading-tight text-muted-foreground">{item.error}</span>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            aria-label={`Повторить загрузку: ${PHOTO_STAGE_LABELS[stage].toLowerCase()}, новое фото ${index + 1}`}
                            className="inline-flex size-11 items-center justify-center rounded-full border border-border bg-background"
                            onClick={() => enqueue(item.key)}
                          >
                            <RotateCcw className="size-5" aria-hidden />
                          </button>
                          <button
                            type="button"
                            aria-label={`Убрать незагруженное: ${PHOTO_STAGE_LABELS[stage].toLowerCase()}, новое фото ${index + 1}`}
                            className="inline-flex size-11 items-center justify-center rounded-full border border-border bg-background"
                            onClick={() => drop(item.key)}
                          >
                            <X className="size-5" aria-hidden />
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : phase === "closed" && !isRequired ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-base text-muted-foreground">
                Фото не добавлялись
              </p>
            ) : null}
            {editable && (
              <div className="grid grid-cols-2 gap-2">
                <label className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-border bg-background px-2 text-base font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                  <Camera className="size-5" aria-hidden />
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
                <label className="inline-flex min-h-12 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-xl border border-border bg-background px-2 text-base font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                  <ImagePlus className="size-5" aria-hidden />
                  Из галереи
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
        <p className="text-base font-medium text-destructive" data-testid="photo-unsaved">
          Ждёт отправки фото: {unsaved}. Пока загрузка не закончена, они не входят в фотоотчёт и отправятся автоматически при появлении сети.
        </p>
      )}
      <p role="status" aria-live="polite" className="sr-only">
        {unsaved > 0 ? `Ждёт отправки фото: ${unsaved}.` : items.length > 0 ? "Все фото сохранены." : ""}
      </p>
      {deleteError && (
        <p role="alert" className="text-base text-destructive">
          {deleteError}
        </p>
      )}
    </section>
  )
}
