import Link from "next/link"
import Image from "next/image"
import {
  ArrowRight,
  ArrowUpRight,
  Search,
  Wrench,
  MessageSquare,
  FileSignature,
  BarChart3,
  ShieldCheck,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { PropertyCard } from "@/components/marketing/property-card"
import { LeadForm } from "@/components/marketing/lead-form"
import { Reveal } from "@/components/marketing/reveal"
import { HomeHeroImage, HomeHeroIntro } from "@/components/marketing/home-hero-brand"
import { HomeServices } from "@/components/marketing/home-services"
import { getCapability } from "@/lib/capabilities"
import { documentsText, feedbackText, getCabinetFeatures, moveInStepText, type CabinetFeatures } from "@/lib/public-cabinet-copy"
import { getCatalogStats, getFeaturedPremises } from "@/lib/catalog"
import { siteConfig } from "@/lib/site-config"
import { pluralRu } from "@/lib/plural"

// Каталог наполняется администратором через ЛК — страница перерендеривается раз в 2 минуты
export const revalidate = 120

// Тексты о кабинете зависят от включённых модулей (lib/public-cabinet-copy.ts).
const servicesFor = (cabinet: CabinetFeatures) => [
  {
    icon: Wrench,
    title: "Эксплуатация под ключ",
    description:
      "Инженерные системы, клининг, охрана и мелкий ремонт — обслуживаем помещения, чтобы вы занимались делом.",
  },
  {
    icon: MessageSquare,
    title: "Обратная связь",
    description: feedbackText(cabinet, "home"),
  },
  {
    icon: FileSignature,
    title: "Договор при заезде",
    description: documentsText(cabinet),
  },
  {
    icon: BarChart3,
    title: "Содержание объектов",
    description:
      "Следим за состоянием помещений. Кабинет собственника запланирован на следующий этап.",
  },
]

const stepsFor = (cabinet: CabinetFeatures) => [
  {
    number: "01",
    title: "Заявка или звонок",
    description: "Расскажите о задаче — подберём варианты по площади, бюджету и расположению.",
  },
  {
    number: "02",
    title: "Просмотр помещения",
    description: "Покажем объект вживую или онлайн, ответим на вопросы по условиям и обслуживанию.",
  },
  {
    number: "03",
    title: "Договор и заезд",
    description: moveInStepText(cabinet),
  },
]

const marqueeItems = [
  "Офисы класса B+",
  "Тёплые склады",
  "Торговые площади",
  "Планетная, 30",
  "Сервис 24/7",
  "Прямые договоры",
  "Охрана и пропуск",
  "Парковка",
]

export default async function HomePage() {
  const cabinet = getCabinetFeatures()
  const services = servicesFor(cabinet)
  const steps = stepsFor(cabinet)
  const [stats, featuredProperties] = await Promise.all([
    getCatalogStats(),
    getFeaturedPremises(3),
  ])

  const statCards = [
    {
      value: String(stats.buildings),
      label: pluralRu(stats.buildings, ["объект под управлением", "объекта под управлением", "объектов под управлением"]),
    },
    {
      value: String(stats.tenants),
      label: pluralRu(stats.tenants, ["арендатор", "арендатора", "арендаторов"]),
    },
    {
      value: String(siteConfig.marketSince),
      label: "на рынке с 2020 года",
    },
    { value: stats.totalArea.toLocaleString("ru-RU"), label: "м² коммерческих площадей" },
  ]

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />

      <main className="flex-1">
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div className="aurora" aria-hidden="true" />
          <div className="mx-auto max-w-7xl px-4 pb-16 pt-10 sm:px-6 sm:pt-14 lg:px-8 lg:pb-24">
            <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_1fr]">
              <div>
                <Reveal>
                  <p className="eyebrow-rule">Управляющая компания · Новосибирск</p>
                </Reveal>
                <Reveal delay={80}>
                  <h1 className="mt-6 font-display text-[2.85rem] leading-[1.04] tracking-tight text-balance sm:text-6xl xl:text-[4.6rem]">
                    Пространства, где <span className="text-brass">бизнес растёт</span>
                  </h1>
                </Reveal>
                <Reveal delay={160}>
                  <HomeHeroIntro />
                </Reveal>
                <Reveal delay={240}>
                  <div className="mt-9 flex flex-wrap items-center gap-4">
                    <Button size="lg" asChild className="group/cta">
                      <Link href="/properties">
                        Смотреть помещения
                        <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover/cta:translate-x-1" />
                      </Link>
                    </Button>
                    <Button size="lg" variant="ghost" asChild>
                      <Link href="#how">Как мы работаем</Link>
                    </Button>
                  </div>
                </Reveal>
                <Reveal delay={320}>
                  <div className="mt-8 flex items-center gap-2.5 text-sm text-muted-foreground">
                    <ShieldCheck className="h-4 w-4 text-success" />
                    Прямой собственник · без посредников и комиссий
                  </div>
                </Reveal>
              </div>

              <Reveal delay={200} className="relative">
                {/* матовая «рамка» под фото — эффект напечатанного снимка */}
                <div
                  className="absolute -inset-3 -z-10 rounded-[2.4rem] border border-brass/25 sm:-inset-4"
                  aria-hidden="true"
                />
                <div className="relative aspect-[5/4] overflow-hidden rounded-[2rem] shadow-[var(--shadow-xl)] sm:rounded-[2.25rem]">
                  <HomeHeroImage />
                  <div className="absolute inset-0 bg-gradient-to-t from-primary/25 via-transparent to-transparent" />
                </div>

                <div className="absolute -bottom-5 left-6 flex items-center gap-3 rounded-2xl bg-card/95 px-5 py-4 shadow-[var(--shadow-lg)] ring-1 ring-border backdrop-blur-sm sm:left-10">
                  <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent text-accent-foreground">
                    <Search className="h-4 w-4" />
                  </span>
                  <div>
                    <p className="font-display text-lg leading-none">
                      {stats.freeCount}{" "}
                      {pluralRu(stats.freeCount, ["помещение", "помещения", "помещений"])}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">свободно прямо сейчас</p>
                  </div>
                </div>

                <div className="absolute -right-3 -top-3 hidden rotate-3 rounded-full bg-primary px-4 py-2 text-xs font-semibold uppercase tracking-wider text-primary-foreground shadow-[var(--shadow-md)] sm:block">
                  Планетная 30
                </div>
              </Reveal>
            </div>

            {/* Поисковая панель */}
            <Reveal delay={380}>
              <form
                action="/properties"
                method="GET"
                className="mt-16 grid gap-3 rounded-3xl bg-card p-4 shadow-[var(--shadow-lg)] ring-1 ring-border sm:mt-20 sm:grid-cols-2 lg:grid-cols-[1.6fr_1fr_1fr_auto]"
              >
                <label className="relative block">
                  <span className="sr-only">Поиск по названию или адресу</span>
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <input
                    type="text"
                    name="q"
                    placeholder="Название или адрес…"
                    className="h-12 w-full rounded-2xl border border-input bg-background/60 pl-11 pr-4 text-sm outline-none transition-shadow placeholder:text-muted-foreground/80 focus-visible:ring-[3px] focus-visible:ring-ring/40"
                  />
                </label>
                <label className="block">
                  <span className="sr-only">Площадь</span>
                  <select
                    name="area"
                    defaultValue=""
                    className="h-12 w-full rounded-2xl border border-input bg-background/60 px-4 text-sm text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
                  >
                    <option value="">Любая площадь</option>
                    <option value="0-100">До 100 м²</option>
                    <option value="100-500">100–500 м²</option>
                    <option value="500-2000">500 м² и больше</option>
                  </select>
                </label>
                <label className="block">
                  <span className="sr-only">Бюджет</span>
                  <select
                    name="priceMax"
                    defaultValue=""
                    className="h-12 w-full rounded-2xl border border-input bg-background/60 px-4 text-sm text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
                  >
                    <option value="">Любой бюджет</option>
                    <option value="50000">До 50 000 ₽/мес</option>
                    <option value="150000">До 150 000 ₽/мес</option>
                    <option value="300000">До 300 000 ₽/мес</option>
                  </select>
                </label>
                <Button type="submit" size="lg" className="h-12 sm:col-span-2 lg:col-span-1">
                  Найти
                </Button>
              </form>
            </Reveal>
          </div>

          {/* Лента-маркиза */}
          <div className="border-y border-border/70 bg-primary py-4 text-primary-foreground">
            <div className="marquee-track gap-10">
              {[...marqueeItems, ...marqueeItems].map((item, index) => (
                <span
                  key={index}
                  className="flex items-center gap-10 whitespace-nowrap font-display text-lg tracking-wide text-primary-foreground/80"
                >
                  {item}
                  <span className="h-1.5 w-1.5 rounded-full bg-brass-light" />
                </span>
              ))}
            </div>
          </div>
        </section>

        {/* Цифры — считаются из каталога в БД */}
        <section className="bg-background-secondary">
          <div className="mx-auto grid max-w-7xl grid-cols-2 gap-x-6 gap-y-10 px-4 py-14 sm:px-6 lg:grid-cols-4 lg:px-8">
            {statCards.map((stat, index) => (
              <Reveal key={stat.label} delay={index * 90}>
                <p className="font-display text-4xl text-primary sm:text-5xl">{stat.value}</p>
                <p className="mt-2 text-sm text-muted-foreground">{stat.label}</p>
              </Reveal>
            ))}
          </div>
        </section>

        {/* Переходы к витрине услуг ТЗ 3.1.1 */}
        <HomeServices enabled={getCapability("services").enabled} />

        {/* Свободные помещения */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-end">
              <Reveal>
                <p className="eyebrow-rule">Каталог</p>
                <h2 className="mt-4 font-display text-3xl tracking-tight sm:text-5xl">
                  Свободные помещения
                </h2>
              </Reveal>
              <Reveal delay={120}>
                <Button variant="outline" asChild className="group/all">
                  <Link href="/properties">
                    Все помещения
                    <ArrowUpRight className="h-4 w-4 transition-transform duration-300 group-hover/all:translate-x-0.5 group-hover/all:-translate-y-0.5" />
                  </Link>
                </Button>
              </Reveal>
            </div>
            <div className="mt-12 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {featuredProperties.map((property, index) => (
                <Reveal key={property.id} delay={index * 110}>
                  <PropertyCard property={property} />
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Как мы работаем */}
        <section id="how" className="border-y border-border/70 bg-background-secondary py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <Reveal className="max-w-2xl">
              <p className="eyebrow-rule">Три шага</p>
              <h2 className="mt-4 font-display text-3xl tracking-tight sm:text-5xl">
                От заявки до ключей
              </h2>
            </Reveal>
            <div className="mt-14 grid gap-10 md:grid-cols-3">
              {steps.map((step, index) => (
                <Reveal key={step.number} delay={index * 120} className="relative">
                  <p className="font-display text-7xl text-brass/80" aria-hidden="true">{step.number}</p>
                  <h3 className="mt-4 text-xl font-semibold">{step.title}</h3>
                  <p className="mt-3 leading-relaxed text-muted-foreground">{step.description}</p>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Услуги */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <Reveal className="max-w-2xl">
              <p className="eyebrow-rule">Сервис</p>
              <h2 className="mt-4 font-display text-3xl tracking-tight text-balance sm:text-5xl">
                Что мы берём на себя
              </h2>
            </Reveal>
            <div className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {services.map((service, index) => (
                <Reveal key={service.title} delay={index * 90}>
                  <div className="group h-full rounded-3xl bg-card p-7 ring-1 ring-border transition-all duration-300 hover:-translate-y-1.5 hover:shadow-[var(--shadow-lg)]">
                    <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground transition-colors duration-300 group-hover:bg-primary group-hover:text-primary-foreground">
                      <service.icon className="h-5 w-5" />
                    </span>
                    <h3 className="mt-5 text-lg font-semibold">{service.title}</h3>
                    <p className="mt-2.5 text-sm leading-relaxed text-muted-foreground">
                      {service.description}
                    </p>
                  </div>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        {/* Редакционная вставка */}
        <section className="relative overflow-hidden bg-primary py-20 text-primary-foreground sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-center gap-12 lg:grid-cols-[1.2fr_1fr]">
              <Reveal>
                <p className="eyebrow-rule text-primary-foreground/85">Наш подход</p>
                <p className="mt-6 font-display text-3xl leading-snug text-balance sm:text-4xl xl:text-5xl">
                  Мы управляем помещениями так, как будто наша команда работает в них сама.
                </p>
                <div className="mt-10">
                  <Button
                    size="lg"
                    asChild
                    className="bg-primary-foreground text-primary hover:bg-primary-foreground/90"
                  >
                    <Link href="/about">
                      О компании
                      <ArrowUpRight className="h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </Reveal>
              <Reveal delay={150} className="relative hidden lg:block">
                <div className="relative aspect-[4/3] overflow-hidden rounded-[2rem] shadow-[var(--shadow-xl)]">
                  <Image
                    src="/properties/property-1/4.webp"
                    alt="Офисное пространство под управлением УК ЭТРО"
                    fill
                    sizes="(max-width: 1024px) 0px, 40vw"
                    className="object-cover"
                  />
                </div>
              </Reveal>
            </div>
          </div>
        </section>

        {/* Форма обратной связи (ТЗ 3.1) */}
        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <Reveal className="grid gap-12 rounded-[2.5rem] bg-secondary px-6 py-14 ring-1 ring-border/60 sm:px-12 sm:py-16 lg:grid-cols-[1fr_1.2fr] lg:items-center [&>*]:min-w-0">
              <div>
                <p className="eyebrow-rule">Свяжитесь с нами</p>
                <h2 className="mt-4 font-display text-3xl tracking-tight text-balance sm:text-4xl">
                  Подберём помещение под вашу задачу
                </h2>
                <p className="mt-5 max-w-md text-lg leading-relaxed text-muted-foreground">
                  Оставьте контакты — менеджер перезвонит, уточнит требования и предложит
                  варианты с просмотром.
                </p>
              </div>
              <div className="rounded-3xl bg-card p-7 shadow-[var(--shadow-md)] ring-1 ring-border sm:p-9">
                <LeadForm source="home" idPrefix="home-lead" />
              </div>
            </Reveal>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
