"use client"

import { useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowUpRight, DoorOpen, Layers, Lock } from "lucide-react"
import { PropertyRequestDialog } from "@/components/marketing/property-request-dialog-lazy"
import {
  FLOOR_PLATE_VIEWBOX,
  getCampusBuildingGeometry,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { floorLabel, formatArea } from "@/lib/format-ru"
import { formatPrice, pluralRu } from "@/lib/plural"
import type { Property } from "@/lib/types"
import { cn } from "@/lib/utils"

export interface FloorPremiseSummary {
  id: string
  title: string
  floor: number
  area: number
  price: number
  status: Property["status"]
}

interface BuildingFloorStackProps {
  siteKey: CampusSiteKey | null
  buildingName: string
  buildingFloors: number | null
  currentFloor: number
  currentPremiseId: string
  currentPremiseTitle: string
  currentPremiseAddress: string
  buildingPremises: FloorPremiseSummary[]
}

/**
 * Изометрическая «стопка этажей» на реальном контуре корпуса (floorPlateD из OSM).
 * Показывает положение текущего помещения по высоте, альтернативные свободные этажи
 * и честную кнопку «Запросить поэтажный план» (без выдуманных планировок).
 */
export function BuildingFloorStack({
  siteKey,
  buildingName,
  buildingFloors,
  currentFloor,
  currentPremiseId,
  currentPremiseTitle,
  currentPremiseAddress,
  buildingPremises,
}: BuildingFloorStackProps) {
  const geo = siteKey ? getCampusBuildingGeometry(siteKey) : null
  const totalFloors = Math.max(1, geo?.floors ?? buildingFloors ?? Math.max(1, currentFloor))
  const hasBasement = currentFloor <= 0 || buildingPremises.some((p) => p.floor <= 0)
  const basementFloor = Math.min(0, currentFloor, ...buildingPremises.map((p) => p.floor))

  const floors = useMemo(() => {
    const list: number[] = []
    for (let f = totalFloors; f >= 1; f -= 1) {
      list.push(f)
    }
    if (hasBasement) {
      list.push(basementFloor)
    }
    return list
  }, [basementFloor, hasBasement, totalFloors])

  const premisesByFloor = useMemo(() => {
    const map = new Map<number, FloorPremiseSummary[]>()
    for (const p of buildingPremises) {
      const arr = map.get(p.floor) ?? []
      arr.push(p)
      map.set(p.floor, arr)
    }
    return map
  }, [buildingPremises])

  const [activeFloor, setActiveFloor] = useState<number>(currentFloor)
  const buttonRefs = useRef<Map<number, HTMLButtonElement>>(new Map())

  const platePath =
    geo?.floorPlateD ?? "M36 46 L176 24 L208 72 L68 94 Z"

  const stepY = floors.length > 6 ? 12 : 15
  const topPad = 14
  const bottomPad = 24
  const svgHeight = topPad + (floors.length - 1) * stepY + FLOOR_PLATE_VIEWBOX.height + bottomPad

  // Индекс грунта (пунктирная линия над цоколем)
  const groundIndex = floors.findIndex((f) => f <= 0)
  const groundLineY =
    groundIndex > 0 ? topPad + groundIndex * stepY + FLOOR_PLATE_VIEWBOX.height * 0.45 : null

  const activePremises = premisesByFloor.get(activeFloor) ?? []
  const activeAvailable = activePremises.filter(
    (p) => p.status === "free" || p.status === "soon",
  )
  const otherAvailableOnFloor = activeAvailable.filter((p) => p.id !== currentPremiseId)

  const handleKeyDown = (event: React.KeyboardEvent, index: number) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    event.preventDefault()
    const nextIndex =
      event.key === "ArrowDown"
        ? (index + 1) % floors.length
        : (index - 1 + floors.length) % floors.length
    const targetFloor = floors[nextIndex]
    setActiveFloor(targetFloor)
    buttonRefs.current.get(targetFloor)?.focus()
  }

  return (
    <section
      aria-labelledby="floor-stack-heading"
      data-testid="building-floor-stack"
      className="surface-1 mt-8 rounded-2xl border border-border p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="floor-stack-heading" className="font-display text-2xl text-foreground">
          Расположение по этажам
        </h2>
        <p className="text-sm text-muted-foreground tabular-nums">
          {buildingName} · {totalFloors}{" "}
          {pluralRu(totalFloors, ["этаж", "этажа", "этажей"])}
        </p>
      </div>

      <div className="mt-5 grid grid-cols-1 items-center gap-6 md:grid-cols-[260px_1fr]">
        {/* Изометрическая «стопка этажей» (0 <text> внутри SVG) */}
        <div className="flex items-center justify-center rounded-xl border border-border/70 bg-surface-sunken/80 p-3">
          <svg
            viewBox={`0 0 ${FLOOR_PLATE_VIEWBOX.width + 24} ${svgHeight}`}
            className="h-auto w-full max-w-[240px] select-none"
            role="img"
            aria-label={`Схема этажности корпуса ${buildingName}: выделен ${floorLabel(currentFloor).toLowerCase()}`}
          >
            <defs>
              <pattern
                id="floor-basement-hatch"
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line x1="0" y1="0" x2="0" y2="8" stroke="#585e53" strokeWidth="1.2" strokeOpacity="0.35" />
              </pattern>
            </defs>

            {groundLineY !== null ? (
              <line
                x1="10"
                y1={groundLineY}
                x2={FLOOR_PLATE_VIEWBOX.width + 14}
                y2={groundLineY}
                stroke="#91562f"
                strokeWidth="1.2"
                strokeDasharray="5 4"
                strokeOpacity="0.65"
              />
            ) : null}

            {/* Отрисовка снизу вверх (Painter's Algorithm), чтобы верхние этажи лежали поверх нижних */}
            {[...floors].reverse().map((floor) => {
              const idxFromTop = floors.indexOf(floor)
              const yOffset = topPad + idxFromTop * stepY
              const isCurrent = floor === currentFloor
              const isActive = floor === activeFloor
              const floorItems = premisesByFloor.get(floor) ?? []
              const hasFree = floorItems.some((p) => p.status === "free" || p.status === "soon")
              const isBasement = floor <= 0

              const fill = isCurrent
                ? "#2c4a33"
                : hasFree
                  ? "#fffefa"
                  : isBasement
                    ? "#e5dfd0"
                    : "#ece7da"
              const edgeFill = isCurrent ? "#1c3121" : hasFree ? "#c7d8ca" : "#d4cdb9"
              const stroke = isCurrent
                ? "#91562f"
                : isActive
                  ? "#2c4a33"
                  : hasFree
                    ? "#2c4a33"
                    : "#b5ae9b"

              return (
                <g
                  key={floor}
                  transform={`translate(${isActive && !isCurrent ? 12 : isCurrent ? 14 : 4}, ${yOffset})`}
                  className="floor-stack-tier cursor-pointer"
                  onMouseEnter={() => setActiveFloor(floor)}
                  onClick={() => setActiveFloor(floor)}
                >
                  {/* Толщина перекрытия (4px вниз) */}
                  <path
                    d={platePath}
                    transform="translate(0, 4)"
                    fill={edgeFill}
                    stroke={stroke}
                    strokeWidth="0.7"
                    strokeLinejoin="round"
                  />
                  {/* Плоскость этажа */}
                  <path
                    d={platePath}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={isCurrent ? "2" : isActive || hasFree ? "1.5" : "0.9"}
                    strokeLinejoin="round"
                  />
                  {isBasement && !isCurrent ? (
                    <path d={platePath} fill="url(#floor-basement-hatch)" />
                  ) : null}
                </g>
              )
            })}
          </svg>
        </div>

        {/* Интерактивный список этажей + детали выбранного этажа */}
        <div className="min-w-0 space-y-4">
          <div
            role="listbox"
            aria-label="Этажи корпуса"
            className="flex flex-wrap gap-2"
          >
            {floors.map((floor, index) => {
              const isCurrent = floor === currentFloor
              const isActive = floor === activeFloor
              const floorItems = premisesByFloor.get(floor) ?? []
              const hasFree = floorItems.some((p) => p.status === "free" || p.status === "soon")

              return (
                <button
                  key={floor}
                  ref={(node) => {
                    if (node) buttonRefs.current.set(floor, node)
                    else buttonRefs.current.delete(floor)
                  }}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  onClick={() => setActiveFloor(floor)}
                  onMouseEnter={() => setActiveFloor(floor)}
                  className={cn(
                    "inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-sm font-medium tabular-nums outline-none transition-[background-color,border-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                    isCurrent
                      ? "border-brass bg-primary text-primary-foreground shadow-xs"
                      : isActive
                        ? "border-primary bg-accent text-primary"
                        : hasFree
                          ? "border-primary/45 bg-surface-3 text-foreground hover:border-primary"
                          : "border-border bg-surface-2 text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                  )}
                >
                  {isCurrent ? (
                    <Layers className="h-3.5 w-3.5 text-primary-foreground" aria-hidden="true" />
                  ) : hasFree ? (
                    <DoorOpen className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  ) : (
                    <Lock className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span>{floorLabel(floor)}</span>
                </button>
              )
            })}
          </div>

          <div className="rounded-xl border border-border/75 bg-surface-3 p-4">
            <p className="text-base font-semibold text-foreground tabular-nums">
              {floorLabel(activeFloor)}
              {activeFloor === currentFloor ? " · это помещение" : ""}
            </p>
            {activeAvailable.length > 0 ? (
              <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                Доступно в каталоге: {activeAvailable.length}{" "}
                {pluralRu(activeAvailable.length, ["помещение", "помещения", "помещений"])} (
                {formatArea(
                  Math.round(activeAvailable.reduce((s, item) => s + item.area, 0) * 10) / 10,
                )}
                )
              </p>
            ) : activePremises.length > 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Помещения на этом этаже сейчас заняты.
              </p>
            ) : (
              <p className="mt-1 text-sm text-muted-foreground">
                Свободных помещений в открытом каталоге на этом этаже сейчас нет.
              </p>
            )}

            {otherAvailableOnFloor.length > 0 ? (
              <ul className="mt-3 space-y-2 border-t border-border/70 pt-3">
                {otherAvailableOnFloor.map((item) => (
                  <li key={item.id}>
                    <Link
                      href={`/properties/${item.id}`}
                      className="group flex min-h-11 items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface-1 px-3 py-2 text-sm transition-colors hover:border-primary/45 hover:bg-accent/40"
                    >
                      <span className="min-w-0 truncate font-medium text-foreground group-hover:text-primary">
                        {item.title} · {formatArea(item.area)}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 font-semibold text-foreground tabular-nums">
                        {formatPrice(item.price)} ₽
                        <ArrowUpRight className="h-4 w-4 text-primary" aria-hidden="true" />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <p className="text-sm text-muted-foreground">
              Поэтажный план с экспликацией и точками подключения отправим по запросу.
            </p>
            <PropertyRequestDialog
              propertyId={currentPremiseId}
              propertyTitle={currentPremiseTitle}
              propertyAddress={currentPremiseAddress}
              triggerLabel="Запросить поэтажный план"
              triggerVariant="outline"
              initialIntent="Запрос поэтажного плана"
              compact
            />
          </div>
        </div>
      </div>
    </section>
  )
}
