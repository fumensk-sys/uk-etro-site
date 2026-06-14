"use client"

import { useState } from "react"
import Link from "next/link"
import Image from "next/image"
import { useRouter } from "next/navigation"
import { Eye, EyeOff, KeyRound, MessageSquare, FileSignature } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/marketing/header"

const benefits = [
  {
    icon: KeyRound,
    title: "Один кабинет для всего",
    text: "Арендатор, арендодатель и управляющая компания работают в общей системе.",
  },
  {
    icon: MessageSquare,
    title: "Заявки с контролем сроков",
    text: "Создавайте обращения и следите за статусом — без звонков и переписок.",
  },
  {
    icon: FileSignature,
    title: "Документы и ЭДО",
    text: "Договоры, акты и счета подписываются электронно через СБИС.",
  },
]

export function LoginClient() {
  const router = useRouter()
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [error, setError] = useState("")

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError("")

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ email, password }),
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
    <div className="grid min-h-screen lg:grid-cols-2">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-primary p-10 text-primary-foreground lg:flex xl:p-14">
        <div
          className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-brass/25 blur-3xl"
          aria-hidden="true"
        />
        <div
          className="pointer-events-none absolute -bottom-20 -left-16 h-72 w-72 rounded-full bg-chart-3/20 blur-3xl"
          aria-hidden="true"
        />
        <Link href="/" className="relative z-10 inline-flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-primary-foreground font-display text-lg leading-none text-primary">
            Э
          </span>
          <span className="font-display text-xl tracking-wide">УК ETRO</span>
        </Link>

        <div className="relative z-10 max-w-xl py-10">
          <p className="eyebrow text-primary-foreground/50">Личный кабинет</p>
          <h1 className="mt-4 font-display text-4xl leading-tight tracking-tight xl:text-5xl">
            Объекты, заявки и договоры — в одном окне
          </h1>
          <div className="mt-10 space-y-4">
            {benefits.map((item) => (
              <div
                key={item.title}
                className="flex gap-4 rounded-2xl bg-primary-foreground/10 p-5"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-foreground/15">
                  <item.icon className="h-5 w-5" />
                </span>
                <div>
                  <p className="font-semibold">{item.title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-primary-foreground/70">
                    {item.text}
                  </p>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="relative z-10 h-44 overflow-hidden rounded-3xl shadow-[var(--shadow-lg)]">
          <Image
            src="/properties/real/hq-2.webp"
            alt="Административный корпус на Планетной, 30 — УК ЭТРО"
            fill
            sizes="(max-width: 1024px) 0px, 50vw"
            className="object-cover"
          />
        </div>
      </div>

      <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
        <div className="mb-8 lg:hidden">
          <Logo />
        </div>

        <div className="w-full max-w-md rounded-3xl bg-card p-8 ring-1 ring-border sm:p-10">
          <h2 className="font-display text-3xl">Вход в кабинет</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            Введите данные, выданные при подключении к платформе
          </p>

          <form onSubmit={handleSubmit} className="mt-8 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="ivan@company.ru"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Пароль</Label>
                <Link
                  href="/forgot-password"
                  className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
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
                  className="pr-12"
                />
                <button
                  type="button"
                  className="absolute right-1 top-1/2 -translate-y-1/2 rounded-full p-2 text-muted-foreground transition-colors hover:text-foreground"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {process.env.NODE_ENV === "development" && (
              <div className="rounded-xl border border-border bg-muted/60 p-3 text-xs text-muted-foreground">
                Демо-доступы (только в dev-сборке):
                <div className="mt-1.5 space-y-0.5 font-mono">
                  <div>admin@etro.local / admin</div>
                  <div>tenant@etro.local / tenant</div>
                  <div>landlord@etro.local / owner</div>
                </div>
              </div>
            )}

            {error && (
              <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            )}

            <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
              {isLoading ? "Вход…" : "Войти"}
            </Button>

            <p className="text-center text-sm text-muted-foreground">
              Нет аккаунта?{" "}
              <Link
                href="/register"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Оставить заявку
              </Link>
            </p>
          </form>
        </div>

        <Link
          href="/"
          className="mt-6 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          ← На главную
        </Link>
      </div>
    </div>
  )
}
