"use client"

import Link from "next/link"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { usePathname } from "next/navigation"
import { Menu, X, Phone, ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { siteConfig } from "@/lib/site-config"
import { usePublicFeatures, type PublicFeatures } from "./public-features"

const baseNavItems = [
  { href: "/properties", label: "Объекты" },
  { href: "/about", label: "О компании" },
  { href: "/contacts", label: "Контакты" },
]

/** «Услуги» появляются в меню вместе с витриной (флаг services). */
export function getMarketingNavItems(features: PublicFeatures) {
  if (!features.services) return baseNavItems
  return [baseNavItems[0], { href: "/services", label: "Услуги" }, ...baseNavItems.slice(1)]
}

export function Logo({
  className,
  tone = "default",
  onClick,
}: {
  className?: string
  tone?: "default" | "invert"
  onClick?: () => void
}) {
  return (
    <Link href="/" onClick={onClick} className={cn("group flex min-h-11 shrink-0 items-center gap-2.5", className)}>
      <span
        className={cn(
          "flex size-10 items-center justify-center rounded-full font-display text-[22px] leading-none transition-transform duration-200 group-hover:rotate-[6deg] group-hover:scale-105",
          tone === "invert"
            ? "bg-primary-foreground text-primary"
            : "bg-primary text-primary-foreground",
        )}
      >
        Э
      </span>
      <span className="whitespace-nowrap font-display text-[22px] leading-none tracking-wide">
        {siteConfig.shortName}
      </span>
    </Link>
  )
}

export function Header({ transparentOnTop = false }: { transparentOnTop?: boolean }) {
  const pathname = usePathname()
  const drawerId = useId()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const [openPathname, setOpenPathname] = useState<string | null>(null)
  const [scrolled, setScrolled] = useState(false)
  const navItems = getMarketingNavItems(usePublicFeatures())

  const isMobileMenuOpen = openPathname === pathname
  const closeMobileMenu = useCallback(() => setOpenPathname(null), [])

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (isMobileMenuOpen) {
      if (!dialog.open && typeof dialog.showModal === "function") {
        dialog.showModal()
      }
    } else if (dialog.open && typeof dialog.close === "function") {
      dialog.close()
    }
  }, [isMobileMenuOpen])

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const desktopQuery = window.matchMedia("(min-width: 1024px)")
    const handleViewportChange = (event: MediaQueryListEvent) => {
      if (event.matches) setOpenPathname(null)
    }
    desktopQuery.addEventListener("change", handleViewportChange)
    return () => desktopQuery.removeEventListener("change", handleViewportChange)
  }, [])

  const solidHeader = scrolled || !transparentOnTop

  return (
    <>
      <header
        data-scrolled={scrolled ? "true" : "false"}
        data-transparent-top={transparentOnTop ? "true" : "false"}
        className={cn(
          "sticky top-0 z-50 pt-[env(safe-area-inset-top)] transition-[background-color,border-color,box-shadow] duration-200",
          solidHeader
            ? "border-b border-border/75 bg-background/92 shadow-[0_1px_0_rgba(44,40,28,0.05)] backdrop-blur-md"
            : "border-b border-transparent bg-transparent",
        )}
      >
        <div
          className={cn(
            "mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 transition-[height] duration-200 sm:px-6 lg:px-8",
            scrolled ? "h-16" : "h-16 lg:h-[4.5rem]",
          )}
        >
          <Logo />

          <nav className="hidden items-center gap-0.5 lg:flex">
            {navItems.map((item) => {
              const isActive = pathname === item.href || pathname.startsWith(item.href + "/")
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative inline-flex min-h-11 items-center whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors xl:px-4",
                    isActive
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.label}
                  <span
                    className={cn(
                      "absolute inset-x-3 bottom-1.5 h-px origin-left bg-brass transition-transform duration-200 xl:inset-x-4",
                      isActive ? "scale-x-100" : "scale-x-0",
                    )}
                  />
                </Link>
              )
            })}
          </nav>

          <div className="hidden items-center gap-2 lg:flex">
            <a
              href={siteConfig.phoneHref}
              data-testid="header-phone"
              className="mr-1 inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-sm font-medium text-foreground tabular-nums transition-colors hover:bg-accent/60 hover:text-primary"
            >
              <Phone className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
              <span>{siteConfig.phone}</span>
            </a>
            <Button asChild variant="ghost" className="min-h-11 px-3">
              <Link href="/login">Войти</Link>
            </Button>
            <Button asChild className="group/cta min-h-11 px-4 xl:px-5">
              <Link href="/properties">
                Подобрать помещение
                <ArrowUpRight
                  className="h-4 w-4 transition-transform duration-200 group-hover/cta:translate-x-0.5 group-hover/cta:-translate-y-0.5"
                  aria-hidden="true"
                />
              </Link>
            </Button>
          </div>

          <div className="flex items-center gap-1.5 lg:hidden">
            <a
              href={siteConfig.phoneHref}
              aria-label={`Позвонить ${siteConfig.phone}`}
              className="inline-flex size-11 items-center justify-center rounded-full text-foreground hover:bg-accent"
            >
              <Phone className="h-5 w-5 text-brass" aria-hidden="true" />
            </a>
            <button
              type="button"
              className="inline-flex size-11 items-center justify-center rounded-full text-foreground hover:bg-accent"
              onClick={() => setOpenPathname(pathname)}
              aria-label="Открыть меню"
              aria-expanded={isMobileMenuOpen}
              aria-controls={drawerId}
            >
              <Menu className="h-6 w-6" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <dialog
        ref={dialogRef}
        id={drawerId}
        data-side="right"
        data-testid="mobile-public-drawer"
        aria-label="Навигация по сайту"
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
        className="mobile-nav-drawer w-80 max-w-[85vw] border-l border-border bg-background pt-[env(safe-area-inset-top)] text-foreground shadow-2xl lg:hidden"
      >
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between border-b border-border/70 px-5 py-4">
            <Logo onClick={closeMobileMenu} />
            <button
              type="button"
              className="inline-flex size-11 items-center justify-center rounded-full hover:bg-accent"
              onClick={closeMobileMenu}
              aria-label="Закрыть меню"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>

          <nav aria-label="Разделы сайта" className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-5 py-6">
            {navItems.map((item, index) => {
              const isActive = pathname === item.href || pathname.startsWith(item.href + "/")
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "animate-rise relative rounded-xl px-3 py-3 font-display text-2xl transition-colors hover:bg-accent",
                    isActive ? "bg-accent/60 text-primary" : "text-foreground",
                  )}
                  style={{ animationDelay: `${index * 60}ms` }}
                  onClick={closeMobileMenu}
                >
                  <span className={cn("inline-block pb-0.5", isActive && "border-b-2 border-brass")}>
                    {item.label}
                  </span>
                </Link>
              )
            })}
          </nav>

          <div className="mt-auto shrink-0 space-y-3 border-t border-border/70 px-5 py-6 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
            <a
              href={siteConfig.phoneHref}
              className="flex min-h-12 items-center gap-2 text-base font-medium tabular-nums"
            >
              <Phone className="h-4 w-4 text-brass" aria-hidden="true" />
              {siteConfig.phone}
            </a>
            <Button asChild className="min-h-12 w-full" variant="outline">
              <Link href="/login" onClick={closeMobileMenu}>
                Войти в кабинет
              </Link>
            </Button>
            <Button asChild className="min-h-12 w-full">
              <Link href="/properties" onClick={closeMobileMenu}>
                Подобрать помещение
              </Link>
            </Button>
          </div>
        </div>
      </dialog>
    </>
  )
}

export const MarketingHeader = Header
