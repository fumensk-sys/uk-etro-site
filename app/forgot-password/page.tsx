"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/marketing/header"
import { siteConfig } from "@/lib/site-config"

type View = "form" | "accepted" | "unavailable" | "limited"

export default function ForgotPasswordPage() {
  const [isLoading, setIsLoading] = useState(false)
  const [view, setView] = useState<View>("form")
  const [error, setError] = useState("")
  const [email, setEmail] = useState("")

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setIsLoading(true)
    setError("")

    try {
      const response = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }

      if (response.status === 503 || data.error === "SMTP_NOT_CONFIGURED") {
        setView("unavailable")
        return
      }
      if (response.status === 429) {
        setView("limited")
        return
      }
      if (!response.ok) {
        setError("Не удалось принять запрос. Попробуйте позже.")
        return
      }
      setView("accepted")
    } catch {
      setError("Не удалось отправить запрос. Проверьте соединение.")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-6 sm:px-6">
      <div className="mb-5">
        <Logo />
      </div>

      <div className="surface-3 w-full max-w-md rounded-2xl border border-border p-6 sm:p-8">
        {view === "accepted" ? (
          <div className="text-center" role="status">
            <h1 className="font-display text-3xl leading-tight text-foreground">Запрос принят</h1>
            <p className="mt-3 text-base leading-relaxed text-muted-foreground">
              Если восстановление доступно для этой учётной записи, инструкция придёт отдельным письмом.
            </p>
            <Button className="mt-7 min-h-12 w-full rounded-full text-base" asChild>
              <Link href="/login">Вернуться к входу</Link>
            </Button>
          </div>
        ) : view === "unavailable" ? (
          <div className="text-center" role="status">
            <h1 className="font-display text-3xl leading-tight text-foreground">
              Сервис временно недоступен
            </h1>
            <p className="mt-3 text-base leading-relaxed text-muted-foreground">
              Автоматическая отправка писем сейчас не настроена. Позвоните в ООО «УК ЭТРО»:{" "}
              <a href={siteConfig.phoneHref} className="font-medium text-primary tabular-nums">
                {siteConfig.phone}
              </a>
            </p>
            <Button className="mt-7 min-h-12 w-full rounded-full text-base" asChild>
              <Link href="/login">Вернуться к входу</Link>
            </Button>
          </div>
        ) : view === "limited" ? (
          <div className="text-center" role="alert">
            <h1 className="font-display text-3xl leading-tight text-foreground">
              Слишком много попыток
            </h1>
            <p className="mt-3 text-base text-muted-foreground">Повторите запрос немного позже.</p>
            <Button className="mt-7 min-h-12 w-full rounded-full text-base" asChild>
              <Link href="/login">Вернуться к входу</Link>
            </Button>
          </div>
        ) : (
          <>
            <h1 className="font-display text-3xl leading-tight text-foreground">
              Восстановление доступа
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Укажите электронную почту учётной записи. Мы примем запрос и отправим ссылку, если
              восстановление доступно.
            </p>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="email">Электронная почта</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="name@company.ru"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className="h-11 text-base"
                />
              </div>

              {error ? (
                <div
                  role="alert"
                  className="rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
                >
                  {error}
                </div>
              ) : null}

              <Button
                type="submit"
                size="lg"
                className="min-h-12 w-full rounded-full text-base"
                disabled={isLoading}
              >
                {isLoading ? "Отправка…" : "Отправить запрос"}
              </Button>
            </form>

            <div className="mt-4 text-center">
              <Link
                href="/login"
                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Вернуться к входу
              </Link>
            </div>
          </>
        )}
      </div>

      <Link
        href="/"
        className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        На главную
      </Link>
    </main>
  )
}
