"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { CheckCircle2, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { INQUIRY_CONSENT } from "@/lib/inquiries/consent"
import { INQUIRY_HONEYPOT_FIELD, INQUIRY_TOKEN_FIELD } from "@/lib/inquiries/form-fields"
import type { ServiceChoice } from "@/lib/services/public"
import { siteConfig } from "@/lib/site-config"
import { cn } from "@/lib/utils"

export interface InquiryFormProps {
  /** Территория услуг страницы: за пределами территории адрес объекта обязателен. */
  scope: "TERRITORY" | "EXTERNAL"
  choices?: { offers: ServiceChoice[]; categories: ServiceChoice[] }
  /** Страница конкретной услуги: услуга выбрана и не меняется. */
  fixedOffer?: { id: string; title: string }
  defaultChoice?: string
  idPrefix?: string
}

type Result = { numberLabel: string; confirmationEmail: boolean }

const selectClass =
  "border-input h-10 w-full min-w-0 rounded-lg border bg-card px-3.5 text-base shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive md:text-sm"

const FIELD_ALIASES: Record<string, string> = { serviceOfferId: "service", category: "service", scope: "service" }

/**
 * Форма обращения ТЗ 3.1.2: услуга, организация или имя, телефон, e-mail, адрес
 * объекта, описание и согласие на обработку данных. Защита от массовой отправки —
 * одноразовый токен с минимальным временем заполнения, скрытое поле-ловушка и
 * лимиты на сервере; внешних капч нет.
 */
export function InquiryForm({ scope, choices, fixedOffer, defaultChoice = "", idPrefix = "inquiry" }: InquiryFormProps) {
  const [token, setToken] = useState<string | null>(null)
  const [tokenFailed, setTokenFailed] = useState(false)
  const [choice, setChoice] = useState(defaultChoice)
  const [organization, setOrganization] = useState("")
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [objectAddress, setObjectAddress] = useState("")
  const [comment, setComment] = useState("")
  const [consent, setConsent] = useState(false)
  const [trap, setTrap] = useState("")
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [result, setResult] = useState<Result | null>(null)

  const fallbackError = `Не удалось отправить обращение. Позвоните нам: ${siteConfig.phone}.`
  const addressRequired = scope === "EXTERNAL"
  const id = (field: string) => `${idPrefix}-${field}`

  const loadToken = useCallback(async () => {
    try {
      const response = await fetch("/api/inquiries/form-token", { cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { token?: unknown }
      if (!response.ok || typeof data.token !== "string") throw new Error("token")
      setToken(data.token)
      setTokenFailed(false)
    } catch {
      setToken(null)
      setTokenFailed(true)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- токен формы запрашивается при открытии
    void loadToken()
  }, [loadToken])

  function reset() {
    setResult(null)
    setChoice(defaultChoice)
    setOrganization("")
    setName("")
    setPhone("")
    setEmail("")
    setObjectAddress("")
    setComment("")
    setConsent(false)
    setError("")
    setFieldErrors({})
    void loadToken()
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token) {
      setError(tokenFailed ? fallbackError : "Форма ещё загружается. Попробуйте через секунду.")
      if (tokenFailed) void loadToken()
      return
    }
    setSubmitting(true)
    setError("")
    setFieldErrors({})

    const body = new FormData()
    body.set(INQUIRY_TOKEN_FIELD, token)
    body.set(INQUIRY_HONEYPOT_FIELD, trap)
    body.set("scope", scope)
    if (fixedOffer) body.set("serviceOfferId", fixedOffer.id)
    else if (choice.startsWith("offer:")) body.set("serviceOfferId", choice.slice("offer:".length))
    else if (choice.startsWith("category:")) body.set("category", choice.slice("category:".length))
    body.set("organization", organization)
    body.set("name", name)
    body.set("phone", phone)
    body.set("email", email)
    body.set("objectAddress", objectAddress)
    body.set("comment", comment)
    body.set("consent", consent ? "true" : "")

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 15000)
      const response = await fetch("/api/inquiries", { method: "POST", body, signal: controller.signal })
      clearTimeout(timer)
      const data = (await response.json().catch(() => ({}))) as {
        numberLabel?: string
        confirmationEmail?: boolean
        error?: string
        code?: string
        details?: Array<{ field: string; message: string }>
      }
      if (response.ok && data.numberLabel) {
        setResult({ numberLabel: data.numberLabel, confirmationEmail: data.confirmationEmail === true })
        return
      }
      if (data.code === "VALIDATION_ERROR" && Array.isArray(data.details)) {
        const errors: Record<string, string> = {}
        for (const issue of data.details) {
          const field = FIELD_ALIASES[issue.field] ?? issue.field
          errors[field] ??= issue.message
        }
        setFieldErrors(errors)
      }
      if (data.code === "FORM_EXPIRED" || data.code === "FORM_ALREADY_SENT") void loadToken()
      setError(typeof data.error === "string" && data.error ? data.error : fallbackError)
    } catch {
      setError(fallbackError)
    } finally {
      setSubmitting(false)
    }
  }

  if (result) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center" role="status">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent">
          <CheckCircle2 className="h-8 w-8 text-accent-foreground" />
        </span>
        <h3 className="mt-5 font-display text-2xl" data-testid="inquiry-result">
          Обращение {result.numberLabel} зарегистрировано
        </h3>
        <p className="mt-2 max-w-sm text-muted-foreground">
          {result.confirmationEmail
            ? "Подтверждение с номером придёт на указанный e-mail. "
            : "Сохраните номер обращения. "}
          Ответственный сотрудник свяжется с вами в рабочее время.
        </p>
        <Button variant="outline" className="mt-7" onClick={reset}>
          Отправить ещё одно
        </Button>
      </div>
    )
  }

  const fieldError = (field: string) =>
    fieldErrors[field] ? (
      <p id={id(`${field}-error`)} className="text-sm text-destructive">
        {fieldErrors[field]}
      </p>
    ) : null

  const invalid = (field: string) =>
    fieldErrors[field] ? { "aria-invalid": true, "aria-describedby": id(`${field}-error`) } : {}

  const submitHint = submitting
    ? null
    : !consent
      ? "Отметьте согласие на обработку персональных данных, чтобы отправить обращение."
      : !token && !tokenFailed
        ? "Форма загружается — кнопка станет доступна через секунду."
        : null

  return (
    <form onSubmit={handleSubmit} className="relative space-y-5 text-left" noValidate data-testid="inquiry-form">
      {fixedOffer ? (
        <p className="rounded-xl bg-accent/60 px-4 py-3 text-sm">
          Услуга: <span className="font-medium">{fixedOffer.title}</span>
        </p>
      ) : (
        <div className="space-y-2">
          <Label htmlFor={id("service")}>Услуга *</Label>
          <select
            id={id("service")}
            className={selectClass}
            required
            value={choice}
            onChange={(event) => setChoice(event.target.value)}
            {...invalid("service")}
          >
            <option value="" disabled>
              Выберите услугу
            </option>
            {choices && choices.offers.length > 0 ? (
              <optgroup label="Услуги">
                {choices.offers.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
            {choices ? (
              <optgroup label="Направления">
                {choices.categories.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
          {fieldError("service")}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={id("organization")}>Организация</Label>
          <Input
            id={id("organization")}
            autoComplete="organization"
            value={organization}
            onChange={(event) => setOrganization(event.target.value)}
            {...invalid("organization")}
          />
          {fieldError("organization")}
        </div>
        <div className="space-y-2">
          <Label htmlFor={id("name")}>Контактное лицо</Label>
          <Input
            id={id("name")}
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            {...invalid("name")}
          />
          {fieldError("name")}
        </div>
        {!fieldErrors.name ? (
          <p className="-mt-2 text-sm text-muted-foreground sm:col-span-2">Укажите организацию или имя.</p>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor={id("phone")}>Телефон *</Label>
          <Input
            id={id("phone")}
            type="tel"
            autoComplete="tel"
            placeholder="+7 (___) ___-__-__"
            required
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
            {...invalid("phone")}
          />
          {fieldError("phone")}
        </div>
        <div className="space-y-2">
          <Label htmlFor={id("email")}>E-mail</Label>
          <Input
            id={id("email")}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            {...invalid("email")}
          />
          {fieldError("email") ?? (
            <p className="text-sm text-muted-foreground">Пришлём подтверждение с номером обращения.</p>
          )}
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor={id("objectAddress")}>Адрес объекта{addressRequired ? " *" : ""}</Label>
        <Input
          id={id("objectAddress")}
          autoComplete="street-address"
          placeholder={addressRequired ? "Город, улица, дом" : "Корпус, этаж, офис"}
          required={addressRequired}
          value={objectAddress}
          onChange={(event) => setObjectAddress(event.target.value)}
          {...invalid("objectAddress")}
        />
        {fieldError("objectAddress")}
      </div>

      <div className="space-y-2">
        <Label htmlFor={id("comment")}>Описание задачи</Label>
        <Textarea
          id={id("comment")}
          rows={4}
          placeholder="Что нужно сделать, площадь, удобные сроки"
          value={comment}
          onChange={(event) => setComment(event.target.value)}
          {...invalid("comment")}
        />
        {fieldError("comment")}
      </div>

      {/* Ловушка для программ: поле скрыто от людей и вспомогательных технологий. */}
      <div aria-hidden="true" className="absolute -left-[10000px] top-0 h-px w-px overflow-hidden">
        <label htmlFor={id("trap")}>Не заполняйте это поле</label>
        <input
          id={id("trap")}
          name={INQUIRY_HONEYPOT_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={trap}
          onChange={(event) => setTrap(event.target.value)}
        />
      </div>

      {error ? (
        <div
          className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive"
          role="alert"
        >
          {error}
        </div>
      ) : null}
      {tokenFailed && !error ? (
        <p className="text-sm text-muted-foreground">
          Форма временно недоступна. Позвоните нам:{" "}
          <a href={siteConfig.phoneHref} className="text-primary underline underline-offset-4">
            {siteConfig.phone}
          </a>
        </p>
      ) : null}

      <div className="space-y-2">
        <div className="flex items-start gap-3">
          <Checkbox
            id={id("consent")}
            required
            checked={consent}
            onCheckedChange={(value) => setConsent(value === true)}
            className="mt-0.5"
            {...invalid("consent")}
          />
          <Label htmlFor={id("consent")} className="block min-w-0 text-sm font-normal leading-relaxed">
            Согласен на обработку персональных данных согласно{" "}
            <Link href={INQUIRY_CONSENT.policyHref} target="_blank" className="text-primary underline underline-offset-4">
              политике конфиденциальности
            </Link>{" "}
            *
          </Label>
        </div>
        {fieldError("consent")}
      </div>

      <Button
        type="submit"
        data-testid="inquiry-submit"
        size="lg"
        className={cn(
          "w-full bg-primary text-primary-foreground sm:w-auto",
          "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-60",
        )}
        disabled={submitting || !consent || (!token && !tokenFailed)}
        aria-describedby={submitHint ? id("submit-hint") : undefined}
      >
        {submitting ? (
          "Отправка…"
        ) : (
          <>
            <Send className="h-4 w-4" />
            Отправить обращение
          </>
        )}
      </Button>
      {submitHint ? (
        <p id={id("submit-hint")} className="text-sm text-muted-foreground">
          {submitHint}
        </p>
      ) : null}
    </form>
  )
}
