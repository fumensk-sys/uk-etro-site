import type { Metadata } from "next"
import Link from "next/link"
import Image from "next/image"
import { ArrowUpRight, Building2, FileText, MessageSquare, Phone, Mail, MapPin } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"
import { getCatalogStats } from "@/lib/catalog"
import { documentsText, feedbackText, getCabinetFeatures, speedText, transparencyText, type CabinetFeatures } from "@/lib/public-cabinet-copy"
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
      "Эксплуатация, клининг и инженерные системы. Помещения, статусы и ставки — под контролем в единой системе.",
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
    number: "01",
    title: "Прозрачность",
    description: transparencyText(cabinet),
  },
  {
    number: "02",
    title: "Скорость",
    description: speedText(cabinet),
  },
  {
    number: "03",
    title: "Забота об объекте",
    description:
      "Регулярные осмотры и плановое обслуживание продлевают жизнь зданий и экономят деньги собственника.",
  },
]

export default async function AboutPage() {
  const cabinet = getCabinetFeatures()
  const services = servicesFor(cabinet)
  const principles = principlesFor(cabinet)
  const stats = await getCatalogStats()

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex-1">
        <section className="relative overflow-hidden border-b border-border/70 bg-background-secondary">
          <div className="aurora opacity-70" aria-hidden="true" />
          <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-20 lg:px-8">
            <Breadcrumb
              className="mb-6"
              items={[{ label: "Главная", href: "/" }, { label: "О компании" }]}
            />
            <div className="grid items-center gap-12 lg:grid-cols-[1.1fr_1fr]">
              <div>
                <p className="eyebrow-rule">УК ЭТРО · {siteConfig.city}</p>
                <h1 className="mt-4 font-display text-4xl leading-tight tracking-tight text-balance sm:text-5xl xl:text-6xl">
                  Управляем недвижимостью — и отношениями вокруг неё
                </h1>
                <p className="mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground">
                  УК ЭТРО — управляющая компания коммерческой недвижимости. Мы объединяем
                  объекты, арендаторов, договоры и заявки в одном интерфейсе, чтобы сократить
                  ручную работу и сделать аренду предсказуемой.
                </p>
                <div className="mt-9 flex flex-wrap gap-x-10 gap-y-6">
                  <div>
                    <p className="font-display text-4xl text-primary">{stats.buildings}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {pluralRu(stats.buildings, ["корпус", "корпуса", "корпусов"])} в управлении
                    </p>
                  </div>
                  <div>
                    <p className="font-display text-4xl text-primary">
                      {stats.totalArea.toLocaleString("ru-RU")}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">м² коммерческих площадей</p>
                  </div>
                  <div>
                    <p className="font-display text-4xl text-primary">{stats.premises}</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {pluralRu(stats.premises, ["помещение", "помещения", "помещений"])} в каталоге
                    </p>
                  </div>
                </div>
              </div>
              <div className="relative aspect-[4/5] overflow-hidden rounded-[2rem] sm:rounded-[2.5rem]">
                <Image
                  src="/properties/real/hq-1.webp"
                  alt="Административный корпус на Планетной, 30 — УК ЭТРО"
                  fill
                  priority
                  sizes="(max-width: 1024px) 100vw, 45vw"
                  className="object-cover"
                />
              </div>
            </div>
          </div>
        </section>

        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="eyebrow-rule">Что мы делаем</p>
              <h2 className="mt-3 font-display text-3xl tracking-tight sm:text-5xl">
                Три направления работы
              </h2>
            </div>
            <div className="mt-12 grid gap-6 lg:grid-cols-3">
              {services.map((service) => (
                <div
                  key={service.title}
                  className="rounded-3xl bg-card p-8 ring-1 ring-border transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-primary/5"
                >
                  <span className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">
                    <service.icon className="h-5 w-5" />
                  </span>
                  <h3 className="mt-5 text-xl font-semibold">{service.title}</h3>
                  <p className="mt-3 leading-relaxed text-muted-foreground">{service.description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="border-y border-border/70 bg-background-secondary py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="max-w-2xl">
              <p className="eyebrow-rule">Принципы</p>
              <h2 className="mt-3 font-display text-3xl tracking-tight sm:text-5xl">
                На чём строится сервис
              </h2>
            </div>
            <div className="mt-14 grid gap-10 md:grid-cols-3">
              {principles.map((principle) => (
                <div key={principle.number}>
                  <p className="font-display text-6xl text-brass/40">{principle.number}</p>
                  <h3 className="mt-4 text-xl font-semibold">{principle.title}</h3>
                  <p className="mt-3 leading-relaxed text-muted-foreground">
                    {principle.description}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid items-center gap-12 rounded-[2.5rem] bg-primary p-8 text-primary-foreground sm:p-14 lg:grid-cols-[1.2fr_1fr]">
              <div>
                <p className="eyebrow text-primary-foreground/50">Поговорим?</p>
                <h2 className="mt-4 font-display text-3xl leading-snug tracking-tight text-balance sm:text-4xl">
                  Подберём помещение или возьмём ваш объект в управление
                </h2>
                <div className="mt-9 flex flex-wrap gap-4">
                  <Button
                    size="lg"
                    asChild
                    className="bg-primary-foreground text-primary hover:bg-primary-foreground/90"
                  >
                    <Link href="/contacts">
                      Связаться с нами
                      <ArrowUpRight className="h-4 w-4" />
                    </Link>
                  </Button>
                  <Button
                    size="lg"
                    variant="outline"
                    asChild
                    className="border-primary-foreground/30 bg-transparent text-primary-foreground hover:bg-primary-foreground/10 hover:text-primary-foreground"
                  >
                    <Link href="/properties">Смотреть помещения</Link>
                  </Button>
                </div>
              </div>
              <div className="space-y-4 text-sm">
                <a
                  href={siteConfig.phoneHref}
                  className="flex items-center gap-3 rounded-2xl bg-primary-foreground/10 px-5 py-4 transition-colors hover:bg-primary-foreground/15"
                >
                  <Phone className="h-4 w-4 text-primary-foreground/60" />
                  {siteConfig.phone}
                </a>
                <a
                  href={siteConfig.emailHref ?? undefined}
                  className="flex items-center gap-3 rounded-2xl bg-primary-foreground/10 px-5 py-4 transition-colors hover:bg-primary-foreground/15"
                >
                  <Mail className="h-4 w-4 text-primary-foreground/60" />
                  {siteConfig.email}
                </a>
                <div className="flex items-center gap-3 rounded-2xl bg-primary-foreground/10 px-5 py-4">
                  <MapPin className="h-4 w-4 text-primary-foreground/60" />
                  {siteConfig.address}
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
