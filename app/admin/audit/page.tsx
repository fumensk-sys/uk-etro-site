"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type AuditItem = {
  id: string
  createdAt: string
  action: string
  entity: string
  entityId: string
  before: Record<string, unknown> | null
  after: Record<string, unknown> | null
  reason: string | null
  actor: { id: string; name: string; role: string } | null
}

type Page = { items: AuditItem[]; total: number; page: number; pageSize: number }

const ENTITIES = [
  { value: "", label: "Все объекты" },
  { value: "User", label: "Пользователь" },
  { value: "Department", label: "Подразделение" },
  { value: "Request", label: "Заявка" },
]

const ACTION_LABELS: Record<string, string> = {
  "user.roleChange": "Смена роли",
  "user.departmentChange": "Перевод в подразделение",
  "user.activate": "Пользователь активирован",
  "user.deactivate": "Пользователь заблокирован",
  "department.create": "Подразделение создано",
  "department.update": "Подразделение изменено",
  "department.activate": "Подразделение активировано",
  "department.deactivate": "Подразделение деактивировано",
}

const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: "Asia/Novosibirsk",
})

const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return "—"
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}

function Changes({ before, after }: { before: AuditItem["before"]; after: AuditItem["after"] }) {
  const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
  if (keys.length === 0) return null
  return (
    <ul className="mt-2 grid gap-1 text-sm">
      {keys.map((key) => (
        <li key={key} className="break-all">
          <span className="text-muted-foreground">{key}:</span> {formatValue(before?.[key])} → {formatValue(after?.[key])}
        </li>
      ))}
    </ul>
  )
}

export default function AdminAuditPage() {
  const [filters, setFilters] = useState({ entity: "", entityId: "", action: "", actorId: "" })
  const [page, setPage] = useState(1)
  const [data, setData] = useState<Page | null>(null)
  const [errorMessage, setErrorMessage] = useState("")

  const load = useCallback(async (nextPage: number, current: typeof filters) => {
    const params = new URLSearchParams({ page: String(nextPage), pageSize: "50" })
    for (const [key, value] of Object.entries(current)) if (value.trim()) params.set(key, value.trim())
    const response = await fetch(`/api/audit?${params}`, { credentials: "include", cache: "no-store" })
    const body = (await response.json().catch(() => ({}))) as Page & { error?: string }
    if (!response.ok) {
      setErrorMessage(body.error || "Не удалось загрузить журнал.")
      return
    }
    setErrorMessage("")
    setData(body)
    setPage(nextPage)
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load(1, { entity: "", entityId: "", action: "", actorId: "" })
  }, [load])

  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1

  return (
    <div className="grid min-w-0 gap-6">
      <div>
        <h1 className="text-2xl font-semibold">Журнал действий</h1>
        <p className="text-sm text-muted-foreground">
          Кто, когда и что изменил: роли, подразделения, заявки. Время — новосибирское.
        </p>
      </div>

      <form
        className="grid w-full min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-5"
        onSubmit={(event) => {
          event.preventDefault()
          void load(1, filters)
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="audit-entity">Объект</Label>
          <select id="audit-entity" className={selectClass} value={filters.entity} onChange={(e) => setFilters({ ...filters, entity: e.target.value })}>
            {ENTITIES.map((item) => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="audit-entity-id">Идентификатор объекта</Label>
          <Input id="audit-entity-id" value={filters.entityId} onChange={(e) => setFilters({ ...filters, entityId: e.target.value })} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="audit-action">Действие (начало)</Label>
          <Input id="audit-action" placeholder="user., request.assign" value={filters.action} onChange={(e) => setFilters({ ...filters, action: e.target.value })} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="audit-actor">Идентификатор автора</Label>
          <Input id="audit-actor" value={filters.actorId} onChange={(e) => setFilters({ ...filters, actorId: e.target.value })} />
        </div>
        <div className="flex items-end">
          <Button type="submit" className="w-full sm:w-auto">Найти</Button>
        </div>
      </form>

      {errorMessage ? <p className="text-sm text-destructive" role="alert">{errorMessage}</p> : null}

      <ul className="grid gap-3">
        {data?.items.map((item) => (
          <li key={item.id} className="min-w-0 rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium">{ACTION_LABELS[item.action] ?? item.action}</p>
              <p className="text-sm text-muted-foreground">{dateFormat.format(new Date(item.createdAt))}</p>
            </div>
            <p className="break-all text-sm text-muted-foreground">
              {item.actor ? item.actor.name : "Система"} · {item.entity} {item.entityId}
            </p>
            <Changes before={item.before} after={item.after} />
            {item.reason ? <p className="mt-1 text-sm">Причина: {item.reason}</p> : null}
          </li>
        ))}
        {data && data.items.length === 0 ? <li className="text-sm text-muted-foreground">Записей нет.</li> : null}
      </ul>

      {data && pages > 1 ? (
        <div className="flex items-center gap-3">
          <Button type="button" variant="outline" disabled={page <= 1} onClick={() => void load(page - 1, filters)}>Назад</Button>
          <span className="text-sm text-muted-foreground">Страница {page} из {pages}</span>
          <Button type="button" variant="outline" disabled={page >= pages} onClick={() => void load(page + 1, filters)}>Дальше</Button>
        </div>
      ) : null}
    </div>
  )
}
