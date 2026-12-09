"use client"

import { useEffect } from "react"

/**
 * Доступная маршрутизация фокуса после перехода на страницу помещения (modern-web-guidance):
 * при клиентском переходе из каталога программно переводим фокус на h1[tabIndex=-1],
 * чтобы клавиатурные пользователи и дикторы сразу попадали в контекст объекта.
 */
export function PremiseDetailFocus({ headingId = "premise-detail-heading" }: { headingId?: string }) {
  useEffect(() => {
    const ref = typeof document !== "undefined" ? document.referrer : ""
    const fromSameOriginCatalog =
      (ref && ref.includes("/properties")) ||
      (typeof window !== "undefined" && window.history.length > 1)
    if (!fromSameOriginCatalog) return
    const heading = document.getElementById(headingId)
    if (heading && document.activeElement === document.body) {
      heading.focus({ preventScroll: true })
    }
  }, [headingId])

  return null
}
