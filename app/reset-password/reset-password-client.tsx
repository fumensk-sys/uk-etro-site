"use client"

import { useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Logo } from "@/components/marketing/header"

type View = "form" | "invalid" | "success" | "validation"

let consumedHash: string | undefined

function consumeResetToken() {
  if (consumedHash !== undefined) return consumedHash
  if (typeof window === "undefined") return ""
  const hash = window.location.hash
  consumedHash = hash.startsWith("#token=") ? decodeURIComponent(hash.slice("#token=".length)) : ""
  if (hash) window.history.replaceState(null, "", window.location.pathname)
  return consumedHash
}

export function ResetPasswordClient() {
  if (typeof window !== "undefined") {
    consumeResetToken()
  }
  const [view, setView] = useState<View>("form")
  const [password, setPassword] = useState("")
  const [isLoading, setIsLoading] = useState(false)

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const token = consumeResetToken()
    if (password.length < 12) {
      setView("validation")
      return
    }
    if (!token) {
      setView("invalid")
      return
    }
    setIsLoading(true)
    try {
      const response = await fetch("/api/auth/password-reset/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ token, password }),
      })
      if (!response.ok) {
        setView("invalid")
        return
      }
      consumedHash = ""
      setView("success")
    } catch {
      setView("invalid")
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center px-4 py-10">
      <div className="mb-8">
        <Logo />
      </div>
      <div className="w-full max-w-md rounded-3xl bg-card p-8 ring-1 ring-border sm:p-10">
        {view === "success" ? (
          <>
            <h1 className="font-display text-3xl">Пароль обновлён</h1>
            <p className="mt-3 text-muted-foreground">Войдите с новым паролем. Предыдущие сессии отозваны.</p>
            <Button className="mt-8 w-full" asChild>
              <Link href="/login">Войти</Link>
            </Button>
          </>
        ) : view === "invalid" ? (
          <>
            <h1 className="font-display text-3xl">Ссылка недействительна</h1>
            <p className="mt-3 text-muted-foreground">
              Запросите восстановление ещё раз. Причина отказа не уточняется.
            </p>
            <Button className="mt-8 w-full" asChild>
              <Link href="/forgot-password">Запросить ссылку</Link>
            </Button>
          </>
        ) : (
          <>
            <h1 className="font-display text-3xl">Новый пароль</h1>
            <p className="mt-2 text-sm text-muted-foreground">Минимум 12 символов.</p>
            <form onSubmit={handleSubmit} className="mt-7 space-y-5">
              <div className="space-y-2">
                <Label htmlFor="password">Новый пароль</Label>
                <Input
                  id="password"
                  type="password"
                  autoComplete="new-password"
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value)
                    if (view === "validation") setView("form")
                  }}
                  required
                />
              </div>
              {view === "validation" ? (
                <p className="text-sm text-destructive">Пароль должен содержать не менее 12 символов.</p>
              ) : null}
              <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
                {isLoading ? "Сохранение…" : "Сохранить пароль"}
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  )
}
