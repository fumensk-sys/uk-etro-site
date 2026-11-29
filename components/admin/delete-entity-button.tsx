"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Trash2 } from "lucide-react"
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

type DeleteEntityButtonProps = {
  /** Полный адрес API-удаления, например `/api/inquiries/<id>`. */
  endpoint: string
  /** Что удаляем — попадает в подтверждение: «Удалить обращение № 12 …». */
  entityLabel: string
  /** Куда вернуться после удаления (со страницы объекта). */
  redirectTo?: string
  onDeleted?: () => void
  triggerLabel?: string
  size?: "sm" | "default" | "lg"
  className?: string
  "data-testid"?: string
}

/**
 * Кнопка полного удаления сущности для роли ADMIN: подтверждение, запрос DELETE,
 * обновление списка или переход. Права проверяет сервер (404 остальным ролям).
 */
export function DeleteEntityButton({
  endpoint,
  entityLabel,
  redirectTo,
  onDeleted,
  triggerLabel = "Удалить",
  size = "sm",
  className,
  "data-testid": testId,
}: DeleteEntityButtonProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  async function remove() {
    setBusy(true)
    setError("")
    try {
      const response = await fetch(endpoint, { method: "DELETE", credentials: "include" })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error || "Не удалось удалить. Попробуйте ещё раз.")
        return
      }
      setOpen(false)
      if (redirectTo) router.push(redirectTo)
      else router.refresh()
      onDeleted?.()
    } catch {
      setError("Нет связи с сервером. Повторите попытку.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return
        setOpen(next)
        if (!next) setError("")
      }}
    >
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size={size} className={className} data-testid={testId}>
          <Trash2 aria-hidden="true" />
          {triggerLabel}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Удалить без возможности восстановления?</AlertDialogTitle>
          <AlertDialogDescription>
            {entityLabel}. Все прикреплённые файлы, история и связи будут удалены. Действие записывается в журнал.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Отмена</AlertDialogCancel>
          <AlertDialogAction
            className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            disabled={busy}
            onClick={(event) => {
              event.preventDefault()
              void remove()
            }}
          >
            {busy ? "Удаление…" : "Удалить"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
