"use client"

import { useCallback, useEffect, useState } from "react"
import Image from "next/image"
import { ChevronLeft, ChevronRight, Expand, Images } from "lucide-react"
import { BuildingPortrait } from "@/components/marketing/building-portrait"
import { SharedViewTransition } from "@/components/marketing/view-transition"
import { toViewTransitionName } from "@/lib/view-transition-name"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import type { CampusSiteKey } from "@/lib/campus-masterplan-geometry"
import { filterCleanStorefrontPhotos } from "@/lib/catalog-engineering"
import { cn } from "@/lib/utils"

interface PropertyGalleryProps {
  images: string[]
  title: string
  propertyId?: string
  siteKey?: CampusSiteKey | null
  buildingSubtitle?: string
}

/**
 * Компактная архитектурная галерея «1 + 4» (DESIGN.md, PR 2):
 * - Никакой стены из 18+ миниатюр на странице: максимум 1 крупный кадр + 4 превью с кнопкой «Все N фото»;
 * - При отсутствии чистых фотографий честно рендерит 3D-портрет корпуса;
 * - Полноэкранный лайтбокс с клавиатурой (← / → / Esc), лентой миниатюр и осмысленными alt у всех кадров.
 */
export function PropertyGallery({
  images,
  title,
  propertyId,
  siteKey = null,
  buildingSubtitle,
}: PropertyGalleryProps) {
  const cleanImages = filterCleanStorefrontPhotos(images)
  const [activeIndex, setActiveIndex] = useState(0)
  const [isLightboxOpen, setIsLightboxOpen] = useState(false)

  const total = cleanImages.length
  const safeIndex = total > 0 ? Math.min(activeIndex, total - 1) : 0
  const photoVtName = propertyId ? toViewTransitionName("premise-photo", propertyId) : null

  const showPrev = useCallback(() => {
    if (total <= 1) return
    setActiveIndex((index) => (index - 1 + total) % total)
  }, [total])

  const showNext = useCallback(() => {
    if (total <= 1) return
    setActiveIndex((index) => (index + 1) % total)
  }, [total])

  useEffect(() => {
    if (!isLightboxOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") showPrev()
      if (event.key === "ArrowRight") showNext()
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [isLightboxOpen, showPrev, showNext])

  if (total === 0) {
    const portrait = (
      <BuildingPortrait
        siteKey={siteKey}
        title={title}
        subtitle={buildingSubtitle}
        mobileCaptionBelow
        aspectClassName="aspect-[16/10]"
        className="rounded-2xl border border-border shadow-sm"
      />
    )
    return photoVtName ? (
      <SharedViewTransition name={photoVtName}>{portrait}</SharedViewTransition>
    ) : (
      portrait
    )
  }

  const previewTiles = cleanImages.slice(1, 5)
  const remainingCount = Math.max(0, total - 5)

  const openAt = (index: number) => {
    setActiveIndex(index)
    setIsLightboxOpen(true)
  }

  return (
    <div data-testid="property-gallery">
      {/* Смартфон (< md): горизонтальная лента со scroll-snap */}
      <div className="md:hidden">
        <div className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto pb-1">
          {cleanImages.map((image, index) => (
            <button
              key={`${image}-${index}`}
              type="button"
              onClick={() => openAt(index)}
              className="photo-print-frame relative aspect-[4/3] w-[88%] shrink-0 snap-center overflow-hidden rounded-2xl border border-border bg-surface-sunken outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
              aria-label={`Открыть фото ${index + 1} из ${total} в полном размере`}
            >
              <Image
                src={image}
                alt={`${title} — ракурс ${index + 1} из ${total}`}
                fill
                loading={index === 0 ? "eager" : "lazy"}
                decoding="async"
                sizes="90vw"
                className="object-cover saturate-[0.9] contrast-[0.99]"
              />
              <span className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 rounded-full bg-surface-3/95 px-3 py-1 text-[13px] font-medium text-foreground shadow-sm tabular-nums">
                <Expand className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
                {index + 1} / {total}
              </span>
            </button>
          ))}
        </div>
      </div>

      {/* Планшет и десктоп (md+): мозаика «1 + 4» */}
      <div
        className={cn(
          "hidden gap-3 md:grid",
          previewTiles.length > 0 ? "md:grid-cols-12" : "md:grid-cols-1",
        )}
      >
        <button
          type="button"
          onClick={() => openAt(safeIndex)}
          className={cn(
            "photo-print-frame group relative block w-full overflow-hidden rounded-2xl border border-border bg-surface-sunken outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60",
            previewTiles.length > 0 ? "md:col-span-8" : "md:col-span-12",
          )}
          aria-label={`Открыть главное фото (${safeIndex + 1} из ${total}) в полном размере`}
        >
          <div className="relative aspect-[3/2] h-full w-full">
            {photoVtName ? (
              <SharedViewTransition name={photoVtName}>
                <Image
                  src={cleanImages[safeIndex]}
                  alt={`${title} — ракурс ${safeIndex + 1} из ${total}`}
                  fill
                  priority
                  fetchPriority="high"
                  decoding="async"
                  sizes="(max-width: 1024px) 100vw, 56vw"
                  className="object-cover saturate-[0.9] contrast-[0.99] transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                />
              </SharedViewTransition>
            ) : (
              <Image
                src={cleanImages[safeIndex]}
                alt={`${title} — ракурс ${safeIndex + 1} из ${total}`}
                fill
                priority
                fetchPriority="high"
                decoding="async"
                sizes="(max-width: 1024px) 100vw, 56vw"
                className="object-cover saturate-[0.9] contrast-[0.99] transition-transform duration-500 ease-out group-hover:scale-[1.02]"
              />
            )}
          </div>
          <span className="absolute bottom-3.5 right-3.5 inline-flex items-center gap-2 rounded-full border border-border/80 bg-surface-3/95 px-3.5 py-1.5 text-[13px] font-medium text-foreground shadow-sm tabular-nums">
            <Expand className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
            {safeIndex + 1} / {total}
          </span>
        </button>

        {previewTiles.length > 0 ? (
          <div className="grid grid-cols-2 gap-3 md:col-span-4">
            {previewTiles.map((image, offset) => {
              const index = offset + 1
              const isLastWithMore = offset === previewTiles.length - 1 && remainingCount > 0
              return (
                <button
                  key={`${image}-${index}`}
                  type="button"
                  onClick={() => (isLastWithMore ? openAt(0) : setActiveIndex(index))}
                  className={cn(
                    "photo-print-frame group relative aspect-[4/3] min-h-11 overflow-hidden rounded-xl border bg-surface-sunken outline-none transition-[border-color,opacity,transform] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/60",
                    index === safeIndex
                      ? "border-primary ring-2 ring-primary/40"
                      : "border-border/80 opacity-90 hover:border-primary/50 hover:opacity-100",
                    previewTiles.length === 1 && "col-span-2 aspect-[3/2]",
                    previewTiles.length === 2 && "col-span-2 aspect-[16/10]",
                  )}
                  aria-label={
                    isLastWithMore
                      ? `Открыть все ${total} фотографий`
                      : `Показать фото ${index + 1} из ${total}`
                  }
                  aria-current={index === safeIndex ? "true" : undefined}
                >
                  <Image
                    src={image}
                    alt={`${title} — ракурс ${index + 1} из ${total}`}
                    fill
                    loading="lazy"
                    fetchPriority="low"
                    decoding="async"
                    sizes="(max-width: 1024px) 25vw, 180px"
                    className="object-cover saturate-[0.9] contrast-[0.99] transition-transform duration-300 ease-out group-hover:scale-[1.04]"
                  />
                  {isLastWithMore ? (
                    <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-foreground/60 px-2 text-center text-sm font-semibold text-primary-foreground backdrop-blur-[1px]">
                      <Images className="h-4 w-4" aria-hidden="true" />
                      <span>Все {total} фото</span>
                    </span>
                  ) : null}
                </button>
              )
            })}
          </div>
        ) : null}
      </div>

      {/* Полноэкранный лайтбокс */}
      <Dialog open={isLightboxOpen} onOpenChange={setIsLightboxOpen}>
        <DialogContent className="max-w-5xl gap-0 overflow-hidden rounded-2xl border border-border/30 bg-foreground p-0 text-background shadow-2xl sm:max-w-5xl">
          <DialogTitle className="sr-only">
            {title} — фотография {safeIndex + 1} из {total}
          </DialogTitle>
          <div className="relative aspect-[3/2] w-full bg-foreground">
            <Image
              src={cleanImages[safeIndex]}
              alt={`${title} — ракурс ${safeIndex + 1} из ${total}`}
              fill
              sizes="100vw"
              className="object-contain"
            />

            {total > 1 ? (
              <>
                <button
                  type="button"
                  onClick={showPrev}
                  className="absolute left-3 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface-3/95 text-foreground shadow-md transition-transform duration-150 hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Предыдущее фото"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={showNext}
                  className="absolute right-3 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full bg-surface-3/95 text-foreground shadow-md transition-transform duration-150 hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label="Следующее фото"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            ) : null}

            <span className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-surface-3/95 px-4 py-1.5 text-sm font-medium text-foreground shadow-sm tabular-nums">
              {safeIndex + 1} / {total}
            </span>
          </div>

          {total > 1 ? (
            <div className="flex gap-2 overflow-x-auto border-t border-background/15 bg-foreground/95 px-4 py-3">
              {cleanImages.map((image, index) => (
                <button
                  key={`lb-${image}-${index}`}
                  type="button"
                  onClick={() => setActiveIndex(index)}
                  aria-label={`Выбрать фото ${index + 1} из ${total}`}
                  aria-current={index === safeIndex ? "true" : undefined}
                  className={cn(
                    "relative h-14 w-20 shrink-0 overflow-hidden rounded-lg border-2 transition-opacity duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                    index === safeIndex
                      ? "border-brass-light opacity-100"
                      : "border-transparent opacity-60 hover:opacity-100",
                  )}
                >
                  <Image
                    src={image}
                    alt={`${title} — миниатюра ${index + 1} из ${total}`}
                    fill
                    sizes="80px"
                    className="object-cover"
                  />
                </button>
              ))}
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
