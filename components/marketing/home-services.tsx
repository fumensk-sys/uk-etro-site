import Link from "next/link"
import { ArrowUpRight } from "lucide-react"

const links = [
  {
    href: "/services",
    title: "Услуги УК",
    description: "Уборка, охрана, Интернет и инженерное обслуживание на наших объектах.",
  },
  {
    href: "/services/external",
    title: "Услуги за пределами территории",
    description: "Те же работы на вашем объекте — без договора аренды.",
  },
]

/**
 * Переходы с главной к витрине ТЗ 3.1.1. Блок показывается только вместе с
 * витриной (флаг services), иначе главная не обещает выключенный модуль.
 */
export function HomeServices({ enabled }: { enabled: boolean }) {
  if (!enabled) return null

  return (
    <section aria-labelledby="home-services-title" className="py-16 sm:py-20">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <p className="eyebrow-rule">Сервис</p>
        <h2 id="home-services-title" className="mt-4 font-display text-3xl tracking-tight sm:text-4xl">
          Закажите услугу
        </h2>
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="group flex items-start justify-between gap-6 rounded-3xl bg-card p-7 ring-1 ring-border transition-all duration-300 hover:-translate-y-1 hover:shadow-lg hover:shadow-primary/5 sm:p-8"
            >
              <span>
                <span className="block text-xl font-semibold group-hover:text-primary">{link.title}</span>
                <span className="mt-2 block leading-relaxed text-muted-foreground">{link.description}</span>
              </span>
              <ArrowUpRight className="mt-1 h-5 w-5 shrink-0 text-primary transition-transform duration-300 group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
            </Link>
          ))}
        </div>
      </div>
    </section>
  )
}
