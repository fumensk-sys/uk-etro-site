"use client"

import { useEffect, useState } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
import { Plus, Trash2, ArrowDown, ArrowUp, FileSpreadsheet } from "lucide-react"
import { EmptyState } from "@/components/EmptyState"
import { getRequestCategoryLabel } from "@/lib/labels"
import type { SerializedTemplate, TemplateField } from "@/lib/request-templates"

const categories = ["ELECTRICAL", "PLUMBING", "CLEANING", "SECURITY", "VENTILATION", "GENERAL", "DOCUMENTS"]
const fieldTypes = [
  { value: "text", label: "Строка" },
  { value: "textarea", label: "Многострочный текст" },
  { value: "select", label: "Выбор из списка" },
] as const

type EditableField = TemplateField & { optionsRaw: string }

function toEditable(fields: TemplateField[]): EditableField[] {
  return fields.map((field) => ({ ...field, optionsRaw: (field.options ?? []).join(", ") }))
}

function fromEditable(fields: EditableField[]): TemplateField[] {
  return fields.map(({ optionsRaw, ...field }) => ({
    ...field,
    options:
      field.type === "select"
        ? optionsRaw.split(",").map((item) => item.trim()).filter(Boolean)
        : undefined,
  }))
}

function makeKey(label: string, index: number) {
  const slug = label
    .toLowerCase()
    .replace(/[^a-zа-яё0-9]+/gi, "_")
    .replace(/^_+|_+$/g, "")
  return slug || `field_${index + 1}`
}

export default function AdminTemplatesPage() {
  const [templates, setTemplates] = useState<SerializedTemplate[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")

  const [isDialogOpen, setIsDialogOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState("")
  const [category, setCategory] = useState("GENERAL")
  const [isActive, setIsActive] = useState(true)
  const [fields, setFields] = useState<EditableField[]>([])
  const [isSaving, setIsSaving] = useState(false)
  const [dialogError, setDialogError] = useState("")
  const [deletingTemplate, setDeletingTemplate] = useState<SerializedTemplate | null>(null)

  async function loadTemplates() {
    try {
      setIsLoading(true)
      setError("")
      const response = await fetch("/api/request-templates", {
        credentials: "include",
        cache: "no-store",
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data.error || "Не удалось загрузить шаблоны.")
      }

      setTemplates((data.templates ?? []) as SerializedTemplate[])
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить шаблоны.")
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function loadInitialTemplates() {
      try {
        const response = await fetch("/api/request-templates", {
          credentials: "include",
          cache: "no-store",
        })
        const data = await response.json().catch(() => ({}))

        if (!response.ok) {
          throw new Error(data.error || "Не удалось загрузить шаблоны.")
        }

        if (!cancelled) {
          setTemplates((data.templates ?? []) as SerializedTemplate[])
        }
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError instanceof Error ? loadError.message : "Не удалось загрузить шаблоны.")
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void loadInitialTemplates()

    return () => {
      cancelled = true
    }
  }, [])

  function openCreate() {
    setEditingId(null)
    setName("")
    setCategory("GENERAL")
    setIsActive(true)
    setFields([
      { key: "details", label: "Опишите проблему", type: "textarea", required: true, optionsRaw: "" },
    ])
    setDialogError("")
    setIsDialogOpen(true)
  }

  function openEdit(template: SerializedTemplate) {
    setEditingId(template.id)
    setName(template.name)
    setCategory(template.category)
    setIsActive(template.isActive)
    setFields(toEditable(template.fields))
    setDialogError("")
    setIsDialogOpen(true)
  }

  function updateField(index: number, patch: Partial<EditableField>) {
    setFields((prev) => prev.map((field, i) => (i === index ? { ...field, ...patch } : field)))
  }

  function moveField(index: number, direction: -1 | 1) {
    setFields((prev) => {
      const next = [...prev]
      const target = index + direction
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  async function handleSave() {
    if (!name.trim()) {
      setDialogError("Укажите название шаблона.")
      return
    }

    const preparedFields = fromEditable(
      fields
        .filter((field) => field.label.trim())
        .map((field, index) => ({ ...field, key: makeKey(field.label, index) })),
    )

    try {
      setIsSaving(true)
      setDialogError("")

      const response = await fetch(
        editingId ? `/api/request-templates/${editingId}` : "/api/request-templates",
        {
          method: editingId ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ name, category, isActive, fields: preparedFields }),
        },
      )

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        setDialogError(data.error || "Не удалось сохранить шаблон.")
        return
      }

      setIsDialogOpen(false)
      await loadTemplates()
    } catch {
      setDialogError("Не удалось сохранить шаблон.")
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDelete() {
    if (!deletingTemplate) return

    try {
      const response = await fetch(`/api/request-templates/${deletingTemplate.id}`, {
        method: "DELETE",
        credentials: "include",
      })

      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.error || "Не удалось удалить шаблон.")
      }

      setDeletingTemplate(null)
      await loadTemplates()
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Не удалось удалить шаблон.")
      setDeletingTemplate(null)
    }
  }

  return (
    <div className="p-8">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl text-foreground">Шаблоны заявок</h1>
          <p className="mt-1 text-muted-foreground">
            Поля формы, которую заполняет арендатор при создании заявки
          </p>
        </div>
        <Button onClick={openCreate}>
          <Plus className="mr-2 h-4 w-4" />
          Новый шаблон
        </Button>
      </div>

      {error && (
        <div className="mb-6 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
          {error}
        </div>
      )}

      {isLoading ? (
        <div className="py-12 text-center text-sm text-muted-foreground">Загрузка…</div>
      ) : templates.length === 0 ? (
        <EmptyState
          icon={FileSpreadsheet}
          title="Шаблонов пока нет"
          description="Создайте первый шаблон — арендаторы увидят его в форме новой заявки."
          actionLabel="Создать шаблон"
          onAction={openCreate}
        />
      ) : (
        <div className="grid gap-6 md:grid-cols-2 xl:grid-cols-3">
          {templates.map((template) => (
            <Card key={template.id}>
              <CardHeader>
                <div className="flex items-start justify-between gap-3">
                  <CardTitle className="text-lg">{template.name}</CardTitle>
                  <Badge variant={template.isActive ? "default" : "secondary"}>
                    {template.isActive ? "Активен" : "Выключен"}
                  </Badge>
                </div>
                <p className="text-sm text-muted-foreground">
                  Категория: {getRequestCategoryLabel(template.category)}
                </p>
              </CardHeader>
              <CardContent>
                <ul className="space-y-1.5 text-sm text-muted-foreground">
                  {template.fields.map((field) => (
                    <li key={field.key} className="flex items-center gap-2">
                      <span className="h-1.5 w-1.5 rounded-full bg-brass" />
                      {field.label}
                      {field.required && <span className="text-destructive">*</span>}
                    </li>
                  ))}
                  {template.fields.length === 0 && <li>Без дополнительных полей</li>}
                </ul>
                <div className="mt-5 flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => openEdit(template)}>
                    Редактировать
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-destructive"
                    onClick={() => setDeletingTemplate(template)}
                  >
                    Удалить
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingId ? "Редактирование шаблона" : "Новый шаблон"}</DialogTitle>
            <DialogDescription>
              Добавляйте, удаляйте и переставляйте поля — форма арендатора обновится автоматически
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">
            {dialogError && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {dialogError}
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="template-name">Название *</Label>
                <Input
                  id="template-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Например: Электрика"
                />
              </div>
              <div className="space-y-2">
                <Label>Категория</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((item) => (
                      <SelectItem key={item} value={item}>
                        {getRequestCategoryLabel(item)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-lg border px-4 py-3">
              <div>
                <p className="font-medium">Активен</p>
                <p className="text-sm text-muted-foreground">Показывать арендаторам в форме заявки</p>
              </div>
              <Switch checked={isActive} onCheckedChange={setIsActive} />
            </div>

            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <Label>Поля формы</Label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    setFields((prev) => [
                      ...prev,
                      { key: "", label: "", type: "text", required: false, optionsRaw: "" },
                    ])
                  }
                >
                  <Plus className="h-4 w-4" />
                  Добавить поле
                </Button>
              </div>

              {fields.map((field, index) => (
                <div key={index} className="space-y-3 rounded-xl border p-4">
                  <div className="grid gap-3 sm:grid-cols-[1fr_180px]">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Подпись поля</Label>
                      <Input
                        value={field.label}
                        onChange={(e) => updateField(index, { label: e.target.value })}
                        placeholder="Например: Где находится проблема"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Тип</Label>
                      <Select
                        value={field.type}
                        onValueChange={(value) =>
                          updateField(index, { type: value as TemplateField["type"] })
                        }
                      >
                        <SelectTrigger className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {fieldTypes.map((type) => (
                            <SelectItem key={type.value} value={type.value}>
                              {type.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  </div>

                  {field.type === "select" && (
                    <div className="space-y-1.5">
                      <Label className="text-xs">Варианты (через запятую)</Label>
                      <Input
                        value={field.optionsRaw}
                        onChange={(e) => updateField(index, { optionsRaw: e.target.value })}
                        placeholder="Да, Нет"
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch
                        checked={field.required ?? false}
                        onCheckedChange={(checked) => updateField(index, { required: checked })}
                      />
                      Обязательное
                    </label>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => moveField(index, -1)}
                        disabled={index === 0}
                        aria-label="Выше"
                      >
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => moveField(index, 1)}
                        disabled={index === fields.length - 1}
                        aria-label="Ниже"
                      >
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-destructive"
                        onClick={() => setFields((prev) => prev.filter((_, i) => i !== index))}
                        aria-label="Удалить поле"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsDialogOpen(false)}>
              Отмена
            </Button>
            <Button onClick={() => void handleSave()} disabled={isSaving}>
              {isSaving ? "Сохранение…" : "Сохранить"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deletingTemplate !== null}
        onOpenChange={(open) => !open && setDeletingTemplate(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить шаблон?</AlertDialogTitle>
            <AlertDialogDescription>
              Шаблон «{deletingTemplate?.name ?? ""}» исчезнет из формы создания заявки.
              Существующие заявки не пострадают.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDelete()}>Удалить</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
