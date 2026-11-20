"use client"

import { useEffect, useRef, useState } from "react"
import { cn } from "@/lib/utils"

/** Пилюли-якоря направлений: на узком экране прокручиваются внутри строки, текущий раздел подсвечен. */
export function DirectionNav({ items }: { items: Array<{ id: string; label: string }> }) {
  const [active, setActive] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    const targets = items
      .map((item) => document.getElementById(item.id))
      .filter((element): element is HTMLElement => element !== null)
    if (targets.length === 0) return
    const visible = new Set<string>()
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id)
          else visible.delete(entry.target.id)
        }
        const current = items.find((item) => visible.has(item.id))
        setActive(current ? current.id : null)
      },
      { rootMargin: "-25% 0px -60% 0px" },
    )
    targets.forEach((target) => observer.observe(target))
    return () => observer.disconnect()
  }, [items])

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const update = () => setMore(list.scrollLeft + list.clientWidth < list.scrollWidth - 1)
    update()
    list.addEventListener("scroll", update, { passive: true })
    window.addEventListener("resize", update)
    return () => {
      list.removeEventListener("scroll", update)
      window.removeEventListener("resize", update)
    }
  }, [items])

  useEffect(() => {
    const list = listRef.current
    const pill = active ? list?.querySelector<HTMLElement>(`[data-id="${active}"]`) : null
    if (!list || !pill) return
    const target = pill.offsetLeft - (list.clientWidth - pill.offsetWidth) / 2
    list.scrollTo({ left: Math.max(0, target) })
  }, [active])

  return (
    <nav aria-label="Направления услуг" className="relative mx-auto max-w-7xl px-4 py-2 sm:px-6 sm:py-3 lg:px-8">
      <ul ref={listRef} className="relative -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {items.map((item) => (
          <li key={item.id} className="shrink-0">
            <a
              href={`#${item.id}`}
              data-id={item.id}
              aria-current={active === item.id ? "location" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center whitespace-nowrap rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                active === item.id
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-input bg-card hover:bg-accent",
              )}
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
      {more ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background to-transparent sm:hidden"
        />
      ) : null}
    </nav>
  )
}
