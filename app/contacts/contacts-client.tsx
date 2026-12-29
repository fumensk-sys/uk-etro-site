"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { useSearchParams } from "next/navigation"
import {
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Mail,
  MapPin,
  Navigation,
  Phone,
  Send,
} from "lucide-react"
import Link from "next/link"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { PhoneInput } from "@/components/forms/phone-input"
import { Header } from "@/components/marketing/header"
import { FooterWithoutCta } from "@/components/marketing/footer"
import {
  CampusMasterplanScene,
  type BuildingVisualState,
} from "@/components/marketing/campus-masterplan-scene"
import { Breadcrumb } from "@/components/Breadcrumb"
import {
  getCampusBuildingGeometry,
  type CampusBuilding3D,
} from "@/lib/campus-masterplan-geometry"
import {
  PUBLIC_FORM_HONEYPOT_FIELD,
  PUBLIC_FORM_STARTED_AT_FIELD,
  validateMeaningfulText,
  validatePublicEmail,
  validateRussianPhone,
} from "@/lib/public-form-validation"
import { siteConfig } from "@/lib/site-config"

const OFFICE_CAMERA_OVERVIEW = { cx: 0.51, cy: 0.56, s: 1.02 } as const
const OFFICE_CAMERA_CLOSE = { cx: 0.6064, cy: 0.4875, s: 2.15 } as const

function getOfficeSceneBuildingState(b: CampusBuilding3D): BuildingVisualState {
  if (b.siteKey === "uk-office") return "selected"
  return "context"
}

function isOfficeInteractive(b: CampusBuilding3D): boolean {
  return b.siteKey === "uk-office"
}

function isOfficeLifted(b: CampusBuilding3D): boolean {
  return b.siteKey === "uk-office"
}

export function ContactsClient() {
  const searchParams = useSearchParams()
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [consent, setConsent] = useState(false)
  const [error, setError] = useState("")
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [trap, setTrap] = useState("")
  const [copied, setCopied] = useState(false)
  const [officeZoomed, setOfficeZoomed] = useState(false)
  const [subjectOverride, setSubjectOverride] = useState<string | null>(null)
  const startedAtRef = useRef<number>(0)
  const [form, setForm] = useState({
    name: "",
    company: "",
    email: "",
    phone: "",
    subject: "",
    message: "",
  })

  useEffect(() => {
    startedAtRef.current = Date.now()
  }, [])

  const officeGeo = getCampusBuildingGeometry("uk-office")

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
    setFieldErrors((cur) => (cur[field] ? { ...cur, [field]: "" } : cur))
  }

  const handleCopyAddress = useCallback(async () => {
    const addressText = siteConfig.officeAddressFull
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(addressText)
      } else {
        const textarea = document.createElement("textarea")
        textarea.value = addressText
        textarea.style.position = "fixed"
        textarea.style.opacity = "0"
        document.body.appendChild(textarea)
        textarea.select()
        document.execCommand("copy")
        document.body.removeChild(textarea)
      }
      setCopied(true)
      toast.success("Адрес офиса скопирован")
      window.setTimeout(() => setCopied(false), 2500)
    } catch {
      toast.error("Не удалось скопировать адрес — выделите его вручную")
    }
  }, [])

  const handleToggleOfficeZoom = useCallback(() => {
    setOfficeZoomed((prev) => !prev)
  }, [])

  function validateClient(): Record<string, string> {
    const errors: Record<string, string> = {}
    const nameCheck = validateMeaningfulText(form.name, {
      minLength: 2,
      maxLength: 200,
      minLetters: 2,
      tooShortMessage: "Укажите ваше имя (не короче 2 символов).",
    })
    if (!nameCheck.ok) errors.name = nameCheck.error

    const emailCheck = validatePublicEmail(form.email)
    if (!emailCheck.ok) errors.email = emailCheck.error

    if (form.phone.trim()) {
      const phoneCheck = validateRussianPhone(form.phone)
      if (!phoneCheck.ok) errors.phone = phoneCheck.error
    }

    const subjectCheck = validateMeaningfulText(subject, {
      minLength: 3,
      maxLength: 300,
      minLetters: 3,
      tooShortMessage: "Укажите тему обращения или интересующий объект (не короче 3 символов).",
    })
    if (!subjectCheck.ok) errors.subject = subjectCheck.error

    const messageCheck = validateMeaningfulText(form.message, {
      minLength: 10,
      maxLength: 5000,
      tooShortMessage: "Опишите ваш вопрос подробнее (не короче 10 символов).",
      nonsenseMessage: "Напишите осмысленное сообщение (не короче 10 символов).",
    })
    if (!messageCheck.ok) errors.message = messageCheck.error

    return errors
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const errors = validateClient()
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      setError("Проверьте заполнение обязательных полей формы.")
      const firstKey = Object.keys(errors)[0]
      if (firstKey) document.getElementById(firstKey)?.focus()
      return
    }
    setIsLoading(true)
    setError("")
    setFieldErrors({})

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      const response = await fetch("/api/feedback", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          ...form,
          subject,
          consent: true,
          source: "contacts",
          [PUBLIC_FORM_HONEYPOT_FIELD]: trap,
          [PUBLIC_FORM_STARTED_AT_FIELD]: startedAtRef.current || Date.now(),
        }),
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
      setTrap("")
      setConsent(false)
      startedAtRef.current = Date.now()
      toast.success("Сообщение отправлено")
    } catch {
      setError(`Не удалось отправить. Позвоните ${siteConfig.phone} или напишите ${siteConfig.email}.`)
    } finally {
      setIsLoading(false)
    }
  }

  const activeCamera = officeZoomed ? OFFICE_CAMERA_CLOSE : OFFICE_CAMERA_OVERVIEW

  return (
    <div className="flex min-h-dvh flex-col">
      <Header />
      <main className="flex-1">
        <section className="border-b border-border/70 bg-surface-1/70">
          <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
            <Breadcrumb
              className="mb-4"
              items={[{ label: "Главная", href: "/" }, { label: "Контакты" }]}
            />
            <h1 className="font-display text-4xl leading-tight tracking-tight text-foreground sm:text-5xl">
              Контакты
            </h1>
            <p className="mt-3 max-w-2xl text-base leading-relaxed text-muted-foreground sm:text-lg">
              Ответим на вопросы об аренде помещений, эксплуатации зданий и работе личного кабинета.
            </p>
          </div>
        </section>

        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 lg:px-8 lg:py-12">
          <div className="grid items-start gap-8 lg:grid-cols-2 lg:gap-10">
            {/* Левая колонка: форма обратной связи + реквизиты (баланс высоты с правой колонкой) */}
            <div className="space-y-6">
              <div className="surface-3 rounded-2xl border border-border p-6 sm:p-8">
              <h2 className="font-display text-2xl text-foreground sm:text-3xl">Напишите нам</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Ответим в рабочее время: {siteConfig.workHours}.
              </p>

              {isSubmitted ? (
                <div className="flex flex-col items-center justify-center py-12 text-center" role="status">
                  <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent">
                    <CheckCircle2 className="h-8 w-8 text-accent-foreground" aria-hidden="true" />
                  </span>
                  <h3 className="mt-5 font-display text-2xl text-foreground">Сообщение отправлено</h3>
                  <p className="mt-2 max-w-xs text-base text-muted-foreground">
                    Мы свяжемся с вами в рабочее время — обычно в течение пары часов.
                  </p>
                  <Button
                    variant="outline"
                    className="mt-7 min-h-11 rounded-full"
                    onClick={() => {
                      setIsSubmitted(false)
                      setFieldErrors({})
                      setError("")
                      startedAtRef.current = Date.now()
                    }}
                  >
                    Отправить ещё одно
                  </Button>
                </div>
              ) : (
                <form onSubmit={handleSubmit} noValidate className="relative mt-6 space-y-5">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="name">Имя *</Label>
                      <Input
                        id="name"
                        autoComplete="name"
                        placeholder="Иван Иванов"
                        required
                        value={form.name}
                        onChange={setField("name")}
                        aria-invalid={fieldErrors.name ? true : undefined}
                        aria-describedby={fieldErrors.name ? "contacts-name-error" : undefined}
                        className="h-11 text-base"
                      />
                      {fieldErrors.name ? (
                        <p id="contacts-name-error" className="text-sm text-destructive">
                          {fieldErrors.name}
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="company">Компания</Label>
                      <Input
                        id="company"
                        autoComplete="organization"
                        placeholder="ООО «Компания»"
                        value={form.company}
                        onChange={setField("company")}
                        className="h-11 text-base"
                      />
                    </div>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="email">Электронная почта *</Label>
                      <Input
                        id="email"
                        type="email"
                        autoComplete="email"
                        placeholder="ivan@company.ru"
                        required
                        value={form.email}
                        onChange={setField("email")}
                        onBlur={() => {
                          if (!form.email.trim()) return
                          const check = validatePublicEmail(form.email)
                          if (!check.ok) setFieldErrors((cur) => ({ ...cur, email: check.error }))
                        }}
                        aria-invalid={fieldErrors.email ? true : undefined}
                        aria-describedby={fieldErrors.email ? "contacts-email-error" : undefined}
                        className="h-11 text-base"
                      />
                      {fieldErrors.email ? (
                        <p id="contacts-email-error" className="text-sm text-destructive">
                          {fieldErrors.email}
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="phone">Телефон</Label>
                      <PhoneInput
                        id="phone"
                        value={form.phone}
                        onChange={(value) => {
                          setForm((current) => ({ ...current, phone: value }))
                          setFieldErrors((cur) => (cur.phone ? { ...cur, phone: "" } : cur))
                        }}
                        onBlur={() => {
                          if (!form.phone.trim()) return
                          const check = validateRussianPhone(form.phone)
                          if (!check.ok) setFieldErrors((cur) => ({ ...cur, phone: check.error }))
                        }}
                        aria-invalid={fieldErrors.phone ? true : undefined}
                        aria-describedby={fieldErrors.phone ? "contacts-phone-error" : undefined}
                        className="h-11 text-base"
                      />
                      {fieldErrors.phone ? (
                        <p id="contacts-phone-error" className="text-sm text-destructive">
                          {fieldErrors.phone}
                        </p>
                      ) : null}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="subject">Тема обращения *</Label>
                    <Input
                      id="subject"
                      required
                      minLength={3}
                      placeholder="Например: аренда офиса или вопрос по эксплуатации"
                      value={subject}
                      onChange={setField("subject")}
                      aria-invalid={fieldErrors.subject ? true : undefined}
                      aria-describedby={fieldErrors.subject ? "contacts-subject-error" : undefined}
                      className="h-11 text-base"
                    />
                    {fieldErrors.subject ? (
                      <p id="contacts-subject-error" className="text-sm text-destructive">
                        {fieldErrors.subject}
                      </p>
                    ) : null}
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor="message">Сообщение *</Label>
                    <Textarea
                      id="message"
                      placeholder="Опишите ваш вопрос или интересующий объект (от 10 символов)…"
                      rows={5}
                      required
                      minLength={10}
                      value={form.message}
                      onChange={setField("message")}
                      onBlur={() => {
                        if (!form.message.trim()) return
                        const check = validateMeaningfulText(form.message, {
                          minLength: 10,
                          maxLength: 5000,
                          tooShortMessage: "Опишите ваш вопрос подробнее (не короче 10 символов).",
                          nonsenseMessage: "Напишите осмысленное сообщение (не короче 10 символов).",
                        })
                        if (!check.ok) setFieldErrors((cur) => ({ ...cur, message: check.error }))
                      }}
                      aria-invalid={fieldErrors.message ? true : undefined}
                      aria-describedby={fieldErrors.message ? "contacts-message-error" : undefined}
                      className="text-base"
                    />
                    {fieldErrors.message ? (
                      <p id="contacts-message-error" className="text-sm text-destructive">
                        {fieldErrors.message}
                      </p>
                    ) : null}
                  </div>

                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -left-[10000px] top-0 h-0 w-0 overflow-hidden opacity-0"
                  >
                    <label htmlFor="contacts-trap">Не заполняйте это поле</label>
                    <input
                      id="contacts-trap"
                      name={PUBLIC_FORM_HONEYPOT_FIELD}
                      type="text"
                      tabIndex={-1}
                      autoComplete="off"
                      value={trap}
                      onChange={(e) => setTrap(e.target.value)}
                      className="h-0 w-0 opacity-0"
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

                  <div className="flex items-start gap-2">
                    <label
                      htmlFor="contacts-consent"
                      data-checkbox-hit=""
                      className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center"
                    >
                      <Checkbox
                        id="contacts-consent"
                        aria-label="Согласен на обработку персональных данных"
                        required
                        checked={consent}
                        onCheckedChange={(value) => setConsent(value === true)}
                      />
                    </label>
                    <Label
                      htmlFor="contacts-consent"
                      className="block min-w-0 pt-2.5 text-sm font-normal leading-relaxed"
                    >
                      Согласен на обработку персональных данных оператором {siteConfig.legalName} согласно{" "}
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

                  <Button
                    type="submit"
                    size="lg"
                    className="min-h-12 w-full rounded-full text-base"
                    disabled={isLoading || !consent}
                  >
                    {isLoading ? (
                      "Отправка…"
                    ) : (
                      <>
                        <Send className="h-4 w-4" aria-hidden="true" />
                        Отправить сообщение
                      </>
                    )}
                  </Button>
                  {!consent ? (
                    <p className="text-center text-sm text-muted-foreground">
                      Отметьте согласие на обработку персональных данных, чтобы отправить сообщение.
                    </p>
                  ) : null}
                </form>
              )}
              </div>

              <div className="surface-1 rounded-2xl border border-border p-6">
                <h2 className="font-display text-2xl text-foreground">Реквизиты</h2>
                <dl className="mt-4 space-y-3 text-sm">
                  <div className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:gap-4">
                    <dt className="shrink-0 text-muted-foreground">Полное наименование</dt>
                    <dd className="font-medium text-foreground sm:text-right">{siteConfig.legalName}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">Сокращённое наименование</dt>
                    <dd className="text-right font-medium text-foreground">{siteConfig.shortName}</dd>
                  </div>
                  <div className="flex justify-between gap-4">
                    <dt className="text-muted-foreground">ИНН</dt>
                    <dd className="font-medium text-foreground tabular-nums">{siteConfig.requisites.inn}</dd>
                  </div>
                  {siteConfig.requisites.kpp ? (
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">КПП</dt>
                      <dd className="font-medium text-foreground tabular-nums">{siteConfig.requisites.kpp}</dd>
                    </div>
                  ) : null}
                  {siteConfig.requisites.ogrn ? (
                    <div className="flex justify-between gap-4">
                      <dt className="text-muted-foreground">ОГРН</dt>
                      <dd className="font-medium text-foreground tabular-nums">{siteConfig.requisites.ogrn}</dd>
                    </div>
                  ) : null}
                  <div className="flex flex-col gap-1 border-t border-border/70 pt-3">
                    <dt className="text-muted-foreground">Юридический адрес</dt>
                    <dd className="font-medium text-foreground">{siteConfig.addressFull}</dd>
                  </div>
                </dl>
              </div>
            </div>

            {/* Правая колонка: симметричная сетка 2×2 контактов + схема проезда на нашем 3D-аэрорендере + реквизиты */}
            <div className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="surface-1 rounded-2xl border border-border p-5">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                    <Phone className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="mt-3.5 text-sm text-muted-foreground">Телефон</h3>
                  <a
                    href={siteConfig.phoneHref}
                    className="mt-1 inline-flex min-h-11 items-center text-base font-semibold text-foreground tabular-nums transition-colors hover:text-primary"
                  >
                    {siteConfig.phone}
                  </a>
                </div>

                <div className="surface-1 rounded-2xl border border-border p-5">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                    <Mail className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="mt-3.5 text-sm text-muted-foreground">Отдел аренды</h3>
                  <a
                    href={siteConfig.emailHref}
                    className="mt-1 inline-flex min-h-11 items-center break-all text-base font-semibold text-foreground transition-colors hover:text-primary"
                  >
                    {siteConfig.email}
                  </a>
                </div>

                <div className="surface-1 rounded-2xl border border-border p-5">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                    <Mail className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="mt-3.5 text-sm text-muted-foreground">Общие вопросы</h3>
                  <a
                    href={siteConfig.emailSecondaryHref}
                    className="mt-1 inline-flex min-h-11 items-center break-all text-base font-semibold text-foreground transition-colors hover:text-primary"
                  >
                    {siteConfig.emailSecondary}
                  </a>
                </div>

                <div className="surface-1 rounded-2xl border border-border p-5">
                  <span className="inline-flex size-10 items-center justify-center rounded-xl bg-accent text-accent-foreground">
                    <Clock className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <h3 className="mt-3.5 text-sm text-muted-foreground">Режим работы и офис</h3>
                  <p className="mt-1 text-base font-semibold text-foreground tabular-nums">
                    {siteConfig.workHours}
                  </p>
                  <a
                    href="#map"
                    className="mt-1 inline-flex min-h-11 items-center text-sm text-primary underline-offset-4 hover:underline"
                  >
                    {siteConfig.officeAddress}
                  </a>
                </div>
              </div>

              {/* Схема проезда на базе нашего аэрорендера квартала (без сторонних iframe и рекламы) */}
              <section
                id="map"
                aria-labelledby="contacts-map-heading"
                data-testid="contacts-campus-map"
                className="surface-1 overflow-hidden rounded-2xl border border-border"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface-2 px-5 py-3">
                  <div>
                    <h2 id="contacts-map-heading" className="text-base font-semibold text-foreground">
                      Офис ООО «УК ЭТРО» на схеме квартала
                    </h2>
                    <p className="text-sm text-muted-foreground">{siteConfig.officeAddressFull}</p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleToggleOfficeZoom}
                    className="min-h-11 rounded-full"
                  >
                    {officeZoomed ? "Весь квартал" : "Крупнее офис"}
                  </Button>
                </div>

                <CampusMasterplanScene
                  mode="interactive"
                  compact
                  hideLandmarks={officeZoomed}
                  focusedSiteKey="uk-office"
                  cameraTarget={activeCamera}
                  focusAnchor={[0.5, 0.52]}
                  getBuildingState={getOfficeSceneBuildingState}
                  isBuildingInteractive={isOfficeInteractive}
                  isBuildingLifted={isOfficeLifted}
                  onBuildingClick={handleToggleOfficeZoom}
                  onBackgroundClick={officeZoomed ? handleToggleOfficeZoom : undefined}
                  ariaLabel="Схема проезда к офису ООО «УК ЭТРО»: г. Новосибирск, ул. Планетная, 30 к1А, оф. 502"
                  className="aspect-[6/5] max-h-none sm:aspect-[840/540] md:aspect-[840/540]"
                >
                  {officeGeo ? (
                    <div className="pointer-events-none absolute inset-0">
                      <div
                        style={{
                          left: `${officeGeo.pinXPercent}%`,
                          top: `${officeGeo.pinYPercent}%`,
                        }}
                        className="pointer-events-auto absolute z-20"
                      >
                        <div
                          data-pin-scaler="true"
                          style={{ transform: `scale(${(1 / activeCamera.s).toFixed(4)})` }}
                          className="origin-top-left"
                        >
                          <div className="-translate-x-1/2 -translate-y-full">
                            <button
                              type="button"
                              data-masterplan-pin="uk-office"
                              onClick={(e) => {
                                e.stopPropagation()
                                handleToggleOfficeZoom()
                              }}
                              aria-label="Офис ООО «УК ЭТРО» — ул. Планетная, 30 к1А, оф. 502"
                              className="group flex min-h-11 min-w-11 flex-col items-center justify-end outline-none focus-visible:ring-[3px] focus-visible:ring-ring/60"
                            >
                              <span className="inline-flex h-9 -translate-x-7 items-center gap-1.5 whitespace-nowrap rounded-full border-2 border-brass bg-primary px-3 text-[13px] font-semibold text-primary-foreground shadow-md transition-transform duration-150 group-hover:-translate-y-0.5">
                                <Building2 className="h-3.5 w-3.5 text-brass-light" aria-hidden="true" />
                                Офис УК
                              </span>
                              <span aria-hidden="true" className="h-2.5 w-0.5 bg-brass" />
                              <span aria-hidden="true" className="size-2 rounded-full bg-brass" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : null}
                </CampusMasterplanScene>

                <div className="space-y-3 border-t border-border/80 bg-surface-2 px-5 py-4">
                  <p className="flex items-start gap-2 text-sm font-medium text-foreground">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-brass" aria-hidden="true" />
                    <span>{siteConfig.officeAddressFull}</span>
                  </p>
                  <div className="flex flex-wrap gap-2.5">
                    <Button asChild variant="default" className="min-h-11 flex-1 rounded-full sm:flex-none">
                      <a
                        href={siteConfig.twoGisUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <Navigation className="h-4 w-4" aria-hidden="true" />
                        Маршрут в 2ГИС
                      </a>
                    </Button>
                    <Button asChild variant="outline" className="min-h-11 flex-1 rounded-full sm:flex-none">
                      <a
                        href={siteConfig.mapUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="h-4 w-4" aria-hidden="true" />
                        Открыть в Яндекс Картах
                      </a>
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void handleCopyAddress()}
                      className="min-h-11 flex-1 rounded-full sm:flex-none"
                    >
                      {copied ? (
                        <Check className="h-4 w-4 text-success" aria-hidden="true" />
                      ) : (
                        <Copy className="h-4 w-4 text-brass" aria-hidden="true" />
                      )}
                      {copied ? "Адрес скопирован" : "Скопировать адрес"}
                    </Button>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>
      <FooterWithoutCta />
    </div>
  )
}
