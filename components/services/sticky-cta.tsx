"use client"

import { useEffect, useState } from "react"
import { ClipboardList } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

/** Закреплённая кнопка на мобильном: прячется, когда форма или подвал в зоне видимости. */
export function StickyCta() {
  const [hidden, setHidden] = useState(false)

  useEffect(() => {
    const targets: Element[] = []
    const form = document.getElementById("inquiry")
    const footer = document.querySelector("footer")
    if (form) targets.push(form)
    if (footer) targets.push(footer)
    if (targets.length === 0) return
    const visible = new Set<Element>()
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target)
        else visible.delete(entry.target)
      }
      setHidden(visible.size > 0)
    })
    targets.forEach((target) => observer.observe(target))
    return () => observer.disconnect()
  }, [])

  return (
    <div
      aria-hidden={hidden || undefined}
      className={cn(
        "fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 p-3 shadow-lg backdrop-blur transition-transform duration-300 md:hidden",
        hidden && "invisible translate-y-full",
      )}
    >
      <Button asChild size="lg" className="min-h-12 w-full" tabIndex={hidden ? -1 : undefined}>
        <a href="#inquiry">
          <ClipboardList className="size-4" aria-hidden="true" />
          Заказать услугу
        </a>
      </Button>
    </div>
  )
}
