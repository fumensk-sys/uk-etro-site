"use client"

import { useState } from "react"
import Link from "next/link"
import { ArrowLeft, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/marketing/header"
import { siteConfig } from "@/lib/site-config"

export default function ForgotPasswordPage() {
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [error, setError] = useState("")
  const [email, setEmail] = useState("")

  // Автоматической отправки писем пока нет: заявка уходит администратору,
  // который восстанавливает доступ вручную. Пользователю говорим честно.
  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError("")

    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: email,
          email,
          subject: "Восстановление доступа к кабинету",
          message: `Пользователь ${email} запросил восстановление пароля.`,
          source: "forgot-password",
        }),
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setError(data.error || "Не удалось отправить запрос. Попробуйте позже.")
        return
      }

      setIsSubmitted(true)
    } catch {
      setError("Не удалось отправить запрос. Проверьте соединение.")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="mb-8">
        <Logo />
      </div>

      <div className="w-full max-w-md rounded-3xl bg-card p-8 ring-1 ring-border sm:p-10">
        {isSubmitted ? (
          <div className="text-center">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-accent">
              <CheckCircle2 className="h-8 w-8 text-accent-foreground" />
            </span>
            <h1 className="mt-5 font-display text-3xl">Запрос принят</h1>
            <p className="mt-3 text-muted-foreground">
              Администратор восстановит доступ и свяжется с вами по адресу{" "}
              <span className="font-medium text-foreground">{email}</span> в рабочее время.
            </p>
            <p className="mt-4 text-sm text-muted-foreground">
              Срочно? Позвоните нам:{" "}
              <a href={siteConfig.phoneHref} className="font-medium text-primary">
                {siteConfig.phone}
              </a>
            </p>
            <Button className="mt-8 w-full" asChild>
              <Link href="/login">Вернуться к входу</Link>
            </Button>
          </div>
        ) : (
          <>
            <h1 className="font-display text-3xl">Восстановление доступа</h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Укажите email, с которым вы регистрировались, — администратор восстановит доступ
              и свяжется с вами.
            </p>

            <form onSubmit={handleSubmit} className="mt-7 space-y-5">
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

              {error && (
                <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  {error}
                </div>
              )}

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
