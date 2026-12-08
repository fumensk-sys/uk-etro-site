"use client"

import { useMemo, useState } from "react"
import { Building2, ChevronDown, ChevronUp, Compass, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatArea } from "@/lib/format-ru"
import { pluralRu } from "@/lib/plural"
import { cn } from "@/lib/utils"
import type { CatalogBuildingSummary } from "@/lib/catalog-engineering"

interface BuildingSchemeProps {
  buildings: CatalogBuildingSummary[]
  selectedBuildingId: string
  onSelectBuilding: (buildingId: string) => void
}

type SvgSlot = {
  building: CatalogBuildingSummary
  x: number
  y: number
  width: number
  height: number
}

const SVG_WIDTH = 860
const PAD_X = 36
const PAD_TOP = 32
const ROW_HEIGHT = 104
const ROW_GAP = 18
const COL_GAP = 18
const ROAD_HEIGHT = 44

function computeLayout(buildings: CatalogBuildingSummary[]): { slots: SvgSlot[]; svgHeight: number } {
  if (buildings.length === 0) return { slots: [], svgHeight: 200 }
  const maxPerRow = buildings.length <= 3 ? buildings.length : buildings.length <= 6 ? 3 : 4
  const rows: CatalogBuildingSummary[][] = []
  for (let index = 0; index < buildings.length; index += maxPerRow) {
    rows.push(buildings.slice(index, index + maxPerRow))
  }

  const innerWidth = SVG_WIDTH - PAD_X * 2
  const slots: SvgSlot[] = []

  rows.forEach((row, rowIndex) => {
    const y = PAD_TOP + rowIndex * (ROW_HEIGHT + ROW_GAP)
    const totalGaps = Math.max(0, row.length - 1) * COL_GAP
    const usableWidth = innerWidth - totalGaps
    // Пропорциональная ширина по площади с мягким ограничением, чтобы подписи всегда читались.
    const weights = row.map((item) => Math.max(0.75, Math.min(1.45, Math.sqrt(Math.max(item.totalArea, 40) / 250))))
    const totalWeight = weights.reduce((sum, value) => sum + value, 0)
    let cursorX = PAD_X
    row.forEach((building, colIndex) => {
      const width = Math.round((usableWidth * weights[colIndex]) / totalWeight)
      const remaining = colIndex === row.length - 1 ? PAD_X + innerWidth - cursorX : width
      slots.push({
        building,
        x: cursorX,
        y,
        width: Math.max(150, remaining),
        height: ROW_HEIGHT,
      })
      cursorX += remaining + COL_GAP
    })
  })

  const svgHeight = PAD_TOP + rows.length * ROW_HEIGHT + Math.max(0, rows.length - 1) * ROW_GAP + ROAD_HEIGHT + 24
  return { slots, svgHeight }
}

function buildingStatusLine(building: CatalogBuildingSummary): string {
  if (building.freeCount > 0 && building.soonCount > 0) {
    return `${building.freeCount} своб. · ${building.soonCount} скоро`
  }
  if (building.freeCount > 0) {
    return `${building.freeCount} ${pluralRu(building.freeCount, ["свободно", "свободно", "свободно"])}`
  }
  if (building.soonCount > 0) {
    return `${building.soonCount} скоро освободится`
  }
  return `${building.totalCount} ${pluralRu(building.totalCount, ["помещение", "помещения", "помещений"])}`
}

/**
 * Лёгкая архитектурная SVG-схема корпусов с помещениями в публичном каталоге.
 * Выступает визуальным фильтром каталога (синхронизируется с ?building=<id>).
 * Без сторонних картографических библиотек; полная доступность с клавиатуры.
 */
export function BuildingScheme({ buildings, selectedBuildingId, onSelectBuilding }: BuildingSchemeProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null)
  const [mobileMapOpen, setMobileMapOpen] = useState(false)

  const { slots, svgHeight } = useMemo(() => computeLayout(buildings), [buildings])
  const selectedBuilding = useMemo(
    () => buildings.find((item) => item.id === selectedBuildingId) ?? null,
    [buildings, selectedBuildingId],
  )
  const totalAvailableArea = useMemo(
    () => Math.round(buildings.reduce((sum, item) => sum + item.freeArea, 0) * 10) / 10,
    [buildings],
  )
  const totalAvailableCount = useMemo(
    () => buildings.reduce((sum, item) => sum + item.availableCount, 0),
    [buildings],
  )

  if (buildings.length === 0) return null

  const toggleBuilding = (id: string) => {
    onSelectBuilding(selectedBuildingId === id ? "all" : id)
  }

  return (
    <section
      aria-labelledby="building-scheme-heading"
      data-testid="building-scheme"
      className="surface-1 bg-blueprint mb-8 overflow-hidden rounded-2xl border border-border p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow-rule">Схема территории</p>
          <h2 id="building-scheme-heading" className="mt-2 font-display text-2xl leading-tight tracking-tight text-foreground">
            Корпуса на Планетной, 30
          </h2>
          <p className="mt-1 text-sm text-muted-foreground tabular-nums">
            Показаны корпуса с предложениями в каталоге:{" "}
            <strong className="font-medium text-foreground">{buildings.length}</strong>{" "}
            {pluralRu(buildings.length, ["корпус", "корпуса", "корпусов"])}
            {totalAvailableCount > 0 ? (
              <>
                {" · "}доступно <strong className="font-medium text-foreground">{totalAvailableCount}</strong>{" "}
                ({formatArea(totalAvailableArea)})
              </>
            ) : null}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 md:hidden"
            aria-expanded={mobileMapOpen}
            aria-controls="building-scheme-svg-wrap"
            onClick={() => setMobileMapOpen((open) => !open)}
          >
            <Compass className="h-4 w-4 text-brass" aria-hidden="true" />
            {mobileMapOpen ? "Скрыть схему" : "Показать схему"}
            {mobileMapOpen ? <ChevronUp className="h-4 w-4" aria-hidden="true" /> : <ChevronDown className="h-4 w-4" aria-hidden="true" />}
          </Button>
          {selectedBuilding ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => onSelectBuilding("all")}
              data-testid="building-scheme-reset"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Все корпуса
            </Button>
          ) : null}
        </div>
      </div>

      {/* Интерактивный архитектурный план SVG (всегда на >=768px, по кнопке на смартфонах) */}
      <div
        id="building-scheme-svg-wrap"
        className={cn(
          "mt-5 overflow-hidden rounded-xl border border-border/80 bg-surface-canvas/90 p-2 sm:p-3",
          mobileMapOpen ? "block" : "hidden md:block",
        )}
      >
        <svg
          viewBox={`0 0 ${SVG_WIDTH} ${svgHeight}`}
          className="block h-auto w-full max-w-full select-none"
          role="img"
          aria-label="Интерактивная схема корпусов территории УК ЭТРО — выберите корпус для фильтрации помещений"
        >
          {/* Внешняя граница участка */}
          <rect
            x={14}
            y={12}
            width={SVG_WIDTH - 28}
            height={svgHeight - ROAD_HEIGHT - 16}
            rx={14}
            fill="var(--surface-sunken)"
            fillOpacity={0.55}
            stroke="var(--line-strong)"
            strokeWidth={1.25}
            strokeDasharray="6 6"
          />

          {/* Роза сторон света (север) */}
          <g transform={`translate(${SVG_WIDTH - 36}, 28)`} aria-hidden="true">
            <circle cx={0} cy={0} r={12} fill="var(--surface-1)" stroke="var(--brass)" strokeWidth={1} />
            <path d="M0 -8 L3.2 2 L0 0 L-3.2 2 Z" fill="var(--brass)" />
            <text x={0} y={10} textAnchor="middle" fontSize={7.5} fontWeight={600} fill="var(--brass)">
              С
            </text>
          </g>

          {/* Корпуса с помещениями из публичного каталога */}
          {slots.map(({ building, x, y, width, height }) => {
            const isSelected = selectedBuildingId === building.id
            const isHovered = hoveredId === building.id
            const areaText =
              building.availableCount > 0 ? formatArea(building.freeArea) : formatArea(building.totalArea)
            const statusText = buildingStatusLine(building)

            return (
              <g
                key={building.id}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${building.name}: ${statusText}, площадь ${areaText}`}
                data-testid={`building-svg-${building.id}`}
                onClick={() => toggleBuilding(building.id)}
                onMouseEnter={() => setHoveredId(building.id)}
                onMouseLeave={() => setHoveredId((current) => (current === building.id ? null : current))}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    toggleBuilding(building.id)
                  }
                }}
                className="cursor-pointer outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                {/* Мягкая архитектурная подложка-тень */}
                <rect
                  x={x + 3}
                  y={y + 4}
                  width={width}
                  height={height}
                  rx={12}
                  fill="#20251f"
                  fillOpacity={isSelected ? 0.16 : 0.06}
                />

                {/* Контур корпуса */}
                <rect
                  x={x}
                  y={y}
                  width={width}
                  height={height}
                  rx={12}
                  fill={isSelected ? "#2c4a33" : "#fffefa"}
                  stroke={isSelected ? "#91562f" : isHovered ? "#2c4a33" : "#8f8778"}
                  strokeWidth={isSelected ? 2.5 : isHovered ? 2 : 1.25}
                  className="transition-colors duration-150"
                />

                {/* Внутренняя архитектурная линия кровли */}
                <rect
                  x={x + 6}
                  y={y + 6}
                  width={width - 12}
                  height={height - 12}
                  rx={8}
                  fill="none"
                  stroke={isSelected ? "#f3f1e9" : "#e3decf"}
                  strokeOpacity={isSelected ? 0.25 : 0.9}
                  strokeWidth={1}
                />

                {/* Латунная акцентная полоса слева */}
                <rect
                  x={x + 12}
                  y={y + 18}
                  width={3.5}
                  height={height - 36}
                  rx={2}
                  fill={isSelected ? "#b9794a" : "#91562f"}
                />

                {/* Название корпуса */}
                <text
                  x={x + 26}
                  y={y + 38}
                  fontSize={15}
                  fontWeight={600}
                  fill={isSelected ? "#f3f1e9" : "#20251f"}
                >
                  {building.shortLabel}
                </text>

                {/* Свободные помещения */}
                <text
                  x={x + 26}
                  y={y + 60}
                  fontSize={13}
                  fill={isSelected ? "#f3f1e9" : "#585e53"}
                  fillOpacity={isSelected ? 0.88 : 1}
                >
                  {statusText}
                </text>

                {/* Свободная площадь */}
                <text
                  x={x + 26}
                  y={y + 82}
                  fontSize={13.5}
                  fontWeight={600}
                  fill={isSelected ? "#f3f1e9" : "#2c4a33"}
                >
                  {areaText}
                </text>
              </g>
            )
          })}

          {/* Ось проезда — ул. Планетная, 30 */}
          <line
            x1={24}
            y1={svgHeight - ROAD_HEIGHT + 8}
            x2={SVG_WIDTH - 24}
            y2={svgHeight - ROAD_HEIGHT + 8}
            stroke="var(--brass)"
            strokeOpacity={0.45}
            strokeWidth={1.5}
            strokeDasharray="8 6"
          />
          <text
            x={SVG_WIDTH / 2}
            y={svgHeight - 12}
            textAnchor="middle"
            fontSize={12.5}
            fontWeight={500}
            fill="var(--ink-muted)"
            letterSpacing="0.08em"
          >
            УЛ. ПЛАНЕТНАЯ, 30 · ВЪЕЗД НА ТЕРРИТОРИЮ
          </text>
        </svg>
      </div>

      {/* Доступные кнопки-фильтры корпусов (основной интерфейс на мобильных и быстрый дубль с клавиатуры на десктопе) */}
      <div
        role="group"
        aria-label="Фильтр по корпусам"
        className="mt-4 flex flex-wrap gap-2"
      >
        <button
          type="button"
          aria-pressed={selectedBuildingId === "all"}
          data-testid="building-chip-all"
          onClick={() => onSelectBuilding("all")}
          className={cn(
            "inline-flex min-h-11 items-center gap-2 rounded-xl border px-3.5 py-2 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50",
            selectedBuildingId === "all"
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border bg-card text-foreground hover:border-primary/50 hover:bg-accent/50",
          )}
        >
          <span>Все корпуса</span>
          <span
            className={cn(
              "rounded-full px-2 py-0.5 text-xs tabular-nums",
              selectedBuildingId === "all"
                ? "bg-primary-foreground/15 text-primary-foreground"
                : "bg-background-secondary text-muted-foreground",
            )}
          >
            {buildings.length}
          </span>
        </button>

        {buildings.map((building) => {
          const isSelected = selectedBuildingId === building.id
          const areaLabel = building.availableCount > 0 ? formatArea(building.freeArea) : formatArea(building.totalArea)
          return (
            <button
              key={building.id}
              type="button"
              aria-pressed={isSelected}
              data-testid={`building-chip-${building.id}`}
              onClick={() => toggleBuilding(building.id)}
              onMouseEnter={() => setHoveredId(building.id)}
              onMouseLeave={() => setHoveredId((current) => (current === building.id ? null : current))}
              className={cn(
                "inline-flex min-h-11 max-w-full items-center gap-2 rounded-xl border px-3.5 py-2 text-left text-sm outline-none transition-colors duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50",
                isSelected
                  ? "border-brass bg-primary text-primary-foreground ring-1 ring-brass/60"
                  : "border-border bg-card text-foreground hover:border-primary/60 hover:bg-accent/50",
              )}
            >
              <Building2
                className={cn("h-4 w-4 shrink-0", isSelected ? "text-primary-foreground" : "text-brass")}
                aria-hidden="true"
              />
              <span className="truncate font-medium">{building.name}</span>
              <span
                className={cn(
                  "shrink-0 text-xs tabular-nums",
                  isSelected ? "text-primary-foreground/85" : "text-muted-foreground",
                )}
              >
                {building.availableCount > 0 ? `${building.availableCount} · ${areaLabel}` : areaLabel}
              </span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
