"use client"

import { useCallback, useEffect, useState, type ChangeEvent } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { ArrowDown, ArrowUp, Trash2, Upload, ImageIcon } from "lucide-react"

interface PremisePhoto {
  id: string
  url: string
  sortOrder: number
}

interface PremisePhotosDialogProps {
  premiseId: string | null
  premiseLabel: string
  onClose: () => void
}

/**
 * ТЗ 4.3: загрузка, сортировка и удаление фотографий помещения.
 * Первая фотография — обложка карточки в публичном каталоге.
 */
export function PremisePhotosDialog({ premiseId, premiseLabel, onClose }: PremisePhotosDialogProps) {
  return (
    <PremisePhotosDialogContent
      key={premiseId ?? "closed"}
      premiseId={premiseId}
      premiseLabel={premiseLabel}
      onClose={onClose}
    />
  )
}

function PremisePhotosDialogContent({ premiseId, premiseLabel, onClose }: PremisePhotosDialogProps) {
  const [photos, setPhotos] = useState<PremisePhoto[]>([])
  const [isLoading, setIsLoading] = useState(Boolean(premiseId))
  const [isUploading, setIsUploading] = useState(false)
  const [error, setError] = useState("")

  const loadPhotos = useCallback(async () => {
    if (!premiseId) return

    try {
      setIsLoading(true)
      setError("")
      const response = await fetch(`/api/premises/${premiseId}/photos`, {
        credentials: "include",
        cache: "no-store",
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data.error || "Не удалось загрузить фотографии.")
      }

      setPhotos((data.photos ?? []) as PremisePhoto[])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить фотографии.")
    } finally {
      setIsLoading(false)
    }
  }, [premiseId])

  useEffect(() => {
    if (!premiseId) return

    let cancelled = false

    async function loadInitialPhotos() {
      try {
        const response = await fetch(`/api/premises/${premiseId}/photos`, {
          credentials: "include",
          cache: "no-store",
        })
        const data = await response.json().catch(() => ({}))

        if (!response.ok) {
          throw new Error(data.error || "Не удалось загрузить фотографии.")
        }

        if (!cancelled) {
          setPhotos((data.photos ?? []) as PremisePhoto[])
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить фотографии.")
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void loadInitialPhotos()

    return () => {
      cancelled = true
    }
  }, [premiseId])

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    if (!premiseId) return
    const files = Array.from(e.target.files ?? [])
    e.target.value = ""

    setIsUploading(true)
    setError("")

    for (const file of files) {
      const formData = new FormData()
      formData.append("file", file)

      const response = await fetch(`/api/premises/${premiseId}/photos`, {
        method: "POST",
        credentials: "include",
        body: formData,
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setError(data.error || `Не удалось загрузить «${file.name}».`)
        break
      }
    }

    setIsUploading(false)
    await loadPhotos()
  }

  const reorder = async (index: number, direction: -1 | 1) => {
    if (!premiseId) return
    const target = index + direction
    if (target < 0 || target >= photos.length) return

    const next = [...photos]
    ;[next[index], next[target]] = [next[target], next[index]]
    setPhotos(next)

    await fetch(`/api/premises/${premiseId}/photos`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ order: next.map((photo) => photo.id) }),
    })
  }

  const removePhoto = async (photoId: string) => {
    if (!premiseId) return

    const response = await fetch(`/api/premises/${premiseId}/photos/${photoId}`, {
      method: "DELETE",
      credentials: "include",
    })

    if (response.ok) {
      setPhotos((prev) => prev.filter((photo) => photo.id !== photoId))
    } else {
      const data = await response.json().catch(() => ({}))
      setError(data.error || "Не удалось удалить фотографию.")
    }
  }

  return (
    <Dialog open={premiseId !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Фотографии помещения {premiseLabel}</DialogTitle>
          <DialogDescription>
            Первая фотография — обложка в каталоге. Для карточки объекта нужно минимум 5 фото.
          </DialogDescription>
        </DialogHeader>

        {error && (
          <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {error}
          </div>
        )}

        <label className="flex cursor-pointer flex-col items-center rounded-xl border border-dashed p-6 text-center transition-colors hover:bg-muted/40">
          <Upload className="h-7 w-7 text-muted-foreground" />
          <span className="mt-2 text-sm font-medium text-primary">
            {isUploading ? "Загрузка…" : "Загрузить фотографии"}
          </span>
          <span className="mt-1 text-xs text-muted-foreground">JPG или PNG, до 15 МБ</span>
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png"
            className="sr-only"
            onChange={handleUpload}
            disabled={isUploading}
          />
        </label>

        {isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Загрузка…</p>
        ) : photos.length === 0 ? (
          <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
            <ImageIcon className="h-4 w-4" />
            Фотографий пока нет
          </p>
        ) : (
          <ul className="space-y-2">
            {photos.map((photo, index) => (
              <li key={photo.id} className="flex items-center gap-3 rounded-xl border p-2">
                <div className="relative h-16 w-24 shrink-0 overflow-hidden rounded-lg bg-muted">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo.url} alt="" className="h-full w-full object-cover" loading="lazy" />
                </div>
                <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                  {index === 0 ? "Обложка каталога" : `Позиция ${index + 1}`}
                </span>
                <div className="flex items-center gap-1">
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => void reorder(index, -1)}
                    disabled={index === 0}
                    aria-label="Поднять выше"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => void reorder(index, 1)}
                    disabled={index === photos.length - 1}
                    aria-label="Опустить ниже"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 text-destructive"
                    onClick={() => void removePhoto(photo.id)}
                    aria-label="Удалить фотографию"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
