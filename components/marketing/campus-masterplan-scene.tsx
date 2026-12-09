"use client"

import {
  MASTERPLAN_CAMPUS_BUILDINGS,
  MASTERPLAN_CONTEXT_BUILDINGS,
  MASTERPLAN_LANDMARKS,
  MASTERPLAN_NORTH_ROTATION_DEG,
  MASTERPLAN_PARK_POLYGONS,
  MASTERPLAN_PARK_TREES,
  MASTERPLAN_PARKING_POLYGONS,
  MASTERPLAN_ROADS,
  MASTERPLAN_SCALE_100M_PX,
  MASTERPLAN_SCENE_ORDER,
  MASTERPLAN_VIEWBOX,
  type CampusBuilding3D,
  type CampusSiteKey,
} from "@/lib/campus-masterplan-geometry"
import { cn } from "@/lib/utils"

export type BuildingVisualState =
  | "context"
  | "available"
  | "occupied"
  | "office"
  | "selectable"
  | "hovered"
  | "selected"

interface Palette3D {
  walls: readonly [string, string, string]
  roof: string
  roofStroke: string
  roofStrokeWidth: number
  parapet: string
  floorLine: string
  floorLineOpacity: number
  skylight: string
}

const PALETTES: Record<BuildingVisualState, Palette3D> = {
  context: {
    walls: ["#e9e4d7", "#dcd5c5", "#cac2af"],
    roof: "#f4f0e6",
    roofStroke: "#d4cdb9",
    roofStrokeWidth: 0.7,
    parapet: "#ebe6d9",
    floorLine: "#57534a",
    floorLineOpacity: 0,
    skylight: "#dce4dd",
  },
  selectable: {
    walls: ["#f3efe4", "#e0d9c8", "#c8c0ac"],
    roof: "#fbf9f3",
    roofStroke: "#6b665b",
    roofStrokeWidth: 1.15,
    parapet: "#f0ece1",
    floorLine: "#57534a",
    floorLineOpacity: 0.22,
    skylight: "#d8e3da",
  },
  occupied: {
    walls: ["#f1ece0", "#d5cdba", "#b5ab96"],
    roof: "#fbf8f0",
    roofStroke: "#585e53",
    roofStrokeWidth: 1.35,
    parapet: "#e8e2d2",
    floorLine: "#47443c",
    floorLineOpacity: 0.3,
    skylight: "#d2ded5",
  },
  available: {
    walls: ["#ebf2eb", "#c7d8ca", "#99b49f"],
    roof: "#fcfdf9",
    roofStroke: "#2c4a33",
    roofStrokeWidth: 1.55,
    parapet: "#e2ede3",
    floorLine: "#2c4a33",
    floorLineOpacity: 0.34,
    skylight: "#c3d9c8",
  },
  office: {
    walls: ["#f1e5d8", "#dcc3ad", "#bc987c"],
    roof: "#faf3eb",
    roofStroke: "#91562f",
    roofStrokeWidth: 1.45,
    parapet: "#efe0d1",
    floorLine: "#91562f",
    floorLineOpacity: 0.24,
    skylight: "#e9d4c1",
  },
  hovered: {
    walls: ["#4e7857", "#395d41", "#243e2a"],
    roof: "#365a3e",
    roofStroke: "#b9794a",
    roofStrokeWidth: 1.55,
    parapet: "#2c4b33",
    floorLine: "#f3f7f3",
    floorLineOpacity: 0.26,
    skylight: "#5e8968",
  },
  selected: {
    walls: ["#3d6647", "#2c4a33", "#192f1e"],
    roof: "#2c4a33",
    roofStroke: "#b9794a",
    roofStrokeWidth: 1.8,
    parapet: "#213a27",
    floorLine: "#f3f7f3",
    floorLineOpacity: 0.3,
    skylight: "#4f7c5a",
  },
}

const TREE_BASE = ["#6b8a6b", "#5c7a5d", "#7a9878"] as const
const TREE_TOP = ["#9ab797", "#8ca98a", "#aac3a6"] as const

export interface CampusMasterplanSceneProps {
  /** Визуальное состояние каждого из 11 корпусов квартала */
  getBuildingState: (building: CampusBuilding3D) => BuildingVisualState
  /** Какие корпуса кликабельны прямо по 3D-полигону */
  isBuildingInteractive: (building: CampusBuilding3D) => boolean
  /** Какой корпус поднят над макетом (выбран или наведён) */
  isBuildingLifted: (building: CampusBuilding3D) => boolean
  onBuildingClick?: (siteKey: CampusSiteKey) => void
  onBuildingHover?: (siteKey: CampusSiteKey | null) => void
  /** Дополнительные HTML-элементы поверх 3D-макета (пины, поповеры) */
  children?: React.ReactNode
  /** Компактный режим для встроенного выбора корпуса в админке */
  compact?: boolean
  ariaLabel?: string
}

/**
 * Общая 2.5D-аксонометрическая сцена (архитектурный 3D-макет квартала УК «ЭТРО» на реальных OSM-данных).
 *
 * Инварианты DESIGN.md:
 * - 0 <text> внутри SVG (все подписи улиц, парка, пины и всплывающие карточки живут в HTML-слое);
 * - единая сортировка зданий по глубине (Painter's Algorithm сзади → вперёд);
 * - физически точные падающие тени, освещённые/теневые фасады, межэтажные линии и 3D-кроны парка;
 * - 0 жёлтого/янтарного, 0 runtime-запросов к внешним картам.
 */
export function CampusMasterplanScene({
  getBuildingState,
  isBuildingInteractive,
  isBuildingLifted,
  onBuildingClick,
  onBuildingHover,
  children,
  compact = false,
  ariaLabel = "Архитектурный 3D-генплан квартала ул. Планетная, 30, ул. Красина, 69 и пр-та Дзержинского, 1/4 в Новосибирске",
}: CampusMasterplanSceneProps) {
  return (
    <div className="relative aspect-[840/540] w-full overflow-hidden bg-surface-sunken">
      <svg
        viewBox={`0 0 ${MASTERPLAN_VIEWBOX.width} ${MASTERPLAN_VIEWBOX.height}`}
        className="block h-full w-full select-none"
        role="img"
        aria-label={ariaLabel}
      >
        <defs>
          <clipPath id="campus-3d-clip">
            <rect width={MASTERPLAN_VIEWBOX.width} height={MASTERPLAN_VIEWBOX.height} />
          </clipPath>
          <linearGradient id="campus-ground-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#f4f1e7" />
            <stop offset="55%" stopColor="#eee9dc" />
            <stop offset="100%" stopColor="#e5dfd0" />
          </linearGradient>
          <linearGradient id="campus-park-grad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#dce7d8" />
            <stop offset="100%" stopColor="#cadbc6" />
          </linearGradient>
          <pattern id="campus-iso-grid" width="44" height="44" patternUnits="userSpaceOnUse">
            <path
              d="M 44 0 L 0 0 0 44"
              fill="none"
              stroke="#2c4a33"
              strokeOpacity="0.04"
              strokeWidth="0.8"
            />
          </pattern>
        </defs>

        <g clipPath="url(#campus-3d-clip)">
          {/* 1. Тёплая подоснова архитектурного макета */}
          <rect
            width={MASTERPLAN_VIEWBOX.width}
            height={MASTERPLAN_VIEWBOX.height}
            fill="url(#campus-ground-grad)"
          />
          <rect
            width={MASTERPLAN_VIEWBOX.width}
            height={MASTERPLAN_VIEWBOX.height}
            fill="url(#campus-iso-grid)"
          />

          {/* 2. Парк «Берёзовая роща» (реальный контур OSM + 3D-кроны деревьев) */}
          <g>
            {MASTERPLAN_PARK_POLYGONS.map((d, idx) => (
              <path
                key={`park-${idx}`}
                d={d}
                fill="url(#campus-park-grad)"
                stroke="#9db69b"
                strokeWidth="1.2"
              />
            ))}
            {MASTERPLAN_PARK_TREES.map((tree, idx) => (
              <g key={`tree-${idx}`}>
                <ellipse
                  cx={tree.x + 2.8}
                  cy={tree.y + 2.4}
                  rx={tree.r * 0.96}
                  ry={tree.r * 0.68}
                  fill="#1f3423"
                  fillOpacity="0.16"
                />
                <circle
                  cx={tree.x}
                  cy={tree.y}
                  r={tree.r}
                  fill={TREE_BASE[tree.shade]}
                  fillOpacity="0.92"
                />
                <circle
                  cx={tree.x - tree.r * 0.24}
                  cy={tree.y - tree.r * 0.26}
                  r={tree.r * 0.68}
                  fill={TREE_TOP[tree.shade]}
                />
              </g>
            ))}
          </g>

          {/* 3. Парковки квартала */}
          <g>
            {MASTERPLAN_PARKING_POLYGONS.map((d, idx) => (
              <path
                key={`parking-${idx}`}
                d={d}
                fill="#e2ddd0"
                stroke="#cec8b8"
                strokeWidth="0.9"
              />
            ))}
          </g>

          {/* 4. Дорожная сеть и бордюры */}
          <g fill="none" strokeLinecap="round" strokeLinejoin="round">
            {MASTERPLAN_ROADS.service.map((d, idx) => (
              <g key={`srv-${idx}`}>
                <path d={d} stroke="#dad4c6" strokeWidth="6.4" />
                <path d={d} stroke="#f5f2ea" strokeWidth="4.4" />
              </g>
            ))}
            {MASTERPLAN_ROADS.minor.map((d, idx) => (
              <g key={`min-${idx}`}>
                <path d={d} stroke="#cfc9b8" strokeWidth="14.5" />
                <path d={d} stroke="#faf8f2" strokeWidth="11.2" />
              </g>
            ))}
            {MASTERPLAN_ROADS.major.map((d, idx) => (
              <g key={`maj-${idx}`}>
                <path d={d} stroke="#c7c0ae" strokeWidth="25" />
                <path d={d} stroke="#fffefa" strokeWidth="20" />
                <path
                  d={d}
                  stroke="#9c9586"
                  strokeWidth="1.1"
                  strokeDasharray="7 6"
                  strokeOpacity="0.65"
                />
              </g>
            ))}
          </g>

          {/* 5. Единый слой падающих теней на плоскости земли */}
          <g>
            {MASTERPLAN_CONTEXT_BUILDINGS.map((b) => (
              <path
                key={`ctx-sh-${b.id}`}
                d={b.shadowD}
                fill="#20251f"
                fillOpacity="0.12"
                fillRule="nonzero"
              />
            ))}
            {MASTERPLAN_CAMPUS_BUILDINGS.map((b) => {
              const state = getBuildingState(b)
              const lifted = isBuildingLifted(b)
              const isHighlighted = state !== "context"
              return (
                <path
                  key={`cmp-sh-${b.siteKey}`}
                  d={b.shadowD}
                  fill="#1c3121"
                  fillOpacity={lifted ? 0.3 : isHighlighted ? 0.22 : 0.13}
                  fillRule="nonzero"
                />
              )
            })}
          </g>

          {/* 6. Единый 3D-слой всех зданий квартала (Painter's Algorithm сзади → вперёд) */}
          <g>
            {MASTERPLAN_SCENE_ORDER.map((item) => {
              if (item.kind === "context") {
                const b = MASTERPLAN_CONTEXT_BUILDINGS[item.index]
                const pal = PALETTES.context
                return (
                  <g key={`ctx-${b.id}`}>
                    {b.walls.map((w, wIdx) => (
                      <path
                        key={wIdx}
                        d={w.d}
                        fill={pal.walls[w.shade]}
                        stroke="#c5bda9"
                        strokeWidth="0.45"
                        strokeLinejoin="round"
                      />
                    ))}
                    <path
                      d={b.roofD}
                      fill={pal.roof}
                      stroke={pal.roofStroke}
                      strokeWidth={pal.roofStrokeWidth}
                      strokeLinejoin="round"
                    />
                    {b.parapetD ? (
                      <path
                        d={b.parapetD}
                        fill={pal.parapet}
                        stroke="#dcd5c4"
                        strokeWidth="0.45"
                      />
                    ) : null}
                  </g>
                )
              }

              const b = MASTERPLAN_CAMPUS_BUILDINGS[item.index]
              const state = getBuildingState(b)
              const interactive = isBuildingInteractive(b)
              const lifted = isBuildingLifted(b)
              const pal = PALETTES[state]

              return (
                <g
                  key={`cmp-${b.siteKey}`}
                  data-building-polygon={b.siteKey}
                  data-lifted={lifted ? "true" : "false"}
                  className={cn(
                    "masterplan-building-3d",
                    interactive ? "cursor-pointer" : "pointer-events-none",
                  )}
                  onClick={interactive ? () => onBuildingClick?.(b.siteKey) : undefined}
                  onMouseEnter={interactive ? () => onBuildingHover?.(b.siteKey) : undefined}
                  onMouseLeave={interactive ? () => onBuildingHover?.(null) : undefined}
                >
                  {/* Базовый контур-подсветка у фундамента для выбранного корпуса */}
                  {state === "selected" ? (
                    <path
                      d={b.footprintD}
                      fill="none"
                      stroke="#b9794a"
                      strokeWidth="2.4"
                      strokeOpacity="0.85"
                    />
                  ) : null}

                  {/* Объёмные фасадные стены */}
                  {b.walls.map((w, wIdx) => (
                    <path
                      key={wIdx}
                      d={w.d}
                      fill={pal.walls[w.shade]}
                      stroke={state === "selected" || state === "hovered" ? "#192f1e" : "#b5ae9b"}
                      strokeWidth={state === "context" ? 0.45 : 0.65}
                      strokeLinejoin="round"
                    />
                  ))}

                  {/* Межэтажные линии на многоэтажных корпусах (9 эт. БЦ, 4 эт. ТЦ и офисы) */}
                  {b.floorLinesD && pal.floorLineOpacity > 0 ? (
                    <path
                      d={b.floorLinesD}
                      fill="none"
                      stroke={pal.floorLine}
                      strokeWidth="0.7"
                      strokeOpacity={pal.floorLineOpacity}
                    />
                  ) : null}

                  {/* Кровля и парапет */}
                  <path
                    d={b.roofD}
                    fill={pal.roof}
                    stroke={pal.roofStroke}
                    strokeWidth={pal.roofStrokeWidth}
                    strokeLinejoin="round"
                  />
                  {b.parapetD ? (
                    <path
                      d={b.parapetD}
                      fill={pal.parapet}
                      stroke={pal.roofStroke}
                      strokeOpacity={state === "context" ? 0.3 : 0.45}
                      strokeWidth="0.65"
                      strokeLinejoin="round"
                    />
                  ) : null}

                  {/* Центральный световой фонарь на кровле ТВК (ул. Красина, 69) */}
                  {b.skylightD ? (
                    <path
                      d={b.skylightD}
                      fill={pal.skylight}
                      stroke={pal.roofStroke}
                      strokeOpacity="0.55"
                      strokeWidth="0.75"
                      strokeLinejoin="round"
                    />
                  ) : null}
                </g>
              )
            })}
          </g>
        </g>
      </svg>

      {/* HTML-слой подписей магистралей и парка (0 <text> внутри SVG) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        {MASTERPLAN_LANDMARKS.map((lm) => (
          <span
            key={lm.id}
            style={{
              left: `${lm.xPercent}%`,
              top: `${lm.yPercent}%`,
              transform: `translate(-50%, -50%) rotate(${lm.angle}deg)`,
            }}
            className={cn(
              "absolute select-none leading-tight tracking-wide",
              lm.kind === "park"
                ? "max-w-[7.5rem] rounded-md bg-surface-3/65 px-1.5 py-0.5 text-center text-[10px] font-medium text-primary/90 backdrop-blur-[1px] sm:max-w-[9rem] sm:text-xs"
                : "whitespace-nowrap rounded bg-surface-3/85 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground shadow-2xs sm:text-[11px]",
            )}
          >
            {lm.label}
          </span>
        ))}
      </div>

      {/* Интерактивный HTML-слой пинов и всплывающих карточек */}
      {children}

      {/* Архитектурная фурнитура 3D-макета: ориентированный компас, масштаб, легенда */}
      {!compact ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-3 flex size-9 flex-col items-center justify-center rounded-full border border-border bg-surface-3/95 text-brass shadow-xs"
          >
            <svg
              viewBox="0 0 20 20"
              className="h-4 w-4"
              style={{ transform: `rotate(${MASTERPLAN_NORTH_ROTATION_DEG}deg)` }}
            >
              <path d="M10 2 L13 10 L10 8.2 L7 10 Z" fill="#91562f" />
              <path d="M10 18 L13 10 L10 11.8 L7 10 Z" fill="#c7c0ae" />
            </svg>
            <span className="text-[9px] font-semibold leading-none tracking-wider">С</span>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-1.5 left-2 flex items-center gap-2 rounded-lg border border-border/80 bg-surface-3/92 px-2 py-0.5 text-[11px] text-muted-foreground backdrop-blur-xs sm:bottom-2.5 sm:left-3 sm:px-2.5 sm:py-1 sm:text-xs"
          >
            <span
              className="inline-block h-1.5 border-x border-b border-foreground/70"
              style={{ width: `${Math.round(MASTERPLAN_SCALE_100M_PX * 0.62)}px` }}
            />
            <span className="tabular-nums">100 м</span>
            <span className="hidden text-muted-foreground/75 sm:inline">· 3D · © OpenStreetMap</span>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2.5 right-3 hidden items-center gap-3 rounded-lg border border-border/80 bg-surface-3/92 px-2.5 py-1 text-xs text-muted-foreground backdrop-blur-xs sm:flex"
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
        </>
      ) : null}
    </div>
  )
}
