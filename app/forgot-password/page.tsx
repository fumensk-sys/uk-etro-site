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
    <div className="flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="mb-8">
        <Logo />
      </div>

      <div className="w-full max-w-md rounded-3xl bg-card p-8 ring-1 ring-border sm:p-10">
        {view === "accepted" ? (
          <div className="text-center">
            <h1 className="font-display text-3xl">Запрос принят</h1>
            <p className="mt-3 text-muted-foreground">
              Если восстановление доступно для этой учётной записи, инструкция придёт отдельно.
              Этот ответ означает только то, что запрос принят.
            </p>
            <Button className="mt-8 w-full" asChild>
              <Link href="/login">Вернуться к входу</Link>
            </Button>
          </div>
        ) : view === "unavailable" ? (
          <div className="text-center">
            <h1 className="font-display text-3xl">Сервис временно недоступен</h1>
            <p className="mt-3 text-muted-foreground">
              Автоматическая отправка писем сейчас не настроена. Позвоните в УК ЭТРО:
              {" "}
              <a href={siteConfig.phoneHref} className="font-medium text-primary">
                {siteConfig.phone}
              </a>
            </p>
            <Button className="mt-8 w-full" asChild>
              <Link href="/login">Вернуться к входу</Link>
            </Button>
          </div>
        ) : view === "limited" ? (
          <div className="text-center">
            <h1 className="font-display text-3xl">Слишком много попыток</h1>
            <p className="mt-3 text-muted-foreground">Повторите запрос позже.</p>
            <Button className="mt-8 w-full" asChild>
              <Link href="/login">Вернуться к входу</Link>
            </Button>
          </div>
        ) : (
          <>
            <h1 className="font-display text-3xl">Восстановление доступа</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Укажите электронную почту учётной записи. Мы примем запрос и отправим ссылку,
              если восстановление доступно.
            </p>

            <form onSubmit={handleSubmit} className="mt-7 space-y-5">
              <div className="space-y-2">
                <Label htmlFor="email">Электронная почта</Label>
                <Input
                  id="email"
                  type="email"
                  placeholder="Электронная почта"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </div>

              {error ? (
                <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  {error}
                </div>
              ) : null}

              <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
                {isLoading ? "Отправка…" : "Отправить запрос"}
              </Button>
            </form>

            <div className="mt-6 text-center">
              <Link
                href="/login"
                className="inline-flex items-center text-sm text-muted-foreground transition-colors hover:text-foreground"
              >
                <ArrowLeft className="mr-2 h-4 w-4" />
                Вернуться к входу
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
