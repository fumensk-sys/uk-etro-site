"use client"

/**
 * Колокольчик с числом непрочитанных для шапок (Этап 2, 3, 5).
 * Опрашивает `/api/notifications/unread-count`; при выключенном модуле
 * (404 FEATURE_DISABLED) или без входа ничего не показывает.
 */
import Link from "next/link"
import { Bell } from "lucide-react"
import { useUnreadCount } from "./use-unread-count"

export function NotificationBell({ href = "/dashboard/notifications" }: { href?: string }) {
  const unreadCount = useUnreadCount()

  if (unreadCount === null) return null

  const label = unreadCount > 0 ? `Уведомления: непрочитанных ${unreadCount}` : "Уведомления"
  return (
    <Link
      href={href}
      aria-label={label}
      title={label}
      className="relative inline-flex size-11 items-center justify-center rounded-full outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <Bell className="size-5" aria-hidden="true" />
      {unreadCount > 0 && (
        <span className="absolute right-0.5 top-0.5 min-w-5 rounded-full bg-destructive px-1 text-center text-[11px] font-semibold leading-5 tabular-nums text-white">
          {unreadCount > 99 ? "99+" : unreadCount}
        </span>
      )}
    </Link>
  )
}
