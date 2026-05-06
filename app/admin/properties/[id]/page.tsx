"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ArrowLeft, Edit, MapPin, Plus, Ruler, Store, Trash2 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"

type PremiseRecord = {
  id: string
  buildingId: string
  number: string
  floor: number
  area: number
  status: string
  monthlyRent: number
}

type BuildingRecord = {
  id: string
  name: string
  address: string
  totalArea: number
  floors: number
  premises: PremiseRecord[]
}

type PremiseFormState = {
  number: string
  floor: string
  area: string
  status: string
  monthlyRent: string
}

const initialPremiseForm: PremiseFormState = {
  number: "",
  floor: "",
  area: "",
  status: "free",
  monthlyRent: "",
}

function getStatusBadge(status: string) {
  const styles: Record<string, string> = {
    free: "bg-emerald-100 text-emerald-700",
    occupied: "bg-blue-100 text-blue-700",
    maintenance: "bg-amber-100 text-amber-700",
  }
  const labels: Record<string, string> = {
    free: "Свободно",
    occupied: "Занято",
    maintenance: "Обслуживание",
  }
  return <Badge className={styles[status] ?? styles.free}>{labels[status] ?? labels.free}</Badge>
}

function mapPremiseToForm(premise: PremiseRecord): PremiseFormState {
  return {
    number: premise.number,
    floor: premise.floor.toString(),
    area: premise.area.toString(),
    status: premise.status,
    monthlyRent: premise.monthlyRent.toString(),
  }
}

export default function AdminBuildingDetailsPage({ params }: { params: Promise<{ id: string }> }) {
  const [buildingId, setBuildingId] = useState("")
  const [building, setBuilding] = useState<BuildingRecord | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState("")
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [isEditOpen, setIsEditOpen] = useState(false)
  const [isDeleteOpen, setIsDeleteOpen] = useState(false)
  const [createForm, setCreateForm] = useState<PremiseFormState>(initialPremiseForm)
  const [editForm, setEditForm] = useState<PremiseFormState>(initialPremiseForm)
  const [editingPremiseId, setEditingPremiseId] = useState<string | null>(null)
  const [deletingPremise, setDeletingPremise] = useState<PremiseRecord | null>(null)

  useEffect(() => {
    let active = true
    async function resolveParams() {
      const resolved = await params
      if (active) setBuildingId(resolved.id)
    }
    void resolveParams()
    return () => {
      active = false
    }
  }, [params])

  async function loadBuilding(id: string) {
    try {
      setIsLoading(true)
      setErrorMessage("")
      const response = await fetch(`/api/buildings/${id}`, { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { building?: BuildingRecord; error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось загрузить объект.")
      }
      setBuilding(data.building ?? null)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось загрузить объект.")
      setBuilding(null)
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    if (!buildingId) return
    void loadBuilding(buildingId)
  }, [buildingId])

  async function handleCreatePremise() {
    if (!buildingId) return
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch("/api/premises", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          buildingId,
          number: createForm.number,
          floor: createForm.floor,
          area: createForm.area,
          status: createForm.status,
          monthlyRent: createForm.monthlyRent,
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось создать помещение.")
      }
      setIsCreateOpen(false)
      setCreateForm(initialPremiseForm)
      await loadBuilding(buildingId)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось создать помещение.")
    } finally {
      setIsSaving(false)
    }
  }

  function openEditDialog(premise: PremiseRecord) {
    setEditingPremiseId(premise.id)
    setEditForm(mapPremiseToForm(premise))
    setIsEditOpen(true)
  }

  async function handleEditPremise() {
    if (!editingPremiseId || !buildingId) return
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch(`/api/premises/${editingPremiseId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          number: editForm.number,
          floor: editForm.floor,
          area: editForm.area,
          status: editForm.status,
          monthlyRent: editForm.monthlyRent,
        }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось обновить помещение.")
      }
      setIsEditOpen(false)
      setEditingPremiseId(null)
      setEditForm(initialPremiseForm)
      await loadBuilding(buildingId)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось обновить помещение.")
    } finally {
      setIsSaving(false)
    }
  }

  function openDeleteDialog(premise: PremiseRecord) {
    setDeletingPremise(premise)
    setIsDeleteOpen(true)
  }

  async function handleDeletePremise() {
    if (!deletingPremise || !buildingId) return
    try {
      setIsSaving(true)
      setErrorMessage("")
      const response = await fetch(`/api/premises/${deletingPremise.id}`, {
        method: "DELETE",
        credentials: "include",
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) {
        throw new Error(data.error || "Не удалось удалить помещение.")
      }
      setIsDeleteOpen(false)
      setDeletingPremise(null)
      await loadBuilding(buildingId)
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось удалить помещение.")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="space-y-6 p-8">
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2">
          <Link href="/admin/properties" className="inline-flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900">
            <ArrowLeft className="h-4 w-4" />
            Назад к объектам
          </Link>
          <h1 className="text-2xl font-semibold text-gray-900">{building?.name ?? "Объект недвижимости"}</h1>
          <p className="flex items-center gap-2 text-gray-500">
            <MapPin className="h-4 w-4" />
            {building?.address ?? "Загрузка адреса..."}
          </p>
        </div>

        <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
          <DialogTrigger asChild>
            <Button>
              <Plus className="mr-2 h-4 w-4" />
              Добавить помещение
            </Button>
          </DialogTrigger>
          <DialogContent className="sm:max-w-[560px]">
            <DialogHeader>
              <DialogTitle>Новое помещение</DialogTitle>
              <DialogDescription>Заполните параметры помещения для выбранного объекта.</DialogDescription>
            </DialogHeader>
            <div className="grid gap-4 py-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="create-number">Номер</Label>
                  <Input id="create-number" value={createForm.number} onChange={(e) => setCreateForm((c) => ({ ...c, number: e.target.value }))} />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="create-floor">Этаж</Label>
                  <Input id="create-floor" type="number" value={createForm.floor} onChange={(e) => setCreateForm((c) => ({ ...c, floor: e.target.value }))} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="grid gap-2">
                  <Label htmlFor="create-area">Площадь (м²)</Label>
                  <Input id="create-area" type="number" value={createForm.area} onChange={(e) => setCreateForm((c) => ({ ...c, area: e.target.value }))} />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="create-rent">Аренда в месяц</Label>
                  <Input id="create-rent" type="number" value={createForm.monthlyRent} onChange={(e) => setCreateForm((c) => ({ ...c, monthlyRent: e.target.value }))} />
                </div>
              </div>
              <div className="grid gap-2">
                <Label>Статус</Label>
                <Select value={createForm.status} onValueChange={(value) => setCreateForm((c) => ({ ...c, status: value }))}>
                  <SelectTrigger><SelectValue placeholder="Выберите статус" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="free">Свободно</SelectItem>
                    <SelectItem value="occupied">Занято</SelectItem>
                    <SelectItem value="maintenance">Обслуживание</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setIsCreateOpen(false)}>Отмена</Button>
              <Button onClick={() => void handleCreatePremise()} disabled={isSaving}>
                {isSaving ? "Сохранение..." : "Создать"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <CardHeader><CardTitle className="text-sm font-medium text-gray-500">Площадь здания</CardTitle></CardHeader>
          <CardContent className="flex items-center gap-2 text-2xl font-semibold text-gray-900">
            <Ruler className="h-5 w-5 text-gray-400" />
            {building?.totalArea?.toLocaleString("ru-RU") ?? "0"} м²
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm font-medium text-gray-500">Этажность</CardTitle></CardHeader>
          <CardContent className="text-2xl font-semibold text-gray-900">{building?.floors ?? "0"}</CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle className="text-sm font-medium text-gray-500">Помещений</CardTitle></CardHeader>
          <CardContent className="flex items-center gap-2 text-2xl font-semibold text-gray-900">
            <Store className="h-5 w-5 text-gray-400" />
            {building?.premises.length ?? 0}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Помещения</CardTitle>
          {errorMessage ? <p className="mt-2 text-sm text-red-600">{errorMessage}</p> : null}
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Номер</TableHead>
                <TableHead>Этаж</TableHead>
                <TableHead>Площадь</TableHead>
                <TableHead>Аренда</TableHead>
                <TableHead>Статус</TableHead>
                <TableHead className="w-[140px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-gray-500">Загрузка помещений...</TableCell></TableRow>
              ) : !building || building.premises.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-gray-500">Для этого объекта ещё нет помещений.</TableCell></TableRow>
              ) : (
                building.premises.map((premise) => (
                  <TableRow key={premise.id}>
                    <TableCell className="font-medium">{premise.number}</TableCell>
                    <TableCell>{premise.floor}</TableCell>
                    <TableCell>{premise.area.toLocaleString("ru-RU")} м²</TableCell>
                    <TableCell>{premise.monthlyRent.toLocaleString("ru-RU")} ₽/мес</TableCell>
                    <TableCell>{getStatusBadge(premise.status)}</TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-2">
                        <Button variant="outline" size="sm" onClick={() => openEditDialog(premise)}>
                          <Edit className="mr-2 h-4 w-4" />
                          Изменить
                        </Button>
                        <Button variant="outline" size="sm" className="text-red-600" onClick={() => openDeleteDialog(premise)}>
                          <Trash2 className="mr-2 h-4 w-4" />
                          Удалить
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={isEditOpen} onOpenChange={setIsEditOpen}>
        <DialogContent className="sm:max-w-[560px]">
          <DialogHeader>
            <DialogTitle>Редактирование помещения</DialogTitle>
            <DialogDescription>Обновите параметры помещения и сохраните изменения.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-number">Номер</Label>
                <Input id="edit-number" value={editForm.number} onChange={(e) => setEditForm((c) => ({ ...c, number: e.target.value }))} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-floor">Этаж</Label>
                <Input id="edit-floor" type="number" value={editForm.floor} onChange={(e) => setEditForm((c) => ({ ...c, floor: e.target.value }))} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-area">Площадь (м²)</Label>
                <Input id="edit-area" type="number" value={editForm.area} onChange={(e) => setEditForm((c) => ({ ...c, area: e.target.value }))} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-rent">Аренда в месяц</Label>
                <Input id="edit-rent" type="number" value={editForm.monthlyRent} onChange={(e) => setEditForm((c) => ({ ...c, monthlyRent: e.target.value }))} />
              </div>
            </div>
            <div className="grid gap-2">
              <Label>Статус</Label>
              <Select value={editForm.status} onValueChange={(value) => setEditForm((c) => ({ ...c, status: value }))}>
                <SelectTrigger><SelectValue placeholder="Выберите статус" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="free">Свободно</SelectItem>
                  <SelectItem value="occupied">Занято</SelectItem>
                  <SelectItem value="maintenance">Обслуживание</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsEditOpen(false)}>Отмена</Button>
            <Button onClick={() => void handleEditPremise()} disabled={isSaving}>
              {isSaving ? "Сохранение..." : "Сохранить"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={isDeleteOpen} onOpenChange={setIsDeleteOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить помещение?</AlertDialogTitle>
            <AlertDialogDescription>
              Помещение "{deletingPremise?.number ?? ""}" будет удалено вместе со связанными договорами, документами и заявками.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isSaving}>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDeletePremise()} disabled={isSaving}>
              {isSaving ? "Удаление..." : "Удалить"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
