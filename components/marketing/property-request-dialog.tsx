"use client"

import { useMemo, useRef, useState } from "react"
import Link from "next/link"
import { CalendarDays, CheckCircle2, Clock, RotateCcw } from "lucide-react"
import { toast } from "sonner"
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
  validatePublicEmail,
  validateRussianPhone,
} from "@/lib/public-form-validation"
import { siteConfig } from "@/lib/site-config"
import {
  VIEWING_TIME_SLOTS,
  formatViewingPreference,
  getUpcomingViewingDays,
  type ViewingTimeSlot,
} from "@/lib/viewing-schedule"
import { cn } from "@/lib/utils"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"

interface PropertyRequestDialogProps {
  propertyTitle: string
  propertyAddress: string
  propertyId?: string
  compact?: boolean
  triggerLabel?: string
  triggerVariant?: "default" | "outline"
  initialIntent?: string
}

/**
 * Запись на просмотр и заявка на аренду (ТЗ 3.3 + PR 2 P1-4):
 * - Этап 1: выбор удобного рабочего дня (10 дней по Asia/Novosibirsk без выходных) и интервала;
 * - Этап 2: контакты (Имя, Телефон, эл. почта) + согласие (ФЗ-152);
 * - Отправка в существующий /api/leads + тост sonner + доступное состояние ошибки role="alert".
 */
export function PropertyRequestDialog({
  propertyTitle,
  propertyAddress,
  propertyId,
  compact = false,
  triggerLabel = "Оставить заявку",
  triggerVariant = "default",
  initialIntent,
}: PropertyRequestDialogProps) {
  const [open, setOpen] = useState(false)
  const [selectedDayIso, setSelectedDayIso] = useState<string | null>(null)
  const [selectedSlot, setSelectedSlot] = useState<ViewingTimeSlot | null>(null)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
  const [comment, setComment] = useState("")
  const [trap, setTrap] = useState("")
  const [consent, setConsent] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [error, setError] = useState("")
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const openedAtRef = useRef<number>(0)

  const upcomingDays = useMemo(() => getUpcomingViewingDays(new Date(), 10), [])
  const selectedDay = useMemo(
    () => upcomingDays.find((d) => d.isoDate === selectedDayIso) ?? null,
    [selectedDayIso, upcomingDays],
  )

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

    if (email.trim()) {
      const emailCheck = validatePublicEmail(email)
      if (!emailCheck.ok) errors.email = emailCheck.error
    }

    const commentCheck = validateMeaningfulText(comment, {
      minLength: 10,
      maxLength: 2000,
      tooShortMessage: "Уточните ваш вопрос или цель аренды (не короче 10 символов).",
      nonsenseMessage: "Опишите ваш запрос по помещению осмысленным текстом (не короче 10 символов).",
    })
    if (!commentCheck.ok) errors.comment = commentCheck.error

    return errors
  }

  const submitLead = async () => {
    const errors = validateClient()
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      setError("Проверьте заполнение обязательных полей формы.")
      const firstKey = Object.keys(errors)[0]
      if (firstKey) document.getElementById(`request-${firstKey}`)?.focus()
      return
    }

    setIsLoading(true)
    setError("")
    setFieldErrors({})

    const viewingText = formatViewingPreference(selectedDay, selectedSlot)
    const intentPrefix = initialIntent ? `${initialIntent}: ` : "Аренда "
    const fullComment = [
      `${intentPrefix}«${propertyTitle}» (${propertyAddress}).`,
      viewingText,
      comment.trim(),
    ]
      .filter(Boolean)
      .join(" ")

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
          email,
          premiseId: propertyId,
          comment: fullComment,
          consent: true,
          source: "property-request",
          [PUBLIC_FORM_HONEYPOT_FIELD]: trap,
          [PUBLIC_FORM_STARTED_AT_FIELD]: openedAtRef.current || Date.now(),
        }),
      })
      clearTimeout(timer)

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setError(data.error || `Не удалось отправить заявку. Позвоните ${siteConfig.phone}.`)
        return
      }

      setIsSubmitted(true)
      toast.success("Заявка принята — менеджер свяжется в рабочее время")
    } catch {
      setError(`Не удалось отправить заявку. Позвоните ${siteConfig.phone}.`)
    } finally {
      setIsLoading(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    await submitLead()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) {
          openedAtRef.current = Date.now()
        } else {
          setIsSubmitted(false)
          setError("")
          setFieldErrors({})
          setTrap("")
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          variant={triggerVariant}
          className={compact ? "min-h-12 px-5" : "min-h-14 w-full text-base"}
          size="lg"
        >
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-x-hidden overflow-y-auto sm:max-w-lg">
        {isSubmitted ? (
          <div className="flex flex-col items-center py-6 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent">
              <CheckCircle2 className="h-8 w-8 text-accent-foreground" aria-hidden="true" />
            </span>
            <DialogTitle className="mt-5 font-display text-2xl font-normal">
              Заявка отправлена
            </DialogTitle>
            <DialogDescription className="mt-2 max-w-sm text-base leading-relaxed">
              Мы позвоним в рабочее время ({siteConfig.workHours}) и подтвердим детали просмотра.
            </DialogDescription>
            {selectedDay || selectedSlot ? (
              <p className="mt-3 rounded-xl border border-border bg-surface-1 px-4 py-2 text-sm text-foreground">
                {formatViewingPreference(selectedDay, selectedSlot)}
              </p>
            ) : null}
            <Button className="mt-7 min-h-11 px-8" onClick={() => setOpen(false)}>
              Готово
            </Button>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="font-display text-2xl font-normal">
                {initialIntent ? initialIntent : "Заявка на аренду"}
              </DialogTitle>
              <DialogDescription className="text-sm">
                {propertyTitle} · {propertyAddress}
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} noValidate className="relative min-w-0 space-y-5">
              {/* Шаг 1: выбор удобного дня и времени просмотра (Asia/Novosibirsk) */}
              {!initialIntent ? (
                <fieldset className="min-w-0 max-w-full space-y-3 overflow-hidden rounded-xl border border-border/80 bg-surface-1 p-3.5">
                  <legend className="px-1 text-sm font-semibold text-foreground">
                    1. Когда удобно посмотреть (необязательно)
                  </legend>

                  <div className="min-w-0 space-y-2">
                    <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                      <CalendarDays className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
                      Ближайшие рабочие дни (Новосибирск)
                    </p>
                    <div className="flex max-w-full gap-2 overflow-x-auto pb-1">
                      {upcomingDays.map((day) => {
                        const active = selectedDayIso === day.isoDate
                        return (
                          <button
                            key={day.isoDate}
                            type="button"
                            aria-pressed={active}
                            aria-label={day.fullLabel}
                            onClick={() =>
                              setSelectedDayIso((cur) => (cur === day.isoDate ? null : day.isoDate))
                            }
                            className={cn(
                              "min-h-12 shrink-0 rounded-xl border px-3 text-sm font-medium tabular-nums transition-[background-color,border-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                              active
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-surface-3 text-foreground hover:border-primary/45",
                            )}
                          >
                            {day.shortLabel}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <p className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                      <Clock className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
                      Интервал времени
                    </p>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {VIEWING_TIME_SLOTS.map((slot) => {
                        const active = selectedSlot === slot
                        return (
                          <button
                            key={slot}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setSelectedSlot((cur) => (cur === slot ? null : slot))}
                            className={cn(
                              "min-h-11 rounded-xl border px-2 text-sm font-medium tabular-nums transition-[background-color,border-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-ring",
                              active
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-surface-3 text-foreground hover:border-primary/45",
                            )}
                          >
                            {slot}
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  <p className="text-[13px] text-muted-foreground">
                    Это предпочтение — менеджер подтвердит точное время звонком.
                  </p>
                </fieldset>
              ) : null}

              {/* Шаг 2: контактные данные */}
              <div className="space-y-3.5">
                {!initialIntent ? (
                  <p className="text-sm font-semibold text-foreground">2. Контактные данные</p>
                ) : null}
                <div className="space-y-1.5">
                  <Label htmlFor="request-name">Имя *</Label>
                  <Input
                    id="request-name"
                    autoComplete="name"
                    placeholder="Иван"
                    required
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value)
                      clearFieldError("name")
                    }}
                    aria-invalid={fieldErrors.name ? true : undefined}
                    aria-describedby={fieldErrors.name ? "request-name-error" : undefined}
                    className="h-11 text-base"
                  />
                  {fieldErrors.name ? (
                    <p id="request-name-error" className="text-sm text-destructive">
                      {fieldErrors.name}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="request-phone">Телефон *</Label>
                  <PhoneInput
                    id="request-phone"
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
                    aria-invalid={fieldErrors.phone ? true : undefined}
                    aria-describedby={fieldErrors.phone ? "request-phone-error" : undefined}
                    className="h-11 text-base"
                  />
                  {fieldErrors.phone ? (
                    <p id="request-phone-error" className="text-sm text-destructive">
                      {fieldErrors.phone}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="request-email">Электронная почта</Label>
                  <Input
                    id="request-email"
                    type="email"
                    autoComplete="email"
                    placeholder="ivan@company.ru"
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value)
                      clearFieldError("email")
                    }}
                    onBlur={() => {
                      if (!email.trim()) return
                      const check = validatePublicEmail(email)
                      if (!check.ok) setFieldErrors((cur) => ({ ...cur, email: check.error }))
                    }}
                    aria-invalid={fieldErrors.email ? true : undefined}
                    aria-describedby={fieldErrors.email ? "request-email-error" : undefined}
                    className="h-11 text-base"
                  />
                  {fieldErrors.email ? (
                    <p id="request-email-error" className="text-sm text-destructive">
                      {fieldErrors.email}
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="request-comment">Комментарий / цель аренды *</Label>
                  <Textarea
                    id="request-comment"
                    rows={3}
                    required
                    minLength={10}
                    placeholder="Например: планируем аренду под офис, уточнить условия и договориться о просмотре"
                    value={comment}
                    onChange={(e) => {
                      setComment(e.target.value)
                      clearFieldError("comment")
                    }}
                    onBlur={() => {
                      if (!comment.trim()) return
                      const check = validateMeaningfulText(comment, {
                        minLength: 10,
                        maxLength: 2000,
                        tooShortMessage: "Уточните ваш вопрос или цель аренды (не короче 10 символов).",
                        nonsenseMessage: "Опишите ваш запрос по помещению осмысленным текстом (не короче 10 символов).",
                      })
                      if (!check.ok) setFieldErrors((cur) => ({ ...cur, comment: check.error }))
                    }}
                    aria-invalid={fieldErrors.comment ? true : undefined}
                    aria-describedby={fieldErrors.comment ? "request-comment-error" : undefined}
                    className="text-base"
                  />
                  {fieldErrors.comment ? (
                    <p id="request-comment-error" className="text-sm text-destructive">
                      {fieldErrors.comment}
                    </p>
                  ) : null}
                </div>
              </div>

              <div
                aria-hidden="true"
                className="pointer-events-none absolute -left-[10000px] top-0 h-0 w-0 overflow-hidden opacity-0"
              >
                <label htmlFor="request-trap">Не заполняйте это поле</label>
                <input
                  id="request-trap"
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
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive"
                >
                  <span>{error}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11"
                    onClick={() => void submitLead()}
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Повторить
                  </Button>
                </div>
              ) : null}

              <div className="flex items-start gap-2">
                <label
                  htmlFor="request-consent"
                  data-checkbox-hit=""
                  className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center"
                >
                  <Checkbox
                    id="request-consent"
                    aria-label="Согласен на обработку персональных данных"
                    required
                    checked={consent}
                    onCheckedChange={(value) => setConsent(value === true)}
                  />
                </label>
                <Label
                  htmlFor="request-consent"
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
                className="min-h-12 w-full text-base"
                disabled={isLoading || !consent}
              >
                {isLoading ? "Отправка…" : "Отправить заявку"}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
