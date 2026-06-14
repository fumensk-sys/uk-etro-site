import Link from "next/link"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col">
      <Header />

      <main className="flex flex-1 items-center justify-center px-4 py-24">
        <div className="text-center">
          <p className="font-display text-8xl text-brass/50 sm:text-9xl">404</p>
          <h1 className="mt-6 font-display text-3xl tracking-tight sm:text-4xl">
            Такой страницы нет
          </h1>
          <p className="mx-auto mt-4 max-w-md text-muted-foreground">
            Возможно, помещение уже сдано, а страница снята с публикации — или в адресе опечатка.
          </p>
          <div className="mt-9 flex flex-wrap justify-center gap-4">
            <Button size="lg" asChild>
              <Link href="/properties">
                Смотреть помещения
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/">На главную</Link>
            </Button>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  )
}
