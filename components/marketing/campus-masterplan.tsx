"use client"

import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowUpRight,
  Building2,
  DoorOpen,
  List,
  Lock,
  Map as MapIcon,
  MapPin,
  Phone,
  RotateCcw,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  CampusMasterplanScene,
  type BuildingVisualState,
} from "@/components/marketing/campus-masterplan-scene"
import { SharedViewTransition } from "@/components/marketing/view-transition"
import {
  ESTABLISHING_CAMERA,
  MASTERPLAN_CAMPUS_BUILDINGS,
  getCampusBuildingGeometry,
  type CampusBuilding3D,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import {
  sortCatalogProperties,
  type MasterplanBuildingGroup,
} from "@/lib/catalog-engineering"
import { floorLabel, formatArea } from "@/lib/format-ru"
import { formatPrice, pluralRu } from "@/lib/plural"
import { propertyStatusBadgeLabel } from "@/lib/property-status"
import { siteConfig } from "@/lib/site-config"
import type { Property } from "@/lib/types"
import { cn } from "@/lib/utils"

interface CampusMasterplanProps {
  buildings: MasterplanBuildingGroup[]
  /** Полный список помещений каталога — для раскрытия до 3 лотов прямо в реестре выбранного корпуса */
  properties?: readonly Property[]
  selectedSiteKey: string
  /** Подсветка корпуса при наведении на карточку помещения (без движения камеры) */
  highlightedSiteKey?: string | null
  onSelectSite: (siteKey: string) => void
  /** Раскладка: stacked (полноширинная), split (колонка) или responsive-split (на xl: уходит в 5-кол. сплит справа) */
  layout?: "stacked" | "split" | "responsive-split"
  /** Однократный «вдох» камеры при первом входе */
  enableIntroBreath?: boolean
  className?: string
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
 * Архитектурный 3D-генплан квартала УК «ЭТРО» с динамической WAAPI-камерой.
 *
 * Контракт PR 2 (DESIGN.md):
 * - Композитный полёт камеры к выбранному корпусу (640ms) + возврат (520ms) + вуаль контекста;
 * - Пины 40px визуально / 44px хитбокс с обратным масштабом 1/s и иконкой статуса (DoorOpen / Lock);
 * - Поповер показывается только на наведении (не закрывает соседей при выборе); при выборе
 *   раскрывается строка реестра с мини-карточками помещений;
 * - Кнопка «Весь квартал» всегда в потоке (0 px сдвига шапки при клике);
 * - На смартфонах (< 768px): холст 4:5 + горизонтальная лента корпусов со scroll-snap.
 */
export const CampusMasterplan = memo(function CampusMasterplan({
  buildings,
  properties = [],
  selectedSiteKey,
  highlightedSiteKey = null,
  onSelectSite,
  layout = "stacked",
  enableIntroBreath = false,
  className,
}: CampusMasterplanProps) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null)
  const [officeOpen, setOfficeOpen] = useState(false)
  const [mobileMode, setMobileMode] = useState<"map" | "list">("map")
  const snapStripRef = useRef<HTMLDivElement>(null)
  const snapTimerRef = useRef<number | null>(null)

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

  const premisesBySiteKey = useMemo(() => {
    const map = new Map<string, Property[]>()
    for (const group of buildings) {
      const ids = new Set(group.buildingIds)
      const list = sortCatalogProperties(
        properties.filter((p) => (p.buildingId ? ids.has(p.buildingId) : false)),
        "available-first",
      )
      map.set(group.siteKey, list)
    }
    return map
  }, [buildings, properties])

  const activeCampusPolygons = useMemo(
    () => MASTERPLAN_CAMPUS_BUILDINGS.filter((item) => groupsByOsmKey.has(item.siteKey)),
    [groupsByOsmKey],
  )
  const officePolygon = useMemo(
    () => MASTERPLAN_CAMPUS_BUILDINGS.find((item) => item.isOffice) ?? null,
    [],
  )

  const resetSelection = useCallback(() => {
    setOfficeOpen(false)
    if (selectedSiteKey !== "all") {
      onSelectSite("all")
    }
  }, [onSelectSite, selectedSiteKey])

  // Escape возвращает камеру на общий план
  useEffect(() => {
    if (selectedSiteKey === "all" && !officeOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        resetSelection()
      }
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [officeOpen, resetSelection, selectedSiteKey])

  // Синхронизация мобильной ленты scroll-snap с выбранным корпусом
  useEffect(() => {
    const strip = snapStripRef.current
    if (!strip || selectedSiteKey === "all") return
    const targetCard = strip.querySelector<HTMLElement>(`[data-snap-site="${selectedSiteKey}"]`)
    if (targetCard && typeof targetCard.scrollIntoView === "function") {
      targetCard.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" })
    }
  }, [selectedSiteKey])

  const effectiveHoveredKey = hoveredKey ?? highlightedSiteKey
  const focusedSiteKey: CampusSiteKey | null = officeOpen
    ? "uk-office"
    : selectedBuilding?.osmSiteKey ?? null

  const toggleSite = useCallback(
    (siteKey: string) => {
      setOfficeOpen(false)
      setHoveredKey(null)
      onSelectSite(selectedSiteKey === siteKey ? "all" : siteKey)
    },
    [onSelectSite, selectedSiteKey],
  )

  const handlePolygonClick = useCallback(
    (siteKey: CampusSiteKey) => {
      if (groupsByOsmKey.has(siteKey)) {
        toggleSite(siteKey)
        return
      }
      if (siteKey === "uk-office") {
        setOfficeOpen((open) => !open)
      }
    },
    [groupsByOsmKey, toggleSite],
  )

  const getBuildingState = useCallback(
    (b: CampusBuilding3D): BuildingVisualState => {
      const group = groupsByOsmKey.get(b.siteKey)
      if (group) {
        if (selectedSiteKey === b.siteKey) return "selected"
        if (effectiveHoveredKey === b.siteKey) return "hovered"
        return group.availableCount > 0 ? "available" : "occupied"
      }
      if (b.isOffice) {
        if (officeOpen || effectiveHoveredKey === "uk-office") return "hovered"
        return "office"
      }
      return "context"
    },
    [effectiveHoveredKey, groupsByOsmKey, officeOpen, selectedSiteKey],
  )

  const isBuildingInteractive = useCallback(
    (b: CampusBuilding3D) => groupsByOsmKey.has(b.siteKey) || b.isOffice,
    [groupsByOsmKey],
  )

  const isBuildingLifted = useCallback(
    (b: CampusBuilding3D) => {
      if (groupsByOsmKey.has(b.siteKey)) {
        return selectedSiteKey === b.siteKey || effectiveHoveredKey === b.siteKey
      }
      if (b.isOffice) {
        return officeOpen || effectiveHoveredKey === "uk-office"
      }
      return false
    },
    [effectiveHoveredKey, groupsByOsmKey, officeOpen, selectedSiteKey],
  )

  const handlePinHoverStart = useCallback((siteKey: string) => {
    setHoveredKey(siteKey)
  }, [])

  const handlePinHoverEnd = useCallback((siteKey: string) => {
    setHoveredKey((cur) => (cur === siteKey ? null : cur))
  }, [])

  if (buildings.length === 0) return null

  const focusedGeo = focusedSiteKey ? getCampusBuildingGeometry(focusedSiteKey) : null
  const currentS = focusedGeo ? focusedGeo.camera.s : ESTABLISHING_CAMERA.desktop.s
  const liveAnnouncement = selectedBuilding
    ? `${selectedBuilding.name}: ${buildingStatusLine(selectedBuilding)}, ${formatArea(
        selectedBuilding.availableCount > 0 ? selectedBuilding.freeArea : selectedBuilding.totalArea,
      )}${focusedGeo?.routeLengthM ? `. Маршрут от въезда с ул. Планетной — около ${focusedGeo.routeLengthM} м.` : ""}`
    : officeOpen
      ? `Офис ООО «УК ЭТРО», ул. Планетная, зд. 30, корп. 1а. Телефон ${siteConfig.phone}.`
      : ""

  const handleSnapScroll = () => {
    if (snapTimerRef.current !== null) window.clearTimeout(snapTimerRef.current)
    snapTimerRef.current = window.setTimeout(() => {
      const strip = snapStripRef.current
      if (!strip) return
      const stripCenter = strip.scrollLeft + strip.clientWidth / 2
      let closestKey: string | null = null
      let closestDist = Infinity
      for (const el of Array.from(strip.querySelectorAll<HTMLElement>("[data-snap-site]"))) {
        const cardCenter = el.offsetLeft + el.offsetWidth / 2
        const d = Math.abs(cardCenter - stripCenter)
        if (d < closestDist) {
          closestDist = d
          closestKey = el.dataset.snapSite ?? null
        }
      }
      if (closestKey && closestKey !== selectedSiteKey) {
        onSelectSite(closestKey)
      }
    }, 180)
  }

  const isSplit = layout === "split"
  const isResponsiveSplit = layout === "responsive-split"

  return (
    <section
      aria-labelledby="campus-masterplan-heading"
      data-testid="building-scheme"
      className={cn(
        "surface-1 overflow-hidden rounded-2xl border border-border",
        isSplit ? "flex flex-col" : isResponsiveSplit ? "mb-6 xl:mb-0" : "mb-6",
        className,
      )}
    >
      {/* Объявление для экранных дикторов при перелёте камеры */}
      <p className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </p>

      {/* Шапка генплана — на md+ фиксированная высота (0 px скачка при появлении кнопки «Весь квартал») */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/80 bg-surface-2 px-4 py-2.5 sm:px-5">
        <div className="min-w-0">
          <h2
            id="campus-masterplan-heading"
            className="font-display text-2xl leading-tight tracking-tight text-foreground"
          >
            Генплан квартала
          </h2>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className={cn(
              "min-h-11 rounded-full transition-[opacity,background-color,color] duration-150",
              selectedBuilding || officeOpen
                ? "inline-flex visible opacity-100"
                : "hidden md:inline-flex md:pointer-events-none md:invisible md:opacity-0",
            )}
            tabIndex={selectedBuilding || officeOpen ? 0 : -1}
            aria-hidden={!(selectedBuilding || officeOpen)}
            onClick={resetSelection}
            data-testid="building-scheme-reset"
          >
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Весь квартал
          </Button>

          {/* Переключатель «Генплан / Список» на смартфонах */}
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

      {/* Сцена + Реестр корпусов */}
      <div
        className={cn(
          "grid",
          isSplit
            ? "grid-cols-1"
            : isResponsiveSplit
              ? "lg:grid-cols-[1.52fr_1fr] xl:grid-cols-1"
              : "lg:grid-cols-[1.52fr_1fr]",
        )}
      >
        <div
          id="campus-masterplan-canvas"
          className={cn(
            "relative overflow-hidden bg-surface-sunken",
            mobileMode === "map" ? "block" : "hidden md:block",
          )}
        >
          <SharedViewTransition name="campus-locator">
            <div>
              <CampusMasterplanScene
            mode="interactive"
            focusedSiteKey={focusedSiteKey}
            enableIntroBreath={enableIntroBreath}
            getBuildingState={getBuildingState}
            isBuildingInteractive={isBuildingInteractive}
            isBuildingLifted={isBuildingLifted}
            onBuildingClick={handlePolygonClick}
            onBuildingHover={setHoveredKey}
            onBackgroundClick={resetSelection}
            className={
              isSplit || isResponsiveSplit
                ? "xl:aspect-auto xl:h-[360px] 2xl:h-[420px]"
                : undefined
            }
          >
            <div className="pointer-events-none absolute inset-0">
              {activeCampusPolygons.map((poly) => {
                const group = groupsByOsmKey.get(poly.siteKey)
                if (!group) return null
                const isSelected = selectedSiteKey === poly.siteKey
                const isHovered = effectiveHoveredKey === poly.siteKey
                const hasAvailable = group.availableCount > 0
                // Поповер только на наведении НЕвыбранного корпуса — чтобы не закрывать соседей после клика
                const showHoverPopover = hoveredKey === poly.siteKey && !isSelected

                return (
                  <MasterplanPin3D
                    key={poly.siteKey}
                    geometry={poly}
                    group={group}
                    currentScale={currentS}
                    isSelected={isSelected}
                    isHovered={isHovered}
                    hasAvailable={hasAvailable}
                    showPopover={showHoverPopover}
                    onToggle={toggleSite}
                    onHoverStart={handlePinHoverStart}
                    onHoverEnd={handlePinHoverEnd}
                  />
                )
              })}

              {/* Ориентир Офиса ООО «УК ЭТРО» */}
              {officePolygon && !groupsByOsmKey.has(officePolygon.siteKey) ? (
                <div
                  style={{
                    left: `${officePolygon.pinXPercent}%`,
                    top: `${officePolygon.pinYPercent}%`,
                  }}
                  className={cn(
                    "pointer-events-auto absolute",
                    officeOpen || hoveredKey === "uk-office" ? "z-30" : "z-10",
                  )}
                >
                  <div
                    data-pin-scaler="true"
                    style={{ transform: `scale(${(1 / currentS).toFixed(4)})` }}
                    className="origin-top-left"
                  >
                    <div className="-translate-x-1/2 -translate-y-full">
                      <button
                        type="button"
                        data-masterplan-pin="uk-office"
                        aria-label="Офис ООО «УК ЭТРО» — ул. Планетная, зд. 30, корп. 1а"
                        aria-expanded={officeOpen}
                        onClick={(e) => {
                          e.stopPropagation()
                          setOfficeOpen((open) => !open)
                        }}
                        onMouseEnter={() => setHoveredKey("uk-office")}
                        onMouseLeave={() => setHoveredKey((cur) => (cur === "uk-office" ? null : cur))}
                        className="group relative flex min-h-11 min-w-11 flex-col items-center justify-end outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
                      >
                        <span
                          className={cn(
                            "inline-flex h-8 items-center gap-1 rounded-full border-2 px-2.5 text-[13px] font-semibold shadow-sm transition-[transform,background-color,color] duration-150",
                            officeOpen || hoveredKey === "uk-office"
                              ? "-translate-y-1 border-brass bg-brass text-primary-foreground"
                              : "border-brass/85 bg-surface-3 text-brass group-hover:bg-brass group-hover:text-primary-foreground",
                          )}
                        >
                          <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                          УК
                        </span>
                        <span aria-hidden="true" className="h-2.5 w-0.5 bg-brass/80" />
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-brass" />
                      </button>

                      {hoveredKey === "uk-office" || officeOpen ? (
                        <div
                          role="status"
                          className="masterplan-popover pointer-events-none absolute bottom-full left-1/2 z-30 mb-1.5 w-64 -translate-x-1/2 rounded-xl border border-brass/35 bg-surface-3 p-3.5 text-left shadow-lg"
                        >
                          <p className="text-sm font-semibold text-foreground">Офис ООО «УК ЭТРО»</p>
                          <p className="mt-0.5 text-[13px] text-muted-foreground">ул. Планетная, зд. 30, корп. 1а, оф. 502</p>
                          <p className="mt-1.5 flex items-center gap-1.5 text-[13px] text-foreground tabular-nums">
                            <Phone className="h-3.5 w-3.5 shrink-0 text-brass" aria-hidden="true" />
                            {siteConfig.phone} · {siteConfig.workHours}
                          </p>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}
            </div>
          </CampusMasterplanScene>
            </div>
          </SharedViewTransition>

          {/* Мобильная лента корпусов со scroll-snap под 3D-макетом */}
          <div
            ref={snapStripRef}
            onScroll={handleSnapScroll}
            aria-label="Быстрый выбор корпуса"
            className="flex snap-x snap-mandatory gap-2.5 overflow-x-auto border-t border-border/80 bg-surface-1 px-3 py-3 md:hidden"
          >
            {buildings.map((building) => {
              const isSelected = selectedSiteKey === building.siteKey
              const hasAvailable = building.availableCount > 0
              const areaLabel = hasAvailable ? formatArea(building.freeArea) : formatArea(building.totalArea)
              return (
                <button
                  key={building.siteKey}
                  type="button"
                  data-snap-site={building.siteKey}
                  aria-pressed={isSelected}
                  onClick={() => toggleSite(building.siteKey)}
                  className={cn(
                    "flex min-h-14 w-[82%] shrink-0 snap-center items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left transition-[background-color,border-color,color] duration-150",
                    isSelected
                      ? "border-primary bg-primary text-primary-foreground shadow-sm"
                      : "border-border bg-surface-3 text-foreground",
                  )}
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                      isSelected
                        ? "bg-primary-foreground text-primary"
                        : hasAvailable
                          ? "bg-primary text-primary-foreground"
                          : "border border-border bg-surface-sunken text-muted-foreground",
                    )}
                  >
                    {building.pinNumber ?? <Building2 className="h-4 w-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{building.name}</span>
                    <span
                      className={cn(
                        "block truncate text-[13px]",
                        isSelected ? "text-primary-foreground/85" : "text-muted-foreground",
                      )}
                    >
                      {building.shortAddress} · {areaLabel}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Реестр корпусов с раскрытием карточки выбранного корпуса */}
        <div
          className={cn(
            "flex-col justify-between border-t border-border/80 bg-surface-1",
            !isSplit && (isResponsiveSplit ? "lg:border-l lg:border-t-0 xl:border-l-0 xl:border-t" : "lg:border-l lg:border-t-0"),
            mobileMode === "list" ? "flex" : "hidden md:flex",
          )}
        >
          <div className="divide-y divide-border/70">
            {buildings.map((building) => {
              const isSelected = selectedSiteKey === building.siteKey
              const isHovered = effectiveHoveredKey === building.siteKey
              const hasAvailable = building.availableCount > 0
              const areaLabel = hasAvailable
                ? formatArea(building.freeArea)
                : formatArea(building.totalArea)
              const buildingPremises = premisesBySiteKey.get(building.siteKey) ?? []

              return (
                <div key={building.siteKey} className="bg-transparent">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    aria-expanded={isSelected}
                    data-testid={`building-row-${building.siteKey}`}
                    onClick={() => toggleSite(building.siteKey)}
                    onMouseEnter={() => setHoveredKey(building.siteKey)}
                    onMouseLeave={() =>
                      setHoveredKey((cur) => (cur === building.siteKey ? null : cur))
                    }
                    className={cn(
                      "flex min-h-14 w-full items-start gap-3 px-4 py-3 text-left outline-none transition-[background-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5",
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
                        "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold tabular-nums transition-colors duration-150",
                        isSelected
                          ? "bg-primary-foreground text-primary"
                          : hasAvailable
                            ? "bg-primary text-primary-foreground"
                            : "border border-border bg-surface-sunken text-muted-foreground",
                      )}
                    >
                      {building.pinNumber ?? <Building2 className="h-4 w-4" />}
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
                          "mt-0.5 inline-flex items-center gap-1 text-[13px]",
                          isSelected ? "text-primary-foreground/85" : "text-muted-foreground",
                        )}
                      >
                        {hasAvailable ? (
                          <DoorOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        ) : (
                          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        )}
                        {buildingStatusLine(building)}
                      </span>
                    </span>
                  </button>

                  {/* Раскрывающаяся карточка выбранного корпуса вместо поповера поверх соседей */}
                  {isSelected && buildingPremises.length > 0 ? (
                    <div className="bg-surface-2/80">
                      <div className="space-y-2 border-t border-border/60 px-4 py-3 sm:px-5">
                        <ul className="space-y-1.5">
                          {buildingPremises.slice(0, 3).map((item) => (
                            <li key={item.id}>
                              <Link
                                href={`/properties/${item.id}`}
                                className="group flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border/75 bg-surface-3 px-3 py-2 text-sm transition-[border-color,background-color] duration-150 hover:border-primary/45 hover:bg-accent/35"
                              >
                                <span className="min-w-0 flex-1">
                                  <span className="block truncate font-medium text-foreground group-hover:text-primary">
                                    {item.title}
                                  </span>
                                  <span className="block text-[13px] text-muted-foreground tabular-nums">
                                    {formatArea(item.area)} · {floorLabel(item.floor)} ·{" "}
                                    {propertyStatusBadgeLabel(item)}
                                  </span>
                                </span>
                                <span className="flex shrink-0 items-center gap-1.5 font-semibold text-foreground tabular-nums">
                                  <span>{formatPrice(item.price)} ₽</span>
                                  <ArrowUpRight
                                    className="h-4 w-4 text-primary transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
                                    aria-hidden="true"
                                  />
                                </span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                        {buildingPremises.length > 3 ? (
                          <p className="text-[13px] text-muted-foreground">
                            Показаны первые 3 из {buildingPremises.length} помещений — весь список в каталоге.
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              )
            })}
          </div>

          <div className="flex items-center gap-2.5 border-t border-border/80 bg-surface-sunken/60 px-4 py-3 text-sm text-muted-foreground sm:px-5">
            <MapPin className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
            <span className="min-w-0">
              Офис ООО «УК ЭТРО»: <strong className="font-medium text-foreground">ул. Планетная, зд. 30, корп. 1а, оф. 502</strong>
            </span>
          </div>
        </div>
      </div>
    </section>
  )
})

interface MasterplanPin3DProps {
  geometry: CampusBuilding3D
  group: MasterplanBuildingGroup
  currentScale: number
  isSelected: boolean
  isHovered: boolean
  hasAvailable: boolean
  showPopover: boolean
  onToggle: (siteKey: string) => void
  onHoverStart: (siteKey: string) => void
  onHoverEnd: (siteKey: string) => void
}

const MasterplanPin3D = memo(function MasterplanPin3D({
  geometry,
  group,
  currentScale,
  isSelected,
  isHovered,
  hasAvailable,
  showPopover,
  onToggle,
  onHoverStart,
  onHoverEnd,
}: MasterplanPin3DProps) {
  const openBelow = geometry.pinYPercent < 42
  const alignRight = geometry.pinXPercent > 60
  const alignLeft = geometry.pinXPercent < 40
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
        "pointer-events-auto absolute",
        showPopover ? "z-30" : isSelected ? "z-20" : "z-10",
      )}
    >
      <div
        data-pin-scaler="true"
        style={{ transform: `scale(${(1 / currentScale).toFixed(4)})` }}
        className="origin-top-left"
      >
        <div className="-translate-x-1/2 -translate-y-full">
          {/* 3D-булавка 40px визуально / 44px хитбокс с иконкой статуса */}
          <button
            type="button"
            data-masterplan-pin={group.siteKey}
            aria-pressed={isSelected}
            aria-label={`${group.name}, ${group.shortAddress}: ${statusText}, ${areaLabel}`}
            data-testid={`building-pin-${group.siteKey}`}
            onClick={(e) => {
              e.stopPropagation()
              onToggle(group.siteKey)
            }}
            onMouseEnter={() => onHoverStart(group.siteKey)}
            onMouseLeave={() => onHoverEnd(group.siteKey)}
            onFocus={() => onHoverStart(group.siteKey)}
            onBlur={() => onHoverEnd(group.siteKey)}
            className="group relative flex min-h-11 min-w-11 flex-col items-center justify-end outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
          >
            <span
              className={cn(
                "relative flex size-10 items-center justify-center rounded-full border-2 text-base font-semibold tabular-nums shadow-md transition-[transform,background-color,color,border-color] duration-150",
                isSelected
                  ? "-translate-y-1.5 scale-105 border-brass bg-primary text-primary-foreground"
                  : isHovered
                    ? "-translate-y-1 scale-105 border-primary bg-primary text-primary-foreground"
                    : hasAvailable
                      ? "border-primary bg-surface-3 text-primary"
                      : "border-line-control bg-surface-3 text-foreground",
              )}
            >
              {group.pinNumber}
              <span
                aria-hidden="true"
                className={cn(
                  "absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full border border-surface-3 shadow-2xs",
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
                lifted
                  ? "h-3 bg-brass"
                  : hasAvailable
                    ? "h-2 bg-primary/80"
                    : "h-2 bg-foreground/45",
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

          {/* Hover-подсказка только для невыбранного корпуса (не заслоняет соседей после клика) */}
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
              <p className="mt-0.5 text-[13px] text-muted-foreground">
                {group.shortAddress}
                {group.altAddress && !group.shortAddress.includes(group.altAddress)
                  ? ` (${group.altAddress})`
                  : ""}
                {group.floors ? ` · ${group.floors} эт.` : ""}
              </p>
              <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-border/70 pt-2 text-[13px] tabular-nums">
                <span
                  className={cn(
                    "inline-flex items-center gap-1 font-medium",
                    hasAvailable ? "text-success" : "text-muted-foreground",
                  )}
                >
                  {hasAvailable ? (
                    <DoorOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  {statusText}
                </span>
                <span className="font-semibold text-foreground">{areaLabel}</span>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
})
