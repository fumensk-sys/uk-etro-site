"use client"

/**
 * Слой движения и глубины (токены и keyframes — app/globals.css, правила — DESIGN.md «Движение и глубина»).
 * Reveal / StaggerList — появление блоков: trigger="view" (по умолчанию) оживляет только то, что ниже первого
 * экрана, trigger="mount" — чистый CSS для первого экрана. Контент виден без JS и при reduced-motion.
 * InteractiveCard — подъём на hover (только hover:hover) и active:scale; Collapsible — плавный аккордеон;
 * SlidingTabs — скользящая пилюля активного пункта; HeroSurface — тёмно-зелёная секция с сеткой и мягким светом.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type CSSProperties,
  type ElementType,
  type ReactNode,
  type RefObject,
} from "react"
import { Slot } from "@radix-ui/react-slot"
import { cn } from "@/lib/utils"

type Trigger = "view" | "mount"
type RevealState = "idle" | "armed" | "visible"

/**
 * Прогрессивное улучшение: блок прячется (armed) только если на момент монтирования он ниже первого экрана.
 * Уже видимые блоки и случаи без IntersectionObserver / с reduced-motion остаются idle, то есть видимыми.
 */
function useRevealState<T extends HTMLElement>(enabled: boolean) {
  const ref = useRef<T>(null)
  const [state, setState] = useState<RevealState>("idle")

  useEffect(() => {
    const node = ref.current
    if (!enabled || !node || typeof IntersectionObserver === "undefined") return
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return
    if (node.getBoundingClientRect().top < window.innerHeight * 0.92) return

    setState("armed")
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setState("visible")
          observer.disconnect()
        }
      },
      { threshold: 0, rootMargin: "0px 0px -8% 0px" },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [enabled])

  return [ref, state] as const
}

export function Reveal({
  children,
  delay = 0,
  trigger = "view",
  as: Tag = "div",
  className,
  style,
  ...props
}: Omit<ComponentProps<"div">, "ref"> & { delay?: number; trigger?: Trigger; as?: ElementType }) {
  const [ref, state] = useRevealState<HTMLElement>(trigger === "view")
  const Component = Tag as ElementType
  return (
    <Component
      {...props}
      ref={ref}
      data-reveal={state === "idle" ? undefined : "soft"}
      data-enter={trigger === "mount" ? "" : undefined}
      className={cn(state === "visible" && "is-visible", className)}
      style={{ "--reveal-delay": `${delay}ms`, ...style } as CSSProperties}
    >
      {children}
    </Component>
  )
}

/** Контейнер, чьи прямые потомки появляются каскадом (до 8 шагов по 45 мс). Для списков: as="ul". */
export function StaggerList({
  children,
  trigger = "view",
  as: Tag = "div",
  ...props
}: Omit<ComponentProps<"div">, "ref"> & { trigger?: Trigger; as?: ElementType }) {
  const [ref, state] = useRevealState<HTMLElement>(trigger === "view")
  const Component = Tag as ElementType
  return (
    <Component ref={ref} data-stagger={trigger === "mount" ? "mount" : state === "idle" ? undefined : state} {...props}>
      {children}
    </Component>
  )
}

/** Карточка с мягким подъёмом на hover. asChild — навесить поведение на свой элемент (Link, a, li). */
export function InteractiveCard({
  asChild,
  className,
  ...props
}: ComponentProps<"div"> & { asChild?: boolean }) {
  const Component = asChild ? Slot : "div"
  return <Component data-slot="interactive-card" className={cn("interactive-card", className)} {...props} />
}

/**
 * Плавный аккордеон. Управляется снаружи (open + кнопка с aria-expanded/aria-controls={id}).
 * Закрытое содержимое inert: вне фокуса и вне дерева доступности. Padding задавайте у дочернего блока.
 */
export function Collapsible({
  open,
  id,
  className,
  children,
}: {
  open: boolean
  id?: string
  className?: string
  children: ReactNode
}) {
  return (
    <div id={id} data-state={open ? "open" : "closed"} inert={!open} className={cn("collapsible", className)}>
      <div>{children}</div>
    </div>
  )
}

export interface SlidingTabItem {
  id: string
  label: ReactNode
  /** Есть href — пункт рендерится ссылкой-якорем, иначе кнопкой (onSelect). */
  href?: string
}

type Indicator = { x: number; y: number; w: number; h: number; instant: boolean }

/** Скользящая пилюля под активным пунктом: одна позиция из offset*, без тяжёлых вычислений. */
function useSlidingIndicator(listRef: RefObject<HTMLElement | null>, activeId: string | null) {
  const [indicator, setIndicator] = useState<Indicator | null>(null)
  const measured = useRef(false)

  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const measure = () => {
      const item = activeId ? list.querySelector<HTMLElement>(`[data-id="${CSS.escape(activeId)}"]`) : null
      if (!item) {
        setIndicator(null)
        measured.current = false
        return
      }
      const next = { x: item.offsetLeft, y: item.offsetTop, w: item.offsetWidth, h: item.offsetHeight }
      setIndicator((prev) =>
        prev && prev.x === next.x && prev.y === next.y && prev.w === next.w && prev.h === next.h
          ? prev
          : { ...next, instant: !measured.current },
      )
      measured.current = true
    }
    measure()
    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(measure)
    observer.observe(list)
    return () => observer.disconnect()
  }, [listRef, activeId])

  return indicator
}

/**
 * Пилюли-переключатели со скользящим выделением. activeId — текущий пункт (null — ни один).
 * listRef — если снаружи нужен доступ к прокручиваемому списку (например, чтобы центрировать активный).
 */
export function SlidingTabs({
  items,
  activeId,
  onSelect,
  listRef,
  ariaCurrent = "location",
  className,
  itemClassName,
}: {
  items: SlidingTabItem[]
  activeId: string | null
  onSelect?: (id: string) => void
  listRef?: RefObject<HTMLUListElement | null>
  ariaCurrent?: "location" | "page" | "true"
  className?: string
  itemClassName?: string
}) {
  const ownRef = useRef<HTMLUListElement>(null)
  const ref = listRef ?? ownRef
  const indicator = useSlidingIndicator(ref, activeId)

  return (
    <ul ref={ref} className={cn("relative flex gap-2 overflow-x-auto", className)}>
      {indicator ? (
        <span
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute left-0 top-0 z-0 rounded-full bg-primary shadow-sm transition-[transform,width,height] duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
            indicator.instant && "transition-none",
          )}
          style={{ transform: `translate(${indicator.x}px, ${indicator.y}px)`, width: indicator.w, height: indicator.h }}
        />
      ) : null}
      {items.map((item) => {
        const active = item.id === activeId
        const classes = cn(
          "relative z-10 inline-flex min-h-11 items-center whitespace-nowrap rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
          active && indicator
            ? "border-transparent text-primary-foreground"
            : active
              ? "border-primary bg-primary text-primary-foreground"
              : "border-input bg-card hover:bg-accent",
          itemClassName,
        )
        return (
          <li key={item.id} className="shrink-0">
            {item.href ? (
              <a href={item.href} data-id={item.id} aria-current={active ? ariaCurrent : undefined} className={classes}>
                {item.label}
              </a>
            ) : (
              <button type="button" data-id={item.id} aria-pressed={active} onClick={() => onSelect?.(item.id)} className={classes}>
                {item.label}
              </button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** Тёмно-зелёная секция: сетка-хайрлайн 7% и радиальный свет #f3f1e9 (стили — .surface-forest в globals.css). */
export function HeroSurface({
  as: Tag = "section",
  className,
  children,
  ...props
}: Omit<ComponentProps<"section">, "ref"> & { as?: ElementType }) {
  const Component = Tag as ElementType
  return (
    <Component className={cn("surface-forest", className)} {...props}>
      {children}
    </Component>
  )
}
