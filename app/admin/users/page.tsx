"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type UserRecord = {
  id: string
  email: string
  firstName: string
  lastName: string
  role: "ADMIN" | "EMPLOYEE" | "TENANT"
  isActive: boolean
}

const emptyForm = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  role: "TENANT" as "ADMIN" | "EMPLOYEE" | "TENANT",
  password: "",
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserRecord[]>([])
  const [errorMessage, setErrorMessage] = useState("")
  const [form, setForm] = useState(emptyForm)
  const [isSaving, setIsSaving] = useState(false)

  async function loadUsers() {
    const response = await fetch("/api/users", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { users?: UserRecord[]; error?: string }
    if (!response.ok) {
      setErrorMessage(data.error || "Не удалось загрузить пользователей.")
      setUsers([])
      return
    }
    setUsers(data.users ?? [])
  }

  function handleReload() {
    void loadUsers()
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault()
    setIsSaving(true)
    setErrorMessage("")
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(form),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось создать пользователя.")
      }
      setForm(emptyForm)
      await loadUsers()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось создать пользователя.")
    } finally {
      setIsSaving(false)
    }
  }

  async function setActive(id: string, isActive: boolean) {
    setErrorMessage("")
    const response = await fetch(`/api/users/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ isActive }),
    })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      setErrorMessage(data.error || "Не удалось обновить пользователя.")
      return
    }
    await loadUsers()
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl text-foreground">Пользователи</h1>
        <p className="mt-1 text-muted-foreground">Создание и активация учётных записей.</p>
        <Button type="button" variant="outline" className="mt-3" onClick={handleReload}>Обновить список</Button>
      </div>

      <form onSubmit={handleCreate} className="grid max-w-xl gap-4 rounded-2xl border border-border p-6">
        <div className="grid gap-2">
          <Label htmlFor="firstName">Имя</Label>
          <Input id="firstName" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="lastName">Фамилия</Label>
          <Input id="lastName" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="phone">Телефон</Label>
          <Input id="phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="role">Роль</Label>
          <select
            id="role"
            className="h-10 rounded-md border border-input bg-background px-3 text-sm"
            value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value as typeof form.role })}
          >
            <option value="TENANT">Арендатор</option>
            <option value="EMPLOYEE">Сотрудник</option>
            <option value="ADMIN">Администратор</option>
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="password">Временный пароль</Label>
          <Input id="password" type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} minLength={12} required />
        </div>
        <Button type="submit" disabled={isSaving}>Создать</Button>
      </form>

      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}

      <ul className="space-y-3">
        {users.map((user) => (
          <li key={user.id} className="flex items-center justify-between rounded-xl border border-border px-4 py-3">
            <div>
              <p className="font-medium">{user.firstName} {user.lastName}</p>
              <p className="text-sm text-muted-foreground">{user.email} · {user.role}</p>
            </div>
            <Button type="button" variant="outline" onClick={() => void setActive(user.id, !user.isActive)}>
              {user.isActive ? "Деактивировать" : "Активировать"}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
