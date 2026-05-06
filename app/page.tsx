import Link from "next/link"
import {
  ArrowRight,
  Building2,
  FileText,
  Users,
  BarChart3,
  Shield,
  Clock,
  CheckCircle2,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { PropertyCard } from "@/components/marketing/property-card"
import { TrustSection } from "@/components/TrustSection"
import { DemoSection } from "@/components/DemoSection"
import { mockProperties } from "@/lib/mock-data"

const features = [
  {
    icon: Building2,
    title: "Управление объектами",
    description:
      "Централизованное управление всеми объектами коммерческой недвижимости в едином интерфейсе.",
  },
  {
    icon: FileText,
    title: "Электронный документооборот",
    description:
      "Цифровые договоры, акты и счета с юридически значимой электронной подписью через СБИС.",
  },
  {
    icon: Users,
    title: "CRM для заявок",
    description:
      "Быстрая обработка заявок от арендаторов с контролем сроков исполнения (SLA).",
  },
  {
    icon: BarChart3,
    title: "Аналитика и отчеты",
    description:
      "Наглядные отчеты по заполняемости, доходности и состоянию объектов.",
  },
]

const benefits = [
  { icon: Shield, text: "Безопасное хранение данных" },
  { icon: Clock, text: "Экономия времени на рутине" },
  { icon: CheckCircle2, text: "Прозрачность для всех сторон" },
]

export default function HomePage() {
  const featuredProperties = mockProperties.filter((property) => property.status === "free").slice(0, 3)

  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex-1">
        <section className="relative overflow-hidden border-b bg-gradient-to-b from-muted/50 to-background">
          <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 sm:py-28 lg:px-8 lg:py-32">
            <div className="mx-auto max-w-3xl text-center">
              <h1 className="text-4xl font-bold tracking-tight text-balance sm:text-5xl lg:text-6xl">
                Современная платформа управления{" "}
                <span className="text-primary">коммерческой недвижимостью</span>
              </h1>
              <p className="mt-6 text-lg leading-relaxed text-balance text-muted-foreground">
                Единое пространство для арендаторов, арендодателей и управляющей компании.
                Автоматизация документооборота, обработки заявок и отчетности.
              </p>

              <div className="mt-8 grid gap-4 sm:grid-cols-3">
                <div className="rounded-2xl border bg-background/80 p-4 shadow-sm backdrop-blur">
                  <div className="text-2xl font-bold text-primary">500+</div>
                  <div className="mt-1 text-sm text-muted-foreground">объектов</div>
                </div>
                <div className="rounded-2xl border bg-background/80 p-4 shadow-sm backdrop-blur">
                  <div className="text-2xl font-bold text-primary">120</div>
                  <div className="mt-1 text-sm text-muted-foreground">арендаторов</div>
                </div>
                <div className="rounded-2xl border bg-background/80 p-4 shadow-sm backdrop-blur">
                  <div className="text-2xl font-bold text-primary">СБИС</div>
                  <div className="mt-1 text-sm text-muted-foreground">интеграция</div>
                </div>
              </div>

              <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
                <Button size="lg" asChild>
                  <Link href="/properties">
                    Смотреть помещения
                    <ArrowRight className="ml-2 h-4 w-4" />
                  </Link>
                </Button>
                <Button size="lg" variant="outline" asChild>
                  <Link href="/login">Войти в кабинет</Link>
                </Button>
              </div>
            </div>
          </div>

          <div className="mx-auto mt-12 max-w-5xl overflow-hidden rounded-t-3xl rounded-b-xl border bg-card shadow-2xl">
            <div className="flex items-center gap-2 border-b bg-muted/60 px-4 py-3">
              <span className="h-3 w-3 rounded-full bg-red-400" />
              <span className="h-3 w-3 rounded-full bg-yellow-400" />
              <span className="h-3 w-3 rounded-full bg-green-400" />
              <div className="ml-4 h-2 flex-1 rounded-full bg-background" />
            </div>
            <div className="grid min-h-[320px] gap-0 lg:grid-cols-[260px_1fr]">
              <div className="border-b bg-muted/30 p-5 lg:border-b-0 lg:border-r">
                <p className="text-xs font-semibold uppercase tracking-[0.2em] text-muted-foreground">
                  ETRO Dashboard
                </p>
                <div className="mt-4 space-y-3">
                  <div className="rounded-xl bg-background p-3 shadow-sm">
                    <div className="text-sm text-muted-foreground">Активные договоры</div>
                    <div className="mt-1 text-2xl font-bold">124</div>
                  </div>
                  <div className="rounded-xl bg-background p-3 shadow-sm">
                    <div className="text-sm text-muted-foreground">Открытые заявки</div>
                    <div className="mt-1 text-2xl font-bold">18</div>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 p-5 sm:grid-cols-2">
                <div className="rounded-2xl border bg-background p-4 shadow-sm">
                  <div className="text-sm text-muted-foreground">Последний объект</div>
                  <div className="mt-2 overflow-hidden rounded-xl">
                    <img
                      src={mockProperties[0].images[0]}
                      alt="Dashboard preview"
                      className="h-40 w-full object-cover"
                    />
                  </div>
                </div>
                <div className="space-y-4">
                  {mockProperties.slice(0, 3).map((property) => (
                    <div key={property.id} className="rounded-2xl border bg-background p-4 shadow-sm">
                      <div className="text-sm font-medium">{property.title}</div>
                      <div className="mt-1 text-xs text-muted-foreground">{property.address}</div>
                      <div className="mt-3 h-2 rounded-full bg-muted">
                        <div
                          className="h-2 rounded-full bg-primary"
                          style={{ width: property.status === "free" ? "82%" : "54%" }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="mx-auto max-w-2xl text-center">
              <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                Все необходимое для эффективного управления
              </h2>
              <p className="mt-4 text-lg text-muted-foreground">
                Комплексное решение для автоматизации деятельности управляющей компании
              </p>
            </div>
            <div className="mt-16 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {features.map((feature) => (
                <Card key={feature.title} className="relative overflow-hidden">
                  <CardContent className="pt-6">
                    <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                      <feature.icon className="h-6 w-6 text-primary" />
                    </div>
                    <h3 className="text-lg font-semibold">{feature.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                      {feature.description}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <TrustSection />

        <section className="border-y bg-muted/30 py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex flex-col items-start justify-between gap-4 sm:flex-row sm:items-end">
              <div>
                <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                  Доступные помещения
                </h2>
                <p className="mt-2 text-lg text-muted-foreground">
                  Лучшие предложения коммерческой недвижимости
                </p>
              </div>
              <Button variant="outline" asChild>
                <Link href="/properties">
                  Все помещения
                  <ArrowRight className="ml-2 h-4 w-4" />
                </Link>
              </Button>
            </div>
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
              {featuredProperties.map((property) => (
                <PropertyCard key={property.id} property={property} />
              ))}
            </div>
          </div>
        </section>

        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
              <div>
                <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                  Преимущества работы с нами
                </h2>
                <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
                  ETRO предоставляет полный спектр услуг по управлению коммерческой недвижимостью,
                  обеспечивая прозрачность и эффективность на каждом этапе взаимодействия.
                </p>
                <ul className="mt-8 space-y-4">
                  {benefits.map((benefit) => (
                    <li key={benefit.text} className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
                        <benefit.icon className="h-5 w-5 text-primary" />
                      </div>
                      <span className="font-medium">{benefit.text}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-10">
                  <Button size="lg" asChild>
                    <Link href="/contacts">
                      Связаться с нами
                      <ArrowRight className="ml-2 h-4 w-4" />
                    </Link>
                  </Button>
                </div>
              </div>
              <div className="relative">
                <div className="aspect-square rounded-2xl bg-gradient-to-br from-primary/5 via-primary/10 to-primary/5 p-8 lg:p-12">
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <div className="text-6xl font-bold text-primary">15+</div>
                    <div className="mt-2 text-lg font-medium">лет на рынке</div>
                    <div className="mt-8 grid grid-cols-2 gap-8">
                      <div>
                        <div className="text-3xl font-bold">50k+</div>
                        <div className="text-sm text-muted-foreground">м² под управлением</div>
                      </div>
                      <div>
                        <div className="text-3xl font-bold">200+</div>
                        <div className="text-sm text-muted-foreground">довольных арендаторов</div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        <DemoSection />
      </main>

      <Footer />
    </div>
  )
}
