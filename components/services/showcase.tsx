import Link from "next/link"
import {
  ArrowDown,
  ArrowUpRight,
  Briefcase,
  Building2,
  Check,
  CircleCheck,
  ClipboardList,
  Hash,
  MapPinned,
  Phone,
  PhoneCall,
  ShieldCheck,
  Sparkles,
  Wifi,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb, type BreadcrumbItemValue } from "@/components/Breadcrumb"
import { Button } from "@/components/ui/button"
import { InteractiveCard } from "@/components/ui/motion"
import { FormHost } from "@/components/services/form-host"
import { OrderLink } from "@/components/services/order-link"
import { RequestLifecycleScene } from "@/components/services/request-lifecycle"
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
  { text: "Выберите направление или услугу и оставьте телефон.", Icon: ClipboardList },
  { text: "Сразу получите номер обращения на экране.", Icon: Hash },
  { text: "Ответственный специалист свяжется и согласует условия.", Icon: PhoneCall },
]

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  CLEANING: Sparkles,
  SECURITY: ShieldCheck,
  INTERNET: Wifi,
  ENGINEERING: Wrench,
  OTHER: Briefcase,
}

/** Реальный перечень типовых работ и формат обслуживания по направлениям (без выдуманных цен). */
const CATEGORY_DETAILS: Record<
  string,
  {
    works: readonly string[]
    formatTerritory: string
    formatExternal: string
  }
> = {
  CLEANING: {
    works: [
      "Регулярная поддерживающая уборка офисов, торговых залов и санузлов",
      "Генеральная уборка после ремонта или перед заездом арендатора",
      "Мойка окон, витрин, входных групп и мест общего пользования",
    ],
    formatTerritory: "На территории квартала · по графику или разово",
    formatExternal: "Выезд бригады на объект заказчика в Новосибирске",
  },
  SECURITY: {
    works: [
      "Организация пропускного режима и контроль доступа сотрудников и гостей",
      "Посты охраны и круглосуточный мониторинг периметра и помещений",
      "Обслуживание систем видеонаблюдения и контроля доступа",
    ],
    formatTerritory: "Круглосуточная служба охраны квартала",
    formatExternal: "Обследование объекта и расчёт режима охраны",
  },
  INTERNET: {
    works: [
      "Выделенный оптический канал для офисных и торговых помещений",
      "Разводка локальной сети, настройка корпоративного Wi-Fi и телефонии",
      "Техническая поддержка линии и оперативная диагностика оборудования",
    ],
    formatTerritory: "Подключение по готовой инфраструктуре корпусов",
    formatExternal: "Проектирование и монтаж узлов связи на объекте",
  },
  ENGINEERING: {
    works: [
      "Электромонтажные работы, освещение, щитовое оборудование и замеры",
      "Сантехника, отопление, водоснабжение и профилактика узлов учёта",
      "Вентиляция, кондиционирование, мелкий и текущий ремонт помещений",
    ],
    formatTerritory: "Собственная инженерная служба на площадке",
    formatExternal: "Плановое обслуживание и выездные работы по заявке",
  },
  OTHER: {
    works: [
      "Индивидуальные хозяйственные и эксплуатационные задачи по запросу",
      "Осмотр объекта и подготовка понятной сметы до начала работ",
    ],
    formatTerritory: "На территории делового квартала",
    formatExternal: "Выезд специалиста на объект заказчика",
  },
}

function servicesCount(count: number) {
  if (count === 0) return "по запросу"
  const mod10 = count % 10
  const mod100 = count % 100
  if (mod10 === 1 && mod100 !== 11) return `${count} услуга`
  if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return `${count} услуги`
  return `${count} услуг`
}

/** Витрина ТЗ 3.1.1: плотная 4-модульная редакционная сетка, сцена «Жизнь заявки» и форма ТЗ 3.1.2. */
export function ServicesShowcase({
  scope,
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
        {/* Компактная архитектурная шапка без aurora и декоративных eyebrow */}
        <section className="border-b border-border/70 bg-surface-1/70">
          <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
            <Breadcrumb
              className="mb-4 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center"
              items={breadcrumb}
            />
            <h1 className="max-w-3xl font-display text-3xl leading-tight tracking-tight text-balance text-foreground sm:text-4xl lg:text-5xl">
              {title}
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              {lead}
            </p>

            <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4">
              {entryKeys.map((key) => {
                const entry = ENTRIES[key]
                const current = key === scope
                const body = (
                  <>
                    <span
                      className={cn(
                        "flex size-11 shrink-0 items-center justify-center rounded-xl",
                        current
                          ? "bg-primary-foreground/15 text-primary-foreground"
                          : "bg-accent text-accent-foreground",
                      )}
                    >
                      <entry.Icon className="size-5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-base font-semibold leading-snug sm:text-lg">
                        {entry.title}
                      </span>
                      <span
                        className={cn(
                          "mt-1 block text-sm leading-relaxed",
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
                  "flex min-h-11 items-start gap-3.5 rounded-2xl border p-4 outline-none transition-[border-color,background-color,box-shadow] duration-150 focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:p-5",
                  current
                    ? "border-primary bg-primary text-primary-foreground shadow-sm"
                    : "border-border bg-surface-3 text-foreground hover:border-primary/45",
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
            </div>

            <p className="mt-4 flex items-start gap-2 text-sm font-medium text-foreground sm:items-center">
              <CircleCheck className="mt-0.5 size-4 shrink-0 text-success sm:mt-0" aria-hidden="true" />
              Договор аренды не нужен — обращение принимаем без входа и регистрации.
            </p>
          </div>
        </section>

        {/* Плотная 4-модульная редакционная сетка направлений без лишней полосы пилюль и пустых 380px коробок */}
        <section id="services" className="scroll-mt-24 border-b border-border/70 bg-background py-10 sm:py-14">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              {sections.map((section) => {
                const CategoryIcon = CATEGORY_ICONS[section.category] ?? Briefcase
                const details = CATEGORY_DETAILS[section.category] ?? CATEGORY_DETAILS.OTHER
                const formatNote =
                  scope === "EXTERNAL" ? details.formatExternal : details.formatTerritory

                return (
                  <article
                    key={section.category}
                    id={section.category.toLowerCase()}
                    className={cn(
                      "surface-1 scroll-mt-24 flex min-w-0 flex-col rounded-2xl border border-border p-6",
                      section.category === "OTHER" && "md:col-span-2",
                    )}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                          <h2 className="font-display text-2xl leading-tight tracking-tight text-foreground sm:text-[1.75rem]">
                            {section.label}
                          </h2>
                          <span className="text-sm text-muted-foreground tabular-nums">
                            {servicesCount(section.offers.length)}
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
                          {section.description}
                        </p>
                      </div>
                      <span
                        className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-foreground"
                        aria-hidden="true"
                      >
                        <CategoryIcon className="size-5" />
                      </span>
                    </div>

                    <p className="mt-4 border-t border-border/70 pt-4 text-sm font-medium text-brass">
                      {formatNote}
                    </p>

                    <ul className="mt-3 space-y-2 text-sm leading-relaxed text-foreground/90">
                      {details.works.map((work) => (
                        <li key={work} className="flex items-start gap-2">
                          <Check
                            className="mt-0.5 h-4 w-4 shrink-0 text-primary"
                            aria-hidden="true"
                          />
                          <span>{work}</span>
                        </li>
                      ))}
                    </ul>

                    {section.offers.length > 0 ? (
                      <ul className="mt-5 min-w-0 divide-y divide-border/80 overflow-hidden rounded-xl border border-border/80 bg-surface-3">
                        {section.offers.map((offer) => (
                          <ServiceRow key={offer.id} offer={offer} tone="default" />
                        ))}
                      </ul>
                    ) : null}

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-5">
                      <p className="text-sm text-muted-foreground">
                        {section.offers.length > 0
                          ? "Нестандартные задачи рассчитываем по запросу"
                          : "Условия и расчёт — по объёму работ"}
                      </p>
                      <OrderLink
                        value={`category:${section.category}`}
                        variant="outline"
                        className="min-h-11 rounded-full"
                      >
                        Описать задачу
                      </OrderLink>
                    </div>
                  </article>
                )
              })}
            </div>
          </div>
        </section>

        {/* Интерактивная сцена «Жизнь заявки» */}
        <RequestLifecycleScene />

        {/* Форма обращения на спокойном вторичном фоне (без второго зелёного блока подряд над футером) */}
        <section id="inquiry" className="scroll-mt-20 bg-background-secondary py-12 sm:py-16">
          <div className="mx-auto grid max-w-7xl items-start gap-8 px-4 sm:px-6 lg:grid-cols-[1fr_1.35fr] lg:gap-12 lg:px-8 [&>*]:min-w-0">
            <div>
              <h2 className="font-display text-3xl leading-tight tracking-tight text-foreground sm:text-4xl">
                Заказать услугу
              </h2>
              <p className="mt-3 text-base leading-relaxed text-muted-foreground">
                Договор аренды для обращения не нужен. Ответственный специалист свяжется с вами и согласует условия и сроки.
              </p>
              <ol className="mt-6 space-y-3.5">
                {NEXT_STEPS.map((step) => (
                  <li key={step.text} className="flex items-start gap-3 text-sm leading-relaxed text-foreground">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-brass/35 bg-surface-3 text-primary">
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
                className="mt-7 min-h-11 rounded-full tabular-nums"
              >
                <a href={siteConfig.phoneHref}>
                  <Phone className="size-4 text-brass" aria-hidden="true" />
                  {siteConfig.phone}
                </a>
              </Button>
            </div>
            <div className="surface-3 rounded-2xl border border-border p-6 sm:p-8">
              {inquiriesEnabled ? (
                <FormHost scope={scope} choices={choices} idPrefix={`inquiry-${scope.toLowerCase()}`} />
              ) : (
                <p className="text-base text-muted-foreground">
                  Приём обращений через сайт временно приостановлен. Позвоните нам: {siteConfig.phone}.
                </p>
              )}
            </div>
          </div>
        </section>
      </main>

      <Footer />
      {inquiriesEnabled ? <StickyCta /> : null}
    </div>
  )
}
