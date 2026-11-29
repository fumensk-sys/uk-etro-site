"use client"

import { useEffect, useState } from "react"
import { usePathname } from "next/navigation"

/** Событие «обращения изменились»: удаление, смена статуса, назначение ответственного. */
export const INQUIRIES_CHANGED_EVENT = "uketro:inquiries-changed"

export function notifyInquiriesChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(INQUIRIES_CHANGED_EVENT))
}

const POLL_MS = 60_000

/**
 * Бейдж «Обращения» в меню: начальное значение приходит из layout, дальше счётчик
 * обновляется при переходах, действиях и раз в минуту. 0 — бейдж скрыт.
 */
export function useInquiryCount(initial: number, enabled: boolean): number {
  const pathname = usePathname()
  const [count, setCount] = useState(initial)

  useEffect(() => {
    if (!enabled) return
    let active = true
    async function poll() {
      try {
        const response = await fetch("/api/inquiries?status=NEW&pageSize=1", {
          credentials: "include",
          cache: "no-store",
        })
        if (!active || !response.ok) return
        const data = (await response.json()) as { total?: number }
        if (active && typeof data.total === "number") setCount(data.total)
      } catch {
        // Сеть недоступна — оставляем последнее известное значение.
      }
    }
    void poll()
    const timer = window.setInterval(() => void poll(), POLL_MS)
    window.addEventListener(INQUIRIES_CHANGED_EVENT, poll)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener(INQUIRIES_CHANGED_EVENT, poll)
    }
  }, [enabled, pathname])

  return enabled ? count : 0
}
