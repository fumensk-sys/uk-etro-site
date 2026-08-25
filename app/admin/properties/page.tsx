"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type PropertyCard = {
  id: string
  title: string
  address: string
  number: string
  floor: number
  area: number
  status: "FREE" | "OCCUPIED"
  isArchived: boolean
  tenantId: string | null
}

type PhotoRow = { id: string; storageKey: string }

const emptyForm = { title: "", address: "", number: "", floor: "1", area: "1" }

export default function AdminPropertiesPage() {
  const [properties, setProperties] = useState<PropertyCard[]>([])
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState<PropertyCard | null>(null)
  const [photos, setPhotos] = useState<PhotoRow[]>([])
  const [errorMessage, setErrorMessage] = useState("")

  async function load() {
    const response = await fetch("/api/admin/properties", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { properties?: PropertyCard[]; error?: string }
    if (!response.ok) {
      setErrorMessage(data.error || "Не удалось загрузить объекты.")
      return
    }
    setProperties(data.properties ?? [])
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load()
  }, [])

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault()
    setErrorMessage("")
    const response = await fetch("/api/admin/properties", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: form.title,
        address: form.address,
        number: form.number,
        floor: Number(form.floor),
        area: Number(form.area),
      }),
    })
    if (!response.ok) {
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      setErrorMessage(data.error || "Не удалось создать объект.")
      return
    }
    setForm(emptyForm)
    await load()
  }

  async function saveEdit() {
    if (!editing) return
    const response = await fetch(`/api/admin/properties/${editing.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: editing.title,
        address: editing.address,
        number: editing.number,
        floor: editing.floor,
        area: editing.area,
      }),
    })
    if (!response.ok) {
      setErrorMessage("Не удалось сохранить объект.")
      return
    }
    setEditing(null)
    await load()
  }

  async function archive(id: string, isArchived: boolean) {
    const response = await fetch(`/api/admin/properties/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isArchived }),
    })
    if (!response.ok) {
      setErrorMessage("Не удалось изменить архив.")
      return
    }
    await load()
  }

  async function openPhotos(property: PropertyCard) {
    setEditing(property)
    const response = await fetch(`/api/admin/properties/${property.id}/photos`, { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { photos?: PhotoRow[] }
    setPhotos(data.photos ?? [])
  }

  async function uploadPhoto(propertyId: string, file: File) {
    const body = new FormData()
    body.set("file", file)
    const response = await fetch(`/api/admin/properties/${propertyId}/photos`, {
      method: "POST",
      credentials: "include",
      body,
    })
    if (!response.ok) {
      setErrorMessage("Не удалось загрузить фото.")
      return
    }
    await openPhotos(properties.find((item) => item.id === propertyId) ?? { id: propertyId } as PropertyCard)
  }

  async function removePhoto(propertyId: string, photoId: string) {
    await fetch(`/api/admin/properties/${propertyId}/photos/${photoId}`, { method: "DELETE", credentials: "include" })
    setPhotos((current) => current.filter((photo) => photo.id !== photoId))
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="font-display text-3xl text-foreground">Объекты</h1>
        <p className="mt-1 text-muted-foreground">Карточки помещений, архив и фото. Публичный каталог не изменяется.</p>
      </div>

      <form onSubmit={handleCreate} className="grid max-w-xl gap-4 rounded-2xl border border-border p-6">
        <div className="grid gap-2">
          <Label htmlFor="title">Название</Label>
          <Input id="title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="address">Адрес</Label>
          <Input id="address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} required />
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div className="grid gap-2">
            <Label htmlFor="number">№</Label>
            <Input id="number" value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="floor">Этаж</Label>
            <Input id="floor" value={form.floor} onChange={(e) => setForm({ ...form, floor: e.target.value })} required />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="area">Площадь</Label>
            <Input id="area" value={form.area} onChange={(e) => setForm({ ...form, area: e.target.value })} required />
          </div>
        </div>
        <Button type="submit">Создать</Button>
      </form>

      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}

      <ul className="space-y-3">
        {properties.map((property) => (
          <li key={property.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-medium">{property.title}</p>
                <p className="text-sm text-muted-foreground">
                  {property.address} · {property.status === "OCCUPIED" ? "Занято" : "Свободно"}
                  {property.isArchived ? " · Архив" : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => void openPhotos(property)}>Редактировать</Button>
                <Button type="button" variant="outline" onClick={() => void archive(property.id, !property.isArchived)}>
                  {property.isArchived ? "Вернуть" : "В архив"}
                </Button>
              </div>
            </div>
            {editing?.id === property.id ? (
              <div className="mt-4 grid max-w-xl gap-3">
                <Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                <Input value={editing.address} onChange={(e) => setEditing({ ...editing, address: e.target.value })} />
                <Button type="button" onClick={() => void saveEdit()}>Сохранить</Button>
                <div className="grid gap-2">
                  <Label>Фото</Label>
                  <Input type="file" accept="image/jpeg,image/png" onChange={(e) => {
                    const file = e.target.files?.[0]
                    if (file) void uploadPhoto(property.id, file)
                  }} />
                  <ul className="space-y-1 text-sm">
                    {photos.map((photo) => (
                      <li key={photo.id} className="flex items-center justify-between">
                        <span>{photo.storageKey}</span>
                        <Button type="button" variant="outline" onClick={() => void removePhoto(property.id, photo.id)}>Удалить фото</Button>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
