"use client"

import { useState } from "react"
import { useSearchParams } from "next/navigation"
import { Mail, Phone, MapPin, Clock, Send, CheckCircle2, ExternalLink } from "lucide-react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { PhoneInput } from "@/components/forms/phone-input"
import { Header } from "@/components/marketing/header"
import { Footer } from "@/components/marketing/footer"
import { Breadcrumb } from "@/components/Breadcrumb"
import { siteConfig } from "@/lib/site-config"

const contactInfo = [
  { icon: Phone, title: "Телефон", value: siteConfig.phone, href: siteConfig.phoneHref },
  { icon: Mail, title: "Электронная почта", value: siteConfig.email, href: siteConfig.emailHref },
  { icon: Mail, title: "Дополнительная почта", value: siteConfig.emailSecondary, href: siteConfig.emailSecondaryHref },
  { icon: MapPin, title: "Адрес", value: siteConfig.address, href: "#map" },
  { icon: Clock, title: "Режим работы", value: siteConfig.workHours, href: null },
]

export function ContactsClient() {
  const searchParams = useSearchParams()
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState("")
  const [subjectOverride, setSubjectOverride] = useState<string | null>(null)
  const [form, setForm] = useState({
    name: "",
    company: "",
    email: "",
    phone: "",
    subject: "",
    message: "",
  })

  const topic = searchParams.get("topic")
  const property = searchParams.get("property")
  const subjectFromSearchParams =
    topic === "demo"
      ? "Запрос на демо личного кабинета"
      : property
        ? `Вопрос по объекту: ${property}`
        : ""
  const subject = subjectOverride ?? subjectFromSearchParams

  const setField = (field: keyof typeof form) => (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    if (field === "subject") {
      setSubjectOverride(e.target.value)
    }
    setForm((prev) => ({ ...prev, [field]: e.target.value }))
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError("")

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      const response = await fetch("/api/feedback", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ ...form, subject, consent: true, source: "contacts" }),
      })
      clearTimeout(timer)

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setError(data.error || "Не удалось отправить сообщение. Попробуйте позже.")
        return
      }

      setIsSubmitted(true)
      setForm({ name: "", company: "", email: "", phone: "", subject: "", message: "" })
      setSubjectOverride(null)
    } catch {
      setError(`Не удалось отправить. Позвоните ${siteConfig.phone} или напишите ${siteConfig.email}.`)
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <main className="flex-1">
        <div className="border-b border-border/70 bg-background-secondary">
          <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 sm:py-16 lg:px-8">
            <Breadcrumb
              className="mb-5"
              items={[{ label: "Главная", href: "/" }, { label: "Контакты" }]}
            />
            <p className="eyebrow-rule">Связаться с нами</p>
            <h1 className="mt-3 font-display text-4xl tracking-tight sm:text-5xl">Контакты</h1>
            <p className="mt-4 max-w-xl text-lg text-muted-foreground">
              Ответим на вопросы об аренде, обслуживании и работе платформы.
            </p>
          </div>
        </div>

        <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid gap-10 lg:grid-cols-2">
            <div className="rounded-3xl bg-card p-7 ring-1 ring-border sm:p-9">
              <h2 className="font-display text-2xl">Напишите нам</h2>
              {isSubmitted ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent">
                    <CheckCircle2 className="h-8 w-8 text-accent-foreground" />
                  </span>
                  <h3 className="mt-5 font-display text-2xl">Сообщение отправлено</h3>
                  <p className="mt-2 max-w-xs text-muted-foreground">
                    Мы свяжемся с вами в рабочее время — обычно в течение пары часов.
                  </p>
                  <Button variant="outline" className="mt-7" onClick={() => setIsSubmitted(false)}>
                    Отправить ещё одно
                  </Button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} className="mt-7 space-y-5">
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="name">Имя *</Label>
                      <Input
                        id="name"
                        placeholder="Иван Иванов"
                        required
                        value={form.name}
                        onChange={setField("name")}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="company">Компания</Label>
                      <Input
                        id="company"
                        placeholder="ООО «Компания»"
                        value={form.company}
                        onChange={setField("company")}
                      />
                    </div>
                  </div>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="email">Электронная почта *</Label>
                      <Input
                        id="email"
                        type="email"
                        placeholder="ivan@example.com"
                        required
                        value={form.email}
                        onChange={setField("email")}
                      />
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone">Телефон</Label>
                      <PhoneInput
                        id="phone"
                        value={form.phone}
                        onChange={(value) => setForm((current) => ({ ...current, phone: value }))}
                      />
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="subject">Тема</Label>
                    <Input
                      id="subject"
                      placeholder="Чем мы можем помочь?"
                      value={subject}
                      onChange={setField("subject")}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="message">Сообщение *</Label>
                    <Textarea
                      id="message"
                      placeholder="Опишите ваш вопрос или запрос…"
                      rows={5}
                      required
                      value={form.message}
                      onChange={setField("message")}
                    />
                  </div>

                  {error && (
                    <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                      {error}
                    </div>
                  )}

                  <div className="flex items-start gap-3">
                    <Checkbox
                      id="contacts-consent"
                      required
                      checked={consent}
                      onCheckedChange={(value) => setConsent(value === true)}
                      className="mt-0.5"
                    />
                    <Label
                      htmlFor="contacts-consent"
                      className="text-sm font-normal leading-relaxed"
                    >
                      Согласен на обработку персональных данных согласно{" "}
                      <Link
                        href="/privacy"
                        target="_blank"
                        className="text-primary underline underline-offset-4"
                      >
                        политике конфиденциальности
                      </Link>{" "}
                      *
                    </Label>
                  </div>

                  <Button type="submit" size="lg" className="w-full" disabled={isLoading || !consent}>
                    {isLoading ? (
                      "Отправка…"
                    ) : (
                      <>
                        <Send className="h-4 w-4" />
                        Отправить сообщение
                      </>
                    )}
                  </Button>
                </form>
              )}
            </div>

            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                {contactInfo.map((item) => (
                  <div key={item.title} className="rounded-3xl bg-card p-6 ring-1 ring-border">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-accent">
                      <item.icon className="h-4 w-4 text-accent-foreground" />
                    </span>
                    <h3 className="mt-4 text-sm text-muted-foreground">{item.title}</h3>
                    {item.href ? (
                      <a
                        href={item.href}
                        className="mt-1 block font-medium transition-colors hover:text-primary"
                      >
                        {item.value}
                      </a>
                    ) : (
                      <p className="mt-1 font-medium">{item.value}</p>
                    )}
                  </div>
                ))}
              </div>

              <div id="map" className="overflow-hidden rounded-3xl ring-1 ring-border">
                {/* ТЗ 3.4: встроенная карта */}
                <iframe
                  src={siteConfig.mapEmbedUrl}
                  title={`Карта: ${siteConfig.address}`}
                  className="aspect-[16/10] w-full border-0"
                  loading="lazy"
                  allowFullScreen
                />
                <div className="flex flex-wrap items-center justify-between gap-3 bg-card px-5 py-4">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    <MapPin className="h-4 w-4 shrink-0 text-brass" />
                    {siteConfig.address}
                  </p>
                  <a
                    href={siteConfig.mapUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-4 hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Открыть в Яндекс.Картах
                  </a>
                </div>
              </div>

              <div className="rounded-3xl bg-card p-7 ring-1 ring-border">
                <h2 className="font-display text-2xl">Реквизиты</h2>
                <dl className="mt-5 space-y-3 text-sm">
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Полное наименование</dt>
                    <dd className="text-right font-medium">{siteConfig.legalName}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">ИНН</dt>
                    <dd className="font-medium">{siteConfig.requisites.inn}</dd>
                  </div>
                  {siteConfig.requisites.kpp && (
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">КПП</dt>
                      <dd className="font-medium">{siteConfig.requisites.kpp}</dd>
                    </div>
                  )}
                  {siteConfig.requisites.ogrn && (
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">ОГРН</dt>
                      <dd className="font-medium">{siteConfig.requisites.ogrn}</dd>
                    </div>
                  )}
                  <div className="flex flex-col gap-1 border-t border-border/70 pt-3">
                    <dt className="text-muted-foreground">Юридический адрес</dt>
                    <dd className="font-medium">{siteConfig.addressFull}</dd>
                  </div>
                </dl>
              </div>
            </div>
          </div>
        </div>
      </main>
      <Footer />
    </div>
  )
}
