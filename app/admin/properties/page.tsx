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
import { Textarea } from "@/components/ui/textarea"
import { Search, Plus, MoreHorizontal, MapPin, Ruler, Building2 } from "lucide-react"
import { EmptyState } from "@/components/EmptyState"
import Link from "next/link"

type BuildingRecord = {
  id: string
  name: string
  address: string
  totalArea: number
  floors: number
  landlordId: string
  type?: string
  description?: string
}

type BuildingFormState = {
  name: string
  address: string
  totalArea: string
  floors: string
  description: string
}

const initialFormState: BuildingFormState = {
  name: "",
  address: "",
  totalArea: "",
  floors: "",
  description: "",
}

function getTypeBadge(type: string) {
  const styles: Record<string, string> = {
    office: "bg-info/10 text-info",
    retail: "bg-primary/10 text-primary",
    warehouse: "bg-warning/10 text-warning",
    mixed: "bg-success/10 text-success",
  }
  const labels: Record<string, string> = {
    office: "Офис",
    retail: "Торговля",
    warehouse: "Склад",
    mixed: "Смешанный",
  }
  const normalizedType = type || "mixed"
  return <Badge className={styles[normalizedType] ?? styles.mixed}>{labels[normalizedType] ?? labels.mixed}</Badge>
}

function mapBuildingToForm(building: BuildingRecord): BuildingFormState {
  return {
    name: building.name ?? "",
    address: building.address ?? "",
    totalArea: building.totalArea?.toString?.() ?? "",
    floors: building.floors?.toString?.() ?? "",
    description: building.description ?? "",
  }
}

export default function AdminPropertiesPage() {
  const [searchQuery, setSearchQuery] = useState("")
  const [buildings, setBuildings] = useState<BuildingRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [createForm, setCreateForm] = useState<BuildingFormState>(initialFormState)
  const [editForm, setEditForm] = useState<BuildingFormState>(initialFormState)
  const [editingBuildingId, setEditingBuildingId] = useState<string | null>(null)
  const [deletingBuilding, setDeletingBuilding] = useState<BuildingRecord | null>(null)

  const normalizedQuery = searchQuery.toLowerCase()

  const filteredBuildings = useMemo(
    () =>
      buildings.filter(
        (building) =>
          (building.name ?? "").toLowerCase().includes(normalizedQuery) ||
          (building.address ?? "").toLowerCase().includes(normalizedQuery)
      ),
    [buildings, normalizedQuery]
  )

  async function loadBuildings() {
    try {
      setIsLoading(true)
      setErrorMessage("")
      const response = await fetch("/api/buildings", { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as {
        buildings?: BuildingRecord[]
        error?: string
      }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось загрузить объекты.")
      }
      setBuildings(data.buildings ?? [])
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось загрузить объекты.")
      setBuildings([])
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function loadInitialBuildings() {
      try {
        const response = await fetch("/api/buildings", { credentials: "include", cache: "no-store" })
        const data = (await response.json().catch(() => ({}))) as {
          buildings?: BuildingRecord[]
          error?: string
        }
        if (!response.ok) {
          throw new Error(data.error || "Не удалось загрузить объекты.")
        }
        if (!cancelled) {
          setBuildings(data.buildings ?? [])
        }
      } catch (error) {
        if (!cancelled) {
          setErrorMessage(error instanceof Error ? error.message : "Не удалось загрузить объекты.")
          setBuildings([])
        }
      } finally {
        if (!cancelled) {
          setIsLoading(false)
        }
      }
    }

    void loadInitialBuildings()

    return () => {
      cancelled = true
    }
  }, [])

  function updateCreateForm(field: keyof BuildingFormState, value: string) {
    setCreateForm((current) => ({ ...current, [field]: value }))
  }

  function updateEditForm(field: keyof BuildingFormState, value: string) {
    setEditForm((current) => ({ ...current, [field]: value }))
  }

  async function handleCreateSubmit() {
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch("/api/buildings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: createForm.name,
          address: createForm.address,
          totalArea: createForm.totalArea,
          floors: createForm.floors,
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось создать объект.")
      }
      setIsCreateOpen(false)
      setCreateForm(initialFormState)
      await loadBuildings()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось создать объект.")
    } finally {
      setIsSaving(false)
    }
  }

  function openEditDialog(building: BuildingRecord) {
    setEditingBuildingId(building.id)
    setEditForm(mapBuildingToForm(building))
    setIsEditOpen(true)
  }

  async function handleEditSubmit() {
    if (!editingBuildingId) return
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch(`/api/buildings/${editingBuildingId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name: editForm.name,
          address: editForm.address,
          totalArea: editForm.totalArea,
          floors: editForm.floors,
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось сохранить объект.")
      }
      setIsEditOpen(false)
      setEditingBuildingId(null)
      setEditForm(initialFormState)
      await loadBuildings()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось сохранить объект.")
    } finally {
      setIsSaving(false)
    }
  }

  function openDeleteDialog(building: BuildingRecord) {
    setDeletingBuilding(building)
    setIsDeleteOpen(true)
  }

  async function handleDeleteBuilding() {
    if (!deletingBuilding) return
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch(`/api/buildings/${deletingBuilding.id}`, {
        method: "DELETE",
        credentials: "include",
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось удалить объект.")
      }
      setIsDeleteOpen(false)
      setDeletingBuilding(null)
      await loadBuildings()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось удалить объект.")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="p-8">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl text-foreground">Объекты недвижимости</h1>
          <p className="mt-1 text-muted-foreground">Управление объектами в системе</p>
        </div>
        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              Добавить объект
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[600px]">
            <DialogHeader>
              <DialogTitle>Новый объект</DialogTitle>
              <DialogDescription>Заполните информацию о новом объекте недвижимости</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid gap-2">
                <Label htmlFor="create-name">Название объекта</Label>
                <Input id="create-name" value={createForm.name} onChange={(e) => updateCreateForm("name", e.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-address">Адрес</Label>
                <Input id="create-address" value={createForm.address} onChange={(e) => updateCreateForm("address", e.target.value)} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="create-area">Общая площадь (м²)</Label>
                  <Input id="create-area" type="number" value={createForm.totalArea} onChange={(e) => updateCreateForm("totalArea", e.target.value)} />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="create-floors">Этажность</Label>
                  <Input id="create-floors" type="number" value={createForm.floors} onChange={(e) => updateCreateForm("floors", e.target.value)} />
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="create-description">Описание</Label>
                <Textarea id="create-description" rows={3} value={createForm.description} onChange={(e) => updateCreateForm("description", e.target.value)} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsCreateOpen(false)}>Отмена</Button>
              <Button onClick={() => void handleCreateSubmit()} disabled={isSaving}>
                {isSaving ? "Сохранение..." : "Создать"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle>Редактирование объекта</DialogTitle>
            <DialogDescription>Обновите основную информацию по объекту недвижимости</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid gap-2">
              <Label htmlFor="edit-name">Название объекта</Label>
              <Input id="edit-name" value={editForm.name} onChange={(e) => updateEditForm("name", e.target.value)} />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-address">Адрес</Label>
              <Input id="edit-address" value={editForm.address} onChange={(e) => updateEditForm("address", e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-area">Общая площадь (м²)</Label>
                <Input id="edit-area" type="number" value={editForm.totalArea} onChange={(e) => updateEditForm("totalArea", e.target.value)} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-floors">Этажность</Label>
                <Input id="edit-floors" type="number" value={editForm.floors} onChange={(e) => updateEditForm("floors", e.target.value)} />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-description">Описание</Label>
              <Textarea id="edit-description" rows={3} value={editForm.description} onChange={(e) => updateEditForm("description", e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditOpen(false)}>Отмена</Button>
            <Button onClick={() => void handleEditSubmit()} disabled={isSaving}>
              {isSaving ? "Сохранение..." : "Сохранить"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить объект?</AlertDialogTitle>
            <AlertDialogDescription>
              Объект &quot;{deletingBuilding?.name ?? ""}&quot; будет удалён вместе со связанными помещениями, договорами, документами и заявками.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDeleteBuilding()} disabled={isSaving}>
              {isSaving ? "Удаление..." : "Удалить"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Card>
        <CardHeader>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
            <Input
              placeholder="Поиск по названию или адресу..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              className="max-w-md pl-10"
            />
          </div>
          {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Объект</TableHead>
                <TableHead>Адрес</TableHead>
                <TableHead>Тип</TableHead>
                <TableHead>Площадь</TableHead>
                <TableHead>Этажей</TableHead>
                <TableHead className="w-[50px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">Загрузка объектов...</TableCell>
                </TableRow>
              ) : filteredBuildings.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8">
                    <EmptyState
                      icon={Building2}
                      title="Объекты не найдены"
                      description="Попробуйте изменить фильтры или добавьте новое здание."
                    />
                  </TableCell>
                </TableRow>
              ) : (
                filteredBuildings.map((building) => (
                  <TableRow key={building.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-12 w-12 items-center justify-center rounded-lg bg-accent">
                          <Building2 className="h-6 w-6 text-accent-foreground" />
                        </div>
                        <div>
                          <Link href={`/admin/properties/${building.id}`} className="font-medium text-foreground hover:text-primary">
                            {building.name ?? ""}
                          </Link>
                          <p className="text-sm text-muted-foreground">ID: {building.id}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <MapPin className="h-3.5 w-3.5 flex-shrink-0" />
                        <span className="line-clamp-1">{building.address ?? ""}</span>
                      </div>
                    </TableCell>
                    <TableCell>{getTypeBadge(building.type ?? "")}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Ruler className="h-3.5 w-3.5" />
                        {building.totalArea?.toLocaleString?.() ?? ""} м²
                      </div>
                    </TableCell>
                    <TableCell className="text-muted-foreground">{building.floors ?? ""}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => openEditDialog(building)}>Редактировать</DropdownMenuItem>
                          <DropdownMenuItem asChild>
                            <Link href={`/admin/properties/${building.id}`}>Просмотр помещений</Link>
                          </DropdownMenuItem>
                          <DropdownMenuItem className="text-destructive" onClick={() => openDeleteDialog(building)}>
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
    </div>
  )
}
