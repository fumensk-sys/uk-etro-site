"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { readErrorResponse } from "@/lib/employee/client-errors"
import { useOnline } from "./use-online"

function newKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/** Возврат выполненного задания на доработку руководителем (ТЗ 3.2.2): причина обязательна. */
export function ReturnSheet({ taskId, subject }: { taskId: string; subject: string }) {
  const router = useRouter()
  const online = useOnline()
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState<string | null>(null)
  const ready = reason.trim().length >= 5

  async function submit() {
    const attempt = key ?? newKey()
    setKey(attempt)
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/employee/team/tasks/${encodeURIComponent(taskId)}/return`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim(), idempotencyKey: attempt }),
      })
      if (!response.ok) {
        setError(await readErrorResponse(response, "Не удалось вернуть задание."))
        if (response.status === 409) router.refresh()
        return
      }
      setKey(null)
      setOpen(false)
      router.refresh()
    } catch {
      setError("Нет связи. Повторите — возврат не задвоится.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="h-10 gap-1.5"
        data-testid="task-return"
        // У каждой карточки «Выполненных» своя кнопка: в имени — тема задания (ревью чата 7, п. 13).
        aria-label={`Вернуть на доработку: ${subject}`}
        onClick={() => {
          setReason("")
          setError(null)
          setKey(null)
          setOpen(true)
        }}
      >
        <Undo2 className="h-4 w-4" aria-hidden />
        Вернуть на доработку
      </Button>
      <Sheet open={open} onOpenChange={(value) => !value && !busy && setOpen(false)}>
        <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-2xl">
          <form
            className="flex flex-col gap-4 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
            onSubmit={(event) => {
              event.preventDefault()
              if (ready) void submit()
            }}
          >
            <SheetHeader className="px-0">
              <SheetTitle>Вернуть на доработку</SheetTitle>
              <SheetDescription>{subject}. Исполнитель увидит причину в карточке задания и получит уведомление.</SheetDescription>
            </SheetHeader>
            <div className="space-y-1.5">
              <Label htmlFor={`return-reason-${taskId}`}>Что нужно доделать</Label>
              <Textarea id={`return-reason-${taskId}`} rows={3} value={reason} onChange={(event) => setReason(event.target.value)} />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {!ready && <p className="text-sm text-muted-foreground">Опишите причину, не короче 5 символов.</p>}
            {!online && <p className="text-sm text-destructive">Нет связи. Отправьте, когда сеть вернётся.</p>}
            <Button type="submit" data-testid="task-return-submit" className="h-12 text-base" disabled={!ready || busy || !online}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {busy ? "Отправляется…" : error ? "Повторить отправку" : "Вернуть на доработку"}
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
