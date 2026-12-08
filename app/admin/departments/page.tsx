"use client"

import { useEffect, useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/ui/page-header"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"
import { ConfirmActionButton } from "@/components/admin/confirm-action-button"
import { apiErrorText } from "@/lib/api-error-text"
import { isStaffRole } from "@/lib/role-policy"

type Department = {
  id: string
  name: string
  kind: string
  kindLabel: string
  email: string | null
  headId: string | null
  deputyId: string | null
  isActive: boolean
}

type StaffOption = { id: string; name: string; role: string; isActive: boolean }

const KINDS: Array<{ value: string; label: string }> = [
  { value: "MAINTENANCE", label: "Эксплуатация" },
  { value: "CONTRACTS", label: "Договорной отдел" },
  { value: "CLEANING", label: "Клининг" },
  { value: "SECURITY", label: "Охрана" },
  { value: "IT", label: "Интернет и связь" },
  { value: "MANAGEMENT", label: "Руководство" },
  { value: "OTHER", label: "Другое" },
]

const emptyForm = { name: "", kind: "MAINTENANCE", email: "", headId: "", deputyId: "" }

const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"

function toPayload(form: typeof emptyForm) {
  return {
    name: form.name.trim(),
    kind: form.kind,
    email: form.email.trim() || null,
    headId: form.headId || null,
    deputyId: form.deputyId || null,
  }
}

async function readError(response: Response, fallback: string) {
  const data = (await response.json().catch(() => ({}))) as {
    error?: string
    details?: Array<{ message: string }>
  }
  const details = data.details?.map((item) => item.message).join(", ")
  return [data.error ? apiErrorText(data.error, "") : "", details].filter(Boolean).join(" ") || fallback
}

export default function AdminDepartmentsPage() {
  const [departments, setDepartments] = useState<Department[]>([])
  const [staff, setStaff] = useState<StaffOption[]>([])
  const [form, setForm] = useState(emptyForm)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState(emptyForm)
  const [errorMessage, setErrorMessage] = useState("")
  // Ошибка действия показывается у самого подразделения, а не только вверху страницы.
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({})
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)

  async function load() {
    try {
      const [departmentsResponse, usersResponse] = await Promise.all([
        fetch("/api/departments", { credentials: "include", cache: "no-store" }),
        fetch("/api/users", { credentials: "include", cache: "no-store" }),
      ])
      if (!departmentsResponse.ok) {
        setErrorMessage(await readError(departmentsResponse, "Не удалось загрузить подразделения."))
        return
      }
      const data = (await departmentsResponse.json()) as { items: Department[] }
      setDepartments(data.items)
      if (usersResponse.ok) {
        const users = (await usersResponse.json()) as { users?: StaffOption[] }
        setStaff((users.users ?? []).filter((user) => isStaffRole(user.role)))
      }
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  function personName(id: string | null) {
    if (!id) return "не назначен"
    return staff.find((user) => user.id === id)?.name ?? "сотрудник"
  }

  async function create(event: React.FormEvent) {
    event.preventDefault()
    setErrorMessage("")
    setIsSaving(true)
    const response = await fetch("/api/departments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(toPayload(form)),
    })
    setIsSaving(false)
    if (!response.ok) {
      const message = await readError(response, "Не удалось создать подразделение.")
      setErrorMessage(message)
      toast.error(message)
      return
    }
    setForm(emptyForm)
    toast.success("Подразделение создано")
    await load()
  }

  async function patch(id: string, body: Record<string, unknown>, options?: { silent?: boolean }) {
    setErrorMessage("")
    setRowErrors((current) => ({ ...current, [id]: "" }))
    const response = await fetch(`/api/departments/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(body),
    })
    if (!response.ok) {
      const message = await readError(response, "Не удалось сохранить подразделение.")
      setRowErrors((current) => ({ ...current, [id]: message }))
      toast.error(message)
      return false
    }
    await load()
    if (!options?.silent) {
      if (body.isActive === false) {
        toast.success("Подразделение деактивировано", {
          action: {
            label: "Отменить",
            onClick: () => {
              void patch(id, { isActive: true }, { silent: true })
            },
          },
        })
      } else if (body.isActive === true) {
        toast.success("Подразделение активировано")
      } else {
        toast.success("Подразделение обновлено")
      }
    }
    return true
  }

  function startEdit(department: Department) {
    setEditingId(department.id)
    setEditForm({
      name: department.name,
      kind: department.kind,
      email: department.email ?? "",
      headId: department.headId ?? "",
      deputyId: department.deputyId ?? "",
    })
  }

  function peopleFields(
    value: typeof emptyForm,
    onChange: (next: typeof emptyForm) => void,
    prefix: string,
  ) {
    const active = staff.filter((user) => user.isActive)
    return (
      <>
        <div className="grid gap-2">
          <Label htmlFor={`${prefix}-head`}>Руководитель</Label>
          <select id={`${prefix}-head`} className={selectClass} value={value.headId} onChange={(e) => onChange({ ...value, headId: e.target.value })}>
            <option value="">Не назначен</option>
            {active.map((user) => (
              <option key={user.id} value={user.id}>{user.name}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${prefix}-deputy`}>Замещающий</Label>
          <select id={`${prefix}-deputy`} className={selectClass} value={value.deputyId} onChange={(e) => onChange({ ...value, deputyId: e.target.value })}>
            <option value="">Не назначен</option>
            {active.map((user) => (
              <option key={user.id} value={user.id}>{user.name}</option>
            ))}
          </select>
        </div>
      </>
    )
  }

  function mainFields(value: typeof emptyForm, onChange: (next: typeof emptyForm) => void, prefix: string) {
    return (
      <>
        <div className="grid gap-2">
          <Label htmlFor={`${prefix}-name`}>Название</Label>
          <Input id={`${prefix}-name`} value={value.name} onChange={(e) => onChange({ ...value, name: e.target.value })} required minLength={2} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${prefix}-kind`}>Вид</Label>
          <select id={`${prefix}-kind`} className={selectClass} value={value.kind} onChange={(e) => onChange({ ...value, kind: e.target.value })}>
            {KINDS.map((kind) => (
              <option key={kind.value} value={kind.value}>{kind.label}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${prefix}-email`}>Общая электронная почта (необязательно)</Label>
          <Input id={`${prefix}-email`} type="email" value={value.email} onChange={(e) => onChange({ ...value, email: e.target.value })} />
        </div>
        {peopleFields(value, onChange, prefix)}
      </>
    )
  }

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Подразделения"
        description="Подразделение не удаляется: его можно деактивировать. Замещающий получает права руководителя."
      />

      <form className="grid w-full min-w-0 max-w-xl gap-3 rounded-xl border border-border p-4" onSubmit={(event) => void create(event)}>
        <h2 className="font-medium">Новое подразделение</h2>
        {mainFields(form, setForm, "new")}
        <Button type="submit" disabled={isSaving} className="w-full sm:w-auto">Создать</Button>
      </form>

      {errorMessage ? <p className="text-sm text-destructive" role="alert">{errorMessage}</p> : null}

      <ul className="grid gap-3">
        {departments.map((department) => (
          <li key={department.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">
                  {department.name}
                  {department.isActive ? null : <span className="ml-2 text-sm text-muted-foreground">(неактивно)</span>}
                </p>
                <p className="text-sm text-muted-foreground">
                  {department.kindLabel} · руководитель: {personName(department.headId)} · замещающий: {personName(department.deputyId)}
                </p>
                {department.email ? <p className="break-all text-sm text-muted-foreground">{department.email}</p> : null}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => startEdit(department)}>Редактировать</Button>
                {department.isActive ? (
                  <ConfirmActionButton
                    triggerLabel="Деактивировать"
                    title={`Деактивировать подразделение «${department.name}»?`}
                    description="Подразделение перестанет получать новые заявки. Позже его можно снова активировать."
                    onConfirm={async () => {
                      await patch(department.id, { isActive: false })
                    }}
                  />
                ) : (
                  <Button type="button" variant="outline" onClick={() => void patch(department.id, { isActive: true })}>
                    Активировать
                  </Button>
                )}
              </div>
            </div>
            {rowErrors[department.id] ? (
              <p className="mt-2 text-sm text-destructive" role="alert">{rowErrors[department.id]}</p>
            ) : null}
            {editingId === department.id ? (
              <form
                className="mt-4 grid w-full min-w-0 max-w-xl gap-3"
                onSubmit={async (event) => {
                  event.preventDefault()
                  if (await patch(department.id, toPayload(editForm))) setEditingId(null)
                }}
              >
                {mainFields(editForm, setEditForm, `edit-${department.id}`)}
                <div className="flex gap-2">
                  <Button type="submit">Сохранить</Button>
                  <Button type="button" variant="outline" onClick={() => setEditingId(null)}>Отмена</Button>
                </div>
              </form>
            ) : null}
          </li>
        ))}
        {isLoading && departments.length === 0 ? (
          <li>
            <ListRowsSkeleton rows={3} label="Загрузка подразделений" />
          </li>
        ) : null}
        {!isLoading && departments.length === 0 && !errorMessage ? (
          <li className="text-sm text-muted-foreground">Подразделений пока нет.</li>
        ) : null}
      </ul>
    </div>
  )
}
