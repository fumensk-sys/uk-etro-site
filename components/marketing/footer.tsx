import Link from "next/link"
import { Phone, Mail, MapPin, Clock, ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Logo } from "@/components/marketing/header"
import { siteConfig } from "@/lib/site-config"
import { FooterNav } from "./footer-nav"

function FooterBase({ hideCta = false }: { hideCta?: boolean }) {
  const currentYear = new Date().getFullYear()

  return (
    <footer className="relative overflow-hidden bg-primary text-primary-foreground">
      {/* Компактная CTA-полоса без лишней высоты (общая высота футера на 1440 ≤ 520px) */}
      {!hideCta ? (
        <div className="border-b border-primary-foreground/15">
          <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-4 px-4 py-7 sm:px-6 md:flex-row md:items-center lg:px-8">
            <p className="max-w-2xl font-display text-2xl leading-snug text-balance sm:text-[1.75rem]">
              Готовы подобрать помещение или передать объект в управление?
            </p>
            <Button
              size="lg"
              asChild
              className="min-h-11 shrink-0 rounded-full bg-primary-foreground px-6 text-primary hover:bg-primary-foreground/90"
            >
              <Link href="/contacts">
                Обсудить задачу
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      ) : null}

      <div className="mx-auto max-w-7xl px-4 py-9 sm:px-6 lg:px-8">
        <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr_1fr] lg:gap-10">
          <div>
            <Logo tone="invert" />
            <p className="mt-4 max-w-md text-sm leading-relaxed text-primary-foreground/75">
              {siteConfig.legalName}: аренда офисных, торговых и складских помещений и обслуживание
              объектов в Новосибирске.
            </p>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-primary-foreground/90">Разделы</h3>
            <FooterNav />
          </div>

          <div>
            <h3 className="text-sm font-semibold text-primary-foreground/90">Контакты</h3>
            <div className="mt-3.5 space-y-2 text-sm text-primary-foreground/80">
              <a
                href={siteConfig.phoneHref}
                className="flex min-h-9 items-center gap-2.5 tabular-nums transition-colors hover:text-primary-foreground"
              >
                <Phone className="h-4 w-4 shrink-0 text-primary-foreground/60" aria-hidden="true" />
                {siteConfig.phone}
              </a>
              {siteConfig.emailHref ? (
                <a
                  href={siteConfig.emailHref}
                  className="flex min-h-9 items-center gap-2.5 transition-colors hover:text-primary-foreground"
                >
                  <Mail className="h-4 w-4 shrink-0 text-primary-foreground/60" aria-hidden="true" />
                  {siteConfig.email}
                </a>
              ) : (
                <div className="flex min-h-9 items-center gap-2.5">
                  <Mail className="h-4 w-4 shrink-0 text-primary-foreground/60" aria-hidden="true" />
                  {siteConfig.email}
                </div>
              )}
              <div className="flex items-start gap-2.5 py-1">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary-foreground/60" aria-hidden="true" />
                <span>{siteConfig.address}</span>
              </div>
              <div className="flex items-center gap-2.5 py-1 tabular-nums">
                <Clock className="h-4 w-4 shrink-0 text-primary-foreground/60" aria-hidden="true" />
                <span>{siteConfig.workHours}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="mt-8 flex flex-col gap-3 border-t border-primary-foreground/15 pt-5 text-xs text-primary-foreground/75 sm:flex-row sm:items-center sm:justify-between">
          <p className="tabular-nums">
            © {currentYear} {siteConfig.legalName} · ИНН {siteConfig.requisites.inn}
          </p>
          <Link
            href="/privacy"
            className="link-underline w-fit transition-colors hover:text-primary-foreground"
          >
            Политика обработки персональных данных
          </Link>
        </div>
      </div>
    </footer>
  )
}

export function Footer() {
  return <FooterBase />
}

/** Вариант подвала без дублирующей CTA-полосы (для страницы /contacts, где форма уже над подвалом). */
export function FooterWithoutCta() {
  return <FooterBase hideCta />
}

export const MarketingFooter = Footer
