"use client"

import { useState } from "react"
import Link from "next/link"
import { Send, CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { PhoneInput } from "@/components/forms/phone-input"
import { siteConfig } from "@/lib/site-config"

interface LeadFormProps {
  source: string
  /** id-префикс, чтобы формы на одной странице не конфликтовали label'ами */
  idPrefix?: string
}

/**
 * Форма обратной связи по ТЗ 3.1: «Имя», «Телефон», «Комментарий»,
 * обязательный чекбокс согласия (ФЗ-152), уведомление об успешной отправке.
 */
export function LeadForm({ source, idPrefix = "lead" }: LeadFormProps) {
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [message, setMessage] = useState("")
  const [consent, setConsent] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [error, setError] = useState("")

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    setIsLoading(true)
    setError("")

    try {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 10000)
      const response = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ name, phone, comment: message, consent: true, source }),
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
      <div className="flex flex-col items-center justify-center py-10 text-center">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent">
          <CheckCircle2 className="h-8 w-8 text-accent-foreground" />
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
            setConsent(false)
          }}
        >
          Отправить ещё одну
        </Button>
      </div>
    )
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 text-left">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-name`}>Имя *</Label>
          <Input
            id={`${idPrefix}-name`}
            placeholder="Иван"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-11 text-base"
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${idPrefix}-phone`}>Телефон *</Label>
          <PhoneInput
            id={`${idPrefix}-phone`}
            required
            value={phone}
            onChange={setPhone}
            className="h-11 text-base"
          />
        </div>
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${idPrefix}-message`}>Комментарий *</Label>
        <Textarea
          id={`${idPrefix}-message`}
          placeholder="Какое помещение ищете, на какой срок…"
          rows={4}
          required
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>

      {error && (
        <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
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
          Согласен на обработку персональных данных согласно{" "}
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
            <Send className="h-4 w-4" />
            Оставить заявку
          </>
        )}
      </Button>
    </form>
  )
}
