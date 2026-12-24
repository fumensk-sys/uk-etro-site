"use client"

import { ConfirmActionButton } from "@/components/admin/confirm-action-button"
import { CampusBuildingPicker } from "@/components/admin/campus-building-picker"
import { useCallback, useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, MapPin, Plus, Search } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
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
import { Textarea } from "@/components/ui/textarea"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"
import { getCampusBuildingGeometry, type CampusSiteKey } from "@/lib/campus-masterplan-geometry"
import { isCabinetOnlyAddress, resolveCampusSiteKey } from "@/lib/catalog-engineering"

const PAGE_SIZE = 25

type PropertyCard = {
  id: string
  buildingId: string
  buildingName?: string
  siteKey: CampusSiteKey | null
  title: string
  address: string
  number: string
  floor: number
  area: number
  monthlyRent: number
  description: string
  status: "FREE" | "OCCUPIED" | "MAINTENANCE"
  visibility?: "AUTO" | "SHOWN" | "HIDDEN"
  isArchived: boolean
  tenantId: string | null
}
type PhotoRow = { id: string; storageKey: string; publicSrc?: string }
type TenantOption = { id: string; firstName: string; lastName: string; companyName?: string }

const emptyForm: {
  title: string
  address: string
  siteKey: CampusSiteKey | null
  number: string
  floor: string
  area: string
  monthlyRent: string
  description: string
  hideFromSite: boolean
} = {
  title: "",
  address: "",
  siteKey: null,
  number: "",
  floor: "",
  area: "",
  monthlyRent: "",
  description: "",
  hideFromSite: false,
}

export default function AdminPropertiesPage() {
  const [properties, setProperties] = useState<PropertyCard[]>([])
  const [propertyView, setPropertyView] = useState<"active" | "archive">("active")
  const [searchQuery, setSearchQuery] = useState("")
  const [page, setPage] = useState(1)
  const [createOpen, setCreateOpen] = useState(false)
  const [form, setForm] = useState(emptyForm)
  const [editing, setEditing] = useState<PropertyCard | null>(null)
  const [photos, setPhotos] = useState<PhotoRow[]>([])
  const [coverId, setCoverId] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState("")
  const [isLoading, setIsLoading] = useState(true)
  const [tenants, setTenants] = useState<TenantOption[]>([])

  const load = useCallback(async (view: "active" | "archive") => {
    setIsLoading(true)
    const endpoint = view === "archive"
      ? "/api/admin/properties?archived=true"
      : "/api/admin/properties?archived=false"
    try {
      const response = await fetch(endpoint, { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as {
        properties?: PropertyCard[]
        tenants?: TenantOption[]
        error?: string
      }
      if (!response.ok) {
        setErrorMessage(data.error || "Не удалось загрузить объекты.")
        return
      }
      setProperties(data.properties ?? [])
      setTenants(data.tenants ?? [])
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load(propertyView)
  }, [load, propertyView])

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault()
    setErrorMessage("")
    const floorNum = Number(form.floor.trim())
    const areaNum = Number(form.area.trim().replace(",", "."))
    if (!form.floor.trim() || !Number.isInteger(floorNum)) {
      setErrorMessage("Укажите этаж целым числом (например, 1, 3 или -1 для цоколя).")
      return
    }
    if (!form.area.trim() || !Number.isFinite(areaNum) || areaNum <= 0) {
      setErrorMessage("Укажите реальную площадь помещения в м² (больше нуля).")
      return
    }
    const response = await fetch("/api/admin/properties", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: form.title,
        address: form.address,
        siteKey: form.siteKey,
        number: form.number,
        floor: floorNum,
        area: areaNum,
        visibility: form.hideFromSite || isCabinetOnlyAddress(form.address) ? "HIDDEN" : "AUTO",
      }),
    })
    if (!response.ok) {
      setErrorMessage("Не удалось создать объект.")
      toast.error("Не удалось создать объект.")
      return
    }
    setForm(emptyForm)
    setCreateOpen(false)
    toast.success("Объект создан и привязан к корпусу")
    await load(propertyView)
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
        siteKey: editing.siteKey,
        number: editing.number,
        floor: editing.floor,
        area: editing.area,
        monthlyRent: editing.monthlyRent,
        description: editing.description,
        tenantId: editing.tenantId,
        visibility: isCabinetOnlyAddress(editing.address) ? "HIDDEN" : editing.visibility ?? "AUTO",
      }),
    })
    if (!response.ok) {
      setErrorMessage("Не удалось сохранить объект.")
      toast.error("Не удалось сохранить объект.")
      return
    }
    setEditing(null)
    toast.success("Объект сохранён")
    await load(propertyView)
  }

  async function archive(id: string, isArchived: boolean, options?: { silent?: boolean }) {
    const response = await fetch(`/api/admin/properties/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isArchived }),
    })
    if (!response.ok) {
      setErrorMessage("Не удалось изменить статус объекта.")
      toast.error("Не удалось изменить статус объекта.")
      return
    }
    await load(propertyView)
    if (!options?.silent) {
      toast.success(isArchived ? "Объект перенесён в архив" : "Объект восстановлен", {
        action: isArchived
          ? {
              label: "Отменить",
              onClick: () => {
                void archive(id, false, { silent: true })
              },
            }
          : undefined,
      })
    }
  }

  async function openEditor(property: PropertyCard) {
    setEditing(property)
    const response = await fetch(`/api/admin/properties/${property.id}/photos`, { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { photos?: PhotoRow[] }
    const next = data.photos ?? []
    setPhotos(next)
    setCoverId(next[0]?.id ?? null)
  }

  async function uploadPhoto(propertyId: string, file: File) {
    const body = new FormData()
    body.set("file", file)
    const response = await fetch(`/api/admin/properties/${propertyId}/photos`, { method: "POST", credentials: "include", body })
    if (!response.ok) {
      setErrorMessage("Не удалось загрузить фото.")
      return
    }
    await openEditor(properties.find((item) => item.id === propertyId) ?? { id: propertyId } as PropertyCard)
  }

  async function removePhoto(propertyId: string, photoId: string) {
    const response = await fetch(`/api/admin/properties/${propertyId}/photos/${photoId}`, { method: "DELETE", credentials: "include" })
    if (!response.ok) {
      setErrorMessage("Не удалось удалить фото.")
      toast.error("Не удалось удалить фото.")
      return
    }
    setPhotos((current) => current.filter((photo) => photo.id !== photoId))
    toast.success("Фотография удалена")
  }

  const filteredProperties = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return properties
    return properties.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.address.toLowerCase().includes(q) ||
        item.number.toLowerCase().includes(q) ||
        (item.buildingName ?? "").toLowerCase().includes(q),
    )
  }, [properties, searchQuery])

  const totalPages = Math.max(1, Math.ceil(filteredProperties.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pageProperties = filteredProperties.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Объекты"
        description="Карточки попадают в публичный каталог, пока не в архиве."
        actions={
          <Button type="button" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" aria-hidden="true" />
            Добавить помещение
          </Button>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex gap-2" role="tablist" aria-label="Списки объектов">
          <Button
            type="button"
            variant={propertyView === "active" ? "default" : "outline"}
            role="tab"
            aria-selected={propertyView === "active"}
            onClick={() => { setEditing(null); setPage(1); setPropertyView("active") }}
          >
            Активные
          </Button>
          <Button
            type="button"
            variant={propertyView === "archive" ? "default" : "outline"}
            role="tab"
            aria-selected={propertyView === "archive"}
            onClick={() => { setEditing(null); setPage(1); setPropertyView("archive") }}
          >
            Архив
          </Button>
        </div>

        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Поиск помещений"
            placeholder="Поиск по названию, адресу, номеру…"
            className="pl-10"
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value)
              setPage(1)
            }}
          />
        </div>
      </div>

      {!isLoading ? (
        <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
          Найдено помещений: <span className="font-medium text-foreground">{filteredProperties.length}</span>
        </p>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          className="max-w-2xl rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm text-destructive"
        >
          {errorMessage}
        </div>
      ) : null}

      <ul className="space-y-3">
        {pageProperties.map((property) => {
          const boundGeo = property.siteKey ? getCampusBuildingGeometry(property.siteKey) : null
          return (
          <li key={property.id} className="rounded-xl border border-border bg-card px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="font-medium text-foreground">{property.title}</p>
                <p className="text-sm text-muted-foreground">
                  {property.address} ·{" "}
                  {property.status === "OCCUPIED"
                    ? "Занято"
                    : property.status === "MAINTENANCE"
                      ? "На ремонте"
                      : "Свободно"}
                  {property.isArchived ? " · Архив" : ""}
                  {property.visibility === "HIDDEN" || isCabinetOnlyAddress(property.address)
                    ? " · Только в ЛК (скрыто с сайта)"
                    : ""}
                </p>
                <p className="inline-flex items-center gap-1.5 text-sm">
                  <MapPin className={`h-3.5 w-3.5 shrink-0 ${boundGeo ? "text-primary" : "text-warning"}`} aria-hidden="true" />
                  {boundGeo ? (
                    <span className="text-primary">
                      На 3D-генплане: <strong>№ {boundGeo.order} · {boundGeo.canonicalName}</strong> ({boundGeo.shortAddress})
                    </span>
                  ) : (
                    <span className="text-warning">
                      Не привязано к корпусу на 3D-схеме квартала
                    </span>
                  )}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => void openEditor(property)}>Редактировать</Button>
                {property.isArchived ? (
                  <Button type="button" variant="outline" onClick={() => void archive(property.id, false)}>Вернуть</Button>
                ) : (
                  <ConfirmActionButton
                    triggerLabel="В архив"
                    title={`Перенести «${property.title}» в архив?`}
                    description="Помещение исчезнет из публичного каталога и из списков заявок. Позже его можно вернуть из архива."
                    confirmLabel="Перенести в архив"
                    onConfirm={() => archive(property.id, true)}
                  />
                )}
              </div>
            </div>
            {editing?.id === property.id ? (
              <div className="mt-4 grid max-w-2xl gap-3 border-t border-border/70 pt-4">
                <CampusBuildingPicker
                  idPrefix={`edit-property-${property.id}`}
                  siteKey={editing.siteKey}
                  onSelect={(nextKey, canonicalAddress) =>
                    setEditing((prev) =>
                      prev
                        ? {
                            ...prev,
                            siteKey: nextKey,
                            address: canonicalAddress ?? prev.address,
                          }
                        : prev,
                    )
                  }
                />
                <Label>Название</Label>
                <Input value={editing.title} onChange={(e) => setEditing({ ...editing, title: e.target.value })} />
                <Label>Адрес</Label>
                <Input
                  value={editing.address}
                  onChange={(e) => {
                    const nextAddress = e.target.value
                    setEditing({
                      ...editing,
                      address: nextAddress,
                      siteKey: resolveCampusSiteKey(nextAddress),
                      visibility: isCabinetOnlyAddress(nextAddress) ? "HIDDEN" : editing.visibility,
                    })
                  }}
                />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <div><Label>№</Label><Input value={editing.number} onChange={(e) => setEditing({ ...editing, number: e.target.value })} /></div>
                  <div><Label>Этаж</Label><Input value={String(editing.floor)} onChange={(e) => setEditing({ ...editing, floor: Number(e.target.value) })} /></div>
                  <div><Label>Площадь, м²</Label><Input value={String(editing.area)} onChange={(e) => setEditing({ ...editing, area: Number(e.target.value) })} /></div>
                  <div><Label>Цена ₽/мес</Label><Input value={String(editing.monthlyRent ?? 0)} onChange={(e) => setEditing({ ...editing, monthlyRent: Number(e.target.value) })} /></div>
                </div>
                <Label>Статус</Label>
                <p className="text-sm text-muted-foreground">Занято, если выбран арендатор; иначе Свободно.</p>
                <Label>Описание</Label>
                <Textarea className="min-h-32" rows={6} value={editing.description ?? ""} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
                <Label>Арендатор</Label>
                <select
                  className="select-native w-full"
                  value={editing.tenantId ?? ""}
                  onChange={(e) => setEditing({ ...editing, tenantId: e.target.value || null, status: e.target.value ? "OCCUPIED" : "FREE" })}
                >
                  <option value="">Не привязан — Свободно</option>
                  {tenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {`${tenant.firstName} ${tenant.lastName}`.trim()}
                      {tenant.companyName ? ` · ${tenant.companyName}` : ""}
                    </option>
                  ))}
                </select>
                <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-foreground">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-input accent-primary"
                    checked={editing.visibility === "HIDDEN" || isCabinetOnlyAddress(editing.address)}
                    disabled={isCabinetOnlyAddress(editing.address)}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        visibility: e.target.checked ? "HIDDEN" : "AUTO",
                      })
                    }
                  />
                  <span>
                    Скрыть с публичного сайта (только для ЛК: заявки, контрагенты, пользователи, переписка)
                  </span>
                </label>
                <p className="text-sm text-muted-foreground">Статус: {editing.status === "OCCUPIED" ? "Занято" : "Свободно"}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => void saveEdit()}>Сохранить</Button>
                  <Button type="button" variant="outline" onClick={() => setEditing(null)}>Закрыть</Button>
                </div>
                <Label>Фото — сетка миниатюр, первая считается главной</Label>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {photos.map((photo) => (
                    <div key={photo.id} className={`relative overflow-hidden rounded-lg border ${coverId === photo.id ? "border-primary" : "border-border"}`}>
                      <img
                        src={photo.publicSrc || (photo.storageKey.startsWith("/properties/") ? photo.storageKey : `/api/admin/properties/${property.id}/photos/${photo.id}`)}
                        alt={`Фото помещения ${property.title}`}
                        loading="lazy"
                        decoding="async"
                        className="h-24 w-full object-cover"
                        onError={(event) => {
                          const image = event.currentTarget
                          if (!image.dataset.fallback) {
                            image.dataset.fallback = "1"
                            image.src = `/api/admin/properties/${property.id}/photos/${photo.id}`
                            return
                          }
                          image.src = "data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 96'%3E%3Crect fill='%23e7e5e4' width='120' height='96'/%3E%3C/svg%3E"
                        }}
                      />
                      <div className="flex justify-between p-1">
                        <Button type="button" variant="outline" size="sm" onClick={() => setCoverId(photo.id)}>Главная</Button>
                        <Button type="button" variant="outline" size="sm" onClick={() => void removePhoto(property.id, photo.id)}>Удалить</Button>
                      </div>
                    </div>
                  ))}
                </div>
                <Input type="file" accept="image/jpeg,image/png" onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void uploadPhoto(property.id, file)
                }} />
              </div>
            ) : null}
          </li>
          )
        })}
      </ul>
      {totalPages > 1 ? (
        <nav aria-label="Страницы списка объектов" className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
            <ChevronLeft className="size-4" aria-hidden="true" />
            Назад
          </Button>
          <span className="text-sm text-muted-foreground tabular-nums">
            Страница {safePage} из {totalPages}
          </span>
          <Button type="button" variant="outline" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
            Далее
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </nav>
      ) : null}
      {isLoading && properties.length === 0 ? (
        <ListRowsSkeleton rows={4} label="Загрузка объектов" />
      ) : null}
      {!isLoading && filteredProperties.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {searchQuery.trim()
            ? "Помещений по запросу не найдено."
            : propertyView === "archive"
              ? "Архив пуст."
              : "Активных объектов нет."}
        </p>
      ) : null}

      <Sheet open={createOpen} onOpenChange={setCreateOpen}>
        <SheetContent side="right" className="flex w-full max-w-xl flex-col gap-0 overflow-hidden p-0">
          <SheetHeader className="border-b border-border/70 px-5 py-4">
            <SheetTitle>Новое помещение</SheetTitle>
            <SheetDescription>
              Выберите корпус на 3D-генплане квартала — адрес подставится автоматически, а объект сразу появится в нужном здании каталога.
            </SheetDescription>
          </SheetHeader>
          <form onSubmit={handleCreate} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <CampusBuildingPicker
                idPrefix="create-property"
                siteKey={form.siteKey}
                onSelect={(nextKey, canonicalAddress) =>
                  setForm((prev) => ({
                    ...prev,
                    siteKey: nextKey,
                    address: canonicalAddress ?? prev.address,
                  }))
                }
              />

              <div className="space-y-1.5">
                <Label htmlFor="title">Название</Label>
                <Input id="title" placeholder="например Офис на 4-м этаже с панорамными окнами" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} required />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="address">Адрес</Label>
                <Input
                  id="address"
                  placeholder="ул. Планетная, 30"
                  value={form.address}
                  onChange={(e) => {
                    const nextAddress = e.target.value
                    setForm((prev) => ({
                      ...prev,
                      address: nextAddress,
                      siteKey: resolveCampusSiteKey(nextAddress),
                      hideFromSite: isCabinetOnlyAddress(nextAddress) ? true : prev.hideFromSite,
                    }))
                  }}
                  required
                />
              </div>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="number">№ помещения</Label>
                  <Input
                    id="number"
                    placeholder="Например, Ц-1"
                    value={form.number}
                    onChange={(e) => setForm({ ...form, number: e.target.value })}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="floor">Этаж</Label>
                  <Input
                    id="floor"
                    type="number"
                    inputMode="numeric"
                    step={1}
                    placeholder="Например, 3"
                    value={form.floor}
                    onChange={(e) => setForm({ ...form, floor: e.target.value })}
                    className="tabular-nums"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="area">Площадь, м²</Label>
                  <Input
                    id="area"
                    type="number"
                    inputMode="decimal"
                    min="0.1"
                    step="0.1"
                    placeholder="Например, 120"
                    value={form.area}
                    onChange={(e) => setForm({ ...form, area: e.target.value })}
                    className="tabular-nums"
                    required
                  />
                </div>
              </div>
              <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm text-foreground">
                <input
                  type="checkbox"
                  className="size-4 rounded border-input accent-primary"
                  checked={form.hideFromSite || isCabinetOnlyAddress(form.address)}
                  disabled={isCabinetOnlyAddress(form.address)}
                  onChange={(e) => setForm({ ...form, hideFromSite: e.target.checked })}
                />
                <span>
                  Скрыть с публичного сайта (только для ЛК: заявки, контрагенты, пользователи, переписка)
                </span>
              </label>
            </div>
            <div className="flex gap-2 border-t border-border/70 px-5 py-3">
              <Button type="submit" className="flex-1 sm:flex-none">Создать помещение</Button>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Отмена</Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </div>
  )
}
