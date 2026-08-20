"use client"

import { useState, type FormEvent } from "react"
import { useSearchParams } from "next/navigation"
import { CheckCircle2, Star } from "lucide-react"
import { Logo } from "@/components/marketing/header"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

const ratingOptions = [
  { value: 1, label: "Очень плохо" },
  { value: 2, label: "Плохо" },
  { value: 3, label: "Нормально" },
  { value: 4, label: "Хорошо" },
  { value: 5, label: "Отлично" },
]

export default function RateRequestPage() {
  const searchParams = useSearchParams()
  const requestId = searchParams.get("id")
  const token = searchParams.get("token")
  const [rating, setRating] = useState<number | null>(null)
  const [comment, setComment] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [isSubmitted, setIsSubmitted] = useState(false)
  const [error, setError] = useState("")

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError("")

    if (!requestId || !token) {
      setError("Ссылка для оценки недействительна.")
      return
    }

    if (rating === null) {
      setError("Выберите оценку от 1 до 5.")
      return
    }

    setIsLoading(true)
    try {
      const response = await fetch(`/api/requests/${encodeURIComponent(requestId)}/rating`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, rating, comment }),
      })
      const data = await response.json().catch(() => null)

      if (!response.ok) {
        setError(
          typeof data?.error === "string"
            ? data.error
            : "Не удалось сохранить оценку. Попробуйте позже."
        )
        return
      }

      setIsSubmitted(true)
    } catch {
      setError("Не удалось сохранить оценку. Проверьте соединение.")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="mb-8">
        <Logo />
      </div>

      <section className="w-full max-w-md rounded-3xl bg-card p-8 ring-1 ring-border sm:p-10">
        {isSubmitted ? (
          <div className="text-center">
            <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-accent">
              <CheckCircle2 className="h-8 w-8 text-accent-foreground" />
            </span>
            <h1 className="mt-5 font-display text-3xl">Спасибо за оценку</h1>
            <p className="mt-3 text-muted-foreground">
              Ваш отзыв поможет нам улучшать обслуживание.
            </p>
          </div>
        ) : (
          <>
            <p className="text-sm font-medium text-primary">Завершённая заявка</p>
            <h1 className="mt-2 font-display text-3xl">Как прошло обслуживание?</h1>
            <p className="mt-3 text-sm text-muted-foreground">
              Выберите оценку и, если хотите, оставьте комментарий. Форму можно отправить один раз.
            </p>

            <form onSubmit={handleSubmit} className="mt-7 space-y-6">
              <fieldset>
                <legend className="text-sm font-medium">Ваша оценка</legend>
                <div className="mt-3 grid grid-cols-5 gap-2" role="radiogroup" aria-label="Оценка качества">
                  {ratingOptions.map((option) => {
                    const selected = rating === option.value
                    return (
                      <Button
                        key={option.value}
                        type="button"
                        variant={selected ? "default" : "outline"}
                        className="h-14 flex-col gap-0 rounded-2xl px-2"
                        aria-pressed={selected}
                        aria-label={`${option.value}: ${option.label}`}
                        onClick={() => setRating(option.value)}
                      >
                        <Star
                          className={`h-4 w-4 ${selected ? "fill-current" : ""}`}
                          aria-hidden="true"
                        />
                        <span>{option.value}</span>
                      </Button>
                    )
                  })}
                </div>
                {rating !== null && (
                  <p className="mt-2 text-sm text-muted-foreground">{ratingOptions[rating - 1].label}</p>
                )}
              </fieldset>

              <div className="space-y-2">
                <Label htmlFor="comment">Комментарий</Label>
                <Textarea
                  id="comment"
                  placeholder="Что нам удалось хорошо? Что стоит улучшить?"
                  value={comment}
                  onChange={(event) => setComment(event.target.value)}
                />
              </div>

              {error && (
                <div className="rounded-xl border border-destructive/20 bg-destructive/5 px-4 py-3 text-sm text-destructive">
                  {error}
                </div>
              )}

              <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
                {isLoading ? "Сохранение…" : "Отправить оценку"}
              </Button>
            </form>
          </>
        )}
      </section>
    </main>
  )
}
