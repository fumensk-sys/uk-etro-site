"use client"

import Link from "next/link"
import { useEffect, useState } from "react"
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

export function Logo({ className, tone = "default" }: { className?: string; tone?: "default" | "invert" }) {
  return (
    <Link href="/" className={cn("group flex min-h-11 shrink-0 items-center gap-2.5", className)}>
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
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const pathname = usePathname()
  const navItems = getMarketingNavItems(usePublicFeatures())

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 20)
    onScroll()
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => window.removeEventListener("scroll", onScroll)
  }, [])

  const solidHeader = scrolled || !transparentOnTop

  return (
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
            onClick={() => setIsMobileMenuOpen(true)}
            aria-label="Открыть меню"
          >
            <Menu className="h-6 w-6" />
          </button>
        </div>
      </div>

      {isMobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-foreground/30 backdrop-blur-sm"
            onClick={() => setIsMobileMenuOpen(false)}
          />
          <div className="absolute right-0 top-0 flex h-full w-80 max-w-[85vw] flex-col bg-background shadow-2xl">
            <div className="flex items-center justify-between border-b border-border/70 px-5 py-4">
              <Logo />
              <button
                type="button"
                className="inline-flex size-11 items-center justify-center rounded-full hover:bg-accent"
                onClick={() => setIsMobileMenuOpen(false)}
                aria-label="Закрыть меню"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <nav className="flex flex-col gap-1 px-5 py-6">
              {navItems.map((item, index) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="animate-rise rounded-xl px-3 py-3 font-display text-2xl text-foreground transition-colors hover:bg-accent"
                  style={{ animationDelay: `${index * 60}ms` }}
                  onClick={() => setIsMobileMenuOpen(false)}
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="mt-auto space-y-3 border-t border-border/70 px-5 py-6">
              <a
                href={siteConfig.phoneHref}
                className="flex min-h-11 items-center gap-2 text-base font-medium tabular-nums"
              >
                <Phone className="h-4 w-4 text-brass" aria-hidden="true" />
                {siteConfig.phone}
              </a>
              <Button asChild className="min-h-11 w-full" variant="outline">
                <Link href="/login" onClick={() => setIsMobileMenuOpen(false)}>
                  Войти в кабинет
                </Link>
              </Button>
              <Button asChild className="min-h-11 w-full">
                <Link href="/properties" onClick={() => setIsMobileMenuOpen(false)}>
                  Подобрать помещение
                </Link>
              </Button>
            </div>
          </div>
        </div>
      )}
    </header>
  )
}

export const MarketingHeader = Header
