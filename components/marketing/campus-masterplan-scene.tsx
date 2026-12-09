"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Building2, DoorOpen, Lock } from "lucide-react"
import {
  ESTABLISHING_CAMERA,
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
  getCampusBuildingGeometry,
  type CameraTarget,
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

export type MasterplanSceneMode = "interactive" | "hero" | "locator" | "portrait" | "picker"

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

/**
 * Палитра 3D-корпусов (DESIGN.md — 0 жёлтого/янтарного).
 * Для выбранного корпуса («selected») сохраняем объём и читаемость этажей:
 * ступенчатые хвойные фасады + светлая бумажная кровля + латунный парапет.
 */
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
    walls: ["#e8e2d3", "#cfc7b4", "#b2a892"],
    roof: "#f8f4ea",
    roofStroke: "#585e53",
    roofStrokeWidth: 1.35,
    parapet: "#e5dfd0",
    floorLine: "#47443c",
    floorLineOpacity: 0.3,
    skylight: "#d2ded5",
  },
  available: {
    walls: ["#dce9dd", "#b5ceba", "#88a88f"],
    roof: "#f1f6f1",
    roofStroke: "#2c4a33",
    roofStrokeWidth: 1.5,
    parapet: "#e4efe5",
    floorLine: "#2c4a33",
    floorLineOpacity: 0.36,
    skylight: "#bad3bf",
  },
  office: {
    walls: ["#f1e5d8", "#dcc3ad", "#bc987c"],
    roof: "#f7eee5",
    roofStroke: "#91562f",
    roofStrokeWidth: 1.45,
    parapet: "#efe1d3",
    floorLine: "#91562f",
    floorLineOpacity: 0.28,
    skylight: "#e9d4c1",
  },
  hovered: {
    walls: ["#5a8664", "#446c4d", "#2e4f36"],
    roof: "#f3f7f2",
    roofStroke: "#91562f",
    roofStrokeWidth: 1.55,
    parapet: "#ddeae0",
    floorLine: "#f3f1e9",
    floorLineOpacity: 0.4,
    skylight: "#c3d9c8",
  },
  selected: {
    walls: ["#4e7857", "#3d6647", "#2c4a33"],
    roof: "#fbfaf6",
    roofStroke: "#91562f",
    roofStrokeWidth: 1.7,
    parapet: "#e6efe7",
    floorLine: "#f3f1e9",
    floorLineOpacity: 0.48,
    skylight: "#c6dccb",
  },
}

const TREE_BASE = ["#6b8a6b", "#5c7a5d", "#7a9878"] as const
const TREE_TOP = ["#9ab797", "#8ca98a", "#aac3a6"] as const

const CAMERA_EASING = "cubic-bezier(0.45, 0, 0.15, 1)"

interface ComputedCameraTransform {
  tx: number
  ty: number
  s: number
  stageW: number
  stageH: number
}

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val))
}

function computeCameraTransform(
  viewportW: number,
  viewportH: number,
  target: CameraTarget,
  focus: readonly [number, number],
): ComputedCameraTransform {
  const aspect = MASTERPLAN_VIEWBOX.width / MASTERPLAN_VIEWBOX.height
  const stageW = Math.max(viewportW, viewportH * aspect)
  const stageH = stageW / aspect
  const s = Math.max(1, target.s)
  const rawTx = focus[0] * viewportW - s * target.cx * stageW
  const rawTy = focus[1] * viewportH - s * target.cy * stageH
  const tx = clamp(rawTx, viewportW - stageW * s, 0)
  const ty = clamp(rawTy, viewportH - stageH * s, 0)
  return { tx, ty, s, stageW, stageH }
}

function formatCameraMatrix(t: ComputedCameraTransform): string {
  return `translate3d(${t.tx.toFixed(2)}px, ${t.ty.toFixed(2)}px, 0) scale(${t.s.toFixed(4)})`
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches
}

function Building3DGroup({
  building,
  state,
  interactive,
  lifted,
  onClick,
  onHover,
}: {
  building: CampusBuilding3D
  state: BuildingVisualState
  interactive: boolean
  lifted: boolean
  onClick?: (siteKey: CampusSiteKey) => void
  onHover?: (siteKey: CampusSiteKey | null) => void
}) {
  const pal = PALETTES[state]
  return (
    <g
      data-building-polygon={building.siteKey}
      data-lifted={lifted ? "true" : "false"}
      className={cn(
        "masterplan-building-3d",
        interactive ? "cursor-pointer" : "pointer-events-none",
      )}
      onClick={
        interactive
          ? (e) => {
              e.stopPropagation()
              onClick?.(building.siteKey)
            }
          : undefined
      }
      onMouseEnter={interactive ? () => onHover?.(building.siteKey) : undefined}
      onMouseLeave={interactive ? () => onHover?.(null) : undefined}
    >
      {state === "selected" ? (
        <path
          d={building.footprintD}
          fill="none"
          stroke="#91562f"
          strokeWidth="2.4"
          strokeOpacity="0.9"
        />
      ) : null}

      {building.walls.map((w, wIdx) => (
        <g key={wIdx}>
          <path
            d={w.d}
            fill={pal.walls[w.shade]}
            stroke={
              w.isBack
                ? "none"
                : state === "selected" || state === "hovered"
                  ? "#1c3121"
                  : "#b5ae9b"
            }
            strokeWidth={w.isBack ? 0 : state === "context" ? 0.45 : 0.65}
            strokeLinejoin="round"
          />
          {!w.isBack && w.floorLinesD && pal.floorLineOpacity > 0 ? (
            <path
              d={w.floorLinesD}
              fill="none"
              stroke={pal.floorLine}
              strokeWidth="0.75"
              strokeOpacity={pal.floorLineOpacity}
            />
          ) : null}
        </g>
      ))}

      <path
        d={building.roofD}
        fill={pal.roof}
        stroke={pal.roofStroke}
        strokeWidth={pal.roofStrokeWidth}
        strokeLinejoin="round"
      />
      {building.parapetD ? (
        <path
          d={building.parapetD}
          fill={pal.parapet}
          stroke={pal.roofStroke}
          strokeOpacity={state === "context" ? 0.3 : 0.48}
          strokeWidth="0.65"
          strokeLinejoin="round"
        />
      ) : null}

      {building.skylightD ? (
        <path
          d={building.skylightD}
          fill={pal.skylight}
          stroke={pal.roofStroke}
          strokeOpacity="0.55"
          strokeWidth="0.75"
          strokeLinejoin="round"
        />
      ) : null}
    </g>
  )
}

export interface CampusMasterplanSceneProps {
  /** Визуальное состояние каждого из 11 корпусов квартала */
  getBuildingState: (building: CampusBuilding3D) => BuildingVisualState
  /** Какие корпуса кликабельны прямо по 3D-полигону */
  isBuildingInteractive: (building: CampusBuilding3D) => boolean
  /** Какой корпус поднят над макетом (выбран или наведён) */
  isBuildingLifted: (building: CampusBuilding3D) => boolean
  /** Выбранный корпус для фокуса камеры, бумажной вуали и слоя маршрута */
  focusedSiteKey?: CampusSiteKey | null
  /** Явная цель камеры; если не задана — вычисляется из mode + focusedSiteKey */
  cameraTarget?: CameraTarget | null
  /** Режим подачи сцены */
  mode?: MasterplanSceneMode
  /** Точка фокуса камеры внутри вьюпорта в долях [fx, fy] */
  focusAnchor?: readonly [number, number]
  /** Однократный «вдох» камеры (1.32 → establishing) на сессию */
  enableIntroBreath?: boolean
  onBuildingClick?: (siteKey: CampusSiteKey) => void
  onBuildingHover?: (siteKey: CampusSiteKey | null) => void
  /** Клик по пустой земле вне корпусов (возврат на общий план) */
  onBackgroundClick?: () => void
  /** Дополнительные HTML-элементы поверх 3D-макета (пины, поповеры) */
  children?: React.ReactNode
  /** Компактный режим без фурнитуры (для админ-пикера / портрета / локатора) */
  compact?: boolean
  /** Скрыть HTML-подписи улиц и парка (например, в мини-локаторе) */
  hideLandmarks?: boolean
  className?: string
  ariaLabel?: string
}

/**
 * Архитектурный 2.5D / 3D-макет квартала УК «ЭТРО» с композитной WAAPI-камерой.
 *
 * Слои камеры:
 * - `.mp-camera`: единый transform (translate3d + scale) на композиторном потоке;
 * - `svg.mp-base`: подоснова, парк, дороги, тени, все 97 зданий (Painter's Algorithm);
 * - `.mp-veil`: мягкая бумажная вуаль `#f7f5ef` (0 → 0.55) при выборе корпуса;
 * - `svg.mp-focus`: чёткая копия выбранного корпуса над вуалью + латунный маршрут + кольцо входа;
 * - `.mp-pins`: HTML-слой подписей и пинов с синхронным обратным масштабом `1/s` (0 `<text>` в SVG).
 */
export function CampusMasterplanScene({
  getBuildingState,
  isBuildingInteractive,
  isBuildingLifted,
  focusedSiteKey = null,
  cameraTarget,
  mode = "interactive",
  focusAnchor,
  enableIntroBreath = false,
  onBuildingClick,
  onBuildingHover,
  onBackgroundClick,
  children,
  compact = false,
  hideLandmarks = false,
  className,
  ariaLabel = "Архитектурный 3D-генплан квартала ул. Планетная, 30, ул. Красина, 69 и пр-та Дзержинского, 1/4 в Новосибирске",
}: CampusMasterplanSceneProps) {
  const uid = useId().replace(/:/g, "")
  const viewportRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<HTMLDivElement>(null)
  const prevTargetRef = useRef<CameraTarget | null>(null)
  const prevMatrixRef = useRef<ComputedCameraTransform | null>(null)
  const activeAnimRef = useRef<Animation[]>([])
  const introPlayedRef = useRef(false)

  const [viewportSize, setViewportSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    const measure = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width > 0 && rect.height > 0) {
        setViewportSize((prev) =>
          Math.abs(prev.w - rect.width) < 0.5 && Math.abs(prev.h - rect.height) < 0.5
            ? prev
            : { w: rect.width, h: rect.height },
        )
      }
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const focusedBuilding = focusedSiteKey ? getCampusBuildingGeometry(focusedSiteKey) : null
  const isPicker = mode === "picker" || (compact && !focusedSiteKey && !cameraTarget && mode === "interactive")

  const resolvedTarget: CameraTarget = (() => {
    if (cameraTarget) return cameraTarget
    if (isPicker) return { cx: 0.5, cy: 0.5, s: 1 }
    if (focusedBuilding) return focusedBuilding.camera
    if (mode === "hero") return ESTABLISHING_CAMERA.hero
    if (viewportSize.w > 0 && viewportSize.w < 640) return ESTABLISHING_CAMERA.mobile
    if (viewportSize.w > 0 && viewportSize.w < 1180) return ESTABLISHING_CAMERA.laptop
    return ESTABLISHING_CAMERA.desktop
  })()

  const resolvedFocus: readonly [number, number] = (() => {
    if (focusAnchor) return focusAnchor
    if (isPicker) return [0.5, 0.5]
    if (mode === "locator" || mode === "portrait") return [0.5, 0.52]
    if (mode === "hero") return [0.54, 0.52]
    if (viewportSize.w > 0 && viewportSize.w < 640) return [0.5, 0.48]
    return focusedBuilding ? [0.46, 0.54] : [0.5, 0.52]
  })()

  const computed =
    viewportSize.w > 0 && viewportSize.h > 0
      ? computeCameraTransform(viewportSize.w, viewportSize.h, resolvedTarget, resolvedFocus)
      : null

  const currentScale = computed?.s ?? resolvedTarget.s

  // Композитная WAAPI-анимация камеры и синхронного обратного масштаба всех [data-pin-scaler]
  useEffect(() => {
    const camEl = cameraRef.current
    if (!camEl || !computed) return

    const nextTransform = formatCameraMatrix(computed)
    const nextInvScale = (1 / computed.s).toFixed(4)
    const scalers = Array.from(camEl.querySelectorAll<HTMLElement>("[data-pin-scaler]"))

    const applyStatic = () => {
      camEl.style.transform = nextTransform
      camEl.style.willChange = "auto"
      for (const node of scalers) {
        node.style.transform = `scale(${nextInvScale})`
      }
    }

    // Останавливаем незавершённые перелёты при быстром переключении корпусов
    for (const anim of activeAnimRef.current) {
      try {
        anim.cancel()
      } catch {
        // ignore
      }
    }
    activeAnimRef.current = []

    const prevMatrix = prevMatrixRef.current
    const prevTarget = prevTargetRef.current
    prevMatrixRef.current = computed
    prevTargetRef.current = resolvedTarget

    const reduced = prefersReducedMotion()
    const canAnimate = typeof camEl.animate === "function" && !reduced && !isPicker

    // Первый вход: статическая установка (плюс однократный «вдох» на hero/витрине)
    if (!prevMatrix || !prevTarget) {
      if (enableIntroBreath && canAnimate && !introPlayedRef.current && !focusedSiteKey) {
        introPlayedRef.current = true
        const storageKey = `uketro-mp-breath-${mode}`
        let alreadyPlayed = false
        try {
          alreadyPlayed = window.sessionStorage.getItem(storageKey) === "1"
          if (!alreadyPlayed) window.sessionStorage.setItem(storageKey, "1")
        } catch {
          // ignore private mode
        }
        if (!alreadyPlayed) {
          const breathStart = computeCameraTransform(
            viewportSize.w,
            viewportSize.h,
            { ...resolvedTarget, s: Number((resolvedTarget.s + 0.08).toFixed(2)) },
            resolvedFocus,
          )
          camEl.style.willChange = "transform"
          const anim = camEl.animate(
            [{ transform: formatCameraMatrix(breathStart) }, { transform: nextTransform }],
            { duration: 900, easing: CAMERA_EASING, fill: "forwards" },
          )
          const invStart = (1 / breathStart.s).toFixed(4)
          const pinAnims = scalers.map((node) =>
            node.animate(
              [{ transform: `scale(${invStart})` }, { transform: `scale(${nextInvScale})` }],
              { duration: 900, easing: CAMERA_EASING, fill: "forwards" },
            ),
          )
          activeAnimRef.current = [anim, ...pinAnims]
          anim.finished
            .then(() => {
              applyStatic()
              anim.cancel()
              for (const p of pinAnims) p.cancel()
            })
            .catch(() => {})
          return
        }
      }
      applyStatic()
      return
    }

    const sameTarget =
      Math.abs(prevTarget.cx - resolvedTarget.cx) < 0.0005 &&
      Math.abs(prevTarget.cy - resolvedTarget.cy) < 0.0005 &&
      Math.abs(prevTarget.s - resolvedTarget.s) < 0.005

    if (sameTarget || !canAnimate) {
      applyStatic()
      return
    }

    const fromTransform = formatCameraMatrix(prevMatrix)
    const fromInvScale = (1 / prevMatrix.s).toFixed(4)

    const isReturning = !focusedSiteKey && prevTarget.s > resolvedTarget.s + 0.1
    const dist = Math.hypot(prevTarget.cx - resolvedTarget.cx, prevTarget.cy - resolvedTarget.cy)
    const isLongJump = Boolean(focusedSiteKey) && prevTarget.s > 1.5 && dist > 0.22

    const duration = isReturning ? 520 : isLongJump ? 700 : 640

    const camKeyframes: Keyframe[] = isLongJump
      ? (() => {
          const midTarget: CameraTarget = {
            cx: (prevTarget.cx + resolvedTarget.cx) / 2,
            cy: (prevTarget.cy + resolvedTarget.cy) / 2,
            s: Math.max(1.25, Math.min(prevTarget.s, resolvedTarget.s) * 0.88),
          }
          const midMatrix = computeCameraTransform(viewportSize.w, viewportSize.h, midTarget, resolvedFocus)
          return [
            { transform: fromTransform },
            { transform: formatCameraMatrix(midMatrix), offset: 0.5 },
            { transform: nextTransform },
          ]
        })()
      : [{ transform: fromTransform }, { transform: nextTransform }]

    const pinKeyframes: Keyframe[] = isLongJump
      ? (() => {
          const midS = Math.max(1.25, Math.min(prevTarget.s, resolvedTarget.s) * 0.88)
          return [
            { transform: `scale(${fromInvScale})` },
            { transform: `scale(${(1 / midS).toFixed(4)})`, offset: 0.5 },
            { transform: `scale(${nextInvScale})` },
          ]
        })()
      : [{ transform: `scale(${fromInvScale})` }, { transform: `scale(${nextInvScale})` }]

    camEl.style.willChange = "transform"
    const camAnim = camEl.animate(camKeyframes, {
      duration,
      easing: CAMERA_EASING,
      fill: "forwards",
    })
    const pinAnims = scalers.map((node) =>
      node.animate(pinKeyframes, {
        duration,
        easing: CAMERA_EASING,
        fill: "forwards",
      }),
    )
    activeAnimRef.current = [camAnim, ...pinAnims]

    camAnim.finished
      .then(() => {
        applyStatic()
        camAnim.cancel()
        for (const p of pinAnims) p.cancel()
      })
      .catch(() => {})
  }, [computed, enableIntroBreath, focusedSiteKey, isPicker, mode, resolvedFocus, resolvedTarget, viewportSize.h, viewportSize.w])

  // Фолбэк-трансформация для SSR до первого измерения ResizeObserver
  const ssrStyle = computed
    ? {
        width: `${computed.stageW}px`,
        height: `${computed.stageH}px`,
      }
    : {
        width: "100%",
        height: "100%",
        transform: isPicker
          ? undefined
          : `translate3d(${clamp((resolvedFocus[0] - resolvedTarget.s * resolvedTarget.cx) * 100, 100 - 100 * resolvedTarget.s, 0).toFixed(2)}%, ${clamp((resolvedFocus[1] - resolvedTarget.s * resolvedTarget.cy) * 100, 100 - 100 * resolvedTarget.s, 0).toFixed(2)}%, 0) scale(${resolvedTarget.s})`,
      }

  const showChrome = !compact && mode === "interactive"
  const showVeil = Boolean(focusedBuilding) && !isPicker && mode !== "hero"

  return (
    <div
      ref={viewportRef}
      data-masterplan-viewport=""
      data-camera-zoom={currentScale.toFixed(2)}
      data-focused-site={focusedSiteKey ?? ""}
      onClick={onBackgroundClick}
      className={cn(
        "relative w-full overflow-hidden bg-surface-sunken",
        mode === "interactive" && "aspect-[4/5] max-h-[62svh] md:aspect-[840/540] md:max-h-none",
        mode === "picker" && "aspect-[840/540]",
        mode === "hero" && "mp-hero-mask h-full min-h-[300px]",
        mode === "locator" && "h-[180px]",
        mode === "portrait" && "aspect-[4/3]",
        className,
      )}
    >
      <div
        ref={cameraRef}
        data-masterplan-camera=""
        style={ssrStyle}
        className="absolute left-0 top-0 origin-top-left"
      >
        {/* Слой 1: базовая 2.5D-сцена квартала (0 <text> внутри SVG) */}
        <svg
          viewBox={`0 0 ${MASTERPLAN_VIEWBOX.width} ${MASTERPLAN_VIEWBOX.height}`}
          preserveAspectRatio="none"
          className="block h-full w-full select-none"
          role="img"
          aria-label={ariaLabel}
        >
          <defs>
            <clipPath id={`mp-clip-${uid}`}>
              <rect width={MASTERPLAN_VIEWBOX.width} height={MASTERPLAN_VIEWBOX.height} />
            </clipPath>
            <linearGradient id={`mp-ground-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#f4f1e7" />
              <stop offset="55%" stopColor="#eee9dc" />
              <stop offset="100%" stopColor="#e5dfd0" />
            </linearGradient>
            <linearGradient id={`mp-park-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#dce7d8" />
              <stop offset="100%" stopColor="#cadbc6" />
            </linearGradient>
            <pattern id={`mp-grid-${uid}`} width="44" height="44" patternUnits="userSpaceOnUse">
              <path
                d="M 44 0 L 0 0 0 44"
                fill="none"
                stroke="#2c4a33"
                strokeOpacity="0.04"
                strokeWidth="0.8"
              />
            </pattern>
          </defs>

          <g clipPath={`url(#mp-clip-${uid})`}>
            <rect
              width={MASTERPLAN_VIEWBOX.width}
              height={MASTERPLAN_VIEWBOX.height}
              fill={`url(#mp-ground-${uid})`}
            />
            <rect
              width={MASTERPLAN_VIEWBOX.width}
              height={MASTERPLAN_VIEWBOX.height}
              fill={`url(#mp-grid-${uid})`}
            />

            {/* Парк «Берёзовая роща» */}
            <g>
              {MASTERPLAN_PARK_POLYGONS.map((d, idx) => (
                <path
                  key={`park-${idx}`}
                  d={d}
                  fill={`url(#mp-park-${uid})`}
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

            {/* Парковки */}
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

            {/* Дорожная сеть: слои «обводка → полотно → осевая» для чистых стыков без раздутых стыков-капсул */}
            <g fill="none" strokeLinecap="butt" strokeLinejoin="round">
              {/* Слой 1: обводки всех дорог (перекрёстки сливаются бесшовно) */}
              {MASTERPLAN_ROADS.service.map((d, idx) => (
                <path key={`srv-c-${idx}`} d={d} stroke="#dad4c6" strokeWidth="6.2" />
              ))}
              {MASTERPLAN_ROADS.minor.map((d, idx) => (
                <path key={`min-c-${idx}`} d={d} stroke="#cfc9b8" strokeWidth="13.6" />
              ))}
              {MASTERPLAN_ROADS.major.map((d, idx) => (
                <path key={`maj-c-${idx}`} d={d} stroke="#c7c0ae" strokeWidth="26" />
              ))}

              {/* Слой 2: полотна дорог */}
              {MASTERPLAN_ROADS.service.map((d, idx) => (
                <path key={`srv-f-${idx}`} d={d} stroke="#f5f2ea" strokeWidth="4.2" />
              ))}
              {MASTERPLAN_ROADS.minor.map((d, idx) => (
                <path key={`min-f-${idx}`} d={d} stroke="#faf8f2" strokeWidth="10.4" />
              ))}
              {MASTERPLAN_ROADS.major.map((d, idx) => (
                <path key={`maj-f-${idx}`} d={d} stroke="#fffefa" strokeWidth="21" />
              ))}

              {/* Слой 3: разметка осевой линии пр-та Дзержинского */}
              {MASTERPLAN_ROADS.major.map((d, idx) => (
                <path
                  key={`maj-m-${idx}`}
                  d={d}
                  stroke="#9c9586"
                  strokeWidth="1.15"
                  strokeDasharray="8 6"
                  strokeOpacity="0.6"
                />
              ))}
            </g>

            {/* Падающие тени */}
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

            {/* Все 97 зданий (Painter's Algorithm) */}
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
                          stroke={w.isBack ? "none" : "#c5bda9"}
                          strokeWidth={w.isBack ? 0 : 0.45}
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
                return (
                  <Building3DGroup
                    key={`cmp-${b.siteKey}`}
                    building={b}
                    state={getBuildingState(b)}
                    interactive={isBuildingInteractive(b)}
                    lifted={isBuildingLifted(b)}
                    onClick={onBuildingClick}
                    onHover={onBuildingHover}
                  />
                )
              })}
            </g>
          </g>
        </svg>

        {/* Слой 2: бумажная вуаль приглушения контекста при фокусе на корпусе */}
        <div
          aria-hidden="true"
          data-active={showVeil ? "true" : "false"}
          className="mp-veil pointer-events-none absolute inset-0"
        />

        {/* Слой 3: фокусный слой (выбранный корпус + латунный маршрут + кольцо входа поверх вуали) */}
        {showVeil && focusedBuilding ? (
          <svg
            viewBox={`0 0 ${MASTERPLAN_VIEWBOX.width} ${MASTERPLAN_VIEWBOX.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 block h-full w-full select-none"
          >
            {/* Тень выбранного корпуса */}
            <path
              d={focusedBuilding.shadowD}
              fill="#1c3121"
              fillOpacity="0.28"
              fillRule="nonzero"
            />

            {/* Инфраструктура латунного маршрута (рисуется автоматически при подтверждённых КПП) */}
            {focusedBuilding.routeD ? (
              <g key={`route-${focusedBuilding.siteKey}`} fill="none" strokeLinecap="round" strokeLinejoin="round">
                <path
                  d={focusedBuilding.routeD}
                  pathLength={1}
                  stroke="#f7f5ef"
                  strokeWidth="6"
                  className="mp-route-path"
                  data-draw="true"
                />
                <path
                  d={focusedBuilding.routeD}
                  pathLength={1}
                  stroke="#91562f"
                  strokeWidth="2.5"
                  className="mp-route-path"
                  data-draw="true"
                />
              </g>
            ) : null}

            {/* Чёткая 3D-копия выбранного корпуса */}
            <Building3DGroup
              building={focusedBuilding}
              state="selected"
              interactive={isBuildingInteractive(focusedBuilding)}
              lifted={isBuildingLifted(focusedBuilding)}
              onClick={onBuildingClick}
              onHover={onBuildingHover}
            />

            {/* Подтверждённая точка входа корпуса (из OSM или от заказчика) */}
            {focusedBuilding.entrance ? (
              <g
                key={`ent-${focusedBuilding.siteKey}`}
                className="mp-entrance-ring"
                data-draw="true"
              >
                <circle
                  cx={focusedBuilding.entrance.x}
                  cy={focusedBuilding.entrance.y}
                  r="6"
                  fill="#fffefa"
                  stroke="#91562f"
                  strokeWidth="2.2"
                />
                <circle
                  cx={focusedBuilding.entrance.x}
                  cy={focusedBuilding.entrance.y}
                  r="2.2"
                  fill="#91562f"
                />
              </g>
            ) : null}
          </svg>
        ) : null}

        {/* Слой 4: HTML-подписи магистралей и парка с обратным масштабом (≥ 13px / 14px, 0 <text> в SVG) */}
        {!hideLandmarks ? (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
            {MASTERPLAN_LANDMARKS.map((lm) => (
              <div
                key={lm.id}
                style={{ left: `${lm.xPercent}%`, top: `${lm.yPercent}%` }}
                className="absolute"
              >
                <div
                  data-pin-scaler={isPicker ? undefined : "true"}
                  style={isPicker ? undefined : { transform: `scale(${(1 / currentScale).toFixed(4)})` }}
                  className="origin-center"
                >
                  <span
                    data-masterplan-landmark={lm.id}
                    style={{ transform: `translate(-50%, -50%) rotate(${lm.angle}deg)` }}
                    className={cn(
                      "block select-none leading-tight tracking-wide",
                      lm.kind === "park"
                        ? "w-max max-w-[9.5rem] rounded-lg border border-primary/25 bg-surface-3/95 px-2 py-0.5 text-center text-[13px] font-medium text-primary shadow-xs"
                        : "whitespace-nowrap rounded-md border border-border/75 bg-surface-3/95 px-2 py-0.5 text-[13px] font-medium text-foreground/85 shadow-2xs",
                    )}
                  >
                    {lm.label}
                  </span>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        {/* Слой 5: интерактивные HTML-пины и всплывающие подсказки */}
        {children}
      </div>

      {/* Фурнитура 3D-макета поверх камеры: компас, масштаб, легенда из 3 пунктов с иконками */}
      {showChrome ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-3 top-3 z-20 flex size-10 flex-col items-center justify-center rounded-full border border-border bg-surface-3/95 text-brass shadow-xs"
          >
            <svg
              viewBox="0 0 20 20"
              className="h-3.5 w-3.5"
              style={{ transform: `rotate(${MASTERPLAN_NORTH_ROTATION_DEG}deg)` }}
            >
              <path d="M10 2 L13 10 L10 8.2 L7 10 Z" fill="#91562f" />
              <path d="M10 18 L13 10 L10 11.8 L7 10 Z" fill="#c7c0ae" />
            </svg>
            <span className="text-[13px] font-semibold leading-none">С</span>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-2 left-2.5 z-20 flex items-center gap-2 rounded-lg border border-border/80 bg-surface-3/95 px-2.5 py-1 text-[13px] text-foreground/80 shadow-2xs sm:bottom-3 sm:left-3"
          >
            <span
              className="inline-block h-1.5 border-x border-b border-foreground/75"
              style={{ width: `${Math.round(MASTERPLAN_SCALE_100M_PX * 0.56)}px` }}
            />
            <span className="tabular-nums">100 м</span>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-3 right-3 z-20 hidden items-center gap-2.5 rounded-lg border border-border/80 bg-surface-3/95 px-2.5 py-1 text-[13px] text-foreground/85 shadow-2xs sm:flex"
          >
            <span className="inline-flex items-center gap-1">
              <DoorOpen className="h-3.5 w-3.5 text-primary" />
              Свободно
            </span>
            <span className="inline-flex items-center gap-1">
              <Lock className="h-3.5 w-3.5 text-muted-foreground" />
              Занято
            </span>
            <span className="inline-flex items-center gap-1">
              <Building2 className="h-3.5 w-3.5 text-brass" />
              Офис УК
            </span>
          </div>

          {/* Плашка маршрута, если для выбранного корпуса подтверждён путь от въезда */}
          {focusedBuilding?.routeLengthM ? (
            <div
              role="status"
              className="pointer-events-none absolute left-3 top-3 z-20 rounded-full border border-brass/40 bg-surface-3/95 px-3 py-1.5 text-[13px] font-medium text-foreground shadow-sm tabular-nums"
            >
              ≈ {focusedBuilding.routeLengthM} м от въезда с ул. Планетной
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
