import { memo } from "react"
import { Camera } from "lucide-react"
import {
  getCampusBuildingGeometry,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { cn } from "@/lib/utils"

const PORTRAIT_AERIAL_SRC = "/masterplan/campus-aerial-1x.webp"
const PORTRAIT_AERIAL_WIDTH = 960
const PORTRAIT_AERIAL_HEIGHT = 617

interface BuildingPortraitProps {
  siteKey: CampusSiteKey | null
  title?: string
  subtitle?: string
  showCaption?: boolean
  captionText?: string
  /** Выносить подпись и статус фото в компактную полосу под кадром на экранах < sm, чтобы не перекрывать фото. */
  mobileCaptionBelow?: boolean
  priority?: boolean
  className?: string
  aspectClassName?: string
}

/**
 * Сверхлёгкий «Архитектурный портрет корпуса» на базе уменьшенного аэрорендера
 * (`/masterplan/campus-aerial-1x.webp`, 960×617, ≤ 120 КБ) с детерминированным CSS-кропом
 * на нужный корпус — без тяжёлой 3D-сцены, без ResizeObserver, без SVG-масок и фильтров.
 */
export const BuildingPortrait = memo(function BuildingPortrait({
  siteKey,
  title,
  subtitle,
  showCaption = true,
  captionText = "Фотографии готовятся",
  mobileCaptionBelow = false,
  priority = false,
  className,
  aspectClassName = "aspect-[4/3]",
}: BuildingPortraitProps) {
  const geo = siteKey ? getCampusBuildingGeometry(siteKey) : null

  const cx = geo ? geo.camera.cx : 0.52
  const cy = geo ? geo.camera.cy : 0.55
  const zoom = geo ? Math.min(2.1, Math.max(1.42, geo.camera.s * 0.84)) : 1.28
  const originX = `${(cx * 100).toFixed(1)}%`
  const originY = `${(cy * 100).toFixed(1)}%`

  const altText = geo
    ? `Архитектурный вид корпуса ${geo.canonicalName} (${geo.shortAddress})`
    : title
      ? `Архитектурный вид квартала — ${title}`
      : "Архитектурный вид квартала ООО «УК ЭТРО»"

  const hasCaption = Boolean(subtitle || showCaption)

  if (mobileCaptionBelow && hasCaption) {
    return (
      <figure
        data-testid="building-portrait"
        className={cn("overflow-hidden bg-surface-1", className)}
      >
        <div
          className={cn(
            "mp-viewport photo-print-frame relative w-full overflow-hidden bg-surface-sunken",
            aspectClassName,
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- лёгкий локальный 1x WebP с CSS-кропом без оверхеда 3D-сцены */}
          <img
            src={PORTRAIT_AERIAL_SRC}
            alt={altText}
            width={PORTRAIT_AERIAL_WIDTH}
            height={PORTRAIT_AERIAL_HEIGHT}
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : undefined}
            decoding="async"
            draggable={false}
            style={{
              objectPosition: `${originX} ${originY}`,
              transformOrigin: `${originX} ${originY}`,
              transform: `scale(${zoom.toFixed(2)})`,
            }}
            className="mp-aerial-photo pointer-events-none block h-full w-full select-none object-cover"
          />

          <div className="pointer-events-none absolute inset-x-0 bottom-0 hidden items-end justify-between gap-2 bg-gradient-to-t from-foreground/35 via-foreground/10 to-transparent px-3.5 pb-3 pt-8 sm:flex">
            {subtitle ? (
              <span className="rounded-md bg-surface-3/95 px-2.5 py-1 text-[13px] font-medium text-foreground shadow-2xs">
                {subtitle}
              </span>
            ) : (
              <span />
            )}
            {showCaption ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-surface-3/95 px-2.5 py-1 text-[13px] font-medium text-foreground/85 shadow-2xs">
                <Camera className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
                {captionText}
              </span>
            ) : null}
          </div>
        </div>

        <figcaption className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/70 px-3.5 py-2.5 text-[13px] sm:hidden">
          {subtitle ? <span className="font-medium text-foreground">{subtitle}</span> : null}
          {showCaption ? (
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Camera className="h-3.5 w-3.5 shrink-0 text-brass" aria-hidden="true" />
              {captionText}
            </span>
          ) : null}
        </figcaption>
      </figure>
    )
  }

  return (
    <div
      data-testid="building-portrait"
      className={cn(
        "mp-viewport photo-print-frame relative w-full overflow-hidden bg-surface-sunken",
        aspectClassName,
        className,
      )}
    >
      {/* eslint-disable-next-line @next/next/no-img-element -- лёгкий локальный 1x WebP с CSS-кропом без оверхеда 3D-сцены */}
      <img
        src={PORTRAIT_AERIAL_SRC}
        alt={altText}
        width={PORTRAIT_AERIAL_WIDTH}
        height={PORTRAIT_AERIAL_HEIGHT}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding="async"
        draggable={false}
        style={{
          objectPosition: `${originX} ${originY}`,
          transformOrigin: `${originX} ${originY}`,
          transform: `scale(${zoom.toFixed(2)})`,
        }}
        className="mp-aerial-photo pointer-events-none block h-full w-full select-none object-cover"
      />

      {hasCaption ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-2 bg-gradient-to-t from-foreground/35 via-foreground/10 to-transparent px-3.5 pb-3 pt-8">
          {subtitle ? (
            <span className="rounded-md bg-surface-3/95 px-2.5 py-1 text-[13px] font-medium text-foreground shadow-2xs">
              {subtitle}
            </span>
          ) : (
            <span />
          )}
          {showCaption ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-surface-3/95 px-2.5 py-1 text-[13px] font-medium text-foreground/85 shadow-2xs">
              <Camera className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
              {captionText}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  )
})
