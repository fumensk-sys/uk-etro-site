"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Eye, EyeOff, FileText, Wrench } from "lucide-react"
import { clearUketroLocalStorage } from "@/lib/auth/client-storage"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/marketing/header"
import { BuildingPortrait } from "@/components/marketing/building-portrait"
import { siteConfig } from "@/lib/site-config"

const cabinetHighlights = [
  {
    icon: FileText,
    title: "Арендаторам",
    text: "Договоры аренды, акты и счета, передача показаний приборов учёта и заявки в службу эксплуатации.",
  },
  {
    icon: Wrench,
    title: "Сотрудникам УК «ЭТРО»",
    text: "Обработка заявок и обращений, контроль сроков исполнения, объекты и отчётность по кварталу.",
  },
]

export function LoginClient() {
  const router = useRouter()
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")

  useEffect(() => {
    clearUketroLocalStorage()
  }, [])

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError("")

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        // Адрес возврата из /login?next=… сервер проверяет сам (lib/auth/login-redirect.ts).
        body: JSON.stringify({
          email,
          password,
          next: new URLSearchParams(window.location.search).get("next") ?? undefined,
        }),
      })

      const data = await response.json()

      if (!response.ok) {
        setError(data.error || "Не удалось выполнить вход")
        return
      }

      router.push(data.redirectTo || "/dashboard")
      router.refresh()
    } catch {
      setError("Не удалось выполнить вход")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      {/* Левая колонка: сбалансированная высота под 1093×614 с компактным превью квартала без прокрутки */}
      <aside className="surface-forest relative hidden flex-col justify-between gap-3 overflow-hidden px-8 py-5 text-primary-foreground lg:flex xl:gap-5 xl:px-12 xl:py-9">
        <Logo tone="invert" />

        <div className="my-auto max-w-lg py-1 xl:py-4">
          <h2 className="font-display text-[1.65rem] leading-[1.12] tracking-tight text-balance xl:text-4xl">
            Объекты, заявки и договоры — в одном окне
          </h2>
          <p className="mt-2 text-sm leading-snug text-primary-foreground/80 xl:mt-3 xl:text-base xl:leading-relaxed">
            Учётную запись выдаёт управляющая компания при заключении договора или подключении сотрудника.
          </p>

          <div className="mt-3.5 space-y-2.5 xl:mt-5 xl:space-y-3">
            {cabinetHighlights.map((item) => (
              <div
                key={item.title}
                className="flex gap-3 rounded-2xl border border-primary-foreground/15 bg-primary-foreground/10 p-3 xl:gap-3.5 xl:p-4"
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15 xl:size-10">
                  <item.icon className="h-4 w-4 xl:h-5 xl:w-5" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold leading-snug xl:text-base">{item.title}</p>
                  <p className="mt-0.5 text-[13px] leading-snug text-primary-foreground/80 xl:mt-1 xl:text-sm xl:leading-relaxed">
                    {item.text}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <BuildingPortrait
            siteKey="uk-office"
            title="Деловой квартал на ул. Планетной, 30"
            subtitle={siteConfig.officeAddress}
            showCaption={false}
            aspectClassName="h-28 xl:h-auto xl:aspect-[21/9]"
            className="rounded-2xl border border-primary-foreground/20 shadow-lg"
          />
        </div>
      </aside>

      {/* Правая колонка: форма входа и ссылка «На главную» целиком помещаются на 1093×614 */}
      <main className="flex min-h-dvh flex-col items-center justify-center px-4 py-6 sm:px-6">
        <div className="mb-5 lg:hidden">
          <Logo />
        </div>

        <div className="surface-3 w-full max-w-md rounded-2xl border border-border p-6 sm:p-8">
          <h1 className="font-display text-3xl leading-tight text-foreground">Вход в кабинет</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Введите данные, выданные при подключении к порталу УК «ЭТРО».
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
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 text-base"
              />
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="password">Пароль</Label>
                <Link
                  href="/forgot-password"
                  className="inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
                >
                  Забыли пароль?
                </Link>
              </div>
              <div className="relative">
                <Input
                  id="password"
                  type={showPassword ? "text" : "password"}
                  placeholder="Введите пароль"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="h-11 pr-12 text-base"
                />
                <button
                  type="button"
                  className="absolute right-0.5 top-1/2 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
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
              {isLoading ? "Вход…" : "Войти"}
            </Button>
          </form>
        </div>

        <Link
          href="/"
          className="mt-4 inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          На главную
        </Link>
      </main>
    </div>
  )
}
