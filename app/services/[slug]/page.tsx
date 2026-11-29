import type { Metadata } from "next"
import { notFound } from "next/navigation"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"
import { InquiryForm } from "@/components/services/inquiry-form"
import { getCapability } from "@/lib/capabilities"
import { findPublicOffer } from "@/lib/services/production"
import { paragraphs } from "@/lib/services/public"
import { siteConfig } from "@/lib/site-config"

export const dynamic = "force-dynamic"

interface ServicePageProps {
  params: Promise<{ slug: string }>
}

async function loadOffer(slug: string) {
  if (!getCapability("services").enabled) return null
  return findPublicOffer(slug)
}

export async function generateMetadata({ params }: ServicePageProps): Promise<Metadata> {
  const offer = await loadOffer((await params).slug)
  if (!offer) return { title: "Услуга не найдена" }
  return { title: offer.title, description: offer.summary || offer.categoryLabel }
}

/** Карточка услуги ТЗ 3.1.1: описание, территория, условия, цена и форма заказа. */
export default async function ServicePage({ params }: ServicePageProps) {
  const offer = await loadOffer((await params).slug)
  if (!offer) notFound()

  const external = offer.scope === "EXTERNAL"
  const details = [
    { label: "Территория", value: offer.territory || offer.scopeLabel },
    { label: "Стоимость", value: offer.priceLabel },
  ]

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />

      <main className="flex-1">
        <section className="border-b border-border/70 bg-background-secondary">
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <Breadcrumb
              className="mb-6"
              items={[
                { label: "Главная", href: "/" },
                external
                  ? { label: "За пределами территории", href: "/services/external" }
                  : { label: "Услуги", href: "/services" },
                { label: offer.title },
              ]}
            />
            <p className="eyebrow-rule">{offer.categoryLabel}</p>
            <h1 className="mt-4 max-w-3xl font-display text-4xl leading-tight tracking-tight text-balance sm:text-5xl">
              {offer.title}
            </h1>
            {offer.summary ? (
              <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">{offer.summary}</p>
            ) : null}
          </div>
        </section>

        <section className="py-16 sm:py-24">
          <div className="mx-auto grid max-w-7xl gap-10 px-4 sm:px-6 lg:grid-cols-[1.2fr_1fr] lg:px-8 [&>*]:min-w-0">
            <div className="min-w-0">
              <dl className="grid gap-4 sm:grid-cols-2 [&>*]:min-w-0">
                {details.map((item) => (
                  <div key={item.label} className="rounded-2xl bg-card p-5 ring-1 ring-border">
                    <dt className="text-sm text-muted-foreground">{item.label}</dt>
                    <dd className="mt-1 break-words font-medium">{item.value}</dd>
                  </div>
                ))}
              </dl>
              {paragraphs(offer.description).map((text, index) => (
                <p key={index} className="mt-6 leading-relaxed">
                  {text}
                </p>
              ))}
              {offer.conditions ? (
                <div className="mt-8">
                  <h2 className="text-xl font-semibold">Условия</h2>
                  {paragraphs(offer.conditions).map((text, index) => (
                    <p key={index} className="mt-3 leading-relaxed text-muted-foreground">
                      {text}
                    </p>
                  ))}
                </div>
              ) : null}
            </div>

            <div id="inquiry" className="scroll-mt-24 rounded-3xl bg-card p-6 ring-1 ring-border sm:p-8">
              <h2 className="font-display text-2xl tracking-tight">Заказать услугу</h2>
              <div className="mt-6">
                {getCapability("inquiries").enabled ? (
                  <InquiryForm
                    scope={offer.scope}
                    fixedOffer={{ id: offer.id, title: offer.title }}
                    idPrefix="inquiry-offer"
                  />
                ) : (
                  <p className="text-muted-foreground">
                    Обращения через сайт скоро заработают. Пока позвоните нам: {siteConfig.phone}.
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
