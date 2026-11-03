"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import type { PaidWorkStatusValue } from "@/lib/paid-works/status"
import { PAID_WORK_TRANSITIONS, type PaidWorkActionName } from "@/lib/paid-works/workflow"

type PaidWork = {
  requestId: string
  subject: string
  status: PaidWorkStatusValue
  statusLabel: string
  canExecute: boolean
  object: string
  assigneeName: string | null
  basis: string
  conditions: string
  amount: string | null
  paidAmount: string | null
  paidAt: string | null
  permitReason: string | null
  declineReason: string | null
  decidedAt: string | null
  events: Array<{
    id: string
    type: string
    actor: { name: string } | null
    from: string | null
    to: string | null
    comment: string | null
    createdAt: string
  }>
}

const ACTION_LABELS: Record<PaidWorkActionName, string> = {
  require: "Требует согласования",
  include: "Входит в договор",
  terms: "Изменить сумму и условия",
  approve: "Согласовать",
  permit_before_payment: "Разрешить до оплаты",
  record_payment: "Отметить оплату",
  decline: "Отказ",
  comment: "Комментарий",
}

const EVENT_LABELS: Record<string, string> = {
  REQUIRED: "Требует согласования",
  TERMS_SET: "Сумма и условия",
  APPROVED: "Согласовано",
  PAYMENT_RECORDED: "Оплата",
  PERMITTED_BEFORE_PAYMENT: "Разрешено до оплаты",
  DECLINED: "Отказ",
  DOCUMENT_ADDED: "Документ",
  COMMENT: "Комментарий",
}

const money = (value: string | null) =>
  value ? `${Number(value).toLocaleString("ru-RU", { minimumFractionDigits: 2 })} ₽` : "—"

/** Согласование платных работ ТЗ 3.4 для договорного подразделения. */
export default function AdminPaidWorksPage() {
  const [items, setItems] = useState<PaidWork[]>([])
  const [selected, setSelected] = useState<PaidWork | null>(null)
  const [requestIdInput, setRequestIdInput] = useState("")
  const [action, setAction] = useState<PaidWorkActionName | "">("")
  const [text, setText] = useState("")
  const [amount, setAmount] = useState("")
  const [paidAt, setPaidAt] = useState("")
  const [errorMessage, setErrorMessage] = useState("")
  const [saving, setSaving] = useState(false)

  const loadQueue = useCallback(async () => {
    const response = await fetch("/api/paid-works", { credentials: "include", cache: "no-store" })
    const data = (await response.json().catch(() => ({}))) as { items?: PaidWork[]; error?: string }
    if (!response.ok) {
      setErrorMessage(data.error || "Не удалось загрузить очередь.")
      return
    }
    setItems(data.items ?? [])
  }, [])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- очередь загружается при открытии
    void loadQueue()
  }, [loadQueue])

  function choose(item: PaidWork) {
    setSelected(item)
    setAction("")
    setText("")
    setAmount(item.amount ?? "")
    setPaidAt("")
    setErrorMessage("")
  }

  async function open(requestId: string) {
    const response = await fetch(`/api/paid-works/${encodeURIComponent(requestId)}`, {
      credentials: "include",
      cache: "no-store",
    })
    const data = (await response.json().catch(() => ({}))) as { paidWork?: PaidWork; error?: string }
    if (!response.ok || !data.paidWork) {
      setErrorMessage(data.error || "Заявка не найдена.")
      return
    }
    choose(data.paidWork)
  }

  function body(): Record<string, unknown> | null {
    switch (action) {
      case "require":
        return { action, basis: text }
      case "include":
      case "comment":
        return { action, comment: text }
      case "terms":
        return { action, amount: amount || undefined, conditions: text || undefined }
      case "approve":
        return { action, amount: amount || undefined, conditions: text || undefined }
      case "record_payment":
        return { action, paidAmount: amount, paidAt: paidAt ? new Date(paidAt).toISOString() : "" }
      case "permit_before_payment":
      case "decline":
        return { action, reason: text }
      default:
        return null
    }
  }

  async function submit() {
    if (!selected) return
    const payload = body()
    if (!payload) return
    setSaving(true)
    setErrorMessage("")
    const response = await fetch(`/api/paid-works/${selected.requestId}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
    const data = (await response.json().catch(() => ({}))) as { paidWork?: PaidWork; error?: string }
    setSaving(false)
    if (!response.ok || !data.paidWork) {
      setErrorMessage(data.error || "Не удалось сохранить.")
      return
    }
    choose(data.paidWork)
    await loadQueue()
  }

  const actions = selected
    ? (Object.keys(PAID_WORK_TRANSITIONS) as PaidWorkActionName[]).filter((name) =>
        PAID_WORK_TRANSITIONS[name].from.includes(selected.status),
      )
    : []
  const needsAmount = action === "terms" || action === "approve" || action === "record_payment"
  const textLabel =
    action === "require"
      ? "Основание: договор и категория работ"
      : action === "permit_before_payment"
        ? "Основание разрешения до оплаты"
        : action === "decline"
          ? "Причина отказа"
          : action === "terms" || action === "approve"
            ? "Условия выполнения (видит исполнитель)"
            : "Комментарий"

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Платные работы</h1>
        <p className="text-sm text-muted-foreground">
          Согласование, сумма, оплата и разрешение до оплаты. Исполнитель видит только решение и условия.
        </p>
      </div>

      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault()
          if (requestIdInput.trim()) void open(requestIdInput.trim())
        }}
      >
        <Input
          aria-label="Номер заявки"
          placeholder="ID заявки, чтобы поставить признак"
          className="w-full min-w-0 sm:w-80"
          value={requestIdInput}
          onChange={(event) => setRequestIdInput(event.target.value)}
        />
        <Button type="submit" variant="outline">
          Открыть
        </Button>
      </form>

      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr] [&>*]:min-w-0">
        <section className="space-y-3">
          <h2 className="font-medium">Ждут решения или оплаты</h2>
          {items.length === 0 ? <p className="text-sm text-muted-foreground">Очередь пуста.</p> : null}
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.requestId}>
                <button
                  type="button"
                  onClick={() => choose(item)}
                  className={`w-full rounded-xl border px-4 py-3 text-left transition-colors hover:bg-muted/50 ${
                    selected?.requestId === item.requestId ? "border-primary" : "border-border"
                  }`}
                >
                  <p className="font-medium">{item.subject}</p>
                  <p className="text-sm text-muted-foreground">
                    {item.statusLabel} · {item.object || "—"} · {money(item.amount)}
                  </p>
                </button>
              </li>
            ))}
          </ul>
        </section>

        {selected ? (
          <section className="space-y-4 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">{selected.subject}</h2>
              <span className="rounded-full bg-muted px-3 py-1 text-sm">{selected.statusLabel}</span>
            </div>
            <dl className="grid gap-2 text-sm sm:grid-cols-2 [&>*]:min-w-0">
              <div>
                <dt className="text-muted-foreground">Объект</dt>
                <dd className="break-words">{selected.object || "—"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Исполнитель</dt>
                <dd>{selected.assigneeName ?? "не назначен"}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Сумма</dt>
                <dd>{money(selected.amount)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Оплата</dt>
                <dd>
                  {selected.paidAt
                    ? `${money(selected.paidAmount)}, ${new Date(selected.paidAt).toLocaleDateString("ru-RU")}`
                    : "—"}
                </dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Основание</dt>
                <dd className="whitespace-pre-wrap break-words">{selected.basis || "—"}</dd>
              </div>
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground">Условия</dt>
                <dd className="whitespace-pre-wrap break-words">{selected.conditions || "—"}</dd>
              </div>
              {selected.permitReason ? (
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground">Разрешено до оплаты</dt>
                  <dd className="break-words">{selected.permitReason}</dd>
                </div>
              ) : null}
              {selected.declineReason ? (
                <div className="sm:col-span-2">
                  <dt className="text-muted-foreground">Причина отказа</dt>
                  <dd className="break-words">{selected.declineReason}</dd>
                </div>
              ) : null}
            </dl>
            <p className="text-sm">
              <Link href={`/admin/requests/${selected.requestId}`} className="text-primary">
                Открыть заявку
              </Link>
            </p>

            <div className="space-y-3 border-t border-border pt-4">
              <Label htmlFor="paid-action">Действие</Label>
              <select
                id="paid-action"
                className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
                value={action}
                onChange={(event) => setAction(event.target.value as PaidWorkActionName | "")}
              >
                <option value="">Выберите действие</option>
                {actions.map((name) => (
                  <option key={name} value={name}>
                    {ACTION_LABELS[name]}
                  </option>
                ))}
              </select>
              {needsAmount ? (
                <div className="space-y-1.5">
                  <Label htmlFor="paid-amount">{action === "record_payment" ? "Сумма оплаты, ₽" : "Сумма работ, ₽"}</Label>
                  <Input
                    id="paid-amount"
                    inputMode="decimal"
                    className="w-full min-w-0"
                    value={amount}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                </div>
              ) : null}
              {action === "record_payment" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="paid-at">Дата оплаты</Label>
                  <Input
                    id="paid-at"
                    type="date"
                    className="w-full min-w-0"
                    value={paidAt}
                    onChange={(event) => setPaidAt(event.target.value)}
                  />
                </div>
              ) : null}
              {action && action !== "record_payment" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="paid-text">{textLabel}</Label>
                  <Textarea id="paid-text" rows={3} value={text} onChange={(event) => setText(event.target.value)} />
                </div>
              ) : null}
              <Button type="button" disabled={!action || saving} onClick={() => void submit()}>
                Сохранить
              </Button>
            </div>

            <div className="border-t border-border pt-4">
              <h3 className="font-medium">История</h3>
              {selected.events.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Событий нет.</p> : null}
              <ol className="mt-3 space-y-3 border-l border-border pl-4">
                {selected.events.map((event) => (
                  <li key={event.id} className="text-sm">
                    <p>
                      <span className="font-medium">{EVENT_LABELS[event.type] ?? event.type}</span>
                      {event.from && event.to ? `: ${event.from} → ${event.to}` : null}
                    </p>
                    {event.comment ? <p className="mt-0.5 whitespace-pre-wrap break-words">{event.comment}</p> : null}
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {new Date(event.createdAt).toLocaleString("ru-RU")}
                      {event.actor ? ` · ${event.actor.name}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            </div>
          </section>
        ) : (
          <p className="text-sm text-muted-foreground">Выберите заявку из очереди или откройте по ID.</p>
        )}
      </div>
    </div>
  )
}
