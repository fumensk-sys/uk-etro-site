"use client"

import { Camera, CircleCheck, ImageOff, ImagePlus, LoaderCircle, RotateCw, TriangleAlert, X } from "lucide-react"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { uploadMeterPhoto } from "./http"

/** Превью по thumbnailUrl-контракту: `?variant=thumb` к адресу файла, при ошибке - сам файл. Открывается в новой вкладке. */
export function thumbUrl(url: string) {
  return `${url}${url.includes("?") ? "&" : "?"}variant=thumb`
}

export function PhotoThumb({
  url,
  alt,
  className,
  emptyLabel = "Без фото",
}: {
  url: string | null | undefined
  alt: string
  className?: string
  emptyLabel?: string
}) {
  const [broken, setBroken] = useState(false)
  if (!url) {
    return (
      <div
        className={cn(
          "flex size-24 shrink-0 flex-col items-center justify-center gap-1 rounded-lg border border-dashed bg-muted/50 px-1 text-center text-xs text-muted-foreground",
          className,
        )}
      >
        <ImageOff className="size-5" aria-hidden="true" />
        {emptyLabel}
      </div>
    )
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={`${alt}: открыть фото целиком`}
      className={cn(
        "relative block size-24 shrink-0 overflow-hidden rounded-lg border bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- превью из своего origin по thumbnailUrl */}
      <img
        src={broken ? url : thumbUrl(url)}
        alt={alt}
        loading="lazy"
        className="size-full object-cover"
        onError={() => setBroken(true)}
      />
    </a>
  )
}

export type PhotoValue = { status: "empty" | "uploading" | "done" | "failed"; fileId: string | null; error: string }

export const EMPTY_PHOTO: PhotoValue = { status: "empty", fileId: null, error: "" }

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`
}

/**
 * Поле фото показания: камера или файл, превью, загрузка сразу после выбора с понятной ошибкой и повтором.
 * Повтор идёт с тем же ключом идемпотентности, второго файла на сервере не создаётся.
 */
export function PhotoField({
  label,
  required,
  existingUrl,
  disabled,
  onChange,
}: {
  label: string
  required?: boolean
  existingUrl?: string | null
  disabled?: boolean
  onChange: (value: PhotoValue) => void
}) {
  const labelId = useId()
  const cameraRef = useRef<HTMLInputElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const keyRef = useRef(newKey())
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [value, setValue] = useState<PhotoValue>(EMPTY_PHOTO)
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    onChangeRef.current = onChange
  }, [onChange])

  useEffect(() => {
    onChangeRef.current(value)
  }, [value])

  useEffect(() => {
    if (!file) return
    const url = URL.createObjectURL(file)
    // eslint-disable-next-line react-hooks/set-state-in-effect -- превью зависит от выбранного файла и освобождается при смене
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])

  const upload = useCallback(async (next: File) => {
    setValue({ status: "uploading", fileId: null, error: "" })
    const result = await uploadMeterPhoto(next, keyRef.current)
    setValue(
      result.ok
        ? { status: "done", fileId: result.data.file.id, error: "" }
        : { status: "failed", fileId: null, error: result.error },
    )
  }, [])

  function pick(next: File | null) {
    if (!next) return
    keyRef.current = newKey()
    setFile(next)
    void upload(next)
  }

  function clear() {
    setFile(null)
    setPreview(null)
    setValue(EMPTY_PHOTO)
    keyRef.current = newKey()
  }

  
  const busy = value.status === "uploading"

  return (
    <div className="space-y-2" role="group" aria-labelledby={labelId}>
      <p id={labelId} className="text-sm font-medium">
        {label}
        {required ? <span className="text-destructive"> (обязательно)</span> : null}
      </p>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="button" variant="outline" size="lg" disabled={disabled || busy} onClick={() => cameraRef.current?.click()}>
          <Camera aria-hidden="true" />
          Сделать снимок
        </Button>
        <Button type="button" variant="outline" size="lg" disabled={disabled || busy} onClick={() => fileRef.current?.click()}>
          <ImagePlus aria-hidden="true" />
          Выбрать файл
        </Button>
      </div>
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          pick(event.target.files?.[0] ?? null)
          event.target.value = ""
        }}
      />
      <input
        ref={fileRef}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        tabIndex={-1}
        aria-hidden="true"
        className="sr-only"
        onChange={(event) => {
          pick(event.target.files?.[0] ?? null)
          event.target.value = ""
        }}
      />
      {preview ? (
        <div className="flex items-start gap-3 rounded-lg border bg-card p-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- локальное превью выбранного файла (blob:) */}
          <img src={preview} alt="Выбранное фото показаний прибора" className="size-24 rounded-md object-cover" />
          <div className="min-w-0 flex-1 space-y-2 text-sm">
            {value.status === "uploading" ? (
              <p role="status" className="flex items-center gap-2 text-muted-foreground">
                <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                Загружаем фото...
              </p>
            ) : null}
            {value.status === "done" ? (
              <p role="status" className="flex items-center gap-2 text-success">
                <CircleCheck className="size-4" aria-hidden="true" />
                Фото загружено
              </p>
            ) : null}
            {value.status === "failed" ? (
              <div role="alert" className="space-y-2">
                <p className="flex items-start gap-2 text-destructive">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                  <span>Фото не отправлено: {value.error}</span>
                </p>
                <Button type="button" size="lg" variant="outline" className="w-full" onClick={() => file && void upload(file)}>
                  <RotateCw aria-hidden="true" />
                  Повторить отправку
                </Button>
              </div>
            ) : null}
            <Button type="button" variant="ghost" size="lg" className="w-full" disabled={busy} onClick={clear}>
              <X aria-hidden="true" />
              Убрать фото
            </Button>
          </div>
        </div>
      ) : existingUrl ? (
        <div className="flex items-start gap-3 rounded-lg border bg-card p-2 text-sm text-muted-foreground">
          <PhotoThumb url={existingUrl} alt="Прежнее фото показаний прибора" />
          <p>Прежнее фото останется, если не загрузить новое.</p>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Снимите табло прибора так, чтобы цифры были чёткими. JPEG, PNG или WebP.</p>
      )}
    </div>
  )
}
