"use client"

import { useState, type ReactNode } from "react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"

type ConfirmActionButtonProps = {
  /** Подпись кнопки в таблице. */
  triggerLabel: string
  /** Вопрос в окне подтверждения. */
  title: string
  description?: ReactNode
  confirmLabel?: string
  onConfirm: () => void | Promise<void>
  disabled?: boolean
  className?: string
  "data-testid"?: string
}

/**
 * Опасное действие через подтверждение («В архив», «Деактивировать»): случайный клик
 * при сдвиге таблицы ничего не меняет, пока человек не нажмёт кнопку в окне.
 */
export function ConfirmActionButton({
  triggerLabel,
  title,
  description,
  confirmLabel,
  onConfirm,
  disabled,
  className,
  "data-testid": testId,
}: ConfirmActionButtonProps) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  async function confirm() {
    setBusy(true)
    try {
      await onConfirm()
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => (busy ? undefined : setOpen(next))}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" className={className} disabled={disabled} data-testid={testId}>
          {triggerLabel}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel>
          <AlertDialogAction
            disabled={busy}
            onClick={(event) => {
              event.preventDefault()
              void confirm()
            }}
          >
            {busy ? "Выполняется…" : (confirmLabel ?? triggerLabel)}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
