"use client"

import { useId, useLayoutEffect, useRef, type ReactNode } from "react"
import { Button } from "@/components/ui/button"

/**
 * Окно с формой для экранов приборов, начислений и доступности помещений: снизу на телефоне,
 * по центру на компьютере. Нативный модальный <dialog> (showModal): браузер сам делает
 * страницу под окном недоступной, держит фокус внутри, закрывает по Esc и жесту «назад» и
 * возвращает фокус на кнопку, которая открыла окно. Окно открыто, пока компонент смонтирован.
 */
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
  const ref = useRef<HTMLDialogElement>(null)
  const unmounting = useRef(false)
  const titleId = useId()
  const subtitleId = useId()

  // Layout-эффект: при размонтировании окно закрывается, пока оно ещё в документе, — так
  // браузер вернёт фокус на кнопку, которая его открыла.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    unmounting.current = false
    if (!dialog.open) dialog.showModal()
    return () => {
      unmounting.current = true
      if (dialog.open) dialog.close()
    }
  }, [])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      // Esc или жест «назад» закрыли окно: состояние экрана следует за ним.
      onClose={() => {
        if (!unmounting.current) onClose()
      }}
      className="m-0 mt-auto max-h-none w-full max-w-none overscroll-contain border-0 bg-transparent p-3 text-foreground backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/40 sm:m-auto sm:max-w-lg"
    >
      <form
        className="max-h-[92vh] w-full min-w-0 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-background p-4"
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div>
          <h2 id={titleId} className="font-medium">
            {title}
          </h2>
          {subtitle ? (
            <p id={subtitleId} className="text-sm text-muted-foreground">
              {subtitle}
            </p>
          ) : null}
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
    </dialog>
  )
}

export const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
