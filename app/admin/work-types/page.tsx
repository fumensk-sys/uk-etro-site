"use client"

import { useCallback, useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/ui/page-header"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"
import { getRequestCategoryLabel } from "@/lib/labels"

type WorkType = {
  id: string
  name: string
  category: string
  photosBeforeRequired: boolean
  photosAfterRequired: boolean
  slaHours: number | null
  isActive: boolean
}

// Совпадает с WORK_TYPE_CATEGORIES в lib/employee/work-types-route.ts
const CATEGORIES = ["PLUMBING", "ELECTRICAL", "VENTILATION", "CLEANING", "SECURITY", "INSPECTION", "MAINTENANCE", "GENERAL", "OTHER"]

type Form = { name: string; category: string; photosBeforeRequired: boolean; photosAfterRequired: boolean; slaHours: string }

const emptyForm: Form = { name: "", category: "PLUMBING", photosBeforeRequired: false, photosAfterRequired: true, slaHours: "24" }

const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"

function toForm(item: WorkType): Form {
  return {
    name: item.name,
    category: item.category,
    photosBeforeRequired: item.photosBeforeRequired,
    photosAfterRequired: item.photosAfterRequired,
    slaHours: item.slaHours === null ? "" : String(item.slaHours),
  }
}

function toPayload(form: Form) {
  const hours = form.slaHours.trim()
  return {
    name: form.name.trim(),
    category: form.category,
    photosBeforeRequired: form.photosBeforeRequired,
    photosAfterRequired: form.photosAfterRequired,
    slaHours: hours ? Number(hours) : null,
  }
}

async function readError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => ({}))) as { error?: string; details?: Array<{ message: string }> }
  const details = data.details?.map((item) => item.message).join(", ")
  return [data.error, details].filter(Boolean).join(" ") || fallback
}

function photosText(item: WorkType) {
  if (item.photosBeforeRequired && item.photosAfterRequired) return "до и после"
  if (item.photosBeforeRequired) return "только до"
  if (item.photosAfterRequired) return "только после"
  return "не обязательны"
}

function WorkTypeFields({ form, onChange, idPrefix }: { form: Form; onChange: (form: Form) => void; idPrefix: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-name`}>Название</Label>
        <Input id={`${idPrefix}-name`} value={form.name} onChange={(e) => onChange({ ...form, name: e.target.value })} required />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-category`}>Категория заявки</Label>
        <select id={`${idPrefix}-category`} className={selectClass} value={form.category} onChange={(e) => onChange({ ...form, category: e.target.value })}>
          {CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {getRequestCategoryLabel(value)}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-sla`}>Нормативный срок, часов</Label>
        <Input id={`${idPrefix}-sla`} type="number" min={1} inputMode="numeric" value={form.slaHours} onChange={(e) => onChange({ ...form, slaHours: e.target.value })} />
      </div>
      <fieldset className="space-y-1.5">
        <legend className="text-sm font-medium">Обязательные фото</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.photosBeforeRequired} onChange={(e) => onChange({ ...form, photosBeforeRequired: e.target.checked })} />
          до начала работ
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.photosAfterRequired} onChange={(e) => onChange({ ...form, photosAfterRequired: e.target.checked })} />
          после выполнения
        </label>
      </fieldset>
    </div>
  )
}

export default function AdminWorkTypesPage() {
  const [items, setItems] = useState<WorkType[]>([])
  const [form, setForm] = useState<Form>(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState<Form>(emptyForm)
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/work-types?all=1", { cache: "no-store" })
      if (!response.ok) {
        setError(await readError(response, "Не удалось загрузить виды работ."))
        return
      }
      const data = (await response.json()) as { items: WorkType[] }
      setItems(data.items)
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    // Загрузка списка при открытии страницы.
    void load()
  }, [load])

  async function send(url: string, method: "POST" | "PATCH", body: unknown, fallback: string) {
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
      if (!response.ok) {
        setError(await readError(response, fallback))
        return false
      }
      await load()
      return true
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Виды работ"
        description="Вид работ задаёт обязательные фото «до» и «после» и нормативный срок. Без обязательных фото задание нельзя завершить."
      />

      {error && (
        <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {error}
        </p>
      )}

      <form
        className="space-y-3 rounded-lg border bg-card p-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (await send("/api/work-types", "POST", toPayload(form), "Не удалось добавить вид работ.")) setForm(emptyForm)
        }}
      >
        <h2 className="font-semibold">Новый вид работ</h2>
        <WorkTypeFields form={form} onChange={setForm} idPrefix="new" />
        <Button type="submit" disabled={busy}>
          Добавить
        </Button>
      </form>

      {isLoading && items.length === 0 ? <ListRowsSkeleton rows={3} label="Загрузка видов работ" /> : null}
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id} className="rounded-lg border bg-card p-4">
            {editingId === item.id ? (
              <form
                className="space-y-3"
                onSubmit={async (event) => {
                  event.preventDefault()
                  if (await send(`/api/work-types/${item.id}`, "PATCH", toPayload(editForm), "Не удалось сохранить.")) setEditingId(null)
                }}
              >
                <WorkTypeFields form={editForm} onChange={setEditForm} idPrefix={`edit-${item.id}`} />
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" disabled={busy}>
                    Сохранить
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setEditingId(null)}>
                    Отмена
                  </Button>
                </div>
              </form>
            ) : (
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-medium">
                    {item.name}
                    {!item.isActive && <span className="ml-2 text-sm font-normal text-muted-foreground">отключён</span>}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {getRequestCategoryLabel(item.category)} · фото: {photosText(item)} · срок:{" "}
                    {item.slaHours ? `${item.slaHours} ч` : "не задан"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditingId(item.id)
                      setEditForm(toForm(item))
                    }}
                  >
                    Изменить
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => send(`/api/work-types/${item.id}`, "PATCH", { isActive: !item.isActive }, "Не удалось изменить.")}
                  >
                    {item.isActive ? "Отключить" : "Включить"}
                  </Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}
