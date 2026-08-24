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

interface NavItem {
  name: string
  href: string
  icon: React.ElementType
  badge?: number
}

const tenantNav: NavItem[] = [
  { name: "Дашборд", href: "/dashboard", icon: LayoutDashboard },
  { name: "Договоры и документы", href: "/dashboard/contracts", icon: FileText },
  { name: "Заявки", href: "/dashboard/requests", icon: MessageSquare },
  { name: "Показания счётчиков", href: "/dashboard/meters", icon: Gauge },
  { name: "Уведомления", href: "/dashboard/notifications", icon: Bell },
  { name: "Настройки", href: "/dashboard/settings", icon: Settings },
]

const landlordNav: NavItem[] = [
  { name: "Дашборд", href: "/landlord", icon: LayoutDashboard },
  { name: "Мои объекты", href: "/landlord/properties", icon: Building },
  { name: "Заявки", href: "/landlord/requests", icon: MessageSquare },
  { name: "Отчётность", href: "/landlord/reports", icon: BarChart3 },
  { name: "Настройки", href: "/landlord/settings", icon: Settings },
]

const adminNav: NavItem[] = [
  { name: "Дашборд", href: "/admin", icon: LayoutDashboard },
  { name: "Пользователи", href: "/admin/users", icon: Users },
  { name: "Объекты", href: "/admin/properties", icon: Building },
  { name: "Договоры", href: "/admin/contracts", icon: FileText },
  { name: "Заявки (CRM)", href: "/admin/requests", icon: Kanban },
  { name: "Шаблоны заявок", href: "/admin/templates", icon: ClipboardList },
  { name: "Отчёты", href: "/admin/reports", icon: BarChart3 },
  { name: "Настройки", href: "/admin/settings", icon: Settings },
]

interface DashboardSidebarProps {
  role: UserRole
  userName?: string
  userEmail?: string
  leadCount?: number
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
  return (
    <>
      <div className="flex h-16 items-center border-b border-sidebar-border px-4">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary font-display text-base leading-none text-primary-foreground">
            Э
          </span>
          <span className="font-display text-lg tracking-wide">УК ETRO</span>
        </Link>
      </div>

      <nav className="flex-1 space-y-1 p-3">
        {navItems.map((item) => {
          const isActive = pathname === item.href || pathname.startsWith(item.href + "/")
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              className={cn(
                "flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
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
            <DropdownMenuItem asChild>
              <Link href={`/${role === "admin" ? "admin" : role === "landlord" ? "landlord" : "dashboard"}/settings`}>
                <Settings className="mr-2 h-4 w-4" />
                Настройки
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild className="text-destructive focus:text-destructive">
              <form action="/api/auth/logout" method="post">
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
}: DashboardSidebarProps) {
  const pathname = usePathname()
  const [isMobileOpen, setIsMobileOpen] = useState(false)

  const adminNavWithLeads = [
    adminNav[0],
    { name: "Лиды", href: "/admin/leads", icon: Users, badge: leadCount > 0 ? leadCount : undefined },
    ...adminNav.slice(1),
  ]
  const navItems = role === "admin" ? adminNavWithLeads : role === "landlord" ? landlordNav : tenantNav
  const roleLabel = role === "admin" ? "Администратор" : role === "landlord" ? "Арендодатель" : "Арендатор"

  return (
    <>
      <div className="sticky top-0 z-40 flex h-16 items-center gap-4 border-b bg-background px-4 lg:hidden">
        <Button variant="ghost" size="icon" onClick={() => setIsMobileOpen(true)}>
          <Menu className="h-6 w-6" />
        </Button>
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primary font-display text-sm leading-none text-primary-foreground">
            Э
          </span>
          <span className="font-display tracking-wide">УК ETRO</span>
        </Link>
      </div>

      {isMobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="fixed inset-0 bg-slate-950/40 backdrop-blur-sm" onClick={() => setIsMobileOpen(false)} />
          <div className="fixed inset-y-0 left-0 z-50 flex w-72 flex-col bg-sidebar shadow-lg">
            <div className="absolute right-4 top-4">
              <Button variant="ghost" size="icon" onClick={() => setIsMobileOpen(false)}>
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
