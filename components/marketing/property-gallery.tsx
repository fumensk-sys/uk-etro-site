"use client"

import { useCallback, useEffect, useState } from "react"
import Image from "next/image"
import { ChevronLeft, ChevronRight, Expand } from "lucide-react"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { cn } from "@/lib/utils"

interface PropertyGalleryProps {
  images: string[]
  title: string
}

export function PropertyGallery({ images, title }: PropertyGalleryProps) {
  const [activeIndex, setActiveIndex] = useState(0)
  const [isLightboxOpen, setIsLightboxOpen] = useState(false)

  const showPrev = useCallback(() => {
    setActiveIndex((index) => (index - 1 + images.length) % images.length)
  }, [images.length])

  const showNext = useCallback(() => {
    setActiveIndex((index) => (index + 1) % images.length)
  }, [images.length])

  useEffect(() => {
    if (!isLightboxOpen) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft") showPrev()
      if (event.key === "ArrowRight") showNext()
    }

    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [isLightboxOpen, showPrev, showNext])

  if (images.length === 0) {
    return (
      <div className="flex aspect-[16/10] items-center justify-center rounded-[2rem] bg-muted text-sm text-muted-foreground">
        Фотографии скоро появятся
      </div>
    )
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setIsLightboxOpen(true)}
        className="group relative block w-full overflow-hidden rounded-[2rem] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        aria-label="Открыть фото в полном размере"
      >
        <div className="relative aspect-[16/10] bg-muted">
          <Image
            src={images[activeIndex]}
            alt={`${title} — фото ${activeIndex + 1} из ${images.length}`}
            fill
            priority
            sizes="(max-width: 1024px) 100vw, 66vw"
            className="object-cover transition-transform duration-500 group-hover:scale-[1.02]"
          />
        </div>
        <span className="absolute bottom-4 right-4 inline-flex items-center gap-2 rounded-full bg-card/95 px-4 py-2 text-xs font-medium text-foreground shadow-sm backdrop-blur-sm">
          <Expand className="h-3.5 w-3.5" />
          {activeIndex + 1} / {images.length}
        </span>
      </button>

      {images.length > 1 && (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {images.map((image, index) => (
            <button
              key={image + index}
              type="button"
              onClick={() => setActiveIndex(index)}
              className={cn(
                "relative aspect-[4/3] overflow-hidden rounded-xl bg-muted outline-none transition-all focus-visible:ring-[3px] focus-visible:ring-ring/50",
                index === activeIndex
                  ? "ring-2 ring-primary ring-offset-2 ring-offset-background"
                  : "opacity-75 hover:opacity-100",
              )}
              aria-label={`Показать фото ${index + 1}`}
              aria-current={index === activeIndex}
            >
              <Image
                src={image}
                alt=""
                fill
                sizes="(max-width: 1024px) 25vw, 160px"
                className="object-cover"
              />
            </button>
          ))}
        </div>
      )}

      <Dialog open={isLightboxOpen} onOpenChange={setIsLightboxOpen}>
        <DialogContent className="max-w-5xl gap-0 overflow-hidden rounded-3xl border-none bg-foreground p-0 text-background shadow-2xl sm:max-w-5xl">
          <DialogTitle className="sr-only">{title} — галерея</DialogTitle>
          <div className="relative aspect-[3/2] w-full">
            <Image
              src={images[activeIndex]}
              alt={`${title} — фото ${activeIndex + 1} из ${images.length}`}
              fill
              sizes="100vw"
              className="object-contain"
            />

            {images.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={showPrev}
                  className="absolute left-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-background/90 text-foreground shadow-md transition-transform hover:scale-105"
                  aria-label="Предыдущее фото"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={showNext}
                  className="absolute right-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-background/90 text-foreground shadow-md transition-transform hover:scale-105"
                  aria-label="Следующее фото"
                >
                  <ChevronRight className="h-5 w-5" />
                </button>
              </>
            )}

            <span className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-background/90 px-4 py-1.5 text-xs font-medium text-foreground">
              {activeIndex + 1} / {images.length}
            </span>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
