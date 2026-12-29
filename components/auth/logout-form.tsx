"use client"

import type { ReactNode } from "react"
import { clearUketroLocalStorage } from "@/lib/auth/client-storage"

export function LogoutForm({
  action = "/logout",
  className,
  children,
}: {
  action?: string
  className?: string
  children: ReactNode
}) {
  return (
    <form
      action={action}
      method="get"
      className={className}
      onSubmit={() => {
        clearUketroLocalStorage()
      }}
    >
      {children}
    </form>
  )
}
