"use client"

import { memo, useCallback, useMemo, useState } from "react"
import Link from "next/link"
import { ArrowRight, Building2, DoorOpen, Lock } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  CampusMasterplanScene,
  type BuildingVisualState,
} from "@/components/marketing/campus-masterplan-scene"
import {
  ESTABLISHING_CAMERA,
  MASTERPLAN_CAMPUS_BUILDINGS,
  type CampusBuilding3D,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import type { MasterplanBuildingGroup } from "@/lib/catalog-engineering"
import { formatArea } from "@/lib/format-ru"
import { pluralRu } from "@/lib/plural"
import { cn } from "@/lib/utils"

export interface HeroCatalogItem {
  id: string
  area: number
  price: number
  status: "free" | "soon" | "occupied" | "maintenance"
  purpose: string
}

interface HomeHeroMasterplanProps {
  buildings: MasterplanBuildingGroup[]
}

/**
 * Живой 3D-макет квартала на первом экране главной страницы (режим «hero»).
 * Клики по корпусам и пинам переводят сразу в каталог с наездом камеры на выбранное здание.
 */
export const HomeHeroMasterplan = memo(function HomeHeroMasterplan({ buildings }: HomeHeroMasterplanProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)

  const groupsByOsmKey = useMemo(() => {
    const map = new Map<CampusSiteKey, MasterplanBuildingGroup>()
    for (const item of buildings) {
      if (item.osmSiteKey) map.set(item.osmSiteKey, item)
    }
    return map
  }, [buildings])

  const activePolygons = useMemo(
    () => MASTERPLAN_CAMPUS_BUILDINGS.filter((b) => groupsByOsmKey.has(b.siteKey)),
    [groupsByOsmKey],
  )
  const officePolygon = useMemo(
    () => MASTERPLAN_CAMPUS_BUILDINGS.find((b) => b.isOffice) ?? null,
    [],
  )

  const getBuildingState = useCallback(
    (b: CampusBuilding3D): BuildingVisualState => {
      const group = groupsByOsmKey.get(b.siteKey)
      if (group) {
        if (hoveredKey === b.siteKey) return "hovered"
        return group.availableCount > 0 ? "available" : "occupied"
      }
      if (b.isOffice) {
        return hoveredKey === "uk-office" ? "hovered" : "office"
      }
      return "context"
    },
    [groupsByOsmKey, hoveredKey],
  )

  const isBuildingInteractive = useCallback(
    (b: CampusBuilding3D) => groupsByOsmKey.has(b.siteKey),
    [groupsByOsmKey],
  )

  const isBuildingLifted = useCallback(
    (b: CampusBuilding3D) => hoveredKey === b.siteKey,
    [hoveredKey],
  )

  const heroScale = ESTABLISHING_CAMERA.hero.s

  return (
    <div className="home-hero-stage relative h-[320px] w-full sm:h-[420px] lg:h-[540px] xl:h-[580px]">
      <CampusMasterplanScene
        mode="hero"
        compact
        enableIntroBreath
        getBuildingState={getBuildingState}
        isBuildingInteractive={isBuildingInteractive}
        isBuildingLifted={isBuildingLifted}
        onBuildingHover={setHoveredKey}
        ariaLabel="Интерактивный 3D-макет делового квартала УК «ЭТРО» на ул. Планетной, 30"
        className="h-full w-full rounded-2xl lg:rounded-r-none"
      >
        <div className="pointer-events-none absolute inset-0">
          {activePolygons.map((poly) => {
            const group = groupsByOsmKey.get(poly.siteKey)
            if (!group) return null
            const isHovered = hoveredKey === poly.siteKey
            const hasAvailable = group.availableCount > 0
            const areaLabel = hasAvailable ? formatArea(group.freeArea) : formatArea(group.totalArea)

            return (
              <div
                key={poly.siteKey}
                style={{ left: `${poly.pinXPercent}%`, top: `${poly.pinYPercent}%` }}
                className={cn("pointer-events-auto absolute", isHovered ? "z-30" : "z-10")}
              >
                <div
                  data-pin-scaler="true"
                  style={{ transform: `scale(${(1 / heroScale).toFixed(4)})` }}
                  className="origin-top-left"
                >
                  <div className="-translate-x-1/2 -translate-y-full">
                    <Link
                      href={`/properties?building=${poly.siteKey}`}
                      data-masterplan-pin={poly.siteKey}
                      aria-label={`${group.name} (${group.shortAddress}) — перейти к помещениям корпуса`}
                      onMouseEnter={() => setHoveredKey(poly.siteKey)}
                      onMouseLeave={() => setHoveredKey((cur) => (cur === poly.siteKey ? null : cur))}
                      onFocus={() => setHoveredKey(poly.siteKey)}
                      onBlur={() => setHoveredKey((cur) => (cur === poly.siteKey ? null : cur))}
                      className="group relative flex min-h-11 min-w-11 flex-col items-center justify-end outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
                    >
                      <span
                        className={cn(
                          "relative flex size-10 items-center justify-center rounded-full border-2 text-base font-semibold tabular-nums shadow-md transition-[transform,background-color,color,border-color] duration-150",
                          isHovered
                            ? "-translate-y-1 scale-105 border-brass bg-primary text-primary-foreground"
                            : hasAvailable
                              ? "border-primary bg-surface-3 text-primary"
                              : "border-line-control bg-surface-3 text-foreground",
                        )}
                      >
                        {group.pinNumber}
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full border border-surface-3",
                            hasAvailable
                              ? "bg-success text-primary-foreground"
                              : "bg-secondary text-foreground/80",
                          )}
                        >
                          {hasAvailable ? (
                            <DoorOpen className="h-2.5 w-2.5" />
                          ) : (
                            <Lock className="h-2.5 w-2.5" />
                          )}
                        </span>
                      </span>
                      <span
                        aria-hidden="true"
                        className={cn(
                          "w-0.5 transition-[height,background-color] duration-150",
                          isHovered ? "h-3 bg-brass" : hasAvailable ? "h-2 bg-primary/80" : "h-2 bg-foreground/45",
                        )}
                      />
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 rounded-full",
                          isHovered ? "bg-brass" : hasAvailable ? "bg-primary" : "bg-foreground/55",
                        )}
                      />
                    </Link>

                    {isHovered ? (
                      <div
                        role="status"
                        className="masterplan-popover pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-60 -translate-x-1/2 rounded-xl border border-border bg-surface-3 p-3 text-left shadow-lg"
                      >
                        <p className="text-sm font-semibold leading-snug text-foreground">{group.name}</p>
                        <p className="mt-0.5 text-[13px] text-muted-foreground">
                          {group.shortAddress} · {group.floors ?? ""} эт.
                        </p>
                        <p className="mt-1.5 flex items-center justify-between border-t border-border/70 pt-1.5 text-[13px] tabular-nums">
                          <span className={hasAvailable ? "font-medium text-success" : "text-muted-foreground"}>
                            {hasAvailable ? `${group.availableCount} свободно` : `${group.totalCount} помещ.`}
                          </span>
                          <span className="font-semibold text-foreground">{areaLabel}</span>
                        </p>
                      </div>
                    ) : null}
                  </div>
                </div>
              </div>
            )
          })}

          {officePolygon && !groupsByOsmKey.has(officePolygon.siteKey) ? (
            <div
              style={{ left: `${officePolygon.pinXPercent}%`, top: `${officePolygon.pinYPercent}%` }}
              className="pointer-events-none absolute z-10"
            >
              <div
                data-pin-scaler="true"
                style={{ transform: `scale(${(1 / heroScale).toFixed(4)})` }}
                className="origin-top-left"
              >
                <div className="-translate-x-1/2 -translate-y-full">
                  <span className="flex flex-col items-center">
                    <span className="inline-flex h-7 items-center gap-1 rounded-full border border-brass bg-surface-3/95 px-2 text-[13px] font-semibold text-brass shadow-xs">
                      <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                      УК
                    </span>
                    <span className="h-2 w-0.5 bg-brass/80" />
                    <span className="size-1.5 rounded-full bg-brass" />
                  </span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </CampusMasterplanScene>
    </div>
  )
})

interface HomeQuickFinderProps {
  items: HeroCatalogItem[]
}

function matchesPurpose(itemPurpose: string, selected: string): boolean {
  if (!selected) return true
  const normalized = itemPurpose.toLowerCase()
  if (selected === "office") return normalized.includes("офис")
  if (selected === "retail") return normalized.includes("торгов")
  if (selected === "warehouse") return normalized.includes("склад") || normalized.includes("производ")
  return true
}

function matchesArea(area: number, selected: string): boolean {
  if (!selected) return true
  const [minRaw, maxRaw] = selected.split("-")
  const min = Number.parseInt(minRaw ?? "0", 10)
  const max = Number.parseInt(maxRaw ?? "0", 10)
  if (Number.isFinite(min) && area < min) return false
  if (Number.isFinite(max) && max > 0 && area > max) return false
  return true
}

/**
 * Панель быстрого подбора на первом экране главной с живым пересчётом числа найденных помещений.
 */
export function HomeQuickFinder({ items }: HomeQuickFinderProps) {
  const [purpose, setPurpose] = useState("")
  const [area, setArea] = useState("")
  const [priceMax, setPriceMax] = useState("")

  const matchingCount = useMemo(() => {
    const cap = priceMax ? Number.parseInt(priceMax, 10) : 0
    return items.filter((item) => {
      if (!matchesPurpose(item.purpose, purpose)) return false
      if (!matchesArea(item.area, area)) return false
      if (cap > 0 && item.price > cap) return false
      return true
    }).length
  }, [area, items, priceMax, purpose])

  return (
    <form
      action="/properties"
      method="GET"
      data-testid="home-quick-finder"
      className="home-hero-finder surface-3 relative z-20 mt-6 grid gap-2.5 rounded-2xl border border-border p-3 shadow-lg sm:grid-cols-2 lg:mt-4 lg:max-w-4xl lg:grid-cols-[1fr_1fr_1fr_auto] lg:p-3.5"
    >
      <label className="block">
        <span className="sr-only">Назначение помещения</span>
        <select
          name="purpose"
          value={purpose}
          onChange={(e) => setPurpose(e.target.value)}
          className="h-12 w-full rounded-xl border border-input bg-surface-1 px-3.5 text-base text-foreground outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <option value="">Любое назначение</option>
          <option value="office">Офисные помещения</option>
          <option value="retail">Торговые и выставочные</option>
          <option value="warehouse">Складские и производственные</option>
        </select>
      </label>

      <label className="block">
        <span className="sr-only">Площадь помещения</span>
        <select
          name="area"
          value={area}
          onChange={(e) => setArea(e.target.value)}
          className="h-12 w-full rounded-xl border border-input bg-surface-1 px-3.5 text-base text-foreground outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <option value="">Любая площадь</option>
          <option value="0-100">До 100 м²</option>
          <option value="100-500">100–500 м²</option>
          <option value="500-5000">От 500 м²</option>
        </select>
      </label>

      <label className="block">
        <span className="sr-only">Бюджет в месяц</span>
        <select
          name="priceMax"
          value={priceMax}
          onChange={(e) => setPriceMax(e.target.value)}
          className="h-12 w-full rounded-xl border border-input bg-surface-1 px-3.5 text-base text-foreground outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <option value="">Любой бюджет</option>
          <option value="150000">До 150 000 ₽/мес</option>
          <option value="500000">До 500 000 ₽/мес</option>
          <option value="1000000">До 1 000 000 ₽/мес</option>
        </select>
      </label>

      <Button
        type="submit"
        size="lg"
        data-testid="home-quick-finder-submit"
        className="h-12 min-h-12 whitespace-nowrap px-5 text-base tabular-nums sm:col-span-2 lg:col-span-1"
      >
        <span>
          Показать {matchingCount}{" "}
          {pluralRu(matchingCount, ["помещение", "помещения", "помещений"])}
        </span>
        <ArrowRight className="h-4 w-4" aria-hidden="true" />
      </Button>
    </form>
  )
}
