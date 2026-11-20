"use client"

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"

const WAIT_HINT = "Идёт сохранение, дождитесь ответа сервера."

/**
 * Окно с формой для экранов приборов, начислений и доступности помещений: снизу на телефоне,
 * по центру на компьютере. Нативный модальный <dialog> (showModal): браузер сам делает
 * страницу под окном недоступной, держит фокус внутри, закрывает по Esc и жесту «назад» и
 * возвращает фокус на кнопку, которая открыла окно. Окно открыто, пока компонент смонтирован.
 *
 * Пока идёт сохранение, Esc и «назад» окно не закрывают, а окно объясняет почему. Повторный
 * Esc без действия пользователя браузер отменить не даёт: тогда окно закрывается, сохранение
 * продолжается, при ошибке окно открывается снова с ней и введёнными данными, при успехе
 * экран закрывает его сам.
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
  const closedWhileSaving = useRef(false)
  const [waitHint, setWaitHint] = useState(false)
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

  // Окно закрыли во время сохранения, сервер ответил: ошибку показать, иначе закрыть и для экрана.
  useEffect(() => {
    if (saving || !closedWhileSaving.current) return
    closedWhileSaving.current = false
    const dialog = ref.current
    if (!dialog || dialog.open) return
    if (error) dialog.showModal()
    else onClose()
  }, [saving, error, onClose])

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      aria-describedby={subtitle ? subtitleId : undefined}
      onCancel={(event) => {
        if (!saving) return
        // Ответ сервера ещё не пришёл: закрытое окно не показало бы ошибку сохранения.
        event.preventDefault()
        setWaitHint(true)
      }}
      // Esc или жест «назад» закрыли окно: состояние экрана следует за ним. Событие close
      // приходит задачей: в dev (StrictMode) оно от первого close() приходит уже после
      // повторного showModal(), открытое окно его пропускает.
      onClose={() => {
        if (unmounting.current || ref.current?.open) return
        if (saving) {
          closedWhileSaving.current = true
          return
        }
        onClose()
      }}
      className="m-0 mt-auto max-h-none w-full max-w-none overscroll-contain border-0 bg-transparent p-3 text-foreground backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-black/40 sm:m-auto sm:max-w-lg"
    >
      <form
        className="max-h-[92vh] w-full min-w-0 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-border bg-card p-4 shadow-lg"
        aria-label={title}
        onSubmit={(event) => {
          event.preventDefault()
          setWaitHint(false)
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
          {/* Живая область всегда в документе: экранный диктор прочитает подсказку, когда она появится. */}
          <p role="status" className="text-sm text-muted-foreground">
            {saving && waitHint ? WAIT_HINT : ""}
          </p>
        </div>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        {children}
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button type="submit" size="lg" disabled={saving || submitDisabled}>
            {saving ? "Сохраняю…" : submitLabel}
          </Button>
          <Button type="button" variant="outline" size="lg" disabled={saving} onClick={onClose}>
            Отмена
          </Button>
        </div>
      </form>
    </dialog>
  )
}

export const selectClass =
  "h-11 w-full min-w-0 rounded-lg border border-input bg-card px-3 text-base shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-sm"
