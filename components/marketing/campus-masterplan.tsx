"use client"

import { useMemo, useState } from "react"
import { Building2, Compass, List, Map as MapIcon, MapPin, Phone, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  MASTERPLAN_ACTIVE_BUILDINGS,
  MASTERPLAN_CONTEXT_BUILDINGS,
  MASTERPLAN_LANDMARKS,
  MASTERPLAN_PARK_POLYGONS,
  MASTERPLAN_PARKING_POLYGONS,
  MASTERPLAN_ROADS,
  MASTERPLAN_SCALE_100M_PX,
  MASTERPLAN_VIEWBOX,
  type CampusActiveBuildingGeometry,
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
 * Архитектурный генплан квартала УК «ЭТРО» (ул. Планетная, 30 / ул. Красина, 69 / пр-т Дзержинского, 1/4).
 *
 * Инженерный контракт (DESIGN.md):
 * - Реальные полигоны зданий, улиц, парка «Берёзовая роща» и парковок из OpenStreetMap (0 runtime-запросов).
 * - Ноль <text> внутри SVG — все пины, названия корпусов, подписи улиц и всплывающие карточки в HTML-слое.
 * - Физическая дедупликация: все записи по пр-ту Дзержинского, 1/4 объединены в один пин.
 * - На смартфонах (< 768px) — компактный переключатель «Генплан / Список» без дублирующего ряда чипсов.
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
    const map = new Map<string, MasterplanBuildingGroup>()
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

  const catalogPolygons = useMemo(
    () => MASTERPLAN_ACTIVE_BUILDINGS.filter((item) => item.kind === "catalog"),
    [],
  )
  const officePolygon = useMemo(
    () => MASTERPLAN_ACTIVE_BUILDINGS.find((item) => item.kind === "office") ?? null,
    [],
  )

  if (buildings.length === 0) return null

  const toggleSite = (siteKey: string) => {
    setOfficeOpen(false)
    onSelectSite(selectedSiteKey === siteKey ? "all" : siteKey)
  }

  const activePopoverKey = officeOpen ? "uk-office" : hoveredKey ?? (selectedSiteKey !== "all" ? selectedSiteKey : null)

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

      {/* Двухколоночная архитектурная раскладка: слева реальный OSM-чертёж, справа реестр корпусов */}
      <div className="grid lg:grid-cols-[1.58fr_1fr]">
        {/* 1. Векторный кадастровый план OSM + HTML-пины и поповеры */}
        <div
          id="campus-masterplan-canvas"
          className={cn(
            "relative overflow-hidden bg-surface-sunken",
            mobileMode === "map" ? "block" : "hidden md:block",
          )}
        >
          <div className="relative aspect-[800/540] w-full">
            <svg
              viewBox={`0 0 ${MASTERPLAN_VIEWBOX.width} ${MASTERPLAN_VIEWBOX.height}`}
              className="block h-full w-full select-none"
              role="img"
              aria-label="Кадастровый генплан квартала ул. Планетная, 30, ул. Красина, 69 и пр-та Дзержинского, 1/4 в Новосибирске"
            >
              <defs>
                <clipPath id="campus-frame-clip">
                  <rect width={MASTERPLAN_VIEWBOX.width} height={MASTERPLAN_VIEWBOX.height} />
                </clipPath>
                <pattern id="campus-grid-40" width="40" height="40" patternUnits="userSpaceOnUse">
                  <path
                    d="M 40 0 L 0 0 0 40"
                    fill="none"
                    stroke="#2c4a33"
                    strokeOpacity="0.045"
                    strokeWidth="0.75"
                  />
                </pattern>
                <pattern id="park-stipple" width="14" height="14" patternUnits="userSpaceOnUse">
                  <circle cx="4" cy="4" r="1" fill="#2c4a33" fillOpacity="0.14" />
                  <circle cx="11" cy="10" r="1.2" fill="#2c4a33" fillOpacity="0.1" />
                </pattern>
              </defs>

              <g clipPath="url(#campus-frame-clip)">
                {/* Базовая подложка архивной бумаги + тонкая координатная сетка */}
                <rect
                  width={MASTERPLAN_VIEWBOX.width}
                  height={MASTERPLAN_VIEWBOX.height}
                  fill="#f2efe7"
                />
                <rect
                  width={MASTERPLAN_VIEWBOX.width}
                  height={MASTERPLAN_VIEWBOX.height}
                  fill="url(#campus-grid-40)"
                />

                {/* Парк «Берёзовая роща» (реальный multipolygon OSM rel/6234102) */}
                <g aria-hidden="true">
                  {MASTERPLAN_PARK_POLYGONS.map((d, idx) => (
                    <g key={idx}>
                      <path d={d} fill="#dde6d8" stroke="#99b196" strokeWidth="1.25" />
                      <path d={d} fill="url(#park-stipple)" />
                    </g>
                  ))}
                </g>

                {/* Парковки квартала (реальные OSM amenity=parking) */}
                <g aria-hidden="true">
                  {MASTERPLAN_PARKING_POLYGONS.map((p) => (
                    <path
                      key={p.id}
                      d={p.d}
                      fill="#e6e2d7"
                      stroke="#cec7b6"
                      strokeWidth="0.8"
                      strokeDasharray="3 2.5"
                    />
                  ))}
                </g>

                {/* Дорожная сеть OSM: внутриквартальные проезды → улицы → магистрали */}
                <g fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  {MASTERPLAN_ROADS.service.map((r) => (
                    <path key={`s-c-${r.id}`} d={r.d} stroke="#dcd5c5" strokeWidth="5.2" />
                  ))}
                  {MASTERPLAN_ROADS.service.map((r) => (
                    <path key={`s-f-${r.id}`} d={r.d} stroke="#f7f5ef" strokeWidth="3.6" />
                  ))}

                  {MASTERPLAN_ROADS.minor.map((r) => (
                    <path key={`n-c-${r.id}`} d={r.d} stroke="#cbc3b2" strokeWidth="11.5" />
                  ))}
                  {MASTERPLAN_ROADS.minor.map((r) => (
                    <path key={`n-f-${r.id}`} d={r.d} stroke="#faf8f3" strokeWidth="9" />
                  ))}

                  {MASTERPLAN_ROADS.major.map((r) => (
                    <path key={`m-c-${r.id}`} d={r.d} stroke="#bfb6a3" strokeWidth="16" />
                  ))}
                  {MASTERPLAN_ROADS.major.map((r) => (
                    <path key={`m-f-${r.id}`} d={r.d} stroke="#fffefa" strokeWidth="13" />
                  ))}
                  {MASTERPLAN_ROADS.major.map((r) => (
                    <path
                      key={`m-d-${r.id}`}
                      d={r.d}
                      stroke="#91562f"
                      strokeOpacity="0.22"
                      strokeWidth="0.9"
                      strokeDasharray="6 6"
                    />
                  ))}
                </g>

                {/* Фоновые здания квартала (спокойный кадастровый контекст #e9e5d8) */}
                <g aria-hidden="true">
                  {MASTERPLAN_CONTEXT_BUILDINGS.map((b) => (
                    <path
                      key={b.id}
                      d={b.d}
                      fill="#e9e5d8"
                      stroke="#d4cdbc"
                      strokeWidth="0.85"
                    />
                  ))}
                </g>

                {/* Ориентир: офис УК «ЭТРО» (ул. Планетная, 30 к1А) */}
                {officePolygon ? (
                  <g
                    data-building-polygon="uk-office"
                    onClick={() => setOfficeOpen((prev) => !prev)}
                    onMouseEnter={() => setHoveredKey("uk-office")}
                    onMouseLeave={() => setHoveredKey((cur) => (cur === "uk-office" ? null : cur))}
                    className="cursor-pointer"
                  >
                    <path
                      d={officePolygon.d}
                      transform="translate(2 3)"
                      fill="#20251f"
                      fillOpacity="0.1"
                    />
                    <path
                      d={officePolygon.d}
                      fill={officeOpen || hoveredKey === "uk-office" ? "#91562f" : "#f4e9df"}
                      stroke="#91562f"
                      strokeWidth={officeOpen || hoveredKey === "uk-office" ? 2.2 : 1.5}
                      className="transition-[fill,stroke-width] duration-150"
                    />
                  </g>
                ) : null}

                {/* Активные корпуса каталога УК «ЭТРО» (реальные OSM-полигоны, 0 <text>) */}
                {catalogPolygons.map((poly) => {
                  const group = groupsByOsmKey.get(poly.siteKey)
                  const isPresent = Boolean(group)
                  const isSelected = selectedSiteKey === poly.siteKey
                  const isHovered = hoveredKey === poly.siteKey
                  const hasAvailable = (group?.availableCount ?? 0) > 0

                  return (
                    <g
                      key={poly.siteKey}
                      data-building-polygon={poly.siteKey}
                      onClick={() => {
                        if (isPresent) toggleSite(poly.siteKey)
                      }}
                      onMouseEnter={() => {
                        if (isPresent) setHoveredKey(poly.siteKey)
                      }}
                      onMouseLeave={() =>
                        setHoveredKey((cur) => (cur === poly.siteKey ? null : cur))
                      }
                      className={isPresent ? "cursor-pointer" : "pointer-events-none"}
                    >
                      <path
                        d={poly.d}
                        transform="translate(2.5 3.5)"
                        fill="#20251f"
                        fillOpacity={isSelected ? 0.22 : isHovered ? 0.16 : 0.1}
                      />
                      <path
                        d={poly.d}
                        fill={
                          !isPresent
                            ? "#e9e5d8"
                            : isSelected
                              ? "#2c4a33"
                              : isHovered
                                ? "#dce7da"
                                : "#fffefa"
                        }
                        stroke={
                          !isPresent
                            ? "#cfc8b6"
                            : isSelected
                              ? "#b9794a"
                              : hasAvailable
                                ? "#2c4a33"
                                : "#7d776a"
                        }
                        strokeWidth={isSelected ? 2.6 : isHovered ? 2.2 : hasAvailable ? 1.7 : 1.3}
                        className="transition-[fill,stroke,stroke-width] duration-150"
                      />
                    </g>
                  )
                })}
              </g>
            </svg>

            {/* HTML-подписи магистралей и парка «Берёзовая роща» (0 <text> в SVG) */}
            <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
              {MASTERPLAN_LANDMARKS.map((lm) => (
                <span
                  key={lm.id}
                  style={{
                    left: `${lm.xPercent}%`,
                    top: `${lm.yPercent}%`,
                    transform: `translate(-50%, -50%) rotate(${lm.angle}deg)`,
                  }}
                  className={cn(
                    "absolute whitespace-nowrap rounded px-1.5 py-0.5 text-[11px] font-medium tracking-wide sm:text-xs",
                    lm.kind === "park"
                      ? "max-w-[7.5rem] whitespace-normal text-center leading-tight text-primary/85 sm:max-w-[9.5rem]"
                      : "bg-surface-canvas/85 text-muted-foreground shadow-xs",
                  )}
                >
                  {lm.label}
                </span>
              ))}
            </div>

            {/* Интерактивные HTML-пины и якорные карточки поверх карты */}
            <div className="pointer-events-none absolute inset-0">
              {catalogPolygons.map((poly) => {
                const group = groupsByOsmKey.get(poly.siteKey)
                if (!group) return null
                const isSelected = selectedSiteKey === poly.siteKey
                const isHovered = hoveredKey === poly.siteKey
                const hasAvailable = group.availableCount > 0
                const showPopover = activePopoverKey === poly.siteKey
                return (
                  <MasterplanPin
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

              {officePolygon ? (
                <div
                  style={{
                    left: `${officePolygon.pinXPercent}%`,
                    top: `${officePolygon.pinYPercent}%`,
                  }}
                  className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2"
                >
                  <button
                    type="button"
                    aria-label="Офис УК «ЭТРО» — ул. Планетная, 30 к1А"
                    aria-expanded={officeOpen}
                    onClick={() => setOfficeOpen((open) => !open)}
                    onMouseEnter={() => setHoveredKey("uk-office")}
                    onMouseLeave={() => setHoveredKey((cur) => (cur === "uk-office" ? null : cur))}
                    className="group relative flex min-h-11 min-w-11 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
                  >
                    <span
                      className={cn(
                        "inline-flex h-6 items-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold shadow-sm transition-[transform,background-color,color] duration-150 sm:h-7 sm:px-2 sm:text-xs",
                        officeOpen || hoveredKey === "uk-office"
                          ? "scale-105 border-brass bg-brass text-primary-foreground"
                          : "border-brass/70 bg-surface-3 text-brass group-hover:bg-brass group-hover:text-primary-foreground",
                      )}
                    >
                      УК
                    </span>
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

            {/* Архитектурная фурнитура карты: север, масштаб 100 м, краткая легенда */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-3 top-3 flex size-9 flex-col items-center justify-center rounded-full border border-border bg-surface-3/95 text-brass shadow-xs"
            >
              <Compass className="h-3.5 w-3.5" />
              <span className="text-[10px] font-semibold leading-none">С</span>
            </div>

            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-1.5 left-2 flex items-center gap-2 rounded-lg border border-border/80 bg-surface-3/90 px-2 py-0.5 text-[11px] text-muted-foreground backdrop-blur-xs sm:bottom-2.5 sm:left-3 sm:px-2.5 sm:py-1 sm:text-xs"
            >
              <span
                className="inline-block h-1.5 border-x border-b border-foreground/70"
                style={{ width: `${Math.round(MASTERPLAN_SCALE_100M_PX * 0.72)}px` }}
              />
              <span className="tabular-nums">100 м</span>
              <span className="hidden text-muted-foreground/70 sm:inline">· © OpenStreetMap</span>
            </div>

            <div
              aria-hidden="true"
              className="pointer-events-none absolute bottom-2.5 right-3 hidden items-center gap-3 rounded-lg border border-border/80 bg-surface-3/90 px-2.5 py-1 text-xs text-muted-foreground backdrop-blur-xs sm:flex"
            >
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-success" />
                Есть свободные
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-full bg-brass" />
                Офис УК
              </span>
            </div>
          </div>
        </div>

        {/* 2. Архитектурный реестр корпусов (вместо дублирующего ряда чипсов под картой) */}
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

interface MasterplanPinProps {
  geometry: CampusActiveBuildingGeometry
  group: MasterplanBuildingGroup
  isSelected: boolean
  isHovered: boolean
  hasAvailable: boolean
  showPopover: boolean
  onToggle: () => void
  onHoverStart: () => void
  onHoverEnd: () => void
}

function MasterplanPin({
  geometry,
  group,
  isSelected,
  isHovered,
  hasAvailable,
  showPopover,
  onToggle,
  onHoverStart,
  onHoverEnd,
}: MasterplanPinProps) {
  const openBelow = geometry.pinYPercent < 40
  const alignRight = geometry.pinXPercent > 64
  const alignLeft = geometry.pinXPercent < 36
  const areaLabel = hasAvailable ? formatArea(group.freeArea) : formatArea(group.totalArea)
  const statusText = buildingStatusLine(group)

  return (
    <div
      style={{
        left: `${geometry.pinXPercent}%`,
        top: `${geometry.pinYPercent}%`,
      }}
      className={cn(
        "pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2",
        showPopover ? "z-30" : isSelected ? "z-20" : "z-10",
      )}
    >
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
        className="group relative flex min-h-11 min-w-11 items-center justify-center rounded-full outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
      >
        <span
          className={cn(
            "relative flex size-7 items-center justify-center rounded-full border-2 text-xs font-semibold tabular-nums shadow-md transition-[transform,background-color,color,border-color] duration-150 sm:size-8 sm:text-sm",
            isSelected
              ? "scale-110 border-brass-light bg-primary text-primary-foreground"
              : isHovered
                ? "scale-105 border-primary bg-primary text-primary-foreground"
                : hasAvailable
                  ? "border-primary bg-surface-3 text-primary"
                  : "border-line-control bg-surface-3 text-foreground",
          )}
        >
          {geometry.pinNumber}
          {hasAvailable && !isSelected ? (
            <span
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border border-surface-3 bg-success"
            />
          ) : null}
        </span>
      </button>

      {/* Всплывающая HTML-карточка корпуса поверх карты (не обрезается и не перекрывает SVG) */}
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
