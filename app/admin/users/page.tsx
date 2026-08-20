"use client"

import { useEffect, useMemo, useState } from "react"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Search, Plus, MoreHorizontal, Mail, Phone } from "lucide-react"

type UserRole = "ADMIN" | "TENANT" | "LANDLORD" | "EMPLOYEE" | "LEAD"

type UserRecord = {
  id: string
  email: string
  firstName: string
  lastName: string
  name: string
  phone: string
  role: UserRole
  companyName?: string
  inn?: string
  isActive: boolean
  createdAt: string
}

type UserFormState = {
  name: string
  email: string
  phone: string
  role: UserRole
  password: string
  companyName: string
  inn: string
  isActive: boolean
}

const emptyForm: UserFormState = {
  name: "",
  email: "",
  phone: "",
  role: "TENANT",
  password: "",
  companyName: "",
  inn: "",
  isActive: true,
}

function getRoleBadge(role: UserRole) {
  const styles: Record<UserRole, string> = {
    ADMIN: "bg-primary/10 text-primary",
    TENANT: "bg-info/10 text-info",
    LANDLORD: "bg-success/10 text-success",
    EMPLOYEE: "bg-warning/10 text-warning",
    LEAD: "bg-muted text-muted-foreground",
  }
  const labels: Record<UserRole, string> = {
    ADMIN: "Администратор",
    TENANT: "Арендатор",
    LANDLORD: "Арендодатель",
    EMPLOYEE: "Сотрудник",
    LEAD: "Лид",
  }
  return <Badge className={styles[role]}>{labels[role]}</Badge>
}

function getStatusBadge(isActive: boolean) {
  return isActive ? (
    <Badge className="bg-success/10 text-success">Активен</Badge>
  ) : (
    <Badge variant="secondary">Отключён</Badge>
  )
}

export default function AdminUsersPage() {
  const [searchQuery, setSearchQuery] = useState("")
  const [roleFilter, setRoleFilter] = useState<string>("all")
  const [users, setUsers] = useState<UserRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [createForm, setCreateForm] = useState<UserFormState>(emptyForm)
  const [editForm, setEditForm] = useState<UserFormState>(emptyForm)
  const [editingUser, setEditingUser] = useState<UserRecord | null>(null)
  const [deletingUser, setDeletingUser] = useState<UserRecord | null>(null)

  async function loadUsers() {
    try {
      setIsLoading(true)
      setErrorMessage("")
      const response = await fetch("/api/users", { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { users?: UserRecord[]; error?: string }

      if (!response.ok) {
        throw new Error(data.error || "Не удалось загрузить пользователей.")
      }

      setUsers(data.users ?? [])
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось загрузить пользователей.")
      setUsers([])
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function loadInitialUsers() {
      try {
        const response = await fetch("/api/users", { credentials: "include", cache: "no-store" })
        const data = (await response.json().catch(() => ({}))) as { users?: UserRecord[]; error?: string }

        if (!response.ok) {
          throw new Error(data.error || "Не удалось загрузить пользователей.")
        }

        if (!cancelled) {
          setUsers(data.users ?? [])
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : "Не удалось загрузить пользователей.")
          setUsers([])
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void loadInitialUsers()

    return () => {
      cancelled = true
    }
  }, [])

  const filteredUsers = useMemo(() => {
    const query = searchQuery.toLowerCase()
    return users.filter((user) => {
      const matchesSearch =
        (user.name ?? "").toLowerCase().includes(query) ||
        (user.email ?? "").toLowerCase().includes(query) ||
        (user.phone ?? "").toLowerCase().includes(query)
      const matchesRole = roleFilter === "all" || user.role.toLowerCase() === roleFilter
      return matchesSearch && matchesRole
    })
  }, [users, searchQuery, roleFilter])

  function openEditDialog(user: UserRecord) {
    setEditingUser(user)
    setEditForm({
      name: user.name ?? "",
      email: user.email ?? "",
      phone: user.phone ?? "",
      role: user.role,
      password: "",
      companyName: user.companyName ?? "",
      inn: user.inn ?? "",
      isActive: user.isActive,
    })
    setIsEditOpen(true)
  }

  function openDeleteDialog(user: UserRecord) {
    setDeletingUser(user)
    setIsDeleteOpen(true)
  }

  async function handleCreate() {
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch("/api/users", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(createForm),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }

      if (!response.ok) {
        throw new Error(data.error || "Не удалось создать пользователя.")
      }

      setIsCreateOpen(false)
      setCreateForm(emptyForm)
      await loadUsers()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось создать пользователя.")
    } finally {
      setIsSaving(false)
    }
  }

  async function handleEdit() {
    if (!editingUser) return
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch(`/api/users/${editingUser.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(editForm),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось сохранить пользователя.")
      }
      setIsEditOpen(false)
      setEditingUser(null)
      setEditForm(emptyForm)
      await loadUsers()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось сохранить пользователя.")
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDelete() {
    if (!deletingUser) return
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch(`/api/users/${deletingUser.id}`, {
        method: "DELETE",
        credentials: "include",
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось удалить пользователя.")
      }
      setIsDeleteOpen(false)
      setDeletingUser(null)
      await loadUsers()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось удалить пользователя.")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="p-8">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl text-foreground">Пользователи</h1>
          <p className="mt-1 text-muted-foreground">Управление пользователями системы</p>
        </div>
        <Dialog
          open={isCreateOpen}
          onOpenChange={(open) => {
            setIsCreateOpen(open)
            if (!open) setCreateForm(emptyForm)
          }}
        >
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              Добавить пользователя
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[520px]">
            <DialogHeader>
              <DialogTitle>Новый пользователь</DialogTitle>
              <DialogDescription>Заполните данные для создания пользователя</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="create-name">ФИО</Label>
                <Input
                  id="create-name"
                  value={createForm.name}
                  onChange={(event) => setCreateForm((current) => ({ ...current, name: event.target.value }))}
                  placeholder="Иванов Иван Иванович"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-email">Email</Label>
                <Input
                  id="create-email"
                  type="email"
                  value={createForm.email}
                  onChange={(event) => setCreateForm((current) => ({ ...current, email: event.target.value }))}
                  placeholder="email@example.com"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-phone">Телефон</Label>
                <Input
                  id="create-phone"
                  value={createForm.phone}
                  onChange={(event) => setCreateForm((current) => ({ ...current, phone: event.target.value }))}
                  placeholder="+7 (999) 123-45-67"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-company">Организация</Label>
                <Input
                  id="create-company"
                  value={createForm.companyName}
                  onChange={(event) => setCreateForm((current) => ({ ...current, companyName: event.target.value }))}
                  placeholder="ООО «Компания»"
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-inn">ИНН</Label>
                <Input
                  id="create-inn"
                  inputMode="numeric"
                  value={createForm.inn}
                  onChange={(event) => setCreateForm((current) => ({ ...current, inn: event.target.value }))}
                  placeholder="10 или 12 цифр"
                />
                <p className="text-xs text-muted-foreground">Задел для будущих интеграций; в текущей поставке не используется.</p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-role">Роль</Label>
                <Select
                  value={createForm.role}
                  onValueChange={(value) => setCreateForm((current) => ({ ...current, role: value as UserRole }))}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Выберите роль" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="LEAD">Лид</SelectItem>
                    <SelectItem value="TENANT">Арендатор</SelectItem>
                    <SelectItem value="LANDLORD">Арендодатель</SelectItem>
                    <SelectItem value="EMPLOYEE">Сотрудник</SelectItem>
                    <SelectItem value="ADMIN">Администратор</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-password">Пароль</Label>
                <Input
                  id="create-password"
                  type="password"
                  value={createForm.password}
                  onChange={(event) => setCreateForm((current) => ({ ...current, password: event.target.value }))}
                  placeholder="Минимум 8 символов"
                />
              </div>
              <div className="flex items-center justify-between rounded-lg border px-3 py-2">
                <div>
                  <p className="font-medium text-foreground">Активен</p>
                  <p className="text-sm text-muted-foreground">Пользователь сможет входить в систему</p>
                </div>
                <Switch
                  checked={createForm.isActive}
                  onCheckedChange={(checked) => setCreateForm((current) => ({ ...current, isActive: checked }))}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsCreateOpen(false)}>
                Отмена
              </Button>
              <Button onClick={() => void handleCreate()} disabled={isSaving}>
                {isSaving ? "Сохранение..." : "Создать"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
              <Input
                placeholder="Поиск по имени, email или телефону..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={roleFilter} onValueChange={setRoleFilter}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Все роли" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Все роли</SelectItem>
                <SelectItem value="admin">Администраторы</SelectItem>
                <SelectItem value="lead">Лиды</SelectItem>
                <SelectItem value="tenant">Арендаторы</SelectItem>
                <SelectItem value="landlord">Арендодатели</SelectItem>
                <SelectItem value="employee">Сотрудники</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Пользователь</TableHead>
                <TableHead>Контакты</TableHead>
                <TableHead>Роль</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead className="w-[50px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                    Загрузка пользователей...
                  </TableCell>
                </TableRow>
              ) : filteredUsers.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                    Пользователи не найдены.
                  </TableCell>
                </TableRow>
              ) : (
                filteredUsers.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-muted">
                          <span className="text-sm font-medium text-muted-foreground">
                            {user.name
                              .split(" ")
                              .map((part) => part[0])
                              .join("")
                              .slice(0, 2)}
                          </span>
                        </div>
                        <div>
                          <p className="font-medium text-foreground">{user.name}</p>
                          {user.companyName || user.inn ? (
                            <p className="text-sm text-muted-foreground">
                              {[user.companyName, user.inn ? `ИНН ${user.inn}` : ""]
                                .filter(Boolean)
                                .join(" · ")}
                            </p>
                          ) : (
                            <p className="text-sm text-muted-foreground/70">реквизиты не указаны</p>
                          )}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Mail className="h-3.5 w-3.5" />
                          {user.email}
                        </div>
                        <div className="flex items-center gap-2 text-sm text-muted-foreground">
                          <Phone className="h-3.5 w-3.5" />
                          {user.phone}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>{getRoleBadge(user.role)}</TableCell>
                    <TableCell>{getStatusBadge(user.isActive)}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEditDialog(user)}>
                            Редактировать
                          </DropdownMenuItem>
                          <DropdownMenuItem className="text-destructive" onClick={() => openDeleteDialog(user)}>
                            Удалить
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog
        open={isEditOpen}
        onOpenChange={(open) => {
          setIsEditOpen(open)
          if (!open) {
            setEditingUser(null)
            setEditForm(emptyForm)
          }
        }}
      >
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>Редактирование пользователя</DialogTitle>
            <DialogDescription>Обновите данные пользователя</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-name">ФИО</Label>
              <Input
                id="edit-name"
                value={editForm.name}
                onChange={(event) => setEditForm((current) => ({ ...current, name: event.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-email">Email</Label>
              <Input
                id="edit-email"
                type="email"
                value={editForm.email}
                onChange={(event) => setEditForm((current) => ({ ...current, email: event.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-phone">Телефон</Label>
              <Input
                id="edit-phone"
                value={editForm.phone}
                onChange={(event) => setEditForm((current) => ({ ...current, phone: event.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-company">Организация</Label>
              <Input
                id="edit-company"
                value={editForm.companyName}
                onChange={(event) => setEditForm((current) => ({ ...current, companyName: event.target.value }))}
                placeholder="ООО «Компания»"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-inn">ИНН</Label>
              <Input
                id="edit-inn"
                inputMode="numeric"
                value={editForm.inn}
                onChange={(event) => setEditForm((current) => ({ ...current, inn: event.target.value }))}
                placeholder="10 или 12 цифр"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-role">Роль</Label>
              <Select
                value={editForm.role}
                onValueChange={(value) =>
                  setEditForm((current) => ({ ...current, role: value as UserRole }))
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder="Выберите роль" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="LEAD">Лид</SelectItem>
                  <SelectItem value="TENANT">Арендатор</SelectItem>
                  <SelectItem value="LANDLORD">Арендодатель</SelectItem>
                  <SelectItem value="EMPLOYEE">Сотрудник</SelectItem>
                  <SelectItem value="ADMIN">Администратор</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-password">Новый пароль</Label>
              <Input
                id="edit-password"
                type="password"
                value={editForm.password}
                onChange={(event) => setEditForm((current) => ({ ...current, password: event.target.value }))}
                placeholder="Оставьте пустым, если не менять"
              />
            </div>
            <div className="flex items-center justify-between rounded-lg border px-3 py-2">
              <div>
                <p className="font-medium text-foreground">Активен</p>
                <p className="text-sm text-muted-foreground">Пользователь сможет входить в систему</p>
              </div>
              <Switch
                checked={editForm.isActive}
                onCheckedChange={(checked) => setEditForm((current) => ({ ...current, isActive: checked }))}
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditOpen(false)}>
              Отмена
            </Button>
            <Button onClick={() => void handleEdit()} disabled={isSaving}>
              {isSaving ? "Сохранение..." : "Сохранить"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить пользователя?</AlertDialogTitle>
            <AlertDialogDescription>
              Пользователь &quot;{deletingUser?.name ?? ""}&quot; будет отключён от системы.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()} disabled={isSaving}>
              {isSaving ? "Удаление..." : "Удалить"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
