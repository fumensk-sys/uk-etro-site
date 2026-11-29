import Link from "next/link"
import {
  ArrowDown,
  ArrowUpRight,
  Building2,
  CircleCheck,
  ClipboardList,
  Hash,
  MapPinned,
  Phone,
  PhoneCall,
} from "lucide-react"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb, type BreadcrumbItemValue } from "@/components/Breadcrumb"
import { Button } from "@/components/ui/button"
import { HeroSurface, InteractiveCard, Reveal, StaggerList } from "@/components/ui/motion"
import { DirectionNav } from "@/components/services/direction-nav"
import { FormHost } from "@/components/services/form-host"
import { OrderLink } from "@/components/services/order-link"
import { ServiceRow } from "@/components/services/service-row"
import { StickyCta } from "@/components/services/sticky-cta"
import { serviceChoices, showcaseSections, type PublicServiceOffer } from "@/lib/services/public"
import { siteConfig } from "@/lib/site-config"
import { cn } from "@/lib/utils"

export interface ServicesShowcaseProps {
  scope: "TERRITORY" | "EXTERNAL"
  eyebrow: string
  title: string
  lead: string
  breadcrumb: BreadcrumbItemValue[]
  offers: PublicServiceOffer[]
  /** Форма обращения работает только с включённым модулем обращений. */
  inquiriesEnabled: boolean
  /** Ссылка на соседнюю витрину: с территории — наружу и обратно. */
  crossLink: { href: string; label: string }
}

const ENTRIES = {
  TERRITORY: {
    title: "Услуги на территории УК",
    text: "Для арендаторов и гостей наших объектов.",
    Icon: Building2,
  },
  EXTERNAL: {
    title: "Услуги за пределами территории",
    text: "Для заказчиков без договора аренды: работаем на вашем объекте.",
    Icon: MapPinned,
  },
} as const

const NEXT_STEPS = [
  { text: "Выберите услугу и оставьте телефон.", Icon: ClipboardList },
  { text: "Сразу получите номер обращения.", Icon: Hash },
  { text: "Специалист свяжется и согласует условия.", Icon: PhoneCall },
]

function servicesCount(count: number) {
  if (count === 0) return "по запросу"
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} услуга`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} услуги`
  return `${count} услуг`
}

/** Витрина ТЗ 3.1.1: направления с рядами услуг, форма обращения ТЗ 3.1.2 и закреплённое действие. */
export function ServicesShowcase({
  scope,
  eyebrow,
  title,
  lead,
  breadcrumb,
  offers,
  inquiriesEnabled,
  crossLink,
}: ServicesShowcaseProps) {
  const sections = showcaseSections(offers)
  const choices = serviceChoices(offers)
  const entryKeys = ["TERRITORY", "EXTERNAL"] as const

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />

      <main className={cn("flex-1", inquiriesEnabled && "pb-24 md:pb-0")}>
        <section className="relative overflow-hidden border-b border-border/70 bg-background-secondary">
          <div className="aurora opacity-50" aria-hidden="true" />
          <div className="mx-auto max-w-7xl px-4 pb-5 pt-3 sm:px-6 sm:py-14 lg:px-8">
            <Breadcrumb className="mb-2 sm:mb-4 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center" items={breadcrumb} />
            <p className="eyebrow-rule">{eyebrow}</p>
            <h1 className="mt-2 max-w-3xl font-display text-3xl leading-tight tracking-tight text-balance sm:mt-3 sm:text-4xl lg:text-5xl">
              {title}
            </h1>
            <Reveal
              trigger="mount"
              delay={60}
              as="p"
              className="mt-2 max-w-2xl text-[15px] leading-normal text-muted-foreground sm:mt-4 sm:text-lg sm:leading-relaxed"
            >
              {lead}
            </Reveal>

            <Reveal trigger="mount" delay={120} className="mt-5 grid grid-cols-2 gap-2 sm:mt-8 sm:gap-4">
              {entryKeys.map((key) => {
                const entry = ENTRIES[key]
                const current = key === scope
                const body = (
                  <>
                    <span
                      className={cn(
                        "hidden size-11 shrink-0 items-center justify-center rounded-full sm:flex",
                        current ? "bg-primary-foreground/15" : "bg-accent text-accent-foreground",
                      )}
                    >
                      <entry.Icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold leading-snug sm:text-lg">{entry.title}</span>
                      <span
                        className={cn(
                          "mt-1 hidden text-sm leading-relaxed sm:block",
                          current ? "text-primary-foreground/85" : "text-muted-foreground",
                        )}
                      >
                        {entry.text}
                      </span>
                    </span>
                    {current ? (
                      <ArrowDown className="size-5 shrink-0" aria-hidden="true" />
                    ) : (
                      <ArrowUpRight className="size-5 shrink-0" aria-hidden="true" />
                    )}
                  </>
                )
                const cardClass = cn(
                  "flex min-h-11 items-start gap-2 rounded-xl p-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:gap-4 sm:p-5",
                  current
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "bg-card ring-1 ring-border hover:ring-primary",
                )
                return current ? (
                  <InteractiveCard key={key} asChild>
                    <a href="#services" aria-current="page" className={cardClass}>
                      {body}
                    </a>
                  </InteractiveCard>
                ) : (
                  <InteractiveCard key={key} asChild>
                    <Link href={crossLink.href} className={cardClass}>
                      {body}
                    </Link>
                  </InteractiveCard>
                )
              })}
            </Reveal>

            <p className="mt-3 flex items-start gap-2 text-sm font-medium sm:mt-5 sm:items-center">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success sm:mt-0" aria-hidden="true" />
              Договор аренды не нужен — обращение принимаем без входа и регистрации.
            </p>
          </div>
        </section>

        <section id="services" className="scroll-mt-24">
          <div className="border-b border-border/70 bg-background">
            <DirectionNav
              items={sections.map((section) => ({ id: section.category.toLowerCase(), label: section.label }))}
            />
          </div>

          {sections.map((section, index) => (
            <div
              key={section.category}
              id={section.category.toLowerCase()}
              className={cn(
                "scroll-mt-16 border-b border-border/70 py-6 sm:py-14",
                index % 2 === 0 ? "bg-background" : "bg-background-secondary",
              )}
            >
              <div className="mx-auto grid max-w-7xl gap-4 px-4 sm:gap-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-14 lg:px-8">
                <div className="lg:sticky lg:top-24 lg:self-start">
                  <p className="eyebrow-rule tabular-nums">{`Раздел ${String(index + 1).padStart(2, "0")}`}</p>
                  <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h2 className="font-display text-2xl tracking-tight sm:text-3xl">{section.label}</h2>
                    <span className="text-sm tabular-nums text-muted-foreground">{servicesCount(section.offers.length)}</span>
                  </div>
                  <p className="mt-2 max-w-sm leading-relaxed text-muted-foreground">{section.description}</p>
                </div>

                {section.offers.length > 0 ? (
                  <StaggerList
                    as="ul"
                    className="min-w-0 divide-y divide-border self-start overflow-hidden rounded-xl border bg-card shadow-sm"
                  >
                    {section.offers.map((offer) => (
                      <ServiceRow key={offer.id} offer={offer} />
                    ))}
                  </StaggerList>
                ) : (
                  <Reveal className="min-w-0 self-start rounded-xl border border-dashed border-input bg-card/60 px-5 py-5">
                    <p className="font-semibold">Условия и стоимость — по запросу</p>
                    <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                      Опишите задачу в форме ниже, и специалист подготовит предложение.
                    </p>
                    <div className="mt-4">
                      <OrderLink value={`category:${section.category}`} variant="outline">
                        Описать задачу
                      </OrderLink>
                    </div>
                  </Reveal>
                )}
              </div>
            </div>
          ))}
        </section>

        <HeroSurface id="inquiry" className="scroll-mt-16 border-b border-primary-foreground/15 py-14 sm:py-20">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-[1fr_1.4fr] lg:gap-14 lg:px-8 [&>*]:min-w-0">
            <div>
              <p className="eyebrow text-primary-foreground/80">Обращение</p>
              <h2 className="mt-3 font-display text-3xl tracking-tight sm:text-4xl">Заказать услугу</h2>
              <p className="mt-4 leading-relaxed text-primary-foreground/90">
                Договор с нами для обращения не нужен. Ответственный специалист свяжется с вами и согласует условия.
              </p>
              <ol className="mt-6 space-y-3">
                {NEXT_STEPS.map((step) => (
                  <li key={step.text} className="flex items-start gap-3 text-sm leading-relaxed">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-foreground/15">
                      <step.Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span className="pt-1.5">{step.text}</span>
                  </li>
                ))}
              </ol>
              <Button
                asChild
                size="lg"
                variant="outline"
                className="mt-8 border-primary-foreground/40 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
              >
                <a href={siteConfig.phoneHref}>
                  <Phone className="size-4" aria-hidden="true" />
                  {siteConfig.phone}
                </a>
              </Button>
            </div>
            <div className="rounded-xl bg-card p-6 text-card-foreground shadow-lg sm:p-8">
              {inquiriesEnabled ? (
                <FormHost scope={scope} choices={choices} idPrefix={`inquiry-${scope.toLowerCase()}`} />
              ) : (
                <p className="text-muted-foreground">
                  Обращения через сайт скоро заработают. Пока позвоните нам: {siteConfig.phone}.
                </p>
              )}
            </div>
          </div>
        </HeroSurface>
      </main>

      <Footer />
      {inquiriesEnabled ? <StickyCta /> : null}
    </div>
  )
}
