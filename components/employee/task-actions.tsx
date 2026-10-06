"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { ACTION_LABELS, OTHER_REASON, PAUSE_REASONS, type EmployeeAction } from "@/lib/employee/actions"
import { cn } from "@/lib/utils"
import { useOnline } from "./use-online"

type Acceptance = "ACCEPTED" | "ABSENT" | "REFUSED"

type FormState = {
  reason: string
  comment: string
  acceptance: Acceptance
  firstName: string
  lastName: string
  acceptedAt: string
  acceptanceReason: string
}

const emptyForm: FormState = {
  reason: "",
  comment: "",
  acceptance: "ACCEPTED",
  firstName: "",
  lastName: "",
  acceptedAt: "",
  acceptanceReason: "",
}

// Действия с формой открывают нижнюю панель, остальные отправляются сразу.
const WITH_FORM: EmployeeAction[] = ["pause", "submit_for_approval", "complete"]

function newKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function localNow() {
  const now = new Date()
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset())
  return now.toISOString().slice(0, 16)
}

function payloadFor(action: EmployeeAction, form: FormState): Record<string, unknown> {
  if (action === "pause") return { reason: form.reason, comment: form.comment.trim() || undefined }
  if (action === "submit_for_approval") return { comment: form.comment.trim() }
  if (action === "complete") {
    if (form.acceptance === "ACCEPTED") {
      return {
        acceptance: "ACCEPTED",
        acceptedByName: `${form.firstName.trim()} ${form.lastName.trim()}`,
        acceptedAt: form.acceptedAt ? new Date(form.acceptedAt).toISOString() : undefined,
        comment: form.comment.trim() || undefined,
      }
    }
    return { acceptance: form.acceptance, acceptanceReason: form.acceptanceReason.trim(), comment: form.comment.trim() || undefined }
  }
  return {}
}

function missingFields(action: EmployeeAction, form: FormState): string[] {
  const out: string[] = []
  if (action === "pause") {
    if (!form.reason) out.push("причина")
    else if (form.reason === OTHER_REASON && form.comment.trim().length < 5) out.push("комментарий")
  }
  if (action === "submit_for_approval" && form.comment.trim().length < 5) out.push("описание дополнительных работ")
  if (action === "complete") {
    if (form.acceptance === "ACCEPTED") {
      if (!form.firstName.trim()) out.push("имя принимающего")
      if (!form.lastName.trim()) out.push("фамилия принимающего")
      if (!form.acceptedAt) out.push("дата и время")
    } else if (form.acceptanceReason.trim().length < 5) out.push("причина")
  }
  return out
}

async function readError(response: Response) {
  const data = (await response.json().catch(() => ({}))) as { error?: string; details?: Array<{ message: string }> }
  const details = data.details?.map((item) => item.message).join(", ")
  return [data.error, details].filter(Boolean).join(" ") || "Не удалось выполнить действие."
}

export function TaskActions({ taskId, actions, completionHint }: { taskId: string; actions: EmployeeAction[]; completionHint?: string }) {
  const router = useRouter()
  const online = useOnline()
  const [open, setOpen] = useState<EmployeeAction | null>(null)
  const [form, setForm] = useState<FormState>(emptyForm)
  const [busy, setBusy] = useState<EmployeeAction | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Один ключ на намерение: повтор после сбоя связи отправляет тот же ключ и не создаёт дубликат.
  const [pending, setPending] = useState<{ action: EmployeeAction; key: string } | null>(null)

  if (actions.length === 0) return null

  async function submit(action: EmployeeAction) {
    const attempt = pending && pending.action === action ? pending : { action, key: newKey() }
    setPending(attempt)
    setBusy(action)
    setError(null)
    try {
      const response = await fetch(`/api/employee/tasks/${encodeURIComponent(taskId)}/actions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, idempotencyKey: attempt.key, payload: payloadFor(action, form) }),
      })
      if (!response.ok) {
        setError(await readError(response))
        return
      }
      setPending(null)
      setOpen(null)
      setForm(emptyForm)
      router.refresh()
    } catch {
      setError("Нет связи. Проверьте интернет и повторите — действие не задвоится.")
    } finally {
      setBusy(null)
    }
  }

  function start(action: EmployeeAction) {
    setError(null)
    if (WITH_FORM.includes(action)) {
      setForm({ ...emptyForm, acceptedAt: action === "complete" ? localNow() : "" })
      setOpen(action)
      return
    }
    void submit(action)
  }

  const [primary, ...secondary] = actions
  const missing = open ? missingFields(open, form) : []
  const field = (key: keyof FormState) => (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setForm({ ...form, [key]: event.target.value })

  return (
    <>
      <div data-testid="task-actions" className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 -mx-4 border-t border-border bg-background/95 px-4 py-3 backdrop-blur">
        {!online && <p className="mb-2 text-sm text-muted-foreground">Нет связи: действия станут доступны, когда сеть вернётся.</p>}
        {error && !open && (
          <p role="alert" className="mb-2 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button type="button" data-testid={`task-action-${primary}`} className="h-12 w-full text-base" disabled={busy !== null || !online} onClick={() => start(primary)}>
          {busy === primary && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
          {error && !open && pending?.action === primary ? "Повторить" : ACTION_LABELS[primary]}
        </Button>
        {secondary.length > 0 && (
          <div className="mt-2 grid grid-cols-2 gap-2">
            {secondary.map((action) => (
              <Button
                key={action}
                type="button"
                data-testid={`task-action-${action}`}
                variant="outline"
                className="h-auto min-h-11 min-w-0 whitespace-normal px-2 py-2 leading-tight"
                disabled={busy !== null || !online}
                onClick={() => start(action)}
              >
                {busy === action && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {ACTION_LABELS[action]}
              </Button>
            ))}
          </div>
        )}
      </div>

      <Sheet open={open !== null} onOpenChange={(value) => !value && busy === null && setOpen(null)}>
        <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-2xl">
          {open && (
            <form
              className="flex flex-col gap-4 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
              onSubmit={(event) => {
                event.preventDefault()
                if (missing.length === 0) void submit(open)
              }}
            >
              <SheetHeader className="px-0">
                <SheetTitle>{ACTION_LABELS[open]}</SheetTitle>
                <SheetDescription>
                  {open === "pause" && "Задание перейдёт в статус «Приостановлена». Причина сохранится в истории и будет видна руководителю."}
                  {open === "submit_for_approval" &&
                    "Платные работы уходят в договорной отдел и до решения не выполняются. После решения задание вернётся к вам."}
                  {open === "complete" && "Укажите, кто принял работу. Если принимающего нет или он отказался, результат уйдёт ответственному сотруднику УК."}
                </SheetDescription>
              </SheetHeader>

              {open === "pause" && (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">Причина</legend>
                  {PAUSE_REASONS.map((reason) => (
                    <label
                      key={reason}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-xl border px-3 text-sm",
                        form.reason === reason ? "border-primary bg-accent" : "border-border",
                      )}
                    >
                      <input type="radio" name="pause-reason" value={reason} checked={form.reason === reason} onChange={() => setForm({ ...form, reason })} />
                      {reason}
                    </label>
                  ))}
                </fieldset>
              )}

              {open === "complete" && (
                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-medium">Приёмка</legend>
                  {(
                    [
                      ["ACCEPTED", "Работу принял представитель на объекте"],
                      ["ABSENT", "Принимающего нет на месте"],
                      ["REFUSED", "Принимающий отказался принять"],
                    ] as const
                  ).map(([value, label]) => (
                    <label
                      key={value}
                      className={cn(
                        "flex min-h-12 items-center gap-3 rounded-xl border px-3 text-sm",
                        form.acceptance === value ? "border-primary bg-accent" : "border-border",
                      )}
                    >
                      <input type="radio" name="acceptance" value={value} checked={form.acceptance === value} onChange={() => setForm({ ...form, acceptance: value })} />
                      {label}
                    </label>
                  ))}
                </fieldset>
              )}

              {open === "complete" && form.acceptance === "ACCEPTED" && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="acceptor-first">Имя принимающего</Label>
                    <Input id="acceptor-first" autoComplete="off" value={form.firstName} onChange={field("firstName")} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="acceptor-last">Фамилия</Label>
                    <Input id="acceptor-last" autoComplete="off" value={form.lastName} onChange={field("lastName")} />
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="accepted-at">Дата и время приёмки</Label>
                    <Input id="accepted-at" type="datetime-local" value={form.acceptedAt} onChange={field("acceptedAt")} />
                  </div>
                </div>
              )}

              {open === "complete" && form.acceptance !== "ACCEPTED" && (
                <div className="space-y-1.5">
                  <Label htmlFor="acceptance-reason">Причина</Label>
                  <Textarea id="acceptance-reason" rows={3} value={form.acceptanceReason} onChange={field("acceptanceReason")} />
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="action-comment">
                  {open === "submit_for_approval" ? "Какие работы нужны и почему они платные" : "Комментарий"}
                  {open !== "submit_for_approval" && !(open === "pause" && form.reason === OTHER_REASON) && (
                    <span className="font-normal text-muted-foreground"> (необязательно)</span>
                  )}
                </Label>
                <Textarea id="action-comment" rows={3} value={form.comment} onChange={field("comment")} />
              </div>

              {open === "complete" && completionHint && <p className="text-sm text-muted-foreground">{completionHint}</p>}
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {missing.length > 0 && <p className="text-sm text-muted-foreground">Осталось: {missing.join(", ")}.</p>}
              {!online && <p className="text-sm text-destructive">Нет связи. Введённые данные сохранятся в форме, отправьте их, когда сеть вернётся.</p>}
              <Button type="submit" data-testid="task-action-submit" className="h-12 text-base" disabled={missing.length > 0 || busy !== null || !online}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                {busy ? "Отправляется…" : error ? "Повторить отправку" : ACTION_LABELS[open]}
              </Button>
            </form>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}
