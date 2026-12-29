"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  LayoutDashboard,
  FileText,
  MessageSquare,
  Bell,
  Settings,
  LogOut,
  Building,
  Users,
  BarChart3,
  Kanban,
  ClipboardList,
  Gauge,
  Menu,
  X,
  Network,
  History,
  Smartphone,
  Wrench,
  Inbox,
  Receipt,
  BriefcaseBusiness,
  CalendarClock,
  Contact,
  Mail,
  RadioTower,
  FileCheck2,
} from "lucide-react"
import { clearUketroLocalStorage } from "@/lib/auth/client-storage"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import { getUserInitials } from "@/lib/user-initials"
import { Badge } from "@/components/ui/badge"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import type { UserRole } from "@/lib/types"
import { activeNavHref, getStage1NavItems, normalizeUiRole, ROLE_LABELS, type NavOptions } from "@/lib/role-policy"
import { useUnreadCount } from "@/components/notifications/use-unread-count"
import { useMailQueueCount } from "@/components/mail/use-mail-queue-count"
import { useInquiryCount } from "@/components/inquiries/use-inquiry-count"

interface NavItem {
  name: string
  href: string
  icon: React.ElementType
  badge?: number
}

const iconsByHref: Record<string, React.ElementType> = {
  "/admin": LayoutDashboard,
  "/admin/users": Users,
  "/admin/departments": Network,
  "/admin/audit": History,
  "/employee": Smartphone,
  "/admin/work-types": Wrench,
  "/admin/properties": Building,
  "/admin/availability": CalendarClock,
  "/admin/meters": Gauge,
  "/dashboard/meters": Gauge,
  "/admin/contracts": FileText,
  "/admin/counterparties": Contact,
  "/admin/mail/queue": Mail,
  "/admin/edo": FileCheck2,
  "/admin/connector": RadioTower,
  "/dashboard/contracts": FileText,
  "/admin/leads": MessageSquare,
  "/admin/inquiries": Inbox,
  "/admin/paid-works": Receipt,
  "/admin/services": BriefcaseBusiness,
  "/admin/requests": Kanban,
  "/admin/reports": BarChart3,
  "/admin/templates": ClipboardList,
  "/dashboard": LayoutDashboard,
  "/dashboard/requests": MessageSquare,
  "/admin/notifications": Bell,
  "/admin/settings": Settings,
  "/dashboard/notifications": Bell,
}

const NOTIFICATION_HREFS = new Set(["/admin/notifications", "/dashboard/notifications"])
const MAIL_QUEUE_HREF = "/admin/mail/queue"
const INQUIRIES_HREF = "/admin/inquiries"

function navItemsForRole(role: UserRole, navOptions: NavOptions): NavItem[] {
  const productionRole = normalizeUiRole(role)
  if (!productionRole) return []
  return getStage1NavItems(productionRole, navOptions).map((item) => ({
    ...item,
    icon: iconsByHref[item.href] ?? LayoutDashboard,
  }))
}

interface DashboardSidebarProps {
  role: UserRole
  userName?: string
  userEmail?: string
  leadCount?: number
  navOptions?: NavOptions
  /** Размер очереди ручного разбора переписки на момент отрисовки layout. */
  mailQueueCount?: number
  /** Неразобранные обращения (статус «Новое») на момент отрисовки layout. */
  inquiryCount?: number
}

interface SidebarContentProps {
  navItems: NavItem[]
  pathname: string
  userName: string
  userEmail: string
  role: UserRole
  roleLabel: string
  onNavigate: () => void
  onClose?: () => void
}

function SidebarContent({
  navItems,
  pathname,
  userName,
  userEmail,
  roleLabel,
  onNavigate,
  onClose,
}: SidebarContentProps) {
  const activeHref = activeNavHref(navItems.map((item) => item.href), pathname)
  return (
    <>
      <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-sidebar-border px-4">
        <Link href="/" onClick={onNavigate} className="flex min-h-11 items-center gap-2.5">
          <span className="flex size-9 items-center justify-center rounded-full bg-primary font-display text-[22px] leading-none text-primary-foreground">
            Э
          </span>
          <span className="font-display text-[22px] leading-none tracking-wide">УК ЭТРО</span>
        </Link>
        {onClose ? (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            aria-label="Закрыть меню"
            onClick={onClose}
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      <nav aria-label="Навигация кабинета" className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-3">
        {navItems.map((item) => {
          const isActive = item.href === activeHref
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              onClick={onNavigate}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-base font-medium transition-colors lg:text-sm",
                isActive
                  ? "bg-sidebar-primary text-sidebar-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground"
              )}
            >
              <item.icon className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span className="flex-1">{item.name}</span>
              {item.badge && (
                <Badge variant={isActive ? "secondary" : "default"} className="h-5 min-w-[20px] px-1.5 text-xs tabular-nums">
                  {item.badge}
                </Badge>
              )}
            </Link>
          )
        })}
      </nav>

      <div className="mt-auto shrink-0 border-t border-sidebar-border p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex items-center gap-3 p-2">
          <Avatar className="h-9 w-9">
            <AvatarFallback className="bg-primary/10 text-primary">
              {getUserInitials(userName)}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{userName}</p>
            <p className="truncate text-xs text-muted-foreground" title={userEmail}>{roleLabel}</p>
          </div>
        </div>
        <form action="/logout" method="get" className="mt-1" onSubmit={() => clearUketroLocalStorage()}>
          <button
            type="submit"
            className="flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-base font-medium text-destructive transition-colors hover:bg-destructive/10 lg:text-sm"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Выйти
          </button>
        </form>
      </div>
    </>
  )
}

export function DashboardSidebar({
  role,
  userName = "Иван Петров",
  userEmail = "ivan@company.ru",
  navOptions = {},
  mailQueueCount = 0,
  inquiryCount = 0,
}: DashboardSidebarProps) {
  const pathname = usePathname()
  const drawerId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [openPathname, setOpenPathname] = useState<string | null>(null)
  const isMobileOpen = openPathname === pathname
  const closeMobileMenu = useCallback(() => setOpenPathname(null), [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isMobileOpen) {
      if (!dialog.open && typeof dialog.showModal === "function") {
        dialog.showModal()
      }
    } else if (dialog.open && typeof dialog.close === "function") {
      dialog.close()
    }
  }, [isMobileOpen])

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const desktopQuery = window.matchMedia("(min-width: 1024px)")
    const handleViewportChange = (event: MediaQueryListEvent) => {
      if (event.matches) setOpenPathname(null)
    }
    desktopQuery.addEventListener("change", handleViewportChange)
    return () => desktopQuery.removeEventListener("change", handleViewportChange)
  }, [])

  const unreadCount = useUnreadCount(Boolean(navOptions.notifications))
  const queueCount = useMailQueueCount(mailQueueCount, Boolean(navOptions.mail))
  const newInquiries = useInquiryCount(inquiryCount, Boolean(navOptions.inquiries))
  const navItems = navItemsForRole(role, navOptions).map((item) => {
    if (NOTIFICATION_HREFS.has(item.href) && unreadCount) return { ...item, badge: unreadCount }
    if (item.href === MAIL_QUEUE_HREF && queueCount) return { ...item, badge: queueCount }
    if (item.href === INQUIRIES_HREF && newInquiries) return { ...item, badge: newInquiries }
    return item
  })
  const productionRole = normalizeUiRole(role)
  const roleLabel = productionRole ? ROLE_LABELS[productionRole] : "Арендатор"

  return (
    <>
      <div className="sticky top-0 z-40 flex h-16 items-center gap-4 border-b bg-background/90 px-4 backdrop-blur-md lg:hidden">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="Открыть меню"
          aria-expanded={isMobileOpen}
          aria-controls={drawerId}
          onClick={() => setOpenPathname(pathname)}
        >
          <Menu className="h-6 w-6" aria-hidden="true" />
        </Button>
        <Link href="/" className="flex min-h-11 items-center gap-2">
          <span className="flex size-9 items-center justify-center rounded-full bg-primary font-display text-[22px] leading-none text-primary-foreground">
            Э
          </span>
          <span className="font-display text-[22px] leading-none tracking-wide">УК ЭТРО</span>
        </Link>
      </div>

      <dialog
        ref={dialogRef}
        id={drawerId}
        data-side="left"
        data-testid="mobile-cabinet-drawer"
        aria-label="Навигация кабинета"
        onClose={closeMobileMenu}
        onClick={(event) => {
          const dialog = dialogRef.current
          if (!dialog || event.target !== dialog) return
          const rect = dialog.getBoundingClientRect()
          const inside =
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom
          if (!inside) closeMobileMenu()
        }}
        className="mobile-nav-drawer surface-sunken w-72 max-w-[85vw] border-r border-sidebar-border pt-[env(safe-area-inset-top)] text-sidebar-foreground shadow-lg lg:hidden"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <SidebarContent
            navItems={navItems}
            pathname={pathname}
            userName={userName}
            userEmail={userEmail}
            role={role}
            roleLabel={roleLabel}
            onNavigate={closeMobileMenu}
            onClose={closeMobileMenu}
          />
        </div>
      </dialog>

      {/* Десктопный сайдбар: колонка тянется на всю высоту страницы, а меню внутри sticky top-0 h-dvh */}
      <div className="surface-sunken hidden shrink-0 lg:block lg:w-64 lg:border-r lg:border-sidebar-border">
        <aside className="sticky top-0 flex h-dvh flex-col">
          <SidebarContent
            navItems={navItems}
            pathname={pathname}
            userName={userName}
            userEmail={userEmail}
            role={role}
            roleLabel={roleLabel}
            onNavigate={closeMobileMenu}
          />
        </aside>
      </div>
    </>
  )
}
