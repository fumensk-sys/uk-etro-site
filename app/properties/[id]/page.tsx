import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import { MapPin, Maximize, Building, Phone, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"
import { PropertyCard } from "@/components/marketing/property-card"
import { PropertyGallery } from "@/components/marketing/property-gallery"
import { PropertyRequestDialog } from "@/components/marketing/property-request-dialog-lazy"
import { getCatalogPremise, getSimilarPremises } from "@/lib/catalog"
import { PROPERTY_STATUS_CONFIG, propertyStatusLabel } from "@/lib/property-status"
import { siteConfig } from "@/lib/site-config"
import { formatPrice } from "@/lib/plural"
import { cn } from "@/lib/utils"

export const revalidate = 120

interface PropertyDetailPageProps {
  params: Promise<{ id: string }>
}

export async function generateMetadata({ params }: PropertyDetailPageProps): Promise<Metadata> {
  const { id } = await params
  const property = await getCatalogPremise(id)

  if (!property) {
    return { title: "Объект не найден" }
  }

  const title = `${property.title} — ${property.area} м²`
  const description = `${property.address}. ${formatPrice(property.price)} ₽/мес. ${property.description}`

  return {
    title,
    description,
    openGraph: {
      title: `${title} — УК ЭТРО`,
      description,
      images: property.images[0] ? [{ url: property.images[0] }] : undefined,
    },
  }
}

export default async function PropertyDetailPage({ params }: PropertyDetailPageProps) {
  const { id } = await params
  const property = await getCatalogPremise(id)

  if (!property) {
    notFound()
  }

  const status = PROPERTY_STATUS_CONFIG[property.status]
  // «Скоро освободится» принимает обращения так же, как свободное помещение (ТЗ 3.7.4).
  const acceptsRequests = property.status === "free" || property.status === "soon"
  const similarProperties = await getSimilarPremises(property)

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex-1 pb-28 md:pb-0">
        <div className="mx-auto max-w-7xl px-4 pt-6 sm:px-6 lg:px-8">
          <Breadcrumb
            items={[
              { label: "Главная", href: "/" },
              { label: "Помещения", href: "/properties" },
              { label: property.title },
            ]}
          />
        </div>

        <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          <div className="lg:grid lg:grid-cols-3 lg:items-start lg:gap-10">
            <div className="lg:col-span-2">
              <PropertyGallery images={property.images} title={property.title} />

              <div className="mt-10">
                <span
                  data-testid="property-status"
                  className="inline-flex items-center gap-1.5 rounded-full bg-card px-3 py-1.5 text-xs font-medium ring-1 ring-border"
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full", status.dot)} />
                  {propertyStatusLabel(property)}
                </span>
                <h1 className="mt-4 font-display text-3xl tracking-tight sm:text-4xl">
                  {property.title}
                </h1>
                <p className="mt-3 flex items-center gap-2 text-muted-foreground">
                  <MapPin className="h-5 w-5 text-brass" />
                  {property.address}
                </p>

                <div className="mt-7 flex flex-wrap gap-3">
                  <span className="inline-flex items-center gap-2 rounded-full bg-card px-4 py-2.5 text-sm ring-1 ring-border">
                    <Maximize className="h-4 w-4 text-brass" />
                    <strong className="font-semibold">{property.area} м²</strong>
                    <span className="text-muted-foreground">площадь</span>
                  </span>
                  <span className="inline-flex items-center gap-2 rounded-full bg-card px-4 py-2.5 text-sm ring-1 ring-border">
                    <Building className="h-4 w-4 text-brass" />
                    <strong className="font-semibold">{property.floor}</strong>
                    <span className="text-muted-foreground">этаж</span>
                  </span>
                </div>

                <Separator className="my-9" />

                <h2 className="font-display text-2xl">Описание</h2>
                <p className="mt-4 max-w-2xl whitespace-pre-line leading-relaxed text-muted-foreground">
                  {property.description || "Описание уточняется — позвоните нам, расскажем подробности."}
                </p>
              </div>
            </div>

            <div className="mt-10 lg:mt-0">
              <div className="sticky top-24 overflow-hidden rounded-3xl bg-card p-7 shadow-[var(--shadow-md)] ring-1 ring-border">
                <span className="mb-5 block h-1 w-12 rounded-full bg-brass" />
                <p className="text-sm text-muted-foreground">Арендная ставка</p>
                <p className="mt-2 font-display text-4xl">
                  {formatPrice(property.price)} ₽
                  <span className="ml-1.5 font-sans text-sm text-muted-foreground">/ месяц</span>
                </p>

                <div className="mt-7 space-y-3">
                  {acceptsRequests ? (
                    <>
                      <div className="fixed inset-x-0 bottom-0 z-40 space-y-2 border-t border-border bg-background p-3 md:static md:z-auto md:border-0 md:bg-transparent md:p-0">
                      <PropertyRequestDialog
                        propertyId={property.id}
                        propertyTitle={property.title}
                        propertyAddress={property.address}
                      />
                      <Button variant="outline" className="w-full" asChild>
                        <Link href={`/contacts?property=${encodeURIComponent(property.title)}`}>
                          Задать вопрос
                        </Link>
                      </Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <Button className="w-full" size="lg" variant="secondary" disabled>
                        Помещение сейчас занято
                      </Button>
                      <Button variant="outline" className="w-full" asChild>
                        <Link href={`/contacts?property=${encodeURIComponent(property.title)}`}>
                          Узнать о похожих вариантах
                        </Link>
                      </Button>
                    </>
                  )}
                </div>

                <Separator className="my-6" />

                <p className="text-sm font-medium">Связаться с нами</p>
                <div className="mt-3 space-y-2.5 text-sm text-muted-foreground">
                  <a
                    href={siteConfig.phoneHref}
                    className="flex items-center gap-2.5 transition-colors hover:text-foreground"
                  >
                    <Phone className="h-4 w-4 text-brass" />
                    {siteConfig.phone}
                  </a>
                  <a
                    href={siteConfig.emailHref ?? undefined}
                    className="flex items-center gap-2.5 transition-colors hover:text-foreground"
                  >
                    <Mail className="h-4 w-4 text-brass" />
                    {siteConfig.email}
                  </a>
                </div>
              </div>
            </div>
          </div>

          {similarProperties.length > 0 && (
            <section className="mt-20">
              <div className="flex items-end justify-between gap-6">
                <div>
                  <p className="eyebrow-rule">Ещё варианты</p>
                  <h2 className="mt-3 font-display text-3xl tracking-tight sm:text-4xl">
                    Похожие помещения
                  </h2>
                </div>
                <Button variant="outline" asChild className="hidden sm:inline-flex">
                  <Link href="/properties">Все помещения</Link>
                </Button>
              </div>
              <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {similarProperties.map((item) => (
                  <PropertyCard key={item.id} property={item} />
                ))}
              </div>
            </section>
          )}
        </div>
      </main>

      <Footer />
    </div>
  )
}
