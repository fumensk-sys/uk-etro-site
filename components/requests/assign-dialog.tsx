"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"

type Assignee = { id: string; name: string; role: string }

function toDatetimeLocal(value?: string | null) {
  if (!value) return ""
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ""
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

// Назначение исполнителя и срока из карточки заявки (то же, что «Назначить / срок» на канбане).
export function AssignRequestDialog<T>({
  requestId,
  assignedToId,
  slaDeadline,
  open,
  onOpenChange,
  onSaved,
}: {
  requestId: string
  assignedToId: string | null
  slaDeadline: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: (request: T) => void
}) {
  const [assignees, setAssignees] = useState<Assignee[]>([])
  const [assigneeId, setAssigneeId] = useState(assignedToId ?? "none")
  const [deadline, setDeadline] = useState(toDatetimeLocal(slaDeadline))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) return
    let active = true
    // eslint-disable-next-line react-hooks/set-state-in-effect -- значения формы берутся из заявки при открытии
    setAssigneeId(assignedToId ?? "none")
    setDeadline(toDatetimeLocal(slaDeadline))
    setError("")
    void (async () => {
      try {
        const response = await fetch("/api/helpdesk/assignees", { credentials: "include", cache: "no-store" })
        const data = (await response.json().catch(() => ({}))) as { assignees?: Assignee[]; error?: string }
        if (!active) return
        if (!response.ok) setError(data.error || "Не удалось загрузить список сотрудников")
        else setAssignees(data.assignees ?? [])
      } catch {
        if (active) setError("Не удалось загрузить список сотрудников")
      }
    })()
    return () => {
      active = false
    }
  }, [open, assignedToId, slaDeadline])

  async function save() {
    setSaving(true)
    setError("")
    try {
      const payload: { assignedToId: string | null; slaDeadline?: string } = {
        assignedToId: assigneeId === "none" ? null : assigneeId,
      }
      if (deadline) payload.slaDeadline = new Date(deadline).toISOString()
      const response = await fetch(`/api/requests/${requestId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      })
      const data = (await response.json().catch(() => ({}))) as { request?: T; error?: string }
      if (!response.ok || !data.request) {
        setError(data.error || "Не удалось сохранить назначение")
        return
      }
      onSaved(data.request)
      onOpenChange(false)
    } catch {
      setError("Не удалось сохранить назначение")
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Назначение и срок исполнения</DialogTitle>
          <DialogDescription>Выберите сотрудника и установите нормативный срок</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          {error ? (
            <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          ) : null}
          <div className="space-y-2">
            <Label>Исполнитель</Label>
            <Select value={assigneeId} onValueChange={setAssigneeId}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Выберите сотрудника" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Не назначен</SelectItem>
                {assignees.map((assignee) => (
                  <SelectItem key={assignee.id} value={assignee.id}>
                    {assignee.name}
                    {assignee.role === "DEPT_HEAD" ? ` — ${ROLE_LABELS[assignee.role as ProductionRole]}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-2">
            <Label htmlFor="assign-deadline">Нормативный срок</Label>
            <Input id="assign-deadline" type="datetime-local" value={deadline} onChange={(event) => setDeadline(event.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button onClick={() => void save()} disabled={saving}>
            {saving ? "Сохранение…" : "Сохранить"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
