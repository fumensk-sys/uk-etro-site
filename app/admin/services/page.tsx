"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { PageHeader } from "@/components/ui/page-header"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"
import { SERVICE_CATEGORIES, SERVICE_CATEGORY_LABELS, SERVICE_SCOPES, SERVICE_SCOPE_LABELS } from "@/lib/inquiries/labels"
import { SERVICE_PRICE_KINDS, SERVICE_PRICE_KIND_LABELS } from "@/lib/services/labels"

type Offer = {
  id: string
  slug: string
  category: string
  categoryLabel: string
  scope: string
  scopeLabel: string
  title: string
  summary: string
  description: string
  territory: string
  conditions: string
  priceKind: string
  priceAmount: string | null
  priceUnit: string
  priceLabel: string
  isActive: boolean
  sortOrder: number
}

type Draft = {
  slug: string
  category: string
  scope: string
  title: string
  summary: string
  description: string
  territory: string
  conditions: string
  priceKind: string
  priceAmount: string
  priceUnit: string
  sortOrder: string
  isActive: boolean
}

const emptyDraft: Draft = {
  slug: "",
  category: "CLEANING",
  scope: "TERRITORY",
  title: "",
  summary: "",
  description: "",
  territory: "",
  conditions: "",
  priceKind: "ON_REQUEST",
  priceAmount: "",
  priceUnit: "",
  sortOrder: "0",
  isActive: false,
}

function toDraft(offer: Offer): Draft {
  return {
    slug: offer.slug,
    category: offer.category,
    scope: offer.scope,
    title: offer.title,
    summary: offer.summary,
    description: offer.description,
    territory: offer.territory,
    conditions: offer.conditions,
    priceKind: offer.priceKind,
    priceAmount: offer.priceAmount ?? "",
    priceUnit: offer.priceUnit,
    sortOrder: String(offer.sortOrder),
    isActive: offer.isActive,
  }
}

function toBody(draft: Draft) {
  return {
    ...draft,
    priceAmount: draft.priceKind === "ON_REQUEST" || !draft.priceAmount.trim() ? null : draft.priceAmount,
    sortOrder: Number.parseInt(draft.sortOrder, 10) || 0,
  }
}

const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"

/** Витрина услуг ТЗ 3.1.1: администратор добавляет, редактирует и отключает предложения. */
export default function AdminServicesPage() {
  const [offers, setOffers] = useState<Offer[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")
  const [editingId, setEditingId] = useState<string | null>(null)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/services", { credentials: "include", cache: "no-store" })
      const data = (await response.json().catch(() => ({}))) as { offers?: Offer[]; error?: string }
      if (!response.ok) {
        setErrorMessage(data.error || "Не удалось загрузить услуги.")
        return
      }
      setOffers(data.offers ?? [])
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  function open(offer: Offer | null) {
    setEditingId(offer?.id ?? null)
    setDraft(offer ? toDraft(offer) : { ...emptyDraft })
    setFieldErrors({})
    setErrorMessage("")
  }

  async function save(body: Record<string, unknown>, id: string | null) {
    setSaving(true)
    setErrorMessage("")
    const response = await fetch(id ? `/api/services/${id}` : "/api/services", {
      method: id ? "PATCH" : "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = (await response.json().catch(() => ({}))) as {
      error?: string
      details?: { field: string; message: string }[]
    }
    setSaving(false)
    if (!response.ok) {
      setErrorMessage(data.error || "Не удалось сохранить услугу.")
      setFieldErrors(Object.fromEntries((data.details ?? []).map((issue) => [issue.field, issue.message])))
      return false
    }
    await load()
    return true
  }

  function field(name: keyof Draft, label: string, multiline = false) {
    if (!draft) return null
    const id = `service-${name}`
    const value = String(draft[name])
    return (
      <div className="space-y-1.5">
        <Label htmlFor={id}>{label}</Label>
        {multiline ? (
          <Textarea id={id} rows={4} value={value} onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} />
        ) : (
          <Input id={id} className="w-full min-w-0" value={value} onChange={(event) => setDraft({ ...draft, [name]: event.target.value })} />
        )}
        {fieldErrors[name] ? <p className="text-xs text-destructive">{fieldErrors[name]}</p> : null}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Услуги витрины"
        description="Тексты, территорию и цены даёт Заказчик. Новая услуга скрыта, пока её не включат."
        actions={
          <div className="flex items-center gap-3">
            <Link href="/admin/inquiries" className="text-sm text-primary">
              Обращения
            </Link>
            <Button type="button" onClick={() => open(null)}>
              Добавить услугу
            </Button>
          </div>
        }
      />
      {errorMessage && !draft ? <p className="text-sm text-destructive">{errorMessage}</p> : null}

      {isLoading && offers.length === 0 ? <ListRowsSkeleton rows={4} label="Загрузка услуг витрины" /> : null}
      <ul className="space-y-3">
        {offers.map((offer) => (
          <li key={offer.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">
                  {offer.title}{" "}
                  <span className="text-sm font-normal text-muted-foreground">/services/{offer.slug}</span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {offer.categoryLabel} · {offer.scopeLabel} · {offer.priceLabel} ·{" "}
                  {offer.isActive ? "на витрине" : "скрыта"}
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <Button type="button" variant="outline" onClick={() => open(offer)}>
                  Изменить
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={() => void save({ isActive: !offer.isActive }, offer.id)}
                >
                  {offer.isActive ? "Скрыть" : "Показать"}
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {!isLoading && offers.length === 0 && !errorMessage ? <p className="text-sm text-muted-foreground">Услуг пока нет.</p> : null}

      {draft ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <form
            className="max-h-[92vh] w-full min-w-0 max-w-2xl space-y-3 overflow-y-auto rounded-2xl border border-border bg-background p-4"
            onSubmit={(event) => {
              event.preventDefault()
              void save(toBody(draft), editingId).then((ok) => {
                if (ok) setDraft(null)
              })
            }}
          >
            <h2 className="font-medium">{editingId ? "Изменить услугу" : "Новая услуга"}</h2>
            {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
            {field("title", "Название")}
            {field("slug", "Адрес страницы (латиница, цифры, дефис)")}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="service-category">Направление</Label>
                <select
                  id="service-category"
                  className={selectClass}
                  value={draft.category}
                  onChange={(event) => setDraft({ ...draft, category: event.target.value })}
                >
                  {SERVICE_CATEGORIES.map((value) => (
                    <option key={value} value={value}>
                      {SERVICE_CATEGORY_LABELS[value]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="service-scope">Где оказывается</Label>
                <select
                  id="service-scope"
                  className={selectClass}
                  value={draft.scope}
                  onChange={(event) => setDraft({ ...draft, scope: event.target.value })}
                >
                  {SERVICE_SCOPES.map((value) => (
                    <option key={value} value={value}>
                      {SERVICE_SCOPE_LABELS[value]}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            {field("summary", "Кратко для карточки")}
            {field("description", "Описание", true)}
            {field("territory", "Территория оказания")}
            {field("conditions", "Условия", true)}
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="service-priceKind">Цена</Label>
                <select
                  id="service-priceKind"
                  className={selectClass}
                  value={draft.priceKind}
                  onChange={(event) => setDraft({ ...draft, priceKind: event.target.value })}
                >
                  {SERVICE_PRICE_KINDS.map((value) => (
                    <option key={value} value={value}>
                      {SERVICE_PRICE_KIND_LABELS[value]}
                    </option>
                  ))}
                </select>
              </div>
              {draft.priceKind !== "ON_REQUEST" ? field("priceAmount", "Сумма, ₽") : null}
              {draft.priceKind !== "ON_REQUEST" ? field("priceUnit", "Единица (за час, за м²)") : null}
            </div>
            {field("sortOrder", "Порядок на витрине")}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={draft.isActive}
                onChange={(event) => setDraft({ ...draft, isActive: event.target.checked })}
              />
              Показывать на витрине
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="submit" disabled={saving}>
                Сохранить
              </Button>
              <Button type="button" variant="outline" onClick={() => setDraft(null)}>
                Отмена
              </Button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  )
}
