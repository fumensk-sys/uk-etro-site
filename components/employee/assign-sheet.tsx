"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { cn } from "@/lib/utils"
import { useOnline } from "./use-online"

const REASONS = ["Сотрудник отсутствует", "Перераспределение нагрузки", "Нужна другая квалификация", "Другая причина"]

type Member = { id: string; name: string }

function newKey() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function AssignSheet({ taskId, subject, currentAssigneeId, members }: { taskId: string; subject: string; currentAssigneeId: string | null; members: Member[] }) {
  const router = useRouter()
  const online = useOnline()
  const [open, setOpen] = useState(false)
  const [assigneeId, setAssigneeId] = useState("")
  const [reason, setReason] = useState("")
  const [comment, setComment] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState<string | null>(null)

  const reassign = Boolean(currentAssigneeId)
  const missing: string[] = []
  if (!assigneeId) missing.push("исполнитель")
  if (reassign && !reason) missing.push("причина переназначения")
  if (reason === "Другая причина" && comment.trim().length < 5) missing.push("комментарий")

  async function submit() {
    const attempt = key ?? newKey()
    setKey(attempt)
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/employee/team/tasks/${encodeURIComponent(taskId)}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ assigneeId, reason: reason || undefined, comment: comment.trim() || undefined, idempotencyKey: attempt }),
      })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string; details?: Array<{ message: string }> }
        setError([data.error, data.details?.map((item) => item.message).join(", ")].filter(Boolean).join(" ") || "Не удалось назначить.")
        return
      }
      setKey(null)
      setOpen(false)
      router.refresh()
    } catch {
      setError("Нет связи. Повторите — назначение не задвоится.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Button
        type="button"
        variant={reassign ? "outline" : "default"}
        className="h-10"
        onClick={() => {
          setAssigneeId("")
          setReason("")
          setComment("")
          setError(null)
          setKey(null)
          setOpen(true)
        }}
      >
        {reassign ? "Переназначить" : "Назначить"}
      </Button>
      <Sheet open={open} onOpenChange={(value) => !value && !busy && setOpen(false)}>
        <SheetContent side="bottom" className="max-h-[90dvh] overflow-y-auto rounded-t-2xl">
          <form
            className="flex flex-col gap-4 px-4 pb-[calc(1rem+env(safe-area-inset-bottom))]"
            onSubmit={(event) => {
              event.preventDefault()
              if (missing.length === 0) void submit()
            }}
          >
            <SheetHeader className="px-0">
              <SheetTitle>{reassign ? "Переназначение" : "Назначение"}</SheetTitle>
              <SheetDescription>
                {subject}. {reassign ? "История сохранится, новый исполнитель получит уведомление; согласование платных работ не сбрасывается." : "Исполнитель получит уведомление."}
              </SheetDescription>
            </SheetHeader>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 text-sm font-medium">Исполнитель</legend>
              {members.length === 0 && <p className="text-sm text-muted-foreground">В подразделении нет активных сотрудников.</p>}
              {members
                .filter((member) => member.id !== currentAssigneeId)
                .map((member) => (
                  <label
                    key={member.id}
                    className={cn("flex min-h-12 items-center gap-3 rounded-xl border px-3 text-sm", assigneeId === member.id ? "border-primary bg-accent" : "border-border")}
                  >
                    <input type="radio" name="assignee" value={member.id} checked={assigneeId === member.id} onChange={() => setAssigneeId(member.id)} />
                    {member.name}
                  </label>
                ))}
            </fieldset>
            {reassign && (
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 text-sm font-medium">Причина переназначения</legend>
                {REASONS.map((value) => (
                  <label key={value} className={cn("flex min-h-12 items-center gap-3 rounded-xl border px-3 text-sm", reason === value ? "border-primary bg-accent" : "border-border")}>
                    <input type="radio" name="assign-reason" value={value} checked={reason === value} onChange={() => setReason(value)} />
                    {value}
                  </label>
                ))}
              </fieldset>
            )}
            <div className="space-y-1.5">
              <Label htmlFor={`assign-comment-${taskId}`}>
                Комментарий{reason !== "Другая причина" && <span className="font-normal text-muted-foreground"> (необязательно)</span>}
              </Label>
              <Textarea id={`assign-comment-${taskId}`} rows={2} value={comment} onChange={(event) => setComment(event.target.value)} />
            </div>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            {missing.length > 0 && <p className="text-sm text-muted-foreground">Осталось: {missing.join(", ")}.</p>}
            {!online && <p className="text-sm text-destructive">Нет связи. Отправьте, когда сеть вернётся.</p>}
            <Button type="submit" className="h-12 text-base" disabled={missing.length > 0 || busy || !online}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
              {busy ? "Отправляется…" : error ? "Повторить отправку" : reassign ? "Переназначить" : "Назначить"}
            </Button>
          </form>
        </SheetContent>
      </Sheet>
    </>
  )
}
