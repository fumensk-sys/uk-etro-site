import type { Metadata } from "next"
import Link from "next/link"
import {
  ArrowUpRight,
  Building2,
  Clock,
  FileText,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  ShieldCheck,
  Wrench,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { BuildingPortrait } from "@/components/marketing/building-portrait"
import { Breadcrumb } from "@/components/Breadcrumb"
import { MASTERPLAN_CAMPUS_BUILDINGS } from "@/lib/campus-masterplan-geometry"
import { getCatalogStats } from "@/lib/catalog"
import { formatArea } from "@/lib/format-ru"
import {
  documentsText,
  feedbackText,
  getCabinetFeatures,
  speedText,
  transparencyText,
  type CabinetFeatures,
} from "@/lib/public-cabinet-copy"
import { siteConfig } from "@/lib/site-config"
import { pluralRu } from "@/lib/plural"

export const revalidate = 120

export const metadata: Metadata = {
  title: "О компании",
  description:
    'ООО "УК Этро" — управляющая компания коммерческой недвижимости в Новосибирске. Аренда помещений и обслуживание объектов.',
}

// Тексты о кабинете зависят от включённых модулей (lib/public-cabinet-copy.ts).
const servicesFor = (cabinet: CabinetFeatures) => [
  {
    icon: Building2,
    title: "Управление объектами",
    description:
      "Эксплуатация, уборка и инженерные системы. Помещения, статусы и ставки — под контролем в единой системе.",
  },
  {
    icon: FileText,
    title: "Договоры и документы",
    description: documentsText(cabinet),
  },
  {
    icon: MessageSquare,
    title: "Обратная связь",
    description: feedbackText(cabinet, "about"),
  },
]

const principlesFor = (cabinet: CabinetFeatures) => [
  {
    icon: ShieldCheck,
    title: "Прозрачность",
    description: transparencyText(cabinet),
  },
  {
    icon: Clock,
    title: "Скорость реакции",
    description: speedText(cabinet),
  },
  {
    icon: Wrench,
    title: "Забота об объекте",
    description:
      "Регулярные осмотры и плановое обслуживание продлевают ресурс зданий и снижают внеплановые простои.",
  },
]

export default async function AboutPage() {
  const cabinet = getCabinetFeatures()
  const services = servicesFor(cabinet)
  const principles = principlesFor(cabinet)
  const stats = await getCatalogStats()
  const campusCount = MASTERPLAN_CAMPUS_BUILDINGS.length

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />

      <main className="flex-1">
        <section className="border-b border-border/70 bg-surface-1/70">
          <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 sm:py-14 lg:px-8">
            <Breadcrumb
              className="mb-5"
              items={[{ label: "Главная", href: "/" }, { label: "О компании" }]}
            />
            <div className="grid items-center gap-10 lg:grid-cols-[1.15fr_1fr] lg:gap-12">
              <div>
                <h1 className="font-display text-3xl leading-[1.1] tracking-tight text-balance text-foreground sm:text-5xl">
                  Управляем недвижимостью — и отношениями вокруг неё
                </h1>
                <p className="mt-5 max-w-[60ch] text-base leading-relaxed text-muted-foreground sm:text-lg">
                  УК «ЭТРО» — управляющая компания коммерческой недвижимости в Новосибирске с {siteConfig.marketSince} года.
                  Мы объединяем помещения, договоры, показания счётчиков и службу эксплуатации в единой системе.
                </p>

                <dl className="mt-8 grid grid-cols-1 gap-5 border-t border-border/70 pt-6 sm:grid-cols-3 sm:gap-6">
                  <div>
                    <dd className="font-sans text-3xl font-semibold tracking-tight text-primary tabular-nums sm:text-4xl">
                      {campusCount}
                    </dd>
                    <dt className="mt-1 text-sm text-muted-foreground">
                      {pluralRu(campusCount, ["корпус", "корпуса", "корпусов"])} в 3D-каталоге квартала
                    </dt>
                  </div>
                  <div>
                    <dd className="font-sans text-3xl font-semibold tracking-tight text-primary tabular-nums sm:text-4xl">
                      {stats.freeCount}
                    </dd>
                    <dt className="mt-1 text-sm text-muted-foreground">
                      {pluralRu(stats.freeCount, ["помещение доступно", "помещения доступны", "помещений доступно"])} к аренде
                    </dt>
                  </div>
                  <div>
                    <dd className="font-sans text-3xl font-semibold tracking-tight text-primary tabular-nums sm:text-4xl">
                      {formatArea(stats.freeArea)}
                    </dd>
                    <dt className="mt-1 text-sm text-muted-foreground">доступно к аренде на витрине</dt>
                  </div>
                </dl>
              </div>

              <BuildingPortrait
                siteKey="planetnaya-30"
                title="Деловой квартал на ул. Планетной, 30"
                subtitle="Деловой квартал · ул. Планетная, 30"
                showCaption={false}
                priority
                aspectClassName="aspect-[4/3]"
                className="rounded-2xl border border-border shadow-md"
              />
            </div>
          </div>
        </section>

        <section className="py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">
                Три направления работы
              </h2>
              <p className="mt-2.5 text-base text-muted-foreground">
                От прямого договора аренды до ежедневной эксплуатации и контроля инженерных систем.
              </p>
            </div>
            <div className="mt-8 grid gap-6 lg:grid-cols-3">
              {services.map((service) => (
                <article
                  key={service.title}
                  className="surface-1 rounded-2xl border border-border p-6 transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary/35 hover:shadow-md sm:p-7"
                >
                  <span className="inline-flex size-11 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                    <service.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-5 text-lg font-semibold text-foreground">{service.title}</h3>
                  <p className="mt-2.5 text-base leading-relaxed text-muted-foreground">
                    {service.description}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="border-y border-border/70 bg-background-secondary py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <h2 className="font-display text-3xl tracking-tight text-foreground sm:text-4xl">
                На чём строится сервис
              </h2>
            </div>
            <div className="mt-10 grid gap-8 md:grid-cols-3">
              {principles.map((principle) => (
                <div key={principle.title} className="border-t-2 border-brass/50 pt-5">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-surface-3 text-primary shadow-2xs">
                    <principle.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <h3 className="mt-4 text-lg font-semibold text-foreground">{principle.title}</h3>
                  <p className="mt-2 text-base leading-relaxed text-muted-foreground">
                    {principle.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Светлый редакционный блок контактов перед тёмно-зелёным футером (без дублирования зелёных баннеров) */}
        <section className="py-14 sm:py-20">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="surface-3 grid items-center gap-8 rounded-2xl border border-border p-6 sm:p-10 lg:grid-cols-[1.25fr_1fr]">
              <div>
                <h2 className="font-display text-3xl leading-snug tracking-tight text-balance text-foreground sm:text-4xl">
                  Подберём помещение или возьмём объект в управление
                </h2>
                <p className="mt-3 max-w-xl text-base leading-relaxed text-muted-foreground">
                  Прямая аренда без комиссии, просмотр в рабочее время и собственная служба эксплуатации.
                </p>
                <div className="mt-6 flex flex-wrap gap-3">
                  <Button size="lg" asChild className="min-h-12 rounded-full px-6 text-base">
                    <Link href="/properties">
                      Подобрать помещение
                      <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                  </Button>
                  <Button
                    size="lg"
                    variant="outline"
                    asChild
                    className="min-h-12 rounded-full px-6 text-base"
                  >
                    <Link href="/contacts">Связаться с нами</Link>
                  </Button>
                </div>
              </div>

              <div className="space-y-2.5 border-t border-border/70 pt-6 text-sm lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
                <a
                  href={siteConfig.phoneHref}
                  className="flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium text-foreground tabular-nums transition-colors hover:bg-accent/60 hover:text-primary"
                >
                  <Phone className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                  <span>{siteConfig.phone} · {siteConfig.workHours}</span>
                </a>
                <a
                  href={siteConfig.emailHref}
                  className="flex min-h-11 items-center gap-3 rounded-xl px-3 font-medium text-foreground transition-colors hover:bg-accent/60 hover:text-primary"
                >
                  <Mail className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                  <span>{siteConfig.email}</span>
                </a>
                <div className="flex min-h-11 items-center gap-3 px-3 text-muted-foreground">
                  <MapPin className="h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                  <span>{siteConfig.officeAddressFull}</span>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </div>
  )
}
