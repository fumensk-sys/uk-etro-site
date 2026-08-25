import Link from "next/link"
import { Phone, Mail, MapPin, Clock, ArrowUpRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { siteConfig } from "@/lib/site-config"

const sections = [
  { href: "/properties", label: "Объекты в аренду" },
  { href: "/about", label: "О компании" },
  { href: "/contacts", label: "Контакты" },
  { href: "/login", label: "Личный кабинет" },
]

export function Footer() {
  const currentYear = new Date().getFullYear()

  return (
    <footer className="relative overflow-hidden bg-primary text-primary-foreground">
      {/* CTA-band */}
      <div className="border-b border-primary-foreground/15">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-4 py-12 sm:px-6 md:flex-row md:items-center lg:px-8">
          <p className="max-w-2xl font-display text-2xl leading-snug text-balance sm:text-3xl">
            Готовы подобрать помещение или передать объект в управление?
          </p>
          <Button
            size="lg"
            asChild
            className="shrink-0 bg-primary-foreground text-primary hover:bg-primary-foreground/90"
          >
            <Link href="/contacts">
              Обсудить задачу
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </Button>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="grid gap-12 lg:grid-cols-[1.4fr_1fr_1fr]">
          <div>
            <Link href="/" className="inline-flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-foreground font-display text-lg leading-none text-primary">
                Э
              </span>
              <span className="font-display text-xl tracking-wide">{siteConfig.shortName}</span>
            </Link>
            <p className="mt-6 max-w-md text-sm leading-relaxed text-primary-foreground/70">
              {siteConfig.legalName}: аренда офисных, торговых и складских помещений
              и обслуживание объектов в Новосибирске.
            </p>
          </div>

          <div>
            <h3 className="eyebrow text-primary-foreground/60">Разделы</h3>
            <nav className="mt-5 flex flex-col items-start gap-3 text-sm">
              {sections.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="link-underline w-fit text-primary-foreground/80 transition-colors hover:text-primary-foreground"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          <div>
            <h3 className="eyebrow text-primary-foreground/60">Контакты</h3>
            <div className="mt-5 space-y-3 text-sm text-primary-foreground/80">
              <a
                href={siteConfig.phoneHref}
                className="flex items-center gap-2.5 transition-colors hover:text-primary-foreground"
              >
                <Phone className="h-4 w-4 shrink-0 text-primary-foreground/50" />
                {siteConfig.phone}
              </a>
              {siteConfig.emailHref ? (
                <a
                  href={siteConfig.emailHref}
                  className="flex items-center gap-2.5 transition-colors hover:text-primary-foreground"
                >
                  <Mail className="h-4 w-4 shrink-0 text-primary-foreground/50" />
                  {siteConfig.email}
                </a>
              ) : (
                <div className="flex items-center gap-2.5">
                  <Mail className="h-4 w-4 shrink-0 text-primary-foreground/50" />
                  {siteConfig.email}
                </div>
              )}
              <div className="flex items-start gap-2.5">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary-foreground/50" />
                {siteConfig.address}
              </div>
              <div className="flex items-center gap-2.5">
                <Clock className="h-4 w-4 shrink-0 text-primary-foreground/50" />
                {siteConfig.workHours}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-14 flex flex-col gap-3 border-t border-primary-foreground/15 pt-6 text-xs text-primary-foreground/60 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {currentYear} {siteConfig.legalName} · ИНН {siteConfig.requisites.inn}
          </p>
          <Link
            href="/privacy"
            className="link-underline transition-colors hover:text-primary-foreground"
          >
            Политика обработки персональных данных
          </Link>
        </div>
      </div>

      {/* Оверсайз-вотермарк бренда */}
      <div
        aria-hidden="true"
        className="pointer-events-none select-none overflow-hidden px-4"
      >
        <p className="-mb-[0.18em] translate-y-[0.08em] text-center font-display text-[22vw] leading-none text-primary-foreground/[0.05]">
          ЭТРО
        </p>
      </div>
    </footer>
  )
}

export const MarketingFooter = Footer
