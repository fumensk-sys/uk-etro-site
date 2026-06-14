"use client"

import { useState } from "react"
import Link from "next/link"
import { Eye, EyeOff, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Logo } from "@/components/marketing/header"

export function RegisterClient() {
  const [showPassword, setShowPassword] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState("")
  const [formData, setFormData] = useState({
    company: "",
    inn: "",
    name: "",
    email: "",
    phone: "",
    password: "",
  })

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError("")

    try {
      const response = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      })

      const data = await response.json()

      if (!response.ok) {
        setError(data.error || "Не удалось зарегистрироваться")
        return
      }

      setIsSubmitted(true)
    } catch {
      setError("Не удалось зарегистрироваться")
    } finally {
      setIsLoading(false)
    }
  }

  if (isSubmitted) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
        <div className="mb-8">
          <Logo />
        </div>

        <div className="w-full max-w-md rounded-3xl bg-card p-10 text-center ring-1 ring-border">
          <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-accent">
            <CheckCircle2 className="h-8 w-8 text-accent-foreground" />
          </span>
          <h2 className="mt-5 font-display text-3xl">Заявка отправлена</h2>
          <p className="mt-3 text-muted-foreground">
            Администратор свяжется с вами после проверки данных.
          </p>
          <div className="mt-8 flex justify-center gap-3">
            <Button variant="outline" asChild>
              <Link href="/">На главную</Link>
            </Button>
            <Button asChild>
              <Link href="/login">Войти</Link>
            </Button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="mb-8">
        <Logo />
      </div>

      <div className="w-full max-w-md rounded-3xl bg-card p-8 ring-1 ring-border sm:p-10">
        <h1 className="font-display text-3xl">Заявка на подключение</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Заполните форму — мы проверим данные и откроем доступ в личный кабинет
        </p>

        <form onSubmit={handleSubmit} className="mt-7 space-y-5">
          <div className="space-y-2">
            <Label htmlFor="company">Название организации *</Label>
            <Input
              id="company"
              placeholder="ООО «Компания»"
              required
              value={formData.company}
              onChange={(e) => setFormData((prev) => ({ ...prev, company: e.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="inn">ИНН *</Label>
            <Input
              id="inn"
              placeholder="10 или 12 цифр"
              required
              inputMode="numeric"
              pattern="([0-9]{10}|[0-9]{12})"
              title="ИНН содержит 10 цифр для юрлица или 12 для ИП"
              value={formData.inn}
              onChange={(e) => setFormData((prev) => ({ ...prev, inn: e.target.value }))}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="name">ФИО контактного лица *</Label>
            <Input
              id="name"
              placeholder="Иванов Иван Иванович"
              required
              value={formData.name}
              onChange={(e) => setFormData((prev) => ({ ...prev, name: e.target.value }))}
            />
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="email">Email *</Label>
              <Input
                id="email"
                type="email"
                placeholder="ivan@company.ru"
                required
                value={formData.email}
                onChange={(e) => setFormData((prev) => ({ ...prev, email: e.target.value }))}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="phone">Телефон *</Label>
              <Input
                id="phone"
                type="tel"
                placeholder="+7 (999) 123-45-67"
                required
                value={formData.phone}
                onChange={(e) => setFormData((prev) => ({ ...prev, phone: e.target.value }))}
              />
            </div>
          </div>

          <div className="space-y-2">
            <Label htmlFor="password">Пароль *</Label>
            <div className="relative">
              <Input
                id="password"
                type={showPassword ? "text" : "password"}
                placeholder="Минимум 8 символов"
                required
                minLength={8}
                value={formData.password}
                onChange={(e) => setFormData((prev) => ({ ...prev, password: e.target.value }))}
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

          {error && (
            <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
              {error}
            </div>
          )}

          <div className="flex items-start gap-3">
            <Checkbox
              id="consent"
              required
              checked={consent}
              onCheckedChange={(value) => setConsent(value === true)}
              className="mt-0.5"
            />
            <Label htmlFor="consent" className="text-sm font-normal leading-relaxed">
              Согласен на обработку персональных данных в соответствии с{" "}
              <Link
                href="/privacy"
                target="_blank"
                className="text-primary underline underline-offset-4"
              >
                политикой конфиденциальности
              </Link>{" "}
              *
            </Label>
          </div>

          <Button type="submit" size="lg" className="w-full" disabled={isLoading || !consent}>
            {isLoading ? "Отправка…" : "Отправить заявку"}
          </Button>

          <p className="text-center text-sm text-muted-foreground">
            Уже есть аккаунт?{" "}
            <Link
              href="/login"
              className="font-medium text-primary underline-offset-4 hover:underline"
            >
              Войти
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
  )
}
