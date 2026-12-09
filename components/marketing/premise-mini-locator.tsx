"use client"

import { memo, useCallback } from "react"
import Link from "next/link"
import { ArrowUpRight, MapPin } from "lucide-react"
import {
  CampusMasterplanScene,
  type BuildingVisualState,
} from "@/components/marketing/campus-masterplan-scene"
import { SharedViewTransition } from "@/components/marketing/view-transition"
import {
  getCampusBuildingGeometry,
  type CampusBuilding3D,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"

interface PremiseMiniLocatorProps {
  siteKey: CampusSiteKey
}

/**
 * 180-пиксельный 3D-локатор корпуса в липкой панели страницы объекта (/properties/[id]).
 * Связан с 3D-генпланом каталога общим якорем View Transitions `campus-locator`.
 */
const NEVER_INTERACTIVE = () => false

export const PremiseMiniLocator = memo(function PremiseMiniLocator({ siteKey }: PremiseMiniLocatorProps) {
  const geo = getCampusBuildingGeometry(siteKey)

  const getBuildingState = useCallback(
    (b: CampusBuilding3D): BuildingVisualState => {
      if (b.siteKey === siteKey) return "selected"
      if (b.isOffice) return "office"
      return "context"
    },
    [siteKey],
  )

  const isBuildingLifted = useCallback((b: CampusBuilding3D) => b.siteKey === siteKey, [siteKey])

  if (!geo) return null

  return (
    <div
      data-testid="premise-mini-locator"
      className="mt-5 overflow-hidden rounded-xl border border-border bg-surface-1"
    >
      <SharedViewTransition name="campus-locator">
        <div className="relative">
          <CampusMasterplanScene
            mode="locator"
            compact
            hideLandmarks
            focusedSiteKey={siteKey}
            getBuildingState={getBuildingState}
            isBuildingInteractive={NEVER_INTERACTIVE}
            isBuildingLifted={isBuildingLifted}
            ariaLabel={`Расположение корпуса ${geo.canonicalName} на 3D-генплане квартала`}
          />
          {geo.routeLengthM ? (
            <span className="pointer-events-none absolute bottom-2 left-2 rounded-full border border-brass/40 bg-surface-3/95 px-2.5 py-0.5 text-[13px] font-medium text-foreground shadow-2xs tabular-nums">
              ≈ {geo.routeLengthM} м от въезда
            </span>
          ) : null}
        </div>
      </SharedViewTransition>

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border/75 bg-surface-2 px-3.5 py-2 text-sm">
        <span className="inline-flex items-center gap-1.5 text-muted-foreground">
          <MapPin className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
          <span className="font-medium text-foreground">{geo.shortAddress}</span>
        </span>
        <Link
          href={`/properties?building=${siteKey}`}
          className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-medium text-primary hover:underline"
        >
          <span>На генплане</span>
          <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>
    </div>
  )
})
