import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"
import {
  ArrowUpRight,
  Building2,
  CalendarDays,
  FileSignature,
  KeyRound,
  Mail,
  MapPin,
  Phone,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { DisplayHeadingText } from "@/components/ui/typography-helpers"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"
import {
  BuildingFloorStack,
  type FloorPremiseSummary,
} from "@/components/marketing/building-floor-stack"
import { EngineeringSpecs } from "@/components/marketing/engineering-specs"
import { PremiseDetailFocus } from "@/components/marketing/premise-detail-focus"
import { PremiseMiniLocator } from "@/components/marketing/premise-mini-locator"
import { PropertyCard, StatusBadge } from "@/components/marketing/property-card"
import { PropertyGallery } from "@/components/marketing/property-gallery"
import { PropertyRequestDialog } from "@/components/marketing/property-request-dialog-lazy"
import { SharedViewTransition } from "@/components/marketing/view-transition"
import { toViewTransitionName } from "@/lib/view-transition-name"
import { getCampusBuildingGeometry } from "@/lib/campus-masterplan-geometry"
import { getCatalog, getCatalogPremise, getSimilarPremises } from "@/lib/catalog"
import {
  extractEngineeringSpecs,
  formatShortPremiseAddress,
  resolveCampusSiteKey,
} from "@/lib/catalog-engineering"
import { formatArea } from "@/lib/format-ru"
import { siteConfig } from "@/lib/site-config"
import { formatPrice, pluralRu } from "@/lib/plural"

export const revalidate = 120

interface PropertyDetailPageProps {
  params: Promise<{ id: string }>
}

const VIEWING_STEPS = [
  {
    icon: CalendarDays,
    title: "Согласование времени",
    description: "Выберите удобный рабочий день и интервал — менеджер подтвердит встречу звонком.",
  },
  {
    icon: KeyRound,
    title: "Осмотр помещения на месте",
    description: "Покажем помещение, инженерные коммуникации, подъездные пути и парковку квартала.",
  },
  {
    icon: FileSignature,
    title: "Расчёт и прямой договор",
    description: "Обсудим условия аренды напрямую с управляющей компанией без комиссии и посредников.",
  },
] as const

function pricePerSqm(price: number, area: number): string | null {
  if (!Number.isFinite(price) || !Number.isFinite(area) || area <= 0 || price <= 0) return null
  return `${formatPrice(Math.round(price / area))} ₽ за м² в месяц`
}

export async function generateMetadata({ params }: PropertyDetailPageProps): Promise<Metadata> {
  const { id } = await params
  const property = await getCatalogPremise(id)

  if (!property) {
    return { title: "Объект не найден" }
  }

  const title = `${property.title} — ${formatArea(property.area)}`
  const description = `${property.address}. ${formatPrice(property.price)} ₽/мес. ${property.description}`

  return {
    title,
    description,
    openGraph: {
      title: `${title} — ООО «УК ЭТРО»`,
      description,
      images: property.images[0] ? [{ url: property.images[0] }] : undefined,
    },
  }
}

export default async function PropertyDetailPage({ params }: PropertyDetailPageProps) {
  const { id } = await params
  const [property, fullCatalog] = await Promise.all([getCatalogPremise(id), getCatalog()])

  if (!property) {
    notFound()
  }

  // «Скоро освободится» принимает обращения так же, как свободное помещение (ТЗ 3.7.4).
  const acceptsRequests = property.status === "free" || property.status === "soon"
  const siteKey = resolveCampusSiteKey(property)
  const campusGeo = siteKey ? getCampusBuildingGeometry(siteKey) : null
  const shortAddress = formatShortPremiseAddress(property.address, property.premiseNumber)
  const specs = extractEngineeringSpecs(property)
  const sqmRate = pricePerSqm(property.price, property.area)
  const buildingFloors = campusGeo?.floors ?? property.buildingFloors ?? null
  const buildingName = campusGeo?.canonicalName ?? property.buildingName ?? shortAddress
  const buildingSubtitle = campusGeo
    ? `${campusGeo.shortAddress} · ${campusGeo.floors} ${pluralRu(campusGeo.floors, ["этаж", "этажа", "этажей"])}`
    : shortAddress

  // Помещения в том же физическом корпусе (для «стопки этажей» и приоритета в «Похожих»)
  const sameBuildingPremises: FloorPremiseSummary[] = fullCatalog
    .filter((item) => {
      if (siteKey) return resolveCampusSiteKey(item) === siteKey
      return Boolean(property.buildingId && item.buildingId === property.buildingId)
    })
    .map((item) => ({
      id: item.id,
      title: item.title,
      floor: item.floor,
      area: item.area,
      price: item.price,
      status: item.status,
    }))

  const similarRaw = await getSimilarPremises(property, 6)
  const similarProperties = [
    ...similarRaw.filter((item) =>
      siteKey ? resolveCampusSiteKey(item) === siteKey : item.buildingId === property.buildingId,
    ),
    ...similarRaw.filter((item) =>
      siteKey ? resolveCampusSiteKey(item) !== siteKey : item.buildingId !== property.buildingId,
    ),
  ].slice(0, 3)

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <PremiseDetailFocus headingId="premise-detail-heading" />

      <main className="flex-1 pb-28 md:pb-0">
        <div className="mx-auto max-w-7xl px-4 pt-3 sm:px-6 sm:pt-4 lg:px-8">
          <Breadcrumb
            items={[
              { label: "Главная", href: "/" },
              { label: "Помещения", href: "/properties" },
              { label: property.title },
            ]}
          />
        </div>

        <div className="mx-auto max-w-7xl px-4 py-3.5 sm:px-6 sm:py-4 lg:px-8">
          <div className="lg:grid lg:grid-cols-12 lg:items-start lg:gap-10">
            {/* Левая колонка: заголовок выше галереи (h1.top < 320px), галерея 1+4, стопка этажей */}
            <div className="min-w-0 lg:col-span-8">
              <div className="mb-5 sm:mb-6">
                <StatusBadge property={property} className="px-3.5 py-1.5 text-sm" />

                <SharedViewTransition name={toViewTransitionName("premise-title", property.id)}>
                  <h1
                    id="premise-detail-heading"
                    tabIndex={-1}
                    className="mt-2.5 w-fit max-w-full font-display text-3xl leading-[1.12] tracking-tight text-foreground outline-none sm:text-[2.25rem] lg:text-[2.5rem]"
                  >
                    <DisplayHeadingText text={property.title} />
                  </h1>
                </SharedViewTransition>

                <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-base text-muted-foreground">
                  <p className="inline-flex items-center gap-2">
                    <MapPin className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                    <span>{shortAddress}</span>
                  </p>
                  {campusGeo ? (
                    <Link
                      href={`/properties?building=${campusGeo.siteKey}`}
                      className="inline-flex min-h-11 items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
                    >
                      <Building2 className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                      <span>
                        {campusGeo.canonicalName} · {campusGeo.floors} эт.
                      </span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  ) : buildingFloors ? (
                    <span className="text-sm tabular-nums">{buildingFloors} эт.</span>
                  ) : null}
                </div>
              </div>

              <PropertyGallery
                images={property.images}
                title={property.title}
                propertyId={property.id}
                siteKey={siteKey}
                buildingSubtitle={buildingSubtitle}
              />

              {/* Поэтажная изометрическая схема корпуса («стопка этажей») */}
              <BuildingFloorStack
                siteKey={siteKey}
                buildingName={buildingName}
                buildingFloors={buildingFloors}
                currentFloor={property.floor}
                currentPremiseId={property.id}
                currentPremiseTitle={property.title}
                currentPremiseAddress={shortAddress}
                buildingPremises={sameBuildingPremises}
              />

              <EngineeringSpecs property={property} variant="detail" />

              <Separator className="my-8" />

              <section aria-labelledby="premise-description-heading">
                <h2
                  id="premise-description-heading"
                  className="font-display text-2xl text-foreground"
                >
                  Описание помещения
                </h2>
                <p className="mt-4 max-w-[65ch] whitespace-pre-line text-base leading-relaxed text-muted-foreground">
                  {property.description ||
                    "Подробные технические условия и планировку предоставим на просмотре или по телефону."}
                </p>
              </section>

              <Separator className="my-8" />

              <section aria-labelledby="viewing-process-heading">
                <h2 id="viewing-process-heading" className="font-display text-2xl text-foreground">
                  Как проходит просмотр
                </h2>
                <ol className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3">
                  {VIEWING_STEPS.map((step) => (
                    <li
                      key={step.title}
                      className="surface-1 rounded-2xl border border-border/80 p-4"
                    >
                      <span className="inline-flex size-10 items-center justify-center rounded-full border border-brass/40 bg-surface-3 text-primary">
                        <step.icon className="h-4 w-4" aria-hidden="true" />
                      </span>
                      <h3 className="mt-3 text-base font-semibold text-foreground">{step.title}</h3>
                      <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                        {step.description}
                      </p>
                    </li>
                  ))}
                </ol>
              </section>
            </div>

            {/* Правая колонка: липкая коммерческая панель + 180px мини-локатор корпуса */}
            <aside className="mt-8 lg:col-span-4 lg:mt-0">
              <div className="surface-3 rounded-2xl border border-border p-6 lg:sticky lg:top-24 lg:max-h-[calc(100svh-7rem)] lg:overflow-y-auto">
                <p className="text-sm text-muted-foreground">Арендная ставка</p>
                {Number.isFinite(property.price) && property.price > 0 ? (
                  <p className="mt-1.5 font-sans text-3xl font-semibold leading-none tracking-tight text-foreground tabular-nums sm:text-4xl">
                    {formatPrice(property.price)} ₽
                    <span className="ml-1.5 text-sm font-normal text-muted-foreground">/ мес</span>
                  </p>
                ) : (
                  <p className="mt-1.5 font-sans text-2xl font-semibold leading-tight text-foreground sm:text-3xl">
                    Ставка по запросу
                  </p>
                )}
                {sqmRate ? (
                  <p className="mt-2 text-base text-muted-foreground tabular-nums">{sqmRate}</p>
                ) : null}

                {property.status === "soon" ? (
                  <p
                    className="mt-4 rounded-xl border border-warning/25 bg-warning-surface px-3.5 py-2.5 text-sm text-warning"
                    role="note"
                  >
                    Помещение скоро освободится. Оставьте заявку заранее — мы свяжемся с вами,
                    когда дата освобождения станет окончательной.
                  </p>
                ) : null}

                <div className="mt-6 hidden space-y-2.5 md:block">
                  {acceptsRequests ? (
                    <>
                      <PropertyRequestDialog
                        propertyId={property.id}
                        propertyTitle={property.title}
                        propertyAddress={shortAddress}
                      />
                      <Button variant="outline" className="min-h-12 w-full" asChild>
                        <a href={siteConfig.phoneHref}>
                          <Phone className="h-4 w-4 text-brass" aria-hidden="true" />
                          {siteConfig.phone}
                        </a>
                      </Button>
                      <Button
                        variant="ghost"
                        className="min-h-11 w-full text-muted-foreground hover:text-foreground"
                        asChild
                      >
                        <Link href={`/contacts?property=${encodeURIComponent(property.title)}`}>
                          Задать вопрос менеджеру
                        </Link>
                      </Button>
                    </>
                  ) : (
                    <>
                      <p className="text-base leading-relaxed text-muted-foreground">
                        Помещение сейчас недоступно для аренды — подберём свободный вариант с близкой площадью.
                      </p>
                      <Button variant="default" className="min-h-12 w-full" asChild>
                        <Link href={`/contacts?property=${encodeURIComponent(property.title)}`}>
                          Подобрать похожий вариант
                        </Link>
                      </Button>
                    </>
                  )}
                </div>

                {/* Мобильная липкая нижняя панель с безопасной зоной */}
                <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-background/95 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-3 shadow-lg backdrop-blur-md md:hidden">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 tabular-nums">
                      <p className="truncate font-sans text-lg font-semibold leading-tight text-foreground">
                        {Number.isFinite(property.price) && property.price > 0
                          ? `${formatPrice(property.price)} ₽/мес`
                          : "Ставка по запросу"}
                      </p>
                      {sqmRate ? (
                        <p className="truncate text-sm text-muted-foreground">
                          {formatPrice(Math.round(property.price / property.area))} ₽/м²
                        </p>
                      ) : null}
                    </div>
                    <div className="shrink-0">
                      {acceptsRequests ? (
                        <PropertyRequestDialog
                          propertyId={property.id}
                          propertyTitle={property.title}
                          propertyAddress={shortAddress}
                          compact
                        />
                      ) : (
                        <Button variant="outline" className="min-h-12" asChild>
                          <Link href={`/contacts?property=${encodeURIComponent(property.title)}`}>
                            Похожие
                          </Link>
                        </Button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Компактная сетка 2×2 ключевых параметров */}
                <dl className="mt-6 grid grid-cols-2 gap-3 border-t border-border/75 pt-5 text-sm">
                  <div>
                    <dt className="text-sm text-muted-foreground">Площадь</dt>
                    <dd className="mt-0.5 font-semibold text-foreground tabular-nums">{specs.area}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Этаж</dt>
                    <dd className="mt-0.5 font-semibold text-foreground tabular-nums">{specs.floor}</dd>
                  </div>
                  <div>
                    <dt className="text-sm text-muted-foreground">Назначение</dt>
                    <dd className="mt-0.5 font-semibold text-foreground">{specs.purpose}</dd>
                  </div>
                  {acceptsRequests ? (
                    <div>
                      <dt className="text-sm text-muted-foreground">Готовность</dt>
                      <dd className="mt-0.5 font-semibold text-foreground">{specs.availability}</dd>
                    </div>
                  ) : (
                    <div>
                      <dt className="text-sm text-muted-foreground">Корпус</dt>
                      <dd className="mt-0.5 font-semibold text-foreground">{buildingName}</dd>
                    </div>
                  )}
                </dl>

                {/* 180px 3D-локатор корпуса в квартале (View Transition: campus-locator) */}
                {siteKey ? <PremiseMiniLocator siteKey={siteKey} /> : null}

                <Separator className="my-5" />

                <p className="text-sm font-medium text-foreground">Отдел аренды ООО «УК ЭТРО»</p>
                <div className="mt-2.5 space-y-1 text-sm text-muted-foreground">
                  <a
                    href={siteConfig.phoneHref}
                    className="flex min-h-11 items-center gap-2.5 tabular-nums transition-colors hover:text-foreground"
                  >
                    <Phone className="h-4 w-4 text-brass" aria-hidden="true" />
                    {siteConfig.phone}
                  </a>
                  <a
                    href={siteConfig.emailHref ?? undefined}
                    className="flex min-h-11 items-center gap-2.5 transition-colors hover:text-foreground"
                  >
                    <Mail className="h-4 w-4 text-brass" aria-hidden="true" />
                    {siteConfig.email}
                  </a>
                </div>
              </div>
            </aside>
          </div>

          {similarProperties.length > 0 ? (
            <section className="mt-16 border-t border-border/75 pt-12">
              <div className="flex items-end justify-between gap-6">
                <h2 className="font-display text-3xl tracking-tight sm:text-4xl">
                  Похожие помещения
                </h2>
                <Button variant="outline" asChild className="hidden min-h-11 sm:inline-flex">
                  <Link href="/properties">Все помещения</Link>
                </Button>
              </div>
              <div className="property-grid-subgrid mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {similarProperties.map((item) => (
                  <PropertyCard key={item.id} property={item} enableViewTransition={false} />
                ))}
              </div>
            </section>
          ) : null}
        </div>
      </main>

      <Footer />
    </div>
  )
}
