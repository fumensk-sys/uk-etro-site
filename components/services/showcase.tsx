import Link from "next/link"
import { ArrowUpRight, Phone } from "lucide-react"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb, type BreadcrumbItemValue } from "@/components/Breadcrumb"
import { InquiryForm } from "@/components/services/inquiry-form"
import { serviceChoices, showcaseSections, type PublicServiceOffer } from "@/lib/services/public"
import { siteConfig } from "@/lib/site-config"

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

/** Страница витрины ТЗ 3.1.1: разделы услуг и форма обращения ТЗ 3.1.2. */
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

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex-1">
        <section className="relative overflow-hidden border-b border-border/70 bg-background-secondary">
          <div className="aurora opacity-70" aria-hidden="true" />
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <Breadcrumb className="mb-6" items={breadcrumb} />
            <p className="eyebrow-rule">{eyebrow}</p>
            <h1 className="mt-4 max-w-3xl font-display text-4xl leading-tight tracking-tight text-balance sm:text-5xl">
              {title}
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">{lead}</p>
            <div className="mt-8 flex flex-wrap gap-x-8 gap-y-3 text-sm">
              <a href="#inquiry" className="link-underline inline-flex items-center gap-1.5 font-medium text-primary">
                Оставить обращение
                <ArrowUpRight className="h-4 w-4" />
              </a>
              <Link href={crossLink.href} className="link-underline inline-flex items-center gap-1.5 text-muted-foreground hover:text-foreground">
                {crossLink.label}
                <ArrowUpRight className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </section>

        <section className="py-16 sm:py-24">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:px-8 [&>*]:min-w-0">
            {sections.map((section) => (
              <div key={section.category} id={section.category.toLowerCase()}>
                <div className="max-w-2xl">
                  <h2 className="font-display text-2xl tracking-tight sm:text-3xl">{section.label}</h2>
                  <p className="mt-2 text-muted-foreground">{section.description}</p>
                </div>
                {section.offers.length > 0 ? (
                  <div className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
                    {section.offers.map((offer) => (
                      <Link
                        key={offer.id}
                        href={`/services/${offer.slug}`}
                        className="group rounded-3xl bg-card p-6 ring-1 ring-border transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-primary/5"
                      >
                        <h3 className="text-lg font-semibold group-hover:text-primary">{offer.title}</h3>
                        {offer.summary ? <p className="mt-2 leading-relaxed text-muted-foreground">{offer.summary}</p> : null}
                        <p className="mt-4 text-sm font-medium">{offer.priceLabel}</p>
                        {offer.territory ? <p className="mt-1 text-sm text-muted-foreground">{offer.territory}</p> : null}
                      </Link>
                    ))}
                  </div>
                ) : (
                  <p className="mt-4 rounded-2xl bg-muted/50 px-5 py-4 text-sm text-muted-foreground">
                    Условия и стоимость — по запросу. Опишите задачу в форме ниже.
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>

        <section id="inquiry" className="scroll-mt-24 border-t border-border/70 bg-background-secondary py-16 sm:py-24">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-[1fr_1.4fr] lg:px-8 [&>*]:min-w-0">
            <div>
              <p className="eyebrow-rule">Обращение</p>
              <h2 className="mt-3 font-display text-3xl tracking-tight sm:text-4xl">Заказать услугу</h2>
              <p className="mt-4 leading-relaxed text-muted-foreground">
                Договор с нами для обращения не нужен. Ответственный специалист свяжется с вами и согласует
                условия.
              </p>
              <a
                href={siteConfig.phoneHref}
                className="mt-6 inline-flex items-center gap-2 text-sm font-medium text-primary"
              >
                <Phone className="h-4 w-4" />
                {siteConfig.phone}
              </a>
            </div>
            <div className="rounded-3xl bg-card p-6 ring-1 ring-border sm:p-8">
              {inquiriesEnabled ? (
                <InquiryForm scope={scope} choices={serviceChoices(offers)} idPrefix={`inquiry-${scope.toLowerCase()}`} />
              ) : (
                <p className="text-muted-foreground">
                  Онлайн-обращения скоро заработают. Пока позвоните нам: {siteConfig.phone}.
                </p>
              )}
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
