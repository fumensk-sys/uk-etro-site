"use client"

/**
 * Число непрочитанных уведомлений для колокольчика и пункта меню.
 * Опрашивает `/api/notifications/unread-count` раз в минуту и слушает ленту
 * (`notifyUnreadCountChanged`). null — модуль выключен, нет входа или ещё не загружено.
 */
import { useEffect, useState } from "react"
import { UNREAD_COUNT_EVENT } from "./unread-count-events"

const POLL_MS = 60_000

export function useUnreadCount(enabled = true): number | null {
  const [unreadCount, setUnreadCount] = useState<number | null>(null)

  useEffect(() => {
    if (!enabled) return
    let active = true
    async function poll() {
      try {
        const response = await fetch("/api/notifications/unread-count", { credentials: "include", cache: "no-store" })
        if (!active) return
        if (!response.ok) {
          setUnreadCount(null)
          return
        }
        const body = (await response.json()) as { unreadCount?: number }
        setUnreadCount(typeof body.unreadCount === "number" ? body.unreadCount : null)
      } catch {
        // Сеть недоступна — оставляем последнее известное значение.
      }
    }
    function onChange(event: Event) {
      const detail = (event as CustomEvent<number>).detail
      if (typeof detail === "number") setUnreadCount(detail)
    }
    void poll()
    const timer = window.setInterval(() => void poll(), POLL_MS)
    window.addEventListener(UNREAD_COUNT_EVENT, onChange)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener(UNREAD_COUNT_EVENT, onChange)
    }
  }, [enabled])

  return enabled ? unreadCount : null
}
