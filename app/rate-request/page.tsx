"use client"

import { Suspense, useState } from "react"
import { useSearchParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

function RateRequestForm() {
  const params = useSearchParams()
  const id = params.get("id") ?? ""
  const token = params.get("token") ?? ""
  const [rating, setRating] = useState(5)
  const [comment, setComment] = useState("")
  const [message, setMessage] = useState("")

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const response = await fetch(`/api/requests/${id}/rating`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, rating, comment }),
    })
    const data = await response.json().catch(() => ({})) as { message?: string; error?: string }
    setMessage(data.message || data.error || (response.ok ? "Спасибо за оценку." : "Не удалось отправить оценку."))
  }

  return (
    <main className="mx-auto max-w-lg space-y-6 p-6">
      <h1 className="font-display text-3xl text-foreground">Оценка заявки</h1>
      <form onSubmit={submit} className="grid gap-4 rounded-2xl border border-border p-6">
        <div className="grid gap-2">
          <Label htmlFor="rating">Оценка</Label>
          <select id="rating" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={rating} onChange={(e) => setRating(Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="comment">Комментарий</Label>
          <Textarea id="comment" value={comment} onChange={(e) => setComment(e.target.value)} />
        </div>
        <Button type="submit">Отправить</Button>
      </form>
      {message ? <p className="text-sm text-muted-foreground">{message}</p> : null}
    </main>
  )
}

export default function RateRequestPage() {
  return (
    <Suspense fallback={<main className="p-6">Загрузка…</main>}>
      <RateRequestForm />
    </Suspense>
  )
}
