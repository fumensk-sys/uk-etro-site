import type { CSSProperties, ElementType, ReactNode } from "react"
import { cn } from "@/lib/utils"

interface RevealProps {
  children: ReactNode
  /** Необязательная задержка для каскадных появлений (сохраняется для совместимости API) */
  delay?: number
  className?: string
  as?: ElementType
}

/**
 * Прогрессивное появление блоков при прокрутке на чистом CSS Scroll-Driven Animations
 * (`animation-timeline: view()` в app/globals.css).
 *
 * Инвариант DESIGN.md:
 * - контент ВСЕГДА видим в покое (`opacity: 1`) — без IntersectionObserver и без скрытия секций в `opacity: 0`;
 * - в браузерах без поддержки `animation-timeline: view()` и при `prefers-reduced-motion: reduce`
 *   отображается мгновенно без анимации.
 */
export function Reveal({ children, delay = 0, className, as: Tag = "div" }: RevealProps) {
  const Component = Tag as ElementType
  return (
    <Component
      data-scroll-reveal=""
      className={cn(className)}
      style={delay > 0 ? ({ "--reveal-delay": `${delay}ms` } as CSSProperties) : undefined}
    >
      {children}
    </Component>
  )
}
