"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { Send, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { PhoneInput } from "@/components/forms/phone-input"
import {
  PUBLIC_FORM_HONEYPOT_FIELD,
  PUBLIC_FORM_STARTED_AT_FIELD,
  validateMeaningfulText,
  validateRussianPhone,
} from "@/lib/public-form-validation"
import { siteConfig } from "@/lib/site-config"

interface LeadFormProps {
  source: string
  /** id-префикс, чтобы формы на одной странице не конфликтовали label'ами */
  idPrefix?: string
}

/**
 * Форма обратной связи по ТЗ 3.1: «Имя», «Телефон», «Комментарий»,
 * обязательный чекбокс согласия (ФЗ-152), клиентская + серверная валидация и базовая антиспам-защита.
 */
export function LeadForm({ source, idPrefix = "lead" }: LeadFormProps) {
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [message, setMessage] = useState("")
  const [trap, setTrap] = useState("")
  const [consent, setConsent] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [error, setError] = useState("")
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const startedAtRef = useRef<number>(0)

  useEffect(() => {
    startedAtRef.current = Date.now()
  }, [])

  function clearFieldError(field: string) {
    setFieldErrors((current) => (current[field] ? { ...current, [field]: "" } : current))
  }

  function validateClient(): Record<string, string> {
    const errors: Record<string, string> = {}
    const nameCheck = validateMeaningfulText(name, {
      minLength: 2,
      maxLength: 120,
      minLetters: 2,
      tooShortMessage: "Укажите ваше имя (не короче 2 символов).",
    })
    if (!nameCheck.ok) errors.name = nameCheck.error

    const phoneCheck = validateRussianPhone(phone)
    if (!phoneCheck.ok) errors.phone = phoneCheck.error

    const messageCheck = validateMeaningfulText(message, {
      minLength: 10,
      maxLength: 4000,
      tooShortMessage: "Укажите, какое помещение вас интересует и на какой срок (не короче 10 символов).",
      nonsenseMessage: "Опишите ваш запрос по аренде осмысленным текстом (не короче 10 символов).",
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
      if (firstKey) document.getElementById(`${idPrefix}-${firstKey}`)?.focus()
      return
    }
    setIsLoading(true)
    setError("")
    setFieldErrors({})

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          name,
          phone,
          comment: message,
          consent: true,
          source,
          [PUBLIC_FORM_HONEYPOT_FIELD]: trap,
          [PUBLIC_FORM_STARTED_AT_FIELD]: startedAtRef.current || Date.now(),
        }),
      })
      clearTimeout(timer)

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setError(data.error || `Не удалось отправить заявку. Позвоните ${siteConfig.phone}.`)
        return
      }

      setIsSubmitted(true)
    } catch {
      setError(`Не удалось отправить заявку. Позвоните ${siteConfig.phone}.`)
    } finally {
      setIsLoading(false)
    }
  }

  if (isSubmitted) {
    return (
      <div className="flex flex-col items-center justify-center py-10 text-center" role="status">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent">
          <CheckCircle2 className="h-8 w-8 text-accent-foreground" aria-hidden="true" />
        </span>
        <h3 className="mt-5 font-display text-2xl">Заявка отправлена</h3>
        <p className="mt-2 max-w-xs text-muted-foreground">
          Мы перезвоним в рабочее время — обычно в течение часа.
        </p>
        <Button
          variant="outline"
          className="mt-7"
          onClick={() => {
            setIsSubmitted(false)
            setName("")
            setPhone("")
            setMessage("")
            setTrap("")
            setConsent(false)
            setFieldErrors({})
            setError("")
            startedAtRef.current = Date.now()
          }}
        >
          Отправить ещё одну
        </Button>
      </div>
    )
  }

  const invalidProps = (field: string) =>
    fieldErrors[field]
      ? { "aria-invalid": true as const, "aria-describedby": `${idPrefix}-${field}-error` }
      : {}

  return (
    <form onSubmit={handleSubmit} noValidate className="relative space-y-5 text-left">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-name`}>Имя *</Label>
          <Input
            id={`${idPrefix}-name`}
            autoComplete="name"
            placeholder="Иван"
            required
            value={name}
            onChange={(e) => {
              setName(e.target.value)
              clearFieldError("name")
            }}
            onBlur={() => {
              if (!name.trim()) return
              const check = validateMeaningfulText(name, {
                minLength: 2,
                maxLength: 120,
                minLetters: 2,
                tooShortMessage: "Укажите ваше имя (не короче 2 символов).",
              })
              if (!check.ok) setFieldErrors((cur) => ({ ...cur, name: check.error }))
            }}
            className="h-11 text-base"
            {...invalidProps("name")}
          />
          {fieldErrors.name ? (
            <p id={`${idPrefix}-name-error`} className="text-sm text-destructive">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-phone`}>Телефон *</Label>
          <PhoneInput
            id={`${idPrefix}-phone`}
            required
            value={phone}
            onChange={(value) => {
              setPhone(value)
              clearFieldError("phone")
            }}
            onBlur={() => {
              if (!phone.trim()) return
              const check = validateRussianPhone(phone)
              if (!check.ok) setFieldErrors((cur) => ({ ...cur, phone: check.error }))
            }}
            className="h-11 text-base"
            {...invalidProps("phone")}
          />
          {fieldErrors.phone ? (
            <p id={`${idPrefix}-phone-error`} className="text-sm text-destructive">
              {fieldErrors.phone}
            </p>
          ) : null}
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-message`}>Интерес и комментарий *</Label>
        <Textarea
          id={`${idPrefix}-message`}
          placeholder="Какое помещение ищете (офис, склад, торговля), желаемая площадь и срок аренды…"
          rows={4}
          required
          minLength={10}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value)
            clearFieldError("message")
          }}
          onBlur={() => {
            if (!message.trim()) return
            const check = validateMeaningfulText(message, {
              minLength: 10,
              maxLength: 4000,
              tooShortMessage: "Укажите, какое помещение вас интересует и на какой срок (не короче 10 символов).",
              nonsenseMessage: "Опишите ваш запрос по аренде осмысленным текстом (не короче 10 символов).",
            })
            if (!check.ok) setFieldErrors((cur) => ({ ...cur, message: check.error }))
          }}
          className="text-base"
          {...invalidProps("message")}
        />
        {fieldErrors.message ? (
          <p id={`${idPrefix}-message-error`} className="text-sm text-destructive">
            {fieldErrors.message}
          </p>
        ) : null}
      </div>

      <div
        aria-hidden="true"
        className="pointer-events-none absolute -left-[10000px] top-0 h-0 w-0 overflow-hidden opacity-0"
      >
        <label htmlFor={`${idPrefix}-trap`}>Не заполняйте это поле</label>
        <input
          id={`${idPrefix}-trap`}
          name={PUBLIC_FORM_HONEYPOT_FIELD}
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={trap}
          onChange={(e) => setTrap(e.target.value)}
          className="h-0 w-0 opacity-0"
        />
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {error}
        </div>
      )}

      <div className="flex items-start gap-2">
        <label
          htmlFor={`${idPrefix}-consent`}
          data-checkbox-hit=""
          className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center"
        >
          <Checkbox
            id={`${idPrefix}-consent`}
            aria-label="Согласен на обработку персональных данных"
            required
            checked={consent}
            onCheckedChange={(value) => setConsent(value === true)}
          />
        </label>
        <Label htmlFor={`${idPrefix}-consent`} className="block min-w-0 pt-2.5 text-sm font-normal leading-relaxed">
          Согласен на обработку персональных данных оператором {siteConfig.legalName} согласно{" "}
          <Link href="/privacy" target="_blank" className="text-primary underline underline-offset-4">
            политике конфиденциальности
          </Link>{" "}
          *
        </Label>
      </div>

      <Button type="submit" size="lg" className="min-h-12 w-full sm:w-auto" disabled={isLoading || !consent}>
        {isLoading ? (
          "Отправка…"
        ) : (
          <>
            <Send className="h-4 w-4" aria-hidden="true" />
            Оставить заявку
          </>
        )}
      </Button>
    </form>
  )
}
