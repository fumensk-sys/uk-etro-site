"use client"

import type { ReactNode } from "react"
import { Button } from "@/components/ui/button"

/** Окно с формой для экранов приборов и начислений: снизу на телефоне, по центру на компьютере. */
export function MeterModal({
  title,
  subtitle,
  error,
  saving,
  submitLabel = "Сохранить",
  submitDisabled,
  onClose,
  onSubmit,
  children,
}: {
  title: string
  subtitle?: string
  error?: string
  saving?: boolean
  submitLabel?: string
  submitDisabled?: boolean
  onClose: () => void
  onSubmit: () => void
  children: ReactNode
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
      <form
        className="max-h-[92vh] w-full min-w-0 max-w-lg space-y-3 overflow-y-auto rounded-2xl border border-border bg-background p-4"
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div>
          <h2 className="font-medium">{title}</h2>
          {subtitle ? <p className="text-sm text-muted-foreground">{subtitle}</p> : null}
        </div>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        {children}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" disabled={saving || submitDisabled}>
            {saving ? "Сохраняю…" : submitLabel}
          </Button>
          <Button type="button" variant="outline" onClick={onClose}>
            Отмена
          </Button>
        </div>
      </form>
    </div>
  )
}

export const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
