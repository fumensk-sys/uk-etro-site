"use client"

/**
 * Колокольчик с числом непрочитанных для кабинетов (чаты 2, 3, 5).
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
