"use client"

import { useEffect } from "react"

const CREDENTIALS: Record<string, { email: string; password: string }> = {
  admin: { email: "admin@etro.local", password: "admin" },
  tenant: { email: "tenant@etro.local", password: "tenant" },
  landlord: { email: "landlord@etro.local", password: "owner" },
}

interface OverviewExportClientProps {
  role: string
  nextPath: string
}

export function OverviewExportClient({ role, nextPath }: OverviewExportClientProps) {
  useEffect(() => {
    const credentials = CREDENTIALS[role]

    if (!credentials) {
      window.location.replace("/")
      return
    }

    const signIn = async () => {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify(credentials),
      })

      if (!response.ok) {
        window.location.replace("/")
        return
      }

      // Разрешаем только внутренние пути, чтобы исключить open redirect
      const isInternalPath = nextPath.startsWith("/") && !nextPath.startsWith("//")
      window.location.replace(isInternalPath ? nextPath : "/dashboard")
    }

    void signIn()
  }, [nextPath, role])

  return (
    <div className="flex min-h-screen items-center justify-center bg-background text-sm text-muted-foreground">
      Подготовка кабинета для экспорта...
    </div>
  )
}
