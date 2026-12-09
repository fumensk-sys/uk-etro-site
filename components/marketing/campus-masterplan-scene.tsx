"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState } from "react"
import { Building2, DoorOpen, Lock } from "lucide-react"
import {
  ESTABLISHING_CAMERA,
  MASTERPLAN_CAMPUS_BUILDINGS,
  MASTERPLAN_LANDMARKS,
  MASTERPLAN_NORTH_ROTATION_DEG,
  MASTERPLAN_SCALE_100M_PX,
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

const AERIAL_SRC = "/masterplan/campus-aerial-2x.webp"
const AERIAL_WIDTH = 1932
const AERIAL_HEIGHT = 1242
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

/**
 * Набор примитивов (кровля + все грани экструзии), образующий замкнутый 2.5D-силуэт корпуса
 * строго в координатах MASTERPLAN_VIEWBOX для масок-вырезов и прозрачных хит-зон.
 */
function BuildingSilhouettePaths({ building }: { building: CampusBuilding3D }) {
  return (
    <>
      <path d={building.roofD} />
      {building.walls.map((w, idx) => (
        <path key={idx} d={w.d} />
      ))}
    </>
  )
}

export interface CampusMasterplanSceneProps {
  /** Визуальное состояние каждого из 11 корпусов квартала */
  getBuildingState: (building: CampusBuilding3D) => BuildingVisualState
  /** Какие корпуса кликабельны прямо по 3D-силуэту */
  isBuildingInteractive: (building: CampusBuilding3D) => boolean
  /** Совместимость API: выделенный или наведённый корпус */
  isBuildingLifted: (building: CampusBuilding3D) => boolean
  /** Выбранный корпус для фокуса камеры и SVG-маски с вырезом */
  focusedSiteKey?: CampusSiteKey | null
  /** Явная цель камеры; если не задана — вычисляется из mode + focusedSiteKey */
  cameraTarget?: CameraTarget | null
  /** Режим подачи сцены */
  mode?: MasterplanSceneMode
  /** Точка фокуса камеры внутри вьюпорта в долях [fx, fy] */
  focusAnchor?: readonly [number, number]
  /** Однократный «вдох» камеры на сессию */
  enableIntroBreath?: boolean
  onBuildingClick?: (siteKey: CampusSiteKey) => void
  onBuildingHover?: (siteKey: CampusSiteKey | null) => void
  /** Клик по пустой территории вне корпусов (возврат на общий план) */
  onBackgroundClick?: () => void
  /** Дополнительные HTML-элементы поверх сцены (пины, поповеры) */
  children?: React.ReactNode
  /** Компактный режим без фурнитуры (для админ-пикера / портрета / локатора) */
  compact?: boolean
  /** Скрыть HTML-подписи улиц и парка (например, в мини-локаторе и портрете) */
  hideLandmarks?: boolean
  className?: string
  ariaLabel?: string
}

/**
 * Гибридный 3D-макет квартала УК «ЭТРО»:
 * реалистичный аэрорендер (`/masterplan/campus-aerial-2x.webp`) + прозрачные интерактивные
 * SVG-маски 11 корпусов и SVG `<mask>` с вырезом выбранного здания внутри единой WAAPI-камеры.
 *
 * Слои внутри `.mp-camera` (зуммятся и сдвигаются абсолютно синхронно):
 * 1. Базовый слой `<img>`: фотореалистичный аэрорендер (`campus-aerial-2x.webp`);
 * 2. Слой вуали с вырезом (`<svg>` + `<mask>`): при `selected` мягкая бумажная вуаль `#f7f5ef` (0.54)
 *    приглушает окружение, а реальный корпус вырезан на 100% чёткости с латунной рамкой `#91562f` и тенью акцента;
 * 3. Интерактивный SVG-слой: в покое полностью прозрачен, при `hover` даёт мягкую подсветку силуэта
 *    `rgba(44, 74, 51, 0.22)` + чёткий внешний латунный контур `#91562f` (`2px`);
 * 4. HTML-подписи магистралей и парка с обратным масштабом `1/s` (0 `<text>` в SVG);
 * 5. Интерактивные HTML-пины и поповеры.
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
  const isPicker =
    mode === "picker" || (compact && !focusedSiteKey && !cameraTarget && mode === "interactive")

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
          const midMatrix = computeCameraTransform(
            viewportSize.w,
            viewportSize.h,
            midTarget,
            resolvedFocus,
          )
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
  }, [
    computed,
    enableIntroBreath,
    focusedSiteKey,
    isPicker,
    mode,
    resolvedFocus,
    resolvedTarget,
    viewportSize.h,
    viewportSize.w,
  ])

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
  const showCutoutVeil = Boolean(focusedBuilding) && mode !== "hero"
  const isPriorityImage = mode === "hero" || mode === "interactive"

  const hoveredBuilding =
    MASTERPLAN_CAMPUS_BUILDINGS.find(
      (b) => getBuildingState(b) === "hovered" && b.siteKey !== focusedBuilding?.siteKey,
    ) ?? null

  return (
    <div
      ref={viewportRef}
      data-masterplan-viewport=""
      data-camera-zoom={currentScale.toFixed(2)}
      data-focused-site={focusedSiteKey ?? ""}
      onClick={onBackgroundClick}
      className={cn(
        "relative w-full overflow-hidden",
        mode === "hero" ? "mp-hero-mask h-full min-h-[300px] bg-transparent" : "bg-surface-sunken",
        mode === "interactive" && "aspect-[4/5] max-h-[62svh] md:aspect-[840/540] md:max-h-none",
        mode === "picker" && "aspect-[840/540]",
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
        {/* Слой 1: реалистичный аэрорендер квартала (единая система координат 840×540) */}
        {/* eslint-disable-next-line @next/next/no-img-element -- локальный WebP внутри композитной WAAPI-камеры (.mp-camera) */}
        <img
          src={AERIAL_SRC}
          alt={ariaLabel}
          width={AERIAL_WIDTH}
          height={AERIAL_HEIGHT}
          decoding="async"
          fetchPriority={isPriorityImage ? "high" : undefined}
          loading={isPriorityImage ? undefined : "lazy"}
          draggable={false}
          className="mp-aerial-photo pointer-events-none block h-full w-full select-none object-cover"
        />

        {/* Слой 2: бумажная вуаль с SVG-маской-вырезом выбранного корпуса + внешний латунный контур */}
        {showCutoutVeil && focusedBuilding ? (
          <svg
            viewBox={`0 0 ${MASTERPLAN_VIEWBOX.width} ${MASTERPLAN_VIEWBOX.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
            data-masterplan-cutout={focusedBuilding.siteKey}
            className="mp-veil pointer-events-none absolute inset-0 block h-full w-full select-none"
            data-active="true"
          >
            <defs>
              <mask
                id={`mp-cutout-${uid}`}
                maskUnits="userSpaceOnUse"
                x="0"
                y="0"
                width={MASTERPLAN_VIEWBOX.width}
                height={MASTERPLAN_VIEWBOX.height}
              >
                <rect
                  width={MASTERPLAN_VIEWBOX.width}
                  height={MASTERPLAN_VIEWBOX.height}
                  fill="white"
                />
                <g fill="black" stroke="black" strokeWidth="0.8" strokeLinejoin="round">
                  <BuildingSilhouettePaths building={focusedBuilding} />
                </g>
              </mask>
              <filter
                id={`mp-accent-shadow-${uid}`}
                filterUnits="userSpaceOnUse"
                x="0"
                y="0"
                width={MASTERPLAN_VIEWBOX.width}
                height={MASTERPLAN_VIEWBOX.height}
              >
                <feGaussianBlur in="SourceGraphic" stdDeviation="3" />
              </filter>
            </defs>

            {/* Тёплая полупрозрачная бумажная вуаль вокруг вырезанного реального корпуса */}
            <rect
              width={MASTERPLAN_VIEWBOX.width}
              height={MASTERPLAN_VIEWBOX.height}
              fill="#f7f5ef"
              fillOpacity={isPicker ? 0.42 : 0.54}
              mask={`url(#mp-cutout-${uid})`}
            />

            {/* Лёгкая внешняя тень акцента строго снаружи силуэта выбранного здания */}
            <g
              mask={`url(#mp-cutout-${uid})`}
              filter={`url(#mp-accent-shadow-${uid})`}
              opacity="0.28"
            >
              <g
                fill="none"
                stroke="#1c3121"
                strokeWidth="8"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <BuildingSilhouettePaths building={focusedBuilding} />
              </g>
            </g>

            {/* Чёткая внешняя латунная рамка по силуэту выбранного корпуса (без внутренних швов на окнах) */}
            <g mask={`url(#mp-cutout-${uid})`}>
              <g
                fill="none"
                stroke="#91562f"
                strokeWidth="4"
                strokeLinejoin="round"
                strokeLinecap="round"
              >
                <BuildingSilhouettePaths building={focusedBuilding} />
              </g>
            </g>

            {/* Инфраструктура латунного маршрута (если подтверждены координаты КПП/въезда) */}
            {focusedBuilding.routeD ? (
              <g
                key={`route-${focusedBuilding.siteKey}`}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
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

        {/* Слой 3: прозрачные интерактивные маски 11 корпусов + hover-подсветка (0 <text> в SVG) */}
        <svg
          viewBox={`0 0 ${MASTERPLAN_VIEWBOX.width} ${MASTERPLAN_VIEWBOX.height}`}
          preserveAspectRatio="none"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 block h-full w-full select-none"
        >
          {hoveredBuilding ? (
            <defs>
              <mask
                id={`mp-hover-outer-${uid}`}
                maskUnits="userSpaceOnUse"
                x="0"
                y="0"
                width={MASTERPLAN_VIEWBOX.width}
                height={MASTERPLAN_VIEWBOX.height}
              >
                <rect
                  width={MASTERPLAN_VIEWBOX.width}
                  height={MASTERPLAN_VIEWBOX.height}
                  fill="white"
                />
                <g fill="black" stroke="black" strokeWidth="0.6" strokeLinejoin="round">
                  <BuildingSilhouettePaths building={hoveredBuilding} />
                </g>
              </mask>
            </defs>
          ) : null}

          {MASTERPLAN_CAMPUS_BUILDINGS.map((b) => {
            const state = getBuildingState(b)
            const interactive = isBuildingInteractive(b)
            const lifted = isBuildingLifted(b)
            const isHovered = hoveredBuilding?.siteKey === b.siteKey

            return (
              <g
                key={b.siteKey}
                data-building-polygon={b.siteKey}
                data-building-state={state}
                data-lifted={lifted ? "true" : "false"}
                className={cn(
                  "masterplan-building-3d",
                  interactive ? "pointer-events-auto cursor-pointer" : "pointer-events-none",
                )}
                onClick={
                  interactive
                    ? (e) => {
                        e.stopPropagation()
                        onBuildingClick?.(b.siteKey)
                      }
                    : undefined
                }
                onMouseEnter={interactive ? () => onBuildingHover?.(b.siteKey) : undefined}
                onMouseLeave={interactive ? () => onBuildingHover?.(null) : undefined}
              >
                {/* Прозрачная кликабельная зона по всему реальному 3D-силуэту корпуса */}
                <g fill="transparent" stroke="none">
                  <BuildingSilhouettePaths building={b} />
                </g>

                {/* При hover: полупрозрачная архитектурная подсветка + чёткий внешний латунный контур 2px */}
                {isHovered ? (
                  <>
                    <g fill="#2c4a33" opacity="0.22" className="pointer-events-none">
                      <BuildingSilhouettePaths building={b} />
                    </g>
                    <g mask={`url(#mp-hover-outer-${uid})`} className="pointer-events-none">
                      <g
                        fill="none"
                        stroke="#91562f"
                        strokeWidth="4"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      >
                        <BuildingSilhouettePaths building={b} />
                      </g>
                    </g>
                  </>
                ) : null}
              </g>
            )
          })}
        </svg>

        {/* Слой 4: HTML-подписи магистралей и парка с обратным масштабом (≥ 13px, 0 <text> в SVG) */}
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
                  style={
                    isPicker
                      ? undefined
                      : { transform: `scale(${(1 / currentScale).toFixed(4)})` }
                  }
                  className="origin-center"
                >
                  <span
                    data-masterplan-landmark={lm.id}
                    style={{ transform: `translate(-50%, -50%) rotate(${lm.angle}deg)` }}
                    className={cn(
                      "block select-none leading-tight tracking-wide",
                      lm.kind === "park"
                        ? "w-max max-w-[9.5rem] rounded-lg border border-primary/25 bg-surface-3/95 px-2 py-0.5 text-center text-[13px] font-medium text-primary shadow-sm"
                        : "whitespace-nowrap rounded-md border border-border/80 bg-surface-3/95 px-2 py-0.5 text-[13px] font-medium text-foreground/90 shadow-xs",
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
            className="pointer-events-none absolute right-3 top-3 z-20 flex size-10 flex-col items-center justify-center rounded-full border border-border bg-surface-3/95 text-brass shadow-sm"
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
            className="pointer-events-none absolute bottom-2 left-2.5 z-20 flex items-center gap-2 rounded-lg border border-border/80 bg-surface-3/95 px-2.5 py-1 text-[13px] text-foreground/85 shadow-xs sm:bottom-3 sm:left-3"
          >
            <span
              className="inline-block h-1.5 border-x border-b border-foreground/75"
              style={{ width: `${Math.round(MASTERPLAN_SCALE_100M_PX * 0.56)}px` }}
            />
            <span className="tabular-nums">100 м</span>
          </div>

          <div
            aria-hidden="true"
            className="pointer-events-none absolute bottom-3 right-3 z-20 hidden items-center gap-2.5 rounded-lg border border-border/80 bg-surface-3/95 px-2.5 py-1 text-[13px] text-foreground/85 shadow-xs sm:flex"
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
