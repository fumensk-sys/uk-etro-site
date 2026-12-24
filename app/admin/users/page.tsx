"use client"

import { useEffect, useRef, useState } from "react"
import { Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/ui/page-header"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"
import { ConfirmActionButton } from "@/components/admin/confirm-action-button"
import { apiErrorText } from "@/lib/api-error-text"
import { getContractStatusLabel } from "@/lib/labels"
import { PRODUCTION_ROLES, ROLE_LABELS, STAFF_ROLES, type ProductionRole } from "@/lib/role-policy"

type UserRecord = {
  id: string
  email: string
  firstName: string
  lastName: string
  phone?: string
  role: ProductionRole
  isActive: boolean
  premiseId?: string | null
  departmentId?: string | null
}

type DepartmentOption = { id: string; name: string; isActive: boolean }

const ROLE_HINTS: Record<ProductionRole, string> = {
  ADMIN: "Администратор: полный доступ к кабинету УК.",
  DEPT_HEAD: "Руководитель подразделения: заявки своего подразделения и исполнители; без пользователей, объектов, отчётов и входящих обращений.",
  CONTRACT_OFFICER: "Договорной отдел: заявки, платные работы, входящие обращения и переписка; без пользователей, объектов, отчётов.",
  EMPLOYEE: "Сотрудник: свои задания в кабинете сотрудника; без пользователей, объектов, отчётов.",
  TENANT: "",
}

type PremiseOption = { id: string; title: string }

// Список по страницам: GET /api/users?page=…&q=…&role=…&status=… (lib/users/user-list-query.ts).
const PAGE_SIZE = 25
type ListFilters = { q: string; role: "" | ProductionRole; status: "active" | "inactive" | "all" }
const DEFAULT_FILTERS: ListFilters = { q: "", role: "", status: "active" }
const STATUS_OPTIONS: Array<{ value: ListFilters["status"]; label: string }> = [
  { value: "active", label: "Активные" },
  { value: "inactive", label: "Отключённые" },
  { value: "all", label: "Все" },
]

const emptyForm = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  role: "TENANT" as ProductionRole,
  password: "",
  sendInvite: false,
  premiseId: "",
  contractNumber: "",
  dateStart: "",
  dateEnd: "",
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<UserRecord[]>([])
  const [filters, setFilters] = useState<ListFilters>(DEFAULT_FILTERS)
  const [searchDraft, setSearchDraft] = useState("")
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  // Ответ на устаревший запрос (фильтр сменили, пока шла загрузка) не показываем.
  const listRequest = useRef(0)
  const [premises, setPremises] = useState<PremiseOption[]>([])
  // null — справочник подразделений выключен флагом (API отвечает 404) или ещё не загружен.
  const [departments, setDepartments] = useState<DepartmentOption[] | null>(null)
  const [errorMessage, setErrorMessage] = useState("")
  const [isLoading, setIsLoading] = useState(true)
  const [form, setForm] = useState(emptyForm)
  const [createOpen, setCreateOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [inviteNotice, setInviteNotice] = useState("")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editForm, setEditForm] = useState({
    firstName: "",
    lastName: "",
    phone: "",
    email: "",
    newPassword: "",
    premiseId: "",
    isActive: true,
    role: "EMPLOYEE" as ProductionRole,
    departmentId: "",
  })
  const [contractForm, setContractForm] = useState({ number: "", dateStart: "", dateEnd: "" })
  const [contracts, setContracts] = useState<Array<{ id: string; tenantId: string; number: string; dateStart: string; dateEnd: string | null; status: string; premiseId: string }>>([])

  async function loadUsers(nextPage = page, nextFilters = filters): Promise<void> {
    const ticket = ++listRequest.current
    setIsLoading(true)
    try {
      const params = new URLSearchParams({ page: String(nextPage), pageSize: String(PAGE_SIZE), status: nextFilters.status })
      if (nextFilters.q) params.set("q", nextFilters.q)
      if (nextFilters.role) params.set("role", nextFilters.role)
      const response = await fetch(`/api/users?${params}`, { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { items?: UserRecord[]; total?: number; error?: string }
      if (ticket !== listRequest.current) return
      if (!response.ok) {
        setErrorMessage(data.error || "Не удалось загрузить пользователей.")
        setUsers([])
        setTotal(0)
        return
      }
      const items = data.items ?? []
      const count = data.total ?? items.length
      const lastPage = Math.max(1, Math.ceil(count / PAGE_SIZE))
      // Последнего на странице отключили: показать последнюю непустую страницу.
      if (items.length === 0 && nextPage > lastPage) return loadUsers(lastPage, nextFilters)
      setUsers(items)
      setTotal(count)
      setPage(nextPage)
    } finally {
      if (ticket === listRequest.current) setIsLoading(false)
    }
  }

  function applyFilters(next: Partial<ListFilters>) {
    const merged = { ...filters, ...next }
    setFilters(merged)
    void loadUsers(1, merged)
  }

  async function loadDepartments() {
    const response = await fetch("/api/departments", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { items?: DepartmentOption[] }
    setDepartments(response.ok ? data.items ?? [] : null)
  }

  async function loadPremises() {
    const response = await fetch("/api/helpdesk/premises", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { premises?: PremiseOption[] }
    if (response.ok) setPremises(data.premises ?? [])
  }

  useEffect(() => {
    void loadUsers()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void loadPremises()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- загрузить один раз при открытии страницы
  }, [])

  function handleReload() {
    void loadUsers()
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE))

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault()
    setIsSaving(true)
    setErrorMessage("")
    setInviteNotice("")
    try {
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          firstName: form.firstName,
          lastName: form.lastName,
          email: form.email,
          phone: form.phone,
          role: form.role,
          password: form.password,
          ...(form.sendInvite ? { sendInvite: true } : {}),
          ...(form.role === "TENANT" && form.premiseId
            ? {
                premiseId: form.premiseId,
                ...(form.contractNumber && form.dateStart
                  ? { contract: { number: form.contractNumber, dateStart: form.dateStart, dateEnd: form.dateEnd || null } }
                  : {}),
              }
            : {}),
        }),
      })
      const data = (await response.json().catch(() => ({}))) as {
        error?: string
        inviteStatus?: "sent" | "queued" | "not-configured" | "failed"
      }
      if (!response.ok) {
        throw new Error(apiErrorText(data.error, "Не удалось создать пользователя."))
      }
      const createdEmail = form.email.trim().toLowerCase()
      setForm(emptyForm)
      setCreateOpen(false)
      if (data.inviteStatus === "sent") {
        const message = `Пользователь создан, приглашение отправлено на ${createdEmail}.`
        setInviteNotice(message)
        toast.success(message)
      } else if (data.inviteStatus === "queued") {
        const message = `Пользователь создан, приглашение для ${createdEmail} поставлено в очередь отправки.`
        setInviteNotice(message)
        toast.success(message)
      } else if (data.inviteStatus === "not-configured") {
        const message = "Пользователь создан, но отправка писем сейчас не настроена — приглашение не отправлено."
        setErrorMessage(message)
        toast.warning(message)
      } else if (data.inviteStatus === "failed") {
        const message = "Пользователь создан, но отправить приглашение не удалось — повторите отправку из списка."
        setErrorMessage(message)
        toast.warning(message)
      } else {
        toast.success("Пользователь создан")
      }
      await loadUsers()
    } catch (error) {
      const message = error instanceof Error ? error.message : "Не удалось создать пользователя."
      setErrorMessage(message)
      toast.error(message)
    } finally {
      setIsSaving(false)
    }
  }

  async function sendInvite(user: UserRecord) {
    setErrorMessage("")
    setInviteNotice("")
    try {
      const response = await fetch(`/api/users/${encodeURIComponent(user.id)}/invite`, {
        method: "POST",
        credentials: "include",
      })
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean
        status?: "sent" | "queued" | "not-configured" | "failed"
        message?: string
        error?: string
      }
      if (!response.ok) {
        const message = apiErrorText(data.error, "Не удалось отправить приглашение.")
        setErrorMessage(message)
        toast.error(message)
        return
      }
      const message =
        data.status === "queued"
          ? `Приглашение для ${user.email} поставлено в очередь отправки.`
          : `Приглашение отправлено на ${user.email}.`
      setInviteNotice(message)
      toast.success(message)
    } catch {
      const message = "Не удалось отправить приглашение. Проверьте соединение и повторите попытку."
      setErrorMessage(message)
      toast.error(message)
    }
  }

  function startEdit(user: UserRecord) {
    setEditingId(user.id)
    setEditForm({
      firstName: user.firstName,
      lastName: user.lastName,
      phone: user.phone ?? "",
      email: user.email,
      newPassword: "",
      premiseId: user.premiseId ?? "",
      isActive: user.isActive,
      role: user.role,
      departmentId: user.departmentId ?? "",
    })
    if (user.role !== "TENANT") void loadDepartments()
    if (user.role === "TENANT") {
      void loadPremises()
      void loadContracts()
    }
  }

  async function saveEdit(user: UserRecord) {
    setErrorMessage("")
    const payload: Record<string, unknown> = {
      firstName: editForm.firstName,
      lastName: editForm.lastName,
      phone: editForm.phone,
      email: editForm.email,
      isActive: editForm.isActive,
    }
    if (editForm.newPassword) payload.newPassword = editForm.newPassword
    if (user.role === "TENANT") {
      payload.premiseId = editForm.premiseId || null
    } else {
      if (editForm.role !== user.role) payload.role = editForm.role
      if (departments && editForm.departmentId !== (user.departmentId ?? "")) {
        payload.departmentId = editForm.departmentId || null
      }
    }
    const response = await fetch(`/api/users/${user.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      const message = apiErrorText(data.error, "Не удалось обновить пользователя.")
      setErrorMessage(message)
      toast.error(message)
      return
    }
    setEditingId(null)
    toast.success("Данные пользователя сохранены")
    await loadUsers()
  }

  async function loadContracts() {
    const response = await fetch("/api/admin/contracts", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { contracts?: typeof contracts }
    if (response.ok) setContracts(data.contracts ?? [])
  }

  async function createContract(userId: string, premiseId: string) {
    setErrorMessage("")
    const response = await fetch("/api/admin/contracts", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenantId: userId,
        premiseId,
        number: contractForm.number,
        dateStart: contractForm.dateStart,
        dateEnd: contractForm.dateEnd || null,
      }),
    })
    if (!response.ok) {
      setErrorMessage("Не удалось сохранить договор.")
      toast.error("Не удалось сохранить договор.")
      return
    }
    setContractForm({ number: "", dateStart: "", dateEnd: "" })
    toast.success("Договор сохранён")
    await loadContracts()
  }

  async function archiveContract(id: string) {
    const response = await fetch(`/api/admin/contracts/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "ARCHIVED" }),
    })
    if (!response.ok) {
      setErrorMessage("Не удалось перенести договор в архив.")
      toast.error("Не удалось перенести договор в архив.")
      return
    }
    toast.success("Договор перенесён в архив")
    await loadContracts()
  }

  async function setActive(id: string, isActive: boolean, options?: { silent?: boolean }) {
    setErrorMessage("")
    const response = await fetch(`/api/users/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ isActive }),
    })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      const message = apiErrorText(data.error, "Не удалось обновить пользователя.")
      setErrorMessage(message)
      toast.error(message)
      return
    }
    await loadUsers()
    if (!options?.silent) {
      toast.success(isActive ? "Пользователь активирован" : "Пользователь деактивирован", {
        action: !isActive
          ? {
              label: "Отменить",
              onClick: () => {
                void setActive(id, true, { silent: true })
              },
            }
          : undefined,
      })
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Пользователи"
        description="Создание, редактирование и привязка к помещению."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={handleReload}>
              Обновить список
            </Button>
            <Button type="button" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" aria-hidden="true" />
              Добавить пользователя
            </Button>
          </div>
        }
      />

      {errorMessage ? (
        <p className="rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive" role="alert">
          {errorMessage}
        </p>
      ) : null}
      {inviteNotice ? (
        <p className="rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm text-primary" role="status">
          {inviteNotice}
        </p>
      ) : null}

      <section aria-labelledby="users-list-heading" className="space-y-4">
        <h2 id="users-list-heading" className="sr-only">Список пользователей</h2>
        <form
          role="search"
          className="grid w-full min-w-0 gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto_auto] sm:items-end"
          onSubmit={(event) => {
            event.preventDefault()
            applyFilters({ q: searchDraft.trim() })
          }}
        >
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="users-search">Поиск</Label>
            <Input
              id="users-search"
              type="search"
              maxLength={100}
              placeholder="Имя, эл. почта, телефон, ИНН"
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
            />
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="users-role">Роль</Label>
            <select
              id="users-role"
              className="select-native w-full min-w-0"
              value={filters.role}
              onChange={(e) => applyFilters({ role: e.target.value as ListFilters["role"] })}
            >
              <option value="">Все роли</option>
              {PRODUCTION_ROLES.map((role) => (
                <option key={role} value={role}>{ROLE_LABELS[role]}</option>
              ))}
            </select>
          </div>
          <div className="grid min-w-0 gap-1.5">
            <Label htmlFor="users-status">Статус</Label>
            <select
              id="users-status"
              className="select-native w-full min-w-0"
              value={filters.status}
              onChange={(e) => applyFilters({ status: e.target.value as ListFilters["status"] })}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <Button type="submit" variant="outline">Найти</Button>
        </form>
        <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          {isLoading && users.length === 0 ? "\u00a0" : `Найдено пользователей: ${total}`}
        </p>

        {isLoading && users.length === 0 ? <ListRowsSkeleton rows={5} label="Загрузка пользователей" /> : null}
        <ul className="space-y-3">
          {users.map((user) => (
            <li key={user.id} className="rounded-xl border border-border bg-card px-4 py-3">
              {/* На узком экране кнопки уходят под имя и переносятся: строка не шире 320 px. */}
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="font-medium">{user.firstName} {user.lastName}</p>
                  <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                    {user.email} · {ROLE_LABELS[user.role] ?? user.role}{user.isActive ? "" : " · отключён"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" className="min-h-11" asChild>
                    <a href={`/admin/users/${user.id}`}>Карточка</a>
                  </Button>
                  <Button type="button" variant="outline" className="min-h-11" onClick={() => startEdit(user)}>Редактировать</Button>
                  {user.isActive ? (
                    <>
                      <ConfirmActionButton
                        triggerLabel="Отправить приглашение"
                        title={`Отправить приглашение ${user.firstName} ${user.lastName}?`}
                        description={`На адрес ${user.email} будет отправлена одноразовая ссылка для самостоятельной установки пароля (действует 24 часа). Пароль в письме не передаётся.`}
                        confirmLabel="Отправить приглашение"
                        className="min-h-11"
                        data-testid={`invite-user-${user.id}`}
                        onConfirm={() => sendInvite(user)}
                      />
                      <ConfirmActionButton
                        triggerLabel="Деактивировать"
                        title={`Деактивировать пользователя ${user.firstName} ${user.lastName}?`}
                        description="Вход в систему будет закрыт, активные сессии прекратятся. Позже пользователя можно снова активировать."
                        confirmLabel="Деактивировать"
                        className="min-h-11"
                        onConfirm={() => setActive(user.id, false)}
                      />
                    </>
                  ) : (
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => void setActive(user.id, true)}>
                      Активировать
                    </Button>
                  )}
                </div>
              </div>
              {editingId === user.id ? (
                <form
                  className="mt-4 grid w-full min-w-0 max-w-xl gap-3 border-t border-border/70 pt-4"
                  onSubmit={(event) => {
                    event.preventDefault()
                    void saveEdit(user)
                  }}
                >
                  <div className="grid gap-1.5">
                    <Label htmlFor={`edit-first-${user.id}`}>Имя</Label>
                    <Input id={`edit-first-${user.id}`} value={editForm.firstName} onChange={(e) => setEditForm({ ...editForm, firstName: e.target.value })} required />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`edit-last-${user.id}`}>Фамилия</Label>
                    <Input id={`edit-last-${user.id}`} value={editForm.lastName} onChange={(e) => setEditForm({ ...editForm, lastName: e.target.value })} required />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`edit-email-${user.id}`}>Электронная почта</Label>
                    <Input id={`edit-email-${user.id}`} type="email" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} required />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`edit-pass-${user.id}`}>Задать новый пароль</Label>
                    <Input id={`edit-pass-${user.id}`} type="password" value={editForm.newPassword} onChange={(e) => setEditForm({ ...editForm, newPassword: e.target.value })} minLength={12} placeholder="оставьте пустым, чтобы не менять" />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={`edit-phone-${user.id}`}>Телефон</Label>
                    <Input id={`edit-phone-${user.id}`} value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} required />
                  </div>
                  {user.role !== "TENANT" ? (
                    <div className="grid gap-2">
                      <Label htmlFor={`edit-role-${user.id}`}>Роль</Label>
                      <select
                        id={`edit-role-${user.id}`}
                        className="select-native w-full min-w-0"
                        value={editForm.role}
                        onChange={(e) => setEditForm({ ...editForm, role: e.target.value as ProductionRole })}
                      >
                        {STAFF_ROLES.map((role) => (
                          <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                        ))}
                      </select>
                      {departments ? (
                        <>
                          <Label htmlFor={`edit-department-${user.id}`}>Подразделение</Label>
                          <select
                            id={`edit-department-${user.id}`}
                            className="select-native w-full min-w-0"
                            value={editForm.departmentId}
                            onChange={(e) => setEditForm({ ...editForm, departmentId: e.target.value })}
                          >
                            <option value="">Без подразделения</option>
                            {departments
                              .filter((department) => department.isActive || department.id === editForm.departmentId)
                              .map((department) => (
                                <option key={department.id} value={department.id}>{department.name}</option>
                              ))}
                          </select>
                        </>
                      ) : null}
                    </div>
                  ) : null}
                  {user.role === "TENANT" ? (
                    <div className="grid gap-2">
                      <Label htmlFor={`edit-premise-${user.id}`}>Помещение</Label>
                      <select
                        id={`edit-premise-${user.id}`}
                        className="select-native w-full min-w-0"
                        value={editForm.premiseId}
                        onChange={(e) => setEditForm({ ...editForm, premiseId: e.target.value })}
                      >
                        <option value="">Не привязано</option>
                        {premises.map((premise) => (
                          <option key={premise.id} value={premise.id}>{premise.title}</option>
                        ))}
                      </select>
                      <Label>Договор</Label>
                      <Input placeholder="Номер" value={contractForm.number} onChange={(e) => setContractForm({ ...contractForm, number: e.target.value })} />
                      <Input type="date" value={contractForm.dateStart} onChange={(e) => setContractForm({ ...contractForm, dateStart: e.target.value })} />
                      <Input type="date" value={contractForm.dateEnd} onChange={(e) => setContractForm({ ...contractForm, dateEnd: e.target.value })} />
                      <Button type="button" variant="outline" onClick={() => void createContract(user.id, editForm.premiseId)}>Сохранить договор</Button>
                      <ul className="text-sm text-muted-foreground">
                        {contracts.filter((row) => row.tenantId === user.id).map((row) => (
                          <li key={row.id} className="flex justify-between gap-2">
                            <span>{row.number} · {getContractStatusLabel(row.status)}</span>
                            {row.status !== "ARCHIVED" ? (
                              <ConfirmActionButton
                                triggerLabel="В архив"
                                title={`Перенести договор ${row.number} в архив?`}
                                description="Договор перестанет считаться действующим. Арендатор не сможет подавать заявки по помещению, пока не будет действующего договора."
                                confirmLabel="Перенести в архив"
                                onConfirm={() => archiveContract(row.id)}
                              />
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <div className="flex gap-2">
                    <Button type="submit">Сохранить</Button>
                    <Button type="button" variant="outline" onClick={() => setEditingId(null)}>Отмена</Button>
                  </div>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
        {pageCount > 1 ? (
          <nav aria-label="Страницы списка пользователей" className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="outline" disabled={page <= 1} onClick={() => void loadUsers(page - 1)}>
              Назад
            </Button>
            <span className="text-sm text-muted-foreground tabular-nums">Страница {page} из {pageCount}</span>
            <Button type="button" variant="outline" disabled={page >= pageCount} onClick={() => void loadUsers(page + 1)}>
              Вперёд
            </Button>
          </nav>
        ) : null}
      </section>

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="flex w-full max-w-md flex-col gap-0 overflow-hidden p-0">
          <SheetHeader className="border-b border-border/70 px-5 py-4">
            <SheetTitle>Новый пользователь</SheetTitle>
            <SheetDescription>Создайте учётную запись сотрудника УК или арендатора.</SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCreate} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="grid gap-1.5">
                <Label htmlFor="firstName">Имя</Label>
                <Input id="firstName" value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="lastName">Фамилия</Label>
                <Input id="lastName" value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="email">Электронная почта</Label>
                <Input id="email" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="phone">Телефон</Label>
                <Input id="phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="role">Роль</Label>
                <select
                  id="role"
                  className="select-native w-full min-w-0"
                  value={form.role}
                  onChange={(e) => setForm({ ...form, role: e.target.value as typeof form.role })}
                >
                  {PRODUCTION_ROLES.map((role) => (
                    <option key={role} value={role}>{ROLE_LABELS[role]}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-start gap-2 rounded-xl border border-border/80 bg-surface-1 px-3 py-2.5">
                <label
                  htmlFor="create-send-invite"
                  data-checkbox-hit=""
                  className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center"
                >
                  <Checkbox
                    id="create-send-invite"
                    checked={form.sendInvite}
                    onCheckedChange={(checked) => setForm({ ...form, sendInvite: checked === true })}
                  />
                </label>
                <div className="min-w-0 pt-2">
                  <Label htmlFor="create-send-invite" className="cursor-pointer text-sm font-medium">
                    Отправить приглашение на почту
                  </Label>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Пользователь получит одноразовую ссылку и сам задаст пароль (не короче 12 символов).
                  </p>
                </div>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="password">
                  {form.sendInvite ? "Временный пароль (необязательно)" : "Временный пароль"}
                </Label>
                <Input
                  id="password"
                  name="temporaryPassword"
                  type="password"
                  autoComplete="new-password"
                  value={form.password}
                  onChange={(e) => setForm({ ...form, password: e.target.value })}
                  minLength={form.sendInvite && !form.password ? undefined : 12}
                  required={!form.sendInvite}
                  placeholder={form.sendInvite ? "сгенерируется автоматически" : "не короче 12 символов"}
                />
              </div>
              {form.role === "TENANT" ? (
                <div className="grid gap-2">
                  <Label htmlFor="premiseId">Помещение</Label>
                  <select
                    id="premiseId"
                    className="select-native w-full min-w-0"
                    value={form.premiseId}
                    onChange={(e) => setForm({ ...form, premiseId: e.target.value })}
                  >
                    <option value="">Не привязывать сейчас</option>
                    {premises.map((premise) => (
                      <option key={premise.id} value={premise.id}>{premise.title}</option>
                    ))}
                  </select>
                  <Label>Договор (необязательно)</Label>
                  <Input placeholder="Номер" value={form.contractNumber} onChange={(e) => setForm({ ...form, contractNumber: e.target.value })} />
                  <Input type="date" value={form.dateStart} onChange={(e) => setForm({ ...form, dateStart: e.target.value })} />
                  <Input type="date" value={form.dateEnd} onChange={(e) => setForm({ ...form, dateEnd: e.target.value })} />
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  {ROLE_HINTS[form.role]}
                </p>
              )}
            </div>
            <div className="flex gap-2 border-t border-border/70 px-5 py-3">
              <Button type="submit" disabled={isSaving} className="flex-1 sm:flex-none">Создать</Button>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Отмена</Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  )
}
