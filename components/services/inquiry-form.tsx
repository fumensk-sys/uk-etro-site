"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"
import { CheckCircle2, Paperclip, Send } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { PhoneInput } from "@/components/forms/phone-input"
import {
  INQUIRY_ATTACHMENT_EXTENSIONS,
  INQUIRY_ATTACHMENT_HINT,
  INQUIRY_ATTACHMENT_LIMITS,
  formatAttachmentSize,
} from "@/lib/inquiries/attachment-limits"
import { INQUIRY_CONSENT } from "@/lib/inquiries/consent"
import { INQUIRY_HONEYPOT_FIELD, INQUIRY_TOKEN_FIELD, INQUIRY_TOKEN_HEADER } from "@/lib/inquiries/form-fields"
import {
  validateMeaningfulText,
  validatePublicEmail,
  validateRussianPhone,
} from "@/lib/public-form-validation"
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

type Result = { numberLabel: string; confirmationEmail: boolean; attachments: number }

const fileKey = (file: File) => `${file.name}|${file.size}|${file.lastModified}`

/** Быстрая проверка в браузере; сервер проверяет тип по содержимому файла. */
function checkFiles(current: File[], incoming: File[]): { accepted: File[]; problems: string[] } {
  const { maxFiles, maxFileBytes, maxTotalBytes } = INQUIRY_ATTACHMENT_LIMITS
  const accepted: File[] = []
  const problems: string[] = []
  const known = new Set(current.map(fileKey))
  let total = current.reduce((sum, file) => sum + file.size, 0)
  for (const file of incoming) {
    if (known.has(fileKey(file))) continue
    const extension = file.name.slice(file.name.lastIndexOf(".")).toLowerCase()
    if (!(INQUIRY_ATTACHMENT_EXTENSIONS as readonly string[]).includes(extension)) {
      problems.push(`«${file.name}»: допустимы изображения, PDF, документы и таблицы.`)
    } else if (file.size === 0) {
      problems.push(`«${file.name}»: файл пустой.`)
    } else if (file.size > maxFileBytes) {
      problems.push(`«${file.name}»: файл больше ${formatAttachmentSize(maxFileBytes)}.`)
    } else if (current.length + accepted.length >= maxFiles) {
      problems.push(`«${file.name}»: можно приложить не более ${maxFiles} файлов.`)
    } else if (total + file.size > maxTotalBytes) {
      problems.push(`«${file.name}»: общий размер файлов не должен превышать ${formatAttachmentSize(maxTotalBytes)}.`)
    } else {
      accepted.push(file)
      known.add(fileKey(file))
      total += file.size
    }
  }
  return { accepted, problems }
}

const selectClass = "select-native w-full min-w-0 aria-invalid:border-destructive"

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
  const [files, setFiles] = useState<File[]>([])
  const [fileProblems, setFileProblems] = useState<string[]>([])
  const fileInput = useRef<HTMLInputElement>(null)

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
    setFiles([])
    setFileProblems([])
    setError("")
    setFieldErrors({})
    void loadToken()
  }

  function handleFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const incoming = Array.from(event.target.files ?? [])
    event.target.value = ""
    if (incoming.length === 0) return
    const { accepted, problems } = checkFiles(files, incoming)
    setFileProblems(problems)
    setFieldErrors((current) => ({ ...current, attachments: "" }))
    if (accepted.length > 0) setFiles((current) => [...current, ...accepted])
  }

  function removeFile(file: File) {
    setFiles((current) => current.filter((item) => item !== file))
    setFileProblems([])
  }

  function clearFieldError(field: string) {
    setFieldErrors((current) => (current[field] ? { ...current, [field]: "" } : current))
  }

  function validateClientFields(): Record<string, string> {
    const errors: Record<string, string> = {}
    if (!fixedOffer && !choice) {
      errors.service = "Выберите услугу или направление работ."
    }
    if (!name.trim() && !organization.trim()) {
      errors.name = "Укажите имя или организацию."
    } else {
      const contactCheck = validateMeaningfulText(name.trim() || organization.trim(), {
        minLength: 2,
        minLetters: 2,
        tooShortMessage: "Укажите имя или название организации (не короче 2 символов).",
      })
      if (!contactCheck.ok) errors[name.trim() ? "name" : "organization"] = contactCheck.error
    }
    const phoneCheck = validateRussianPhone(phone)
    if (!phoneCheck.ok) errors.phone = phoneCheck.error
    if (email.trim()) {
      const emailCheck = validatePublicEmail(email)
      if (!emailCheck.ok) errors.email = emailCheck.error
    }
    if (addressRequired) {
      const addressCheck = validateMeaningfulText(objectAddress, {
        minLength: 5,
        minLetters: 3,
        tooShortMessage: "Укажите адрес объекта (не короче 5 символов).",
      })
      if (!addressCheck.ok) errors.objectAddress = addressCheck.error
    }
    const commentCheck = validateMeaningfulText(comment, {
      minLength: 10,
      maxLength: 4000,
      tooShortMessage: "Опишите суть задачи (не короче 10 символов).",
      nonsenseMessage: "Опишите суть задачи осмысленным текстом (не короче 10 символов).",
    })
    if (!commentCheck.ok) errors.comment = commentCheck.error
    if (!consent) {
      errors.consent = "Нужно согласие на обработку персональных данных."
    }
    return errors
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const clientErrors = validateClientFields()
    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors)
      setError("Проверьте заполнение обязательных полей формы.")
      const firstField = Object.keys(clientErrors)[0]
      if (firstField) {
        const el = document.getElementById(id(firstField))
        el?.focus()
      }
      return
    }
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
    for (const file of files) body.append("attachments", file)

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), files.length > 0 ? 90000 : 15000)
      // Токен в заголовке: сервер проверяет антиспам до чтения multipart-тела (п. 5.9 handoff).
      const response = await fetch("/api/inquiries", {
        method: "POST",
        body,
        signal: controller.signal,
        headers: { [INQUIRY_TOKEN_HEADER]: token },
      })
      clearTimeout(timer)
      const data = (await response.json().catch(() => ({}))) as {
        numberLabel?: string
        confirmationEmail?: boolean
        attachments?: number
        error?: string
        code?: string
        details?: Array<{ field: string; message: string }>
      }
      if (response.ok && data.numberLabel) {
        setResult({
          numberLabel: data.numberLabel,
          confirmationEmail: data.confirmationEmail === true,
          attachments: typeof data.attachments === "number" ? data.attachments : 0,
        })
        return
      }
      const attachmentCode = data.code === "ATTACHMENT_TOO_LARGE" || data.code === "ATTACHMENT_TYPE_NOT_ALLOWED"
      if ((data.code === "VALIDATION_ERROR" || attachmentCode) && Array.isArray(data.details)) {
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
            ? "Подтверждение с номером придёт на указанную электронную почту. "
            : "Сохраните номер обращения. "}
          Ответственный сотрудник свяжется с вами в рабочее время.
        </p>
        {result.attachments > 0 ? (
          <p className="mt-2 text-sm text-muted-foreground">Файлов приложено: {result.attachments}</p>
        ) : null}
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
            onChange={(event) => {
              setChoice(event.target.value)
              clearFieldError("service")
            }}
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
            className="h-11 text-base"
            value={organization}
            onChange={(event) => {
              setOrganization(event.target.value)
              clearFieldError("organization")
              clearFieldError("name")
            }}
            {...invalid("organization")}
          />
          {fieldError("organization")}
        </div>
        <div className="space-y-2">
          <Label htmlFor={id("name")}>Контактное лицо</Label>
          <Input
            id={id("name")}
            autoComplete="name"
            className="h-11 text-base"
            value={name}
            onChange={(event) => {
              setName(event.target.value)
              clearFieldError("name")
            }}
            {...invalid("name")}
          />
          {fieldError("name")}
        </div>
        {!fieldErrors.name ? (
          <p className="-mt-2 text-sm text-muted-foreground sm:col-span-2">Укажите организацию или имя.</p>
        ) : null}
        <div className="space-y-2">
          <Label htmlFor={id("phone")}>Телефон *</Label>
          <PhoneInput
            id={id("phone")}
            required
            className="h-11 text-base"
            value={phone}
            onChange={(val) => {
              setPhone(val)
              clearFieldError("phone")
            }}
            onBlur={() => {
              if (!phone.trim()) return
              const check = validateRussianPhone(phone)
              if (!check.ok) setFieldErrors((cur) => ({ ...cur, phone: check.error }))
            }}
            {...invalid("phone")}
          />
          {fieldError("phone")}
        </div>
        <div className="space-y-2">
          <Label htmlFor={id("email")}>Электронная почта</Label>
          <Input
            id={id("email")}
            type="email"
            autoComplete="email"
            className="h-11 text-base"
            value={email}
            onChange={(event) => {
              setEmail(event.target.value)
              clearFieldError("email")
            }}
            onBlur={() => {
              if (!email.trim()) return
              const check = validatePublicEmail(email)
              if (!check.ok) setFieldErrors((cur) => ({ ...cur, email: check.error }))
            }}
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
          className="h-11 text-base"
          required={addressRequired}
          value={objectAddress}
          onChange={(event) => {
            setObjectAddress(event.target.value)
            clearFieldError("objectAddress")
          }}
          {...invalid("objectAddress")}
        />
        {fieldError("objectAddress")}
      </div>

      <div className="space-y-2">
        <Label htmlFor={id("comment")}>Описание задачи *</Label>
        <Textarea
          id={id("comment")}
          rows={4}
          required
          minLength={10}
          placeholder="Опишите суть задачи (от 10 символов): что нужно сделать, площадь, удобные сроки"
          className="text-base"
          value={comment}
          onChange={(event) => {
            setComment(event.target.value)
            clearFieldError("comment")
          }}
          onBlur={() => {
            if (!comment.trim()) return
            const check = validateMeaningfulText(comment, {
              minLength: 10,
              maxLength: 4000,
              tooShortMessage: "Опишите суть задачи (не короче 10 символов).",
              nonsenseMessage: "Опишите суть задачи осмысленным текстом (не короче 10 символов).",
            })
            if (!check.ok) setFieldErrors((cur) => ({ ...cur, comment: check.error }))
          }}
          {...invalid("comment")}
        />
        {fieldError("comment")}
      </div>

      <div className="space-y-2" data-testid="inquiry-attachments">
        <Label htmlFor={id("attachments")}>Вложения (необязательно)</Label>
        <input
          ref={fileInput}
          id={id("attachments")}
          type="file"
          multiple
          accept={INQUIRY_ATTACHMENT_EXTENSIONS.join(",")}
          className="hidden"
          tabIndex={-1}
          onChange={handleFiles}
          aria-describedby={id("attachments-hint")}
        />
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="min-h-11 w-full sm:w-auto"
          disabled={submitting || files.length >= INQUIRY_ATTACHMENT_LIMITS.maxFiles}
          onClick={() => fileInput.current?.click()}
        >
          <Paperclip className="h-4 w-4" />
          Выбрать файлы
        </Button>
        <p id={id("attachments-hint")} className="text-sm text-muted-foreground">
          {INQUIRY_ATTACHMENT_HINT}
        </p>
        {files.length > 0 ? (
          <ul className="space-y-2">
            {files.map((file) => (
              <li
                key={fileKey(file)}
                className="flex min-w-0 items-center justify-between gap-3 rounded-xl bg-card px-4 py-1 ring-1 ring-border"
              >
                <span className="min-w-0 flex-1 truncate text-sm" title={file.name}>
                  {file.name}
                </span>
                <span className="shrink-0 text-sm tabular-nums text-muted-foreground">{formatAttachmentSize(file.size)}</span>
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11 shrink-0"
                  disabled={submitting}
                  onClick={() => removeFile(file)}
                  aria-label={`Убрать файл ${file.name}`}
                >
                  Убрать
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
        {fileProblems.length > 0 ? (
          <div className="space-y-1 text-sm text-destructive" role="alert">
            {fileProblems.map((problem) => (
              <p key={problem}>{problem}</p>
            ))}
          </div>
        ) : null}
        {fieldError("attachments")}
      </div>

      {/* Ловушка для программ: поле скрыто от людей и вспомогательных технологий. */}
      <div aria-hidden="true" className="pointer-events-none absolute -left-[10000px] top-0 h-0 w-0 overflow-hidden opacity-0">
        <label htmlFor={id("trap")}>Не заполняйте это поле</label>
        <input
          id={id("trap")}
          name={INQUIRY_HONEYPOT_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={trap}
          onChange={(event) => setTrap(event.target.value)}
          className="h-0 w-0 opacity-0"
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
        <div className="flex items-start gap-2">
          <label
            htmlFor={id("consent")}
            data-checkbox-hit=""
            className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center"
          >
            <Checkbox
              id={id("consent")}
              aria-label="Согласен на обработку персональных данных"
              required
              checked={consent}
              onCheckedChange={(value) => setConsent(value === true)}
              {...invalid("consent")}
            />
          </label>
          <Label htmlFor={id("consent")} className="block min-w-0 pt-2.5 text-sm font-normal leading-relaxed">
            Согласен на обработку персональных данных оператором {siteConfig.legalName} согласно{" "}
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
          "min-h-12 w-full rounded-full bg-primary text-base text-primary-foreground sm:w-auto",
          "disabled:pointer-events-auto disabled:cursor-not-allowed disabled:opacity-60",
        )}
        disabled={submitting || !consent || (!token && !tokenFailed)}
        aria-describedby={submitHint ? id("submit-hint") : undefined}
      >
        {submitting ? (
          files.length > 0 ? "Отправка файлов…" : "Отправка…"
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
