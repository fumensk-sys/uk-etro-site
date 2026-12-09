"use client"

import { Camera } from "lucide-react"
import {
  CampusMasterplanScene,
  type BuildingVisualState,
} from "@/components/marketing/campus-masterplan-scene"
import {
  getCampusBuildingGeometry,
  type CampusBuilding3D,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { cn } from "@/lib/utils"

interface BuildingPortraitProps {
  siteKey: CampusSiteKey | null
  title?: string
  subtitle?: string
  showCaption?: boolean
  captionText?: string
  className?: string
  aspectClassName?: string
}

/**
 * Честный «Архитектурный портрет корпуса» на базе реальной 2.5D-геометрии OSM.
 * Используется в карточках каталога, галерее и на странице «О компании»,
 * пока для объекта нет собственных чистых фотографий (без стоков и водяных знаков).
 */
export function BuildingPortrait({
  siteKey,
  title,
  subtitle,
  showCaption = true,
  captionText = "Фотографии готовятся",
  className,
  aspectClassName = "aspect-[4/3]",
}: BuildingPortraitProps) {
  const geo = siteKey ? getCampusBuildingGeometry(siteKey) : null

  const getBuildingState = (b: CampusBuilding3D): BuildingVisualState => {
    if (siteKey && b.siteKey === siteKey) return "selected"
    if (b.isOffice) return "office"
    return "context"
  }

  return (
    <div
      data-testid="building-portrait"
      className={cn(
        "relative w-full overflow-hidden bg-surface-sunken",
        aspectClassName,
        className,
      )}
    >
      <CampusMasterplanScene
        mode="portrait"
        compact
        hideLandmarks
        focusedSiteKey={siteKey}
        cameraTarget={
          geo
            ? {
                cx: geo.camera.cx,
                cy: geo.camera.cy,
                s: Math.min(2.35, Math.max(1.75, geo.camera.s)),
              }
            : { cx: 0.535, cy: 0.57, s: 1.35 }
        }
        getBuildingState={getBuildingState}
        isBuildingInteractive={() => false}
        isBuildingLifted={(b) => Boolean(siteKey && b.siteKey === siteKey)}
        className="h-full w-full aspect-auto"
        ariaLabel={
          geo
            ? `Архитектурный 3D-портрет корпуса ${geo.canonicalName} (${geo.shortAddress})`
            : title
              ? `Архитектурный 3D-портрет квартала — ${title}`
              : "Архитектурный 3D-портрет квартала УК «ЭТРО»"
        }
      />

      {subtitle || showCaption ? (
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
}
