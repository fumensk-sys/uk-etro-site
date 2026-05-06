import { Building2, FileText, MessageSquare, Shield, Clock, CheckCircle2 } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"

const services = [
  {
    icon: Building2,
    title: "Управление объектами",
    description:
      "Контроль помещений, статусов, арендных ставок и всех связанных операций в единой системе.",
  },
  {
    icon: FileText,
    title: "Договоры и документы",
    description:
      "Подготовка, хранение и обмен юридически значимыми документами без ручной рутины.",
  },
  {
    icon: MessageSquare,
    title: "Работа с заявками",
    description:
      "Прозрачная обработка обращений арендаторов с контролем сроков и приоритетов.",
  },
]

const highlights = [
  { icon: Shield, text: "Безопасное хранение данных" },
  { icon: Clock, text: "Быстрое обслуживание объектов" },
  { icon: CheckCircle2, text: "Прозрачная коммуникация" },
]

export default function AboutPage() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex-1">
        <section className="relative overflow-hidden border-b bg-gradient-to-b from-muted/50 to-background">
          <div className="mx-auto max-w-7xl px-4 py-16 sm:px-6 sm:py-20 lg:px-8 lg:py-24">
            <div className="max-w-3xl">
              <Breadcrumb
                className="mb-6"
                items={[
                  { label: "Главная", href: "/" },
                  { label: "О компании" },
                ]}
              />

              <p className="text-sm font-medium uppercase tracking-[0.2em] text-muted-foreground">
                ETRO
              </p>
              <h1 className="mt-3 text-4xl font-bold tracking-tight text-balance sm:text-5xl lg:text-6xl">
                Управление коммерческой недвижимостью
              </h1>
              <p className="mt-6 max-w-2xl text-lg leading-relaxed text-muted-foreground">
                ETRO - это современная платформа для управления объектами, арендаторами,
                договорами и заявками. Мы объединяем операционные процессы в одном
                интерфейсе, чтобы сократить ручную работу и повысить прозрачность.
              </p>
            </div>
          </div>
          <div className="absolute inset-x-0 top-0 -z-10 h-full w-full bg-[linear-gradient(to_right,#f0f0f0_1px,transparent_1px),linear-gradient(to_bottom,#f0f0f0_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_110%)] dark:bg-[linear-gradient(to_right,#1a1a1a_1px,transparent_1px),linear-gradient(to_bottom,#1a1a1a_1px,transparent_1px)]" />
        </section>

        <section className="py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-8 lg:grid-cols-3">
              {services.map((service) => (
                <Card key={service.title} className="overflow-hidden">
                  <CardContent className="pt-6">
                    <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-lg bg-primary/10">
                      <service.icon className="h-6 w-6 text-primary" />
                    </div>
                    <h2 className="text-xl font-semibold">{service.title}</h2>
                    <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                      {service.description}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>
          </div>
        </section>

        <section className="border-y bg-muted/30 py-20 sm:py-28">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="grid gap-12 lg:grid-cols-2 lg:items-center">
              <div>
                <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
                  Что делает ETRO
                </h2>
                <p className="mt-4 text-lg leading-relaxed text-muted-foreground">
                  Платформа помогает управляющей компании держать под контролем объекты,
                  договоры, документы и обращения. Это единая рабочая среда для всех ролей:
                  администратора, арендатора, арендодателя и сотрудника.
                </p>
                <ul className="mt-8 space-y-4">
                  {highlights.map((item) => (
                    <li key={item.text} className="flex items-center gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary/10">
                        <item.icon className="h-5 w-5 text-primary" />
                      </div>
                      <span className="font-medium">{item.text}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-2xl border bg-card p-8 shadow-sm">
                <h3 className="text-2xl font-semibold">Контакты</h3>
                <div className="mt-6 grid gap-4">
                  <div className="rounded-xl bg-muted/50 p-4">
                    <p className="text-sm text-muted-foreground">Телефон</p>
                    <p className="mt-1 font-medium">+7 (495) 123-45-67</p>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-4">
                    <p className="text-sm text-muted-foreground">Email</p>
                    <p className="mt-1 font-medium">info@etro.local</p>
                  </div>
                  <div className="rounded-xl bg-muted/50 p-4">
                    <p className="text-sm text-muted-foreground">Адрес</p>
                    <p className="mt-1 font-medium">г. Новосибирск, ул. Примерная, д. 1</p>
                  </div>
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
