"use client"

import { useState } from "react"
import Link from "next/link"
import { CheckCircle2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { PhoneInput } from "@/components/forms/phone-input"
import { siteConfig } from "@/lib/site-config"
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
}

/**
 * ТЗ 3.3: кнопка «Оставить заявку» на карточке объекта открывает форму
 * «Имя», «Телефон», «E-mail» + чекбокс согласия (ФЗ-152).
 */
export function PropertyRequestDialog({
  propertyTitle,
  propertyAddress,
  propertyId,
  compact = false,
}: PropertyRequestDialogProps) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [email, setEmail] = useState("")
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
        body: JSON.stringify({
          name,
          phone,
          email,
          premiseId: propertyId,
          comment: `Аренда «${propertyTitle}» (${propertyAddress}).`,
          consent: true,
          source: "property-request",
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

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (!next) {
          setIsSubmitted(false)
          setError("")
        }
      }}
    >
      <DialogTrigger asChild>
        <Button className={compact ? "min-h-12 px-5" : "min-h-14 w-full text-base"} size="lg">
          Оставить заявку
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        {isSubmitted ? (
          <div className="flex flex-col items-center py-6 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-full bg-accent">
              <CheckCircle2 className="h-8 w-8 text-accent-foreground" />
            </span>
            <DialogTitle className="mt-5 font-display text-2xl font-normal">
              Заявка отправлена
            </DialogTitle>
            <DialogDescription className="mt-2 max-w-xs">
              Менеджер свяжется с вами в рабочее время и договорится о показе.
            </DialogDescription>
            <Button className="mt-7" onClick={() => setOpen(false)}>
              Готово
            </Button>
          </div>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle className="font-display text-2xl font-normal">
                Заявка на аренду
              </DialogTitle>
              <DialogDescription>{propertyTitle}</DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="request-name">Имя *</Label>
                <Input
                  id="request-name"
                  placeholder="Иван"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="request-phone">Телефон *</Label>
                <PhoneInput
                  id="request-phone"
                  required
                  value={phone}
                  onChange={setPhone}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="request-email">Электронная почта</Label>
                <Input
                  id="request-email"
                  type="email"
                  placeholder="ivan@company.ru"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              {error && (
                <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  {error}
                </div>
              )}

              <div className="flex items-start gap-3">
                <Checkbox
                  id="request-consent"
                  required
                  checked={consent}
                  onCheckedChange={(value) => setConsent(value === true)}
                  className="mt-0.5"
                />
                <Label htmlFor="request-consent" className="block min-w-0 text-sm font-normal leading-relaxed">
                  Согласен на обработку персональных данных согласно{" "}
                  <Link
                    href="/privacy"
                    target="_blank"
                    className="text-primary underline underline-offset-4"
                  >
                    политике
                  </Link>{" "}
                  *
                </Label>
              </div>

              <Button type="submit" size="lg" className="w-full" disabled={isLoading || !consent}>
                {isLoading ? "Отправка…" : "Отправить заявку"}
              </Button>
            </form>
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}
