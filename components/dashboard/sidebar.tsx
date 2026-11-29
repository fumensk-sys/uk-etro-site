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
  ChevronDown,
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
  ReceiptText,
  Contact,
  Mail,
  RadioTower,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Avatar, AvatarFallback } from "@/components/ui/avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Badge } from "@/components/ui/badge"
import { useState } from "react"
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
  "/admin/charges": ReceiptText,
  "/dashboard/meters": Gauge,
  "/admin/contracts": FileText,
  "/admin/counterparties": Contact,
  "/admin/mail/queue": Mail,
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
}

function SidebarContent({
  navItems,
  pathname,
  userName,
  userEmail,
  role,
  roleLabel,
  onNavigate,
}: SidebarContentProps) {
  const activeHref = activeNavHref(navItems.map((item) => item.href), pathname)
  return (
    <>
      <div className="flex h-16 items-center border-b border-sidebar-border px-4">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary font-display text-base leading-none text-primary-foreground">
            Э
          </span>
          <span className="font-display text-lg tracking-wide">УК ЭТРО</span>
        </Link>
      </div>

      <nav className="flex-1 space-y-1 p-3">
        {navItems.map((item) => {
          const isActive = item.href === activeHref
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "bg-sidebar-primary text-sidebar-primary-foreground"
                  : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
              )}
            >
              <item.icon className="h-5 w-5" />
              <span className="flex-1">{item.name}</span>
              {item.badge && (
                <Badge variant={isActive ? "secondary" : "default"} className="h-5 min-w-[20px] px-1.5 text-xs">
                  {item.badge}
                </Badge>
              )}
            </Link>
          )
        })}
      </nav>

      <div className="border-t border-sidebar-border p-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button className="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-muted transition-colors">
              <Avatar className="h-9 w-9">
                <AvatarFallback className="bg-primary/10 text-primary">
                  {userName.split(" ").map((n) => n[0]).join("").slice(0, 2)}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium truncate">{userName}</p>
                <p className="text-xs text-muted-foreground truncate">{roleLabel}</p>
              </div>
              <ChevronDown className="h-4 w-4 text-muted-foreground" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <div className="px-2 py-1.5">
              <p className="text-sm font-medium">{userName}</p>
              <p className="text-xs text-muted-foreground">{userEmail}</p>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="text-destructive focus:text-destructive">
              <form action="/logout" method="get">
                <button type="submit" className="flex w-full items-center">
                  <LogOut className="mr-2 h-4 w-4" />
                  Выйти
                </button>
              </form>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  )
}

export function DashboardSidebar({
  role,
  userName = "Иван Петров",
  userEmail = "ivan@company.ru",
  leadCount = 0,
  navOptions = {},
  mailQueueCount = 0,
  inquiryCount = 0,
}: DashboardSidebarProps) {
  const pathname = usePathname()
  const [isMobileOpen, setIsMobileOpen] = useState(false)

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
        <Button variant="ghost" size="icon" className="size-11" aria-label="Открыть меню" onClick={() => setIsMobileOpen(true)}>
          <Menu className="h-6 w-6" />
        </Button>
        <Link href="/" className="flex min-h-11 items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary font-display text-sm leading-none text-primary-foreground">
            Э
          </span>
          <span className="font-display tracking-wide">УК ЭТРО</span>
        </Link>
      </div>

      {isMobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-sm" onClick={() => setIsMobileOpen(false)} />
          <div className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-sidebar shadow-lg">
            <div className="absolute right-4 top-4">
              <Button variant="ghost" size="icon" className="size-11" aria-label="Закрыть меню" onClick={() => setIsMobileOpen(false)}>
                <X className="h-5 w-5" />
              </Button>
            </div>
            <SidebarContent
              navItems={navItems}
              pathname={pathname}
              userName={userName}
              userEmail={userEmail}
              role={role}
              roleLabel={roleLabel}
              onNavigate={() => setIsMobileOpen(false)}
            />
          </div>
        </div>
      )}

      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-sidebar-border lg:bg-sidebar">
        <SidebarContent
          navItems={navItems}
          pathname={pathname}
          userName={userName}
          userEmail={userEmail}
          role={role}
          roleLabel={roleLabel}
          onNavigate={() => setIsMobileOpen(false)}
        />
      </aside>
    </>
  )
}
