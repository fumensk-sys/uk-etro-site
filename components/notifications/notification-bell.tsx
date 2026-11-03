"use client"

/**
 * Колокольчик с числом непрочитанных для кабинетов (чаты 2, 3, 5).
 * Опрашивает `/api/notifications/unread-count`; при выключенном модуле
 * (404 FEATURE_DISABLED) или без входа ничего не показывает.
 */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Bell } from "lucide-react"
import { UNREAD_COUNT_EVENT } from "./unread-count-events"

const POLL_MS = 60_000

export function NotificationBell({ href = "/dashboard/notifications" }: { href?: string }) {
  const [unreadCount, setUnreadCount] = useState<number | null>(null)

  useEffect(() => {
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
  }, [])

  if (unreadCount === null) return null

  const label = unreadCount > 0 ? `Уведомления: непрочитанных ${unreadCount}` : "Уведомления"
  return (
    <Link href={href} aria-label={label} title={label} className="relative inline-flex h-9 w-9 items-center justify-center rounded-md hover:bg-muted">
      <Bell className="h-5 w-5" aria-hidden="true" />
      {unreadCount > 0 && (
        <span className="absolute -right-0.5 -top-0.5 min-w-4 rounded-full bg-destructive px-1 text-center text-[10px] font-semibold leading-4 text-white">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
    </Link>
  )
}
