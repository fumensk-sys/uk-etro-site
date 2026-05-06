import Link from "next/link"
import { ArrowRight, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"

export function DemoSection() {
  return (
    <section
      className="py-16 sm:py-20"
      style={{ backgroundColor: "var(--color-background-secondary)" }}
    >
      <div className="mx-auto flex max-w-7xl flex-col items-center gap-6 px-4 text-center sm:px-6 lg:px-8">
        <div className="inline-flex items-center gap-2 rounded-full border bg-background px-4 py-2 text-sm text-muted-foreground shadow-sm">
          <Sparkles className="h-4 w-4 text-primary" />
          Хотите увидеть ETRO в деле?
        </div>
        <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
          Запишитесь на демо и посмотрите кабинет в работе
        </h2>
        <p className="max-w-2xl text-lg leading-relaxed text-muted-foreground">
          Покажем объекты, договоры, заявки и ЭДО на реальном сценарии использования для вашей компании.
        </p>
        <Button size="lg" asChild>
          <Link href="/contacts?topic=demo">
            Записаться на демо
            <ArrowRight className="ml-2 h-4 w-4" />
          </Link>
        </Button>
      </div>
    </section>
  )
}
