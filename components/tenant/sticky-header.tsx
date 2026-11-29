import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

/**
 * Липкая шапка страницы кабинета: на телефоне прилипает под верхней панелью (h-16), на ПК — к верху окна.
 * Полупрозрачный фон с размытием (DESIGN.md, п. 9); отступы повторяют поля layout кабинета.
 * first — шапка стоит первой на странице и закрывает верхний отступ layout; для шапки ниже блока first={false}.
 */
export function StickyHeader({ children, className, first = true }: { children: ReactNode; className?: string; first?: boolean }) {
  return (
    <div
      className={cn(
        "sticky top-16 z-30 -mx-4 border-b bg-background/90 px-4 py-3 backdrop-blur-md sm:-mx-6 sm:px-6 lg:top-0 lg:-mx-8 lg:px-8",
        first && "-mt-4 sm:-mt-6 lg:-mt-8",
        className,
      )}
    >
      {children}
    </div>
  )
}
