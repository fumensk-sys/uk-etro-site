import Link from "next/link"
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  FileSignature,
  KeyRound,
  MessageSquare,
  Phone,
  ShieldCheck,
  Wrench,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { BuildingPortrait } from "@/components/marketing/building-portrait"
import { PropertyCard } from "@/components/marketing/property-card"
import { LeadForm } from "@/components/marketing/lead-form"
import { HomeHeroIntro } from "@/components/marketing/home-hero-brand"
import {
  HomeHeroMasterplan,
  HomeQuickFinder,
  type HeroCatalogItem,
} from "@/components/marketing/home-hero-client"
import { HomeServices } from "@/components/marketing/home-services"
import { MASTERPLAN_CAMPUS_BUILDINGS } from "@/lib/campus-masterplan-geometry"
import { getCapability } from "@/lib/capabilities"
import { getCatalog, getCatalogStats, getFeaturedPremises } from "@/lib/catalog"
import {
  extractEngineeringSpecs,
  groupMasterplanBuildings,
} from "@/lib/catalog-engineering"
import { formatArea } from "@/lib/format-ru"
import {
  documentsText,
  feedbackText,
  getCabinetFeatures,
  moveInStepText,
  type CabinetFeatures,
} from "@/lib/public-cabinet-copy"
import { pluralRu } from "@/lib/plural"
import { siteConfig } from "@/lib/site-config"

// Каталог наполняется администратором через ЛК — страница перерендеривается раз в 2 минуты
export const revalidate = 120

const servicesFor = (cabinet: CabinetFeatures) => [
  {
    icon: Wrench,
    title: "Собственная служба эксплуатации",
    description:
      "Инженерные системы, уборка, охрана и текущий ремонт на территории квартала без привлечения сторонних посредников.",
  },
  {
    icon: MessageSquare,
    title: "Прямая связь с управляющей компанией",
    description: feedbackText(cabinet, "home"),
  },
  {
    icon: FileSignature,
    title: "Прозрачный договор аренды",
    description: documentsText(cabinet),
  },
  {
    icon: ShieldCheck,
    title: "Содержание территории и зданий",
    description:
      "Регулярный технический контроль инженерных сетей, парковки, пропускного режима и общих зон всех корпусов.",
  },
]

const stepsFor = (cabinet: CabinetFeatures) => [
  {
    icon: ClipboardCheck,
    title: "Заявка и подбор",
    artifact: "Подборка по площади и ставке",
    description: "Уточняем задачу и сразу предлагаем подходящие помещения в корпусах квартала.",
  },
  {
    icon: Building2,
    title: "Просмотр на месте",
    artifact: "Показ в удобное время",
    description: "Менеджер показывает помещение, инженерные сети, подъезд и парковку.",
  },
  {
    icon: FileSignature,
    title: "Прямой договор",
    artifact: "Договор и акт приёма-передачи",
    description: "Оформляем аренду напрямую с управляющей компанией — без комиссий и посредников.",
  },
  {
    icon: KeyRound,
    title: "Заезд и обслуживание",
    artifact: "Ключи и поддержка эксплуатации",
    description: moveInStepText(cabinet),
  },
]

export default async function HomePage() {
  const cabinet = getCabinetFeatures()
  const services = servicesFor(cabinet)
  const steps = stepsFor(cabinet)

  const [stats, featuredProperties, catalog] = await Promise.all([
    getCatalogStats(),
    getFeaturedPremises(3),
    getCatalog(),
  ])

  const masterplanBuildings = groupMasterplanBuildings(catalog)
  const finderItems: HeroCatalogItem[] = catalog.map((item) => ({
    id: item.id,
    area: item.area,
    price: item.price,
    status: item.status,
    purpose: extractEngineeringSpecs(item).purpose,
  }))

  const campusCount = MASTERPLAN_CAMPUS_BUILDINGS.length

  const verifiedFacts = [
    stats.freeCount > 0
      ? `Доступно к аренде: ${stats.freeCount} ${pluralRu(stats.freeCount, ["помещение", "помещения", "помещений"])} (${formatArea(stats.freeArea)})`
      : `На витрине: ${stats.premises} ${pluralRu(stats.premises, ["помещение", "помещения", "помещений"])}`,
    `${campusCount} ${pluralRu(campusCount, ["корпус", "корпуса", "корпусов"])} в 3D-каталоге`,
    `На рынке с ${siteConfig.marketSince} года · прямая аренда без комиссии`,
    "Собственная служба эксплуатации",
  ]

  return (
    <div className="flex min-h-dvh flex-col">
      <Header transparentOnTop />

      <main className="flex-1">
        {/* Первый экран: живой 3D-макет квартала справа + быстрый подбор выше сгиба */}
        <section className="relative overflow-x-clip border-b border-border/70 bg-background">
          <div className="mx-auto max-w-7xl px-4 pb-10 pt-5 sm:px-6 sm:pt-8 lg:px-8 lg:pb-14 lg:pt-6">
            <div className="home-hero-grid grid items-center gap-8 lg:grid-cols-12 lg:gap-6">
              <div className="min-w-0 lg:col-span-5">
                <h1 className="home-hero-title font-display text-[2.35rem] leading-[1.06] tracking-tight text-balance text-foreground sm:text-5xl xl:text-[3.75rem]">
                  Пространства, где <span className="text-brass">бизнес растёт</span>
                </h1>

                <HomeHeroIntro />

                <div className="home-hero-actions mt-6 flex flex-wrap items-center gap-3">
                  <Button
                    size="lg"
                    asChild
                    data-testid="home-hero-cta"
                    className="group/cta min-h-[52px] w-full rounded-full px-6 text-base sm:w-auto"
                  >
                    <Link href="/properties">
                      Подобрать помещение
                      <ArrowRight
                        className="h-4 w-4 transition-transform duration-200 group-hover/cta:translate-x-1"
                        aria-hidden="true"
                      />
                    </Link>
                  </Button>
                  <Button
                    size="lg"
                    variant="outline"
                    asChild
                    className="min-h-[52px] w-full rounded-full px-5 text-base tabular-nums sm:w-auto"
                  >
                    <a href={siteConfig.phoneHref}>
                      <Phone className="h-4 w-4 text-brass" aria-hidden="true" />
                      {siteConfig.phone}
                    </a>
                  </Button>
                </div>

                {/* Проверенные факты комплекса (без User.count и без выдуманных сроков) */}
                <ul className="home-hero-facts mt-6 grid gap-2 text-sm text-muted-foreground sm:grid-cols-2 lg:grid-cols-1">
                  {verifiedFacts.map((fact) => (
                    <li key={fact} className="flex items-center gap-2 tabular-nums">
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                      <span>{fact}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="min-w-0 lg:col-span-7 lg:-mr-8 xl:-mr-16">
                <HomeHeroMasterplan buildings={masterplanBuildings} />
              </div>
            </div>

            <HomeQuickFinder items={finderItems} />
          </div>
        </section>

        {/* Свободные помещения */}
        <section className="py-14 sm:py-20" data-scroll-reveal="">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <h2 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">
                  Свободные помещения
                </h2>
                <p className="mt-2 text-base text-muted-foreground tabular-nums">
                  {stats.freeCount > 0
                    ? `Доступны к аренде и просмотру: ${stats.freeCount} ${pluralRu(stats.freeCount, ["помещение", "помещения", "помещений"])} общей площадью ${formatArea(stats.freeArea)}.`
                    : "Актуальные помещения в квартале на ул. Планетной, 30, корп. 1Б и пр-те Дзержинского, 1/4."}
                </p>
              </div>
              <Button variant="outline" asChild className="group/all min-h-11 rounded-full">
                <Link href="/properties">
                  Все помещения
                  <ArrowUpRight
                    className="h-4 w-4 transition-transform duration-200 group-hover/all:translate-x-0.5 group-hover/all:-translate-y-0.5"
                    aria-hidden="true"
                  />
                </Link>
              </Button>
            </div>

            {featuredProperties.length > 0 ? (
              <div className="property-grid-subgrid mt-8 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {featuredProperties.map((property) => (
                  <PropertyCard key={property.id} property={property} />
                ))}
              </div>
            ) : (
              <div className="surface-1 mt-8 rounded-2xl border border-border p-8 text-center">
                <p className="text-base text-muted-foreground">
                  Все помещения сейчас заняты — посмотрите полный каталог или оставьте заявку на подбор.
                </p>
                <Button variant="outline" asChild className="mt-4 min-h-11 rounded-full">
                  <Link href="/properties">Открыть каталог</Link>
                </Button>
              </div>
            )}
          </div>
        </section>

        {/* Корпуса квартала — редакционные портреты активных зданий с переходом на 3D-генплан */}
        {masterplanBuildings.length > 0 ? (
          <section className="border-t border-border/70 bg-surface-1/60 py-14 sm:py-20" data-scroll-reveal="">
            <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
              <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
                <div className="max-w-2xl">
                  <h2 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">
                    Корпуса делового квартала
                  </h2>
                  <p className="mt-2 text-base text-muted-foreground">
                    Единая территория у парка «Берёзовая роща»: выберите корпус и откройте его на
                    интерактивном 3D-генплане.
                  </p>
                </div>
                <Button variant="outline" asChild className="min-h-11 rounded-full">
                  <Link href="/properties">
                    Открыть 3D-генплан
                    <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </Button>
              </div>

              <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
                {masterplanBuildings.slice(0, 4).map((building) => {
                  const hasAvailable = building.availableCount > 0
                  const areaLabel = hasAvailable
                    ? formatArea(building.freeArea)
                    : formatArea(building.totalArea)
                  return (
                    <article
                      key={building.siteKey}
                      className="surface-3 flex flex-col overflow-hidden rounded-2xl border border-border transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-primary/40 hover:shadow-md"
                    >
                      <BuildingPortrait
                        siteKey={building.osmSiteKey}
                        title={building.name}
                        subtitle={building.shortAddress}
                        showCaption={false}
                      />
                      <div className="flex flex-1 flex-col p-5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-lg font-semibold leading-snug text-foreground">
                            {building.name}
                          </h3>
                          {building.pinNumber ? (
                            <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground tabular-nums">
                              {building.pinNumber}
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-1 text-sm text-muted-foreground tabular-nums">
                          {building.shortAddress}
                          {building.floors ? ` · ${building.floors} эт.` : ""}
                        </p>
                        <p className="mt-3 text-sm font-medium text-foreground tabular-nums">
                          {hasAvailable
                            ? `Свободно ${building.availableCount} (${areaLabel})`
                            : `${building.totalCount} ${pluralRu(building.totalCount, ["помещение", "помещения", "помещений"])} (${areaLabel})`}
                        </p>
                        <div className="mt-auto pt-4">
                          <Link
                            href={`/properties?building=${building.siteKey}`}
                            className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary hover:underline"
                          >
                            <span>Показать на генплане</span>
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </article>
                  )
                })}
              </div>
            </div>
          </section>
        ) : null}

        {/* Переходы к витрине услуг ТЗ 3.1.1 */}
        <HomeServices enabled={getCapability("services").enabled} />

        {/* От заявки до ключей — 4 станции маршрута арендатора */}
        <section
          id="how"
          className="tenant-route-section border-y border-border/70 bg-background-secondary py-14 sm:py-20"
          data-scroll-reveal=""
        >
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">
                От заявки до ключей
              </h2>
              <p className="mt-2.5 text-base text-muted-foreground">
                Четыре прозрачных этапа от первого обращения до передачи ключей и сопровождения.
              </p>
            </div>

            <div className="relative mt-10">
              {/* Горизонтальная латунная линия маршрута (прорисовывается скроллом на десктопе) */}
              <svg
                aria-hidden="true"
                viewBox="0 0 1000 8"
                preserveAspectRatio="none"
                className="pointer-events-none absolute left-6 right-6 top-6 hidden h-2 w-[calc(100%-3rem)] lg:block"
              >
                <line
                  x1="0"
                  y1="4"
                  x2="1000"
                  y2="4"
                  stroke="#d8d1c2"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
                <line
                  x1="0"
                  y1="4"
                  x2="1000"
                  y2="4"
                  pathLength={1}
                  stroke="#91562f"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  className="tenant-route-line"
                />
              </svg>

              <ol className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-4">
                {steps.map((step) => (
                  <li key={step.title} className="relative flex flex-col">
                    <span className="relative z-10 inline-flex size-12 items-center justify-center rounded-full border-2 border-brass bg-surface-3 text-primary shadow-xs">
                      <step.icon className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <h3 className="mt-4 text-lg font-semibold text-foreground">{step.title}</h3>
                    <p className="mt-1 text-sm font-medium text-brass">{step.artifact}</p>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {step.description}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* Эксплуатация и сервис */}
        <section className="py-14 sm:py-20" data-scroll-reveal="">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
              <div className="max-w-2xl">
                <h2 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">
                  Что мы берём на себя
                </h2>
                <p className="mt-2 text-base text-muted-foreground">
                  Управляющая компания отвечает за инженерию, порядок и безаварийную работу всего квартала.
                </p>
              </div>
              <Button variant="outline" asChild className="min-h-11 rounded-full">
                <Link href="/about">
                  О компании
                  <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {services.map((service) => (
                <div
                  key={service.title}
                  className="surface-1 group flex h-full flex-col rounded-2xl border border-border p-6 transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-1 hover:border-primary/35 hover:shadow-md"
                >
                  <span className="inline-flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground transition-colors duration-200 group-hover:bg-primary group-hover:text-primary-foreground">
                    <service.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-lg font-semibold leading-snug text-foreground">
                    {service.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                    {service.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Форма обратной связи (ТЗ 3.1) */}
        <section className="pb-16 pt-4 sm:pb-24" data-scroll-reveal="">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-start gap-10 rounded-3xl border border-border/80 bg-secondary px-6 py-10 sm:px-10 sm:py-14 lg:grid-cols-[1fr_1.2fr] [&>*]:min-w-0">
              <div>
                <h2 className="font-display text-3xl tracking-tight text-balance text-foreground sm:text-4xl">
                  Подберём помещение под вашу задачу
                </h2>
                <p className="mt-4 max-w-md text-base leading-relaxed text-muted-foreground sm:text-lg">
                  Оставьте контакты — менеджер свяжется в рабочее время, уточнит требования по
                  площади и предложит варианты с просмотром на месте.
                </p>
                <div className="mt-6 flex flex-col gap-2 text-sm text-foreground tabular-nums">
                  <a
                    href={siteConfig.phoneHref}
                    className="inline-flex min-h-11 w-fit items-center gap-2 font-medium hover:text-primary"
                  >
                    <Phone className="h-4 w-4 text-brass" aria-hidden="true" />
                    {siteConfig.phone} · {siteConfig.workHours}
                  </a>
                </div>
              </div>
              <div className="surface-3 rounded-2xl border border-border p-6 sm:p-8">
                <LeadForm source="home" idPrefix="home-lead" />
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
