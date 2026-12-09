"use client"

import { useMemo, useState } from "react"
import { Building2, List, Map as MapIcon, MapPin, Phone, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  CampusMasterplanScene,
  type BuildingVisualState,
} from "@/components/marketing/campus-masterplan-scene"
import {
  MASTERPLAN_CAMPUS_BUILDINGS,
  type CampusBuilding3D,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import type { MasterplanBuildingGroup } from "@/lib/catalog-engineering"
import { formatArea } from "@/lib/format-ru"
import { pluralRu } from "@/lib/plural"
import { siteConfig } from "@/lib/site-config"
import { cn } from "@/lib/utils"

interface CampusMasterplanProps {
  buildings: MasterplanBuildingGroup[]
  selectedSiteKey: string
  onSelectSite: (siteKey: string) => void
}

function buildingStatusLine(building: MasterplanBuildingGroup): string {
  if (building.freeCount > 0 && building.soonCount > 0) {
    return `${building.freeCount} своб. · ${building.soonCount} скоро`
  }
  if (building.freeCount > 0) {
    return `${building.freeCount} свободно`
  }
  if (building.soonCount > 0) {
    return `${building.soonCount} скоро освободится`
  }
  return `${building.totalCount} ${pluralRu(building.totalCount, ["помещение", "помещения", "помещений"])}`
}

/**
 * Архитектурный 3D-генплан квартала УК «ЭТРО» (ул. Планетная, 30 / ул. Красина, 69 / пр-т Дзержинского, 1/4).
 *
 * Инженерный контракт (DESIGN.md):
 * - 2.5D-аксонометрия на реальных полигонах и этажности OpenStreetMap (0 runtime-запросов).
 * - Ноль <text> внутри SVG — все пины со стойками, названия корпусов, подписи улиц и поповеры в HTML-слое.
 * - Физическая дедупликация: все записи по пр-ту Дзержинского, 1/4 объединены в один корпус и один пин.
 * - Масштабируемость: любой из 11 корпусов квартала, к которому добавят помещения в /admin/properties,
 *   автоматически подсвечивается в 3D и получает пин на генплане без правки кода.
 */
export function CampusMasterplan({
  buildings,
  selectedSiteKey,
  onSelectSite,
}: CampusMasterplanProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [officeOpen, setOfficeOpen] = useState(false)
  const [mobileMode, setMobileMode] = useState<"map" | "list">("map")

  const groupsByOsmKey = useMemo(() => {
    const map = new Map<CampusSiteKey, MasterplanBuildingGroup>()
    for (const item of buildings) {
      if (item.osmSiteKey) map.set(item.osmSiteKey, item)
    }
    return map
  }, [buildings])

  const selectedBuilding = useMemo(
    () => buildings.find((item) => item.siteKey === selectedSiteKey) ?? null,
    [buildings, selectedSiteKey],
  )

  const totalAvailableArea = useMemo(
    () => Math.round(buildings.reduce((sum, item) => sum + item.freeArea, 0) * 10) / 10,
    [buildings],
  )
  const totalAvailableCount = useMemo(
    () => buildings.reduce((sum, item) => sum + item.availableCount, 0),
    [buildings],
  )

  const activeCampusPolygons = useMemo(
    () => MASTERPLAN_CAMPUS_BUILDINGS.filter((item) => groupsByOsmKey.has(item.siteKey)),
    [groupsByOsmKey],
  )
  const officePolygon = useMemo(
    () => MASTERPLAN_CAMPUS_BUILDINGS.find((item) => item.isOffice) ?? null,
    [],
  )

  if (buildings.length === 0) return null

  const toggleSite = (siteKey: string) => {
    setOfficeOpen(false)
    onSelectSite(selectedSiteKey === siteKey ? "all" : siteKey)
  }

  const handlePolygonClick = (siteKey: CampusSiteKey) => {
    if (groupsByOsmKey.has(siteKey)) {
      toggleSite(siteKey)
      return
    }
    if (siteKey === "uk-office") {
      setOfficeOpen((open) => !open)
    }
  }

  const getBuildingState = (b: CampusBuilding3D): BuildingVisualState => {
    const group = groupsByOsmKey.get(b.siteKey)
    if (group) {
      if (selectedSiteKey === b.siteKey) return "selected"
      if (hoveredKey === b.siteKey) return "hovered"
      return group.availableCount > 0 ? "available" : "occupied"
    }
    if (b.isOffice) {
      if (officeOpen || hoveredKey === "uk-office") return "hovered"
      return "office"
    }
    return "context"
  }

  const isBuildingInteractive = (b: CampusBuilding3D) =>
    groupsByOsmKey.has(b.siteKey) || b.isOffice

  const isBuildingLifted = (b: CampusBuilding3D) => {
    if (groupsByOsmKey.has(b.siteKey)) {
      return selectedSiteKey === b.siteKey || hoveredKey === b.siteKey
    }
    if (b.isOffice) {
      return officeOpen || hoveredKey === "uk-office"
    }
    return false
  }

  const activePopoverKey = officeOpen
    ? "uk-office"
    : hoveredKey ?? (selectedSiteKey !== "all" ? selectedSiteKey : null)

  return (
    <section
      aria-labelledby="campus-masterplan-heading"
      data-testid="building-scheme"
      className="surface-1 mb-6 overflow-hidden rounded-2xl border border-border"
    >
      {/* Шапка генплана */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-surface-2 px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2
              id="campus-masterplan-heading"
              className="font-display text-2xl leading-tight tracking-tight text-foreground"
            >
              Генплан квартала
            </h2>
            <p className="text-sm text-muted-foreground tabular-nums">
              <strong className="font-medium text-foreground">{buildings.length}</strong>{" "}
              {pluralRu(buildings.length, ["корпус", "корпуса", "корпусов"])}
              {totalAvailableCount > 0 ? (
                <>
                  {" · "}свободно{" "}
                  <strong className="font-medium text-foreground">{totalAvailableCount}</strong>{" "}
                  ({formatArea(totalAvailableArea)})
                </>
              ) : null}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedBuilding ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 rounded-full"
              onClick={() => onSelectSite("all")}
              data-testid="building-scheme-reset"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Все корпуса
            </Button>
          ) : null}

          {/* Компактный переключатель «Генплан / Список» только на смартфонах */}
          <div
            role="tablist"
            aria-label="Режим отображения корпусов"
            className="inline-flex rounded-full border border-border bg-surface-sunken p-0.5 md:hidden"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobileMode === "map"}
              onClick={() => setMobileMode("map")}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-[background-color,color] duration-150",
                mobileMode === "map"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-foreground hover:text-primary",
              )}
            >
              <MapIcon className="h-4 w-4" aria-hidden="true" />
              Генплан
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileMode === "list"}
              onClick={() => setMobileMode("list")}
              className={cn(
                "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium transition-[background-color,color] duration-150",
                mobileMode === "list"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-foreground hover:text-primary",
              )}
            >
              <List className="h-4 w-4" aria-hidden="true" />
              Список
            </button>
          </div>
        </div>
      </div>

      {/* Двухколоночная раскладка: слева 2.5D архитектурный макет OSM, справа реестр корпусов */}
      <div className="grid lg:grid-cols-[1.58fr_1fr]">
        <div
          id="campus-masterplan-canvas"
          className={cn(
            "relative overflow-hidden bg-surface-sunken",
            mobileMode === "map" ? "block" : "hidden md:block",
          )}
        >
          <CampusMasterplanScene
            getBuildingState={getBuildingState}
            isBuildingInteractive={isBuildingInteractive}
            isBuildingLifted={isBuildingLifted}
            onBuildingClick={handlePolygonClick}
            onBuildingHover={setHoveredKey}
          >
            <div className="pointer-events-none absolute inset-0">
              {activeCampusPolygons.map((poly) => {
                const group = groupsByOsmKey.get(poly.siteKey)
                if (!group) return null
                const isSelected = selectedSiteKey === poly.siteKey
                const isHovered = hoveredKey === poly.siteKey
                const hasAvailable = group.availableCount > 0
                const showPopover = activePopoverKey === poly.siteKey

                return (
                  <MasterplanPin3D
                    key={poly.siteKey}
                    geometry={poly}
                    group={group}
                    isSelected={isSelected}
                    isHovered={isHovered}
                    hasAvailable={hasAvailable}
                    showPopover={showPopover}
                    onToggle={() => toggleSite(poly.siteKey)}
                    onHoverStart={() => setHoveredKey(poly.siteKey)}
                    onHoverEnd={() => setHoveredKey((cur) => (cur === poly.siteKey ? null : cur))}
                  />
                )
              })}

              {/* Ориентир Офиса УК «ЭТРО» (если там нет отдельного пина каталога) */}
              {officePolygon && !groupsByOsmKey.has(officePolygon.siteKey) ? (
                <div
                  style={{
                    left: `${officePolygon.pinXPercent}%`,
                    top: `${officePolygon.pinYPercent}%`,
                  }}
                  className={cn(
                    "pointer-events-auto absolute -translate-x-1/2 -translate-y-full",
                    activePopoverKey === "uk-office" ? "z-30" : "z-10",
                  )}
                >
                  <button
                    type="button"
                    aria-label="Офис УК «ЭТРО» — ул. Планетная, 30 к1А"
                    aria-expanded={officeOpen}
                    onClick={() => setOfficeOpen((open) => !open)}
                    onMouseEnter={() => setHoveredKey("uk-office")}
                    onMouseLeave={() => setHoveredKey((cur) => (cur === "uk-office" ? null : cur))}
                    className="group relative flex min-h-11 min-w-11 flex-col items-center justify-end outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
                  >
                    <span
                      className={cn(
                        "inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold shadow-sm transition-[transform,background-color,color] duration-150 sm:h-7 sm:px-2 sm:text-xs",
                        officeOpen || hoveredKey === "uk-office"
                          ? "-translate-y-1 border-brass bg-brass text-primary-foreground"
                          : "border-brass/80 bg-surface-3 text-brass group-hover:bg-brass group-hover:text-primary-foreground",
                      )}
                    >
                      УК
                    </span>
                    <span aria-hidden="true" className="h-2.5 w-0.5 bg-brass/80" />
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-brass" />
                  </button>

                  {activePopoverKey === "uk-office" ? (
                    <div
                      role="status"
                      className="masterplan-popover pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-60 -translate-x-1/2 rounded-xl border border-brass/35 bg-surface-3 p-3 text-left shadow-lg"
                    >
                      <p className="text-sm font-semibold text-foreground">Офис УК «ЭТРО»</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">ул. Планетная, 30 к1А</p>
                      <p className="mt-1.5 flex items-center gap-1.5 text-xs text-foreground tabular-nums">
                        <Phone className="h-3.5 w-3.5 shrink-0 text-brass" aria-hidden="true" />
                        {siteConfig.phone} · {siteConfig.workHours}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          </CampusMasterplanScene>
        </div>

        {/* 2. Архитектурный реестр корпусов */}
        <div
          className={cn(
            "flex-col justify-between border-t border-border/80 bg-surface-1 lg:border-l lg:border-t-0",
            mobileMode === "list" ? "flex" : "hidden md:flex",
          )}
        >
          <div className="divide-y divide-border/70">
            {buildings.map((building) => {
              const isSelected = selectedSiteKey === building.siteKey
              const isHovered = hoveredKey === building.siteKey
              const hasAvailable = building.availableCount > 0
              const areaLabel = hasAvailable
                ? formatArea(building.freeArea)
                : formatArea(building.totalArea)

              return (
                <button
                  key={building.siteKey}
                  type="button"
                  aria-pressed={isSelected}
                  data-testid={`building-row-${building.siteKey}`}
                  onClick={() => toggleSite(building.siteKey)}
                  onMouseEnter={() => setHoveredKey(building.siteKey)}
                  onMouseLeave={() =>
                    setHoveredKey((cur) => (cur === building.siteKey ? null : cur))
                  }
                  className={cn(
                    "flex min-h-14 w-full items-start gap-3.5 px-4 py-3.5 text-left outline-none transition-[background-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5",
                    isSelected
                      ? "bg-primary text-primary-foreground"
                      : isHovered
                        ? "bg-accent/70 text-foreground"
                        : "bg-transparent text-foreground hover:bg-accent/45",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold tabular-nums transition-colors duration-150",
                      isSelected
                        ? "bg-primary-foreground text-primary"
                        : hasAvailable
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-surface-sunken text-muted-foreground",
                    )}
                  >
                    {building.pinNumber ?? <Building2 className="h-3.5 w-3.5" />}
                  </span>

                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold leading-snug">
                      {building.name}
                    </span>
                    <span
                      className={cn(
                        "mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm leading-snug",
                        isSelected ? "text-primary-foreground/85" : "text-muted-foreground",
                      )}
                    >
                      <span>{building.shortAddress}</span>
                      {building.floors ? (
                        <span className="tabular-nums">· {building.floors} эт.</span>
                      ) : null}
                    </span>
                  </span>

                  <span className="shrink-0 text-right tabular-nums">
                    <span
                      className={cn(
                        "block text-sm font-semibold",
                        isSelected
                          ? "text-primary-foreground"
                          : hasAvailable
                            ? "text-primary"
                            : "text-foreground",
                      )}
                    >
                      {areaLabel}
                    </span>
                    <span
                      className={cn(
                        "mt-0.5 block text-xs",
                        isSelected ? "text-primary-foreground/80" : "text-muted-foreground",
                      )}
                    >
                      {buildingStatusLine(building)}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          <div className="flex items-center gap-2.5 border-t border-border/80 bg-surface-sunken/60 px-4 py-3 text-sm text-muted-foreground sm:px-5">
            <MapPin className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
            <span className="min-w-0">
              Офис УК «ЭТРО»: <strong className="font-medium text-foreground">ул. Планетная, 30 к1А</strong>
            </span>
          </div>
        </div>
      </div>
    </section>
  )
}

interface MasterplanPin3DProps {
  geometry: CampusBuilding3D
  group: MasterplanBuildingGroup
  isSelected: boolean
  isHovered: boolean
  hasAvailable: boolean
  showPopover: boolean
  onToggle: () => void
  onHoverStart: () => void
  onHoverEnd: () => void
}

function MasterplanPin3D({
  geometry,
  group,
  isSelected,
  isHovered,
  hasAvailable,
  showPopover,
  onToggle,
  onHoverStart,
  onHoverEnd,
}: MasterplanPin3DProps) {
  const openBelow = geometry.pinYPercent < 42
  const alignRight = geometry.pinXPercent > 62
  const alignLeft = geometry.pinXPercent < 38
  const areaLabel = hasAvailable ? formatArea(group.freeArea) : formatArea(group.totalArea)
  const statusText = buildingStatusLine(group)
  const lifted = isSelected || isHovered

  return (
    <div
      style={{
        left: `${geometry.pinXPercent}%`,
        top: `${geometry.pinYPercent}%`,
      }}
      className={cn(
        "pointer-events-auto absolute -translate-x-1/2 -translate-y-full",
        showPopover ? "z-30" : isSelected ? "z-20" : "z-10",
      )}
    >
      {/* 3D-булавка со стойкой от кровли здания до парящего медальона */}
      <button
        type="button"
        aria-pressed={isSelected}
        aria-label={`${group.name}, ${group.shortAddress}: ${statusText}, ${areaLabel}`}
        data-testid={`building-pin-${group.siteKey}`}
        onClick={onToggle}
        onMouseEnter={onHoverStart}
        onMouseLeave={onHoverEnd}
        onFocus={onHoverStart}
        onBlur={onHoverEnd}
        className="group relative flex min-h-11 min-w-11 flex-col items-center justify-end outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        <span
          className={cn(
            "relative flex size-7 items-center justify-center rounded-full border-2 text-xs font-semibold tabular-nums shadow-md transition-[transform,background-color,color,border-color] duration-150 sm:size-8 sm:text-sm",
            isSelected
              ? "-translate-y-1.5 scale-110 border-brass-light bg-primary text-primary-foreground"
              : isHovered
                ? "-translate-y-1 scale-105 border-primary bg-primary text-primary-foreground"
                : hasAvailable
                  ? "border-primary bg-surface-3 text-primary"
                  : "border-line-control bg-surface-3 text-foreground",
          )}
        >
          {group.pinNumber}
          {hasAvailable && !isSelected ? (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border border-surface-3 bg-success"
            />
          ) : null}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "w-0.5 transition-[height,background-color] duration-150",
            lifted ? "h-3.5 bg-brass" : hasAvailable ? "h-2.5 bg-primary/80" : "h-2.5 bg-foreground/45",
          )}
        />
        <span
          aria-hidden="true"
          className={cn(
            "size-1.5 rounded-full shadow-2xs",
            lifted ? "bg-brass" : hasAvailable ? "bg-primary" : "bg-foreground/55",
          )}
        />
      </button>

      {/* Всплывающая HTML-карточка корпуса поверх 3D-макета */}
      {showPopover ? (
        <div
          role="status"
          data-testid={`building-popover-${group.siteKey}`}
          className={cn(
            "masterplan-popover pointer-events-none absolute z-30 w-64 rounded-xl border border-border bg-surface-3 p-3.5 text-left shadow-lg",
            openBelow ? "top-full mt-1" : "bottom-full mb-1",
            alignRight
              ? "right-0"
              : alignLeft
                ? "left-0"
                : "left-1/2 -translate-x-1/2",
          )}
        >
          <p className="text-sm font-semibold leading-snug text-foreground">{group.name}</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {group.shortAddress}
            {group.altAddress ? ` (${group.altAddress})` : ""}
            {group.floors ? ` · ${group.floors} эт.` : ""}
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-border/70 pt-2 text-xs tabular-nums">
            <span className={cn("font-medium", hasAvailable ? "text-success" : "text-muted-foreground")}>
              {statusText}
            </span>
            <span className="font-semibold text-foreground">{areaLabel}</span>
          </div>
        </div>
      ) : null}
    </div>
  )
}
