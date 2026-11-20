"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  PAID_WORK_DOCUMENT_KINDS,
  PAID_WORK_DOCUMENT_LABELS,
  type PaidWorkDocumentKindValue,
} from "@/lib/paid-works/documents"
import type { PaidWorkStatusValue } from "@/lib/paid-works/status"
import type { PaidWorkActionName } from "@/lib/paid-works/workflow"

type PaidWork = {
  requestId: string
  subject: string
  status: PaidWorkStatusValue
  statusLabel: string
  canExecute: boolean
  requestStatusLabel: string
  awaitingDecision: boolean
  /** Карточку заявки этот сотрудник открыть может: иначе ссылки на неё нет. */
  canOpenRequest: boolean
  actions: PaidWorkActionName[]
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
  documents: Array<{
    id: string
    kindLabel: string
    fileName: string
    size: number
    url: string
    uploadedBy: { name: string } | null
    createdAt: string
  }>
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

/** «Входит в договор» после завершённого маршрута — просто возврат заявки исполнителю. */
function actionLabel(name: PaidWorkActionName, status: PaidWorkStatusValue): string {
  if (name === "include" && (status === "APPROVED_PAID" || status === "APPROVED_BEFORE_PAYMENT")) {
    return "Вернуть исполнителю"
  }
  return ACTION_LABELS[name]
}

function textLabelFor(action: PaidWorkActionName | "", status: PaidWorkStatusValue): string {
  switch (action) {
    case "require":
      return "Основание: договор и категория работ"
    case "include":
      return actionLabel(action, status) === ACTION_LABELS.include ? "По какому договору работы входят в обслуживание" : "Комментарий"
    case "permit_before_payment":
      return "Основание разрешения до оплаты"
    case "decline":
      return "Причина отказа (её увидит исполнитель)"
    case "terms":
    case "approve":
      return "Условия выполнения (видит исполнитель)"
    default:
      return "Комментарий"
  }
}

const EVENT_LABELS: Record<string, string> = {
  REQUIRED: "Требует согласования",
  INCLUDED: "Входит в договор",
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
  const [notice, setNotice] = useState("")
  const [saving, setSaving] = useState(false)
  const [documentKind, setDocumentKind] = useState<PaidWorkDocumentKindValue>("INVOICE")
  const [documentFile, setDocumentFile] = useState<File | null>(null)
  // Ключ повтора на выбранный файл: повторная отправка после обрыва связи не создаёт дубль.
  const [documentKey, setDocumentKey] = useState("")
  const [fileInputVersion, setFileInputVersion] = useState(0)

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

  // Переход из карточки заявки: /admin/paid-works?request=<id> сразу открывает эту заявку.
  useEffect(() => {
    const requestId = new URLSearchParams(window.location.search).get("request")?.trim()
    if (!requestId) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- заявка из ссылки открывается один раз
    setRequestIdInput(requestId)
    void open(requestId)
    // open читает только setState, повторять при каждом рендере не нужно.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function choose(item: PaidWork) {
    setSelected(item)
    setAction("")
    setText("")
    setAmount(item.amount ?? "")
    setPaidAt("")
    setErrorMessage("")
    setNotice("")
    setDocumentFile(null)
    setDocumentKey("")
    setFileInputVersion((version) => version + 1)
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
    const data = (await response.json().catch(() => ({}))) as {
      paidWork?: PaidWork
      request?: { status: string } | null
      warning?: string
      error?: string
    }
    setSaving(false)
    if (!response.ok || !data.paidWork) {
      setErrorMessage(data.error || "Не удалось сохранить.")
      return
    }
    choose(data.paidWork)
    if (data.warning) setErrorMessage(data.warning)
    else if (data.request) setNotice("Заявка возвращена исполнителю.")
    await loadQueue()
  }

  async function upload() {
    if (!selected || !documentFile) return
    setSaving(true)
    setErrorMessage("")
    setNotice("")
    const form = new FormData()
    form.set("kind", documentKind)
    form.set("file", documentFile)
    const response = await fetch(`/api/paid-works/${selected.requestId}/documents`, {
      method: "POST",
      credentials: "include",
      headers: { "idempotency-key": documentKey },
      body: form,
    })
    const data = (await response.json().catch(() => ({}))) as { paidWork?: PaidWork; error?: string }
    setSaving(false)
    if (!response.ok || !data.paidWork) {
      setErrorMessage(data.error || "Не удалось загрузить документ.")
      return
    }
    choose(data.paidWork)
    setNotice("Документ добавлен.")
  }

  const actions = selected?.actions ?? []
  const needsAmount = action === "terms" || action === "approve" || action === "record_payment"
  const textLabel = selected ? textLabelFor(action, selected.status) : "Комментарий"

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

      {errorMessage ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-[1fr_1.3fr] [&>*]:min-w-0">
        <section className="space-y-3">
          <h2 className="font-medium">Ждут решения или оплаты</h2>
          {items.length === 0 ? <p className="text-sm text-muted-foreground">Очередь пуста.</p> : null}
          <ul className="space-y-2">
            {items.map((item) => (
              <li key={item.requestId}>
                <button
                  type="button"
                  data-testid="paid-work-item"
                  data-request-id={item.requestId}
                  onClick={() => choose(item)}
                  className={`w-full rounded-xl border px-4 py-3 text-left transition-colors hover:bg-muted/50 ${
                    selected?.requestId === item.requestId ? "border-primary" : "border-border"
                  }`}
                >
                  <p className="font-medium">{item.subject}</p>
                  <p className="text-sm text-muted-foreground">
                    {item.statusLabel} · {item.object || "—"} · {money(item.amount)}
                  </p>
                  {item.awaitingDecision ? <p className="text-sm text-warning">Исполнитель ждёт решения</p> : null}
                </button>
              </li>
            ))}
          </ul>
        </section>

        {selected ? (
          <section className="space-y-4 rounded-xl border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-medium">{selected.subject}</h2>
              <span data-testid="paid-work-status" className="rounded-full bg-muted px-3 py-1 text-sm">
                {selected.statusLabel}
              </span>
            </div>
            {selected.awaitingDecision ? (
              <p className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
                Исполнитель передал заявку на согласование. После решения она вернётся к нему: при согласовании,
                оплате или разрешении до оплаты — к выполнению, при отказе — с причиной.
              </p>
            ) : null}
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
                <dt className="text-muted-foreground">Статус заявки</dt>
                <dd data-testid="paid-work-request-status">{selected.requestStatusLabel}</dd>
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
            {selected.canOpenRequest ? (
              <p className="text-sm">
                <Link href={`/admin/requests/${selected.requestId}`} className="text-primary">
                  Открыть заявку
                </Link>
              </p>
            ) : null}

            <div className="space-y-3 border-t border-border pt-4">
              <Label htmlFor="paid-action">Действие</Label>
              <select
                id="paid-action"
                data-testid="paid-work-action"
                className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
                value={action}
                onChange={(event) => setAction(event.target.value as PaidWorkActionName | "")}
              >
                <option value="">Выберите действие</option>
                {actions.map((name) => (
                  <option key={name} value={name}>
                    {actionLabel(name, selected.status)}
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
              <Button
                type="button"
                data-testid="paid-work-submit"
                disabled={!action || saving}
                onClick={() => void submit()}
              >
                Сохранить
              </Button>
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <h3 className="font-medium">Документы</h3>
              <p className="text-sm text-muted-foreground">
                Предложение, договор, счёт в PDF и подтверждение оплаты. Исполнитель документы не видит.
              </p>
              {selected.documents.length === 0 ? <p className="text-sm text-muted-foreground">Документов нет.</p> : null}
              <ul data-testid="paid-work-documents" className="space-y-2">
                {selected.documents.map((document) => (
                  <li key={document.id} className="text-sm">
                    <a href={document.url} target="_blank" rel="noreferrer" className="break-words text-primary">
                      {document.fileName}
                    </a>
                    <span className="text-muted-foreground">
                      {" "}
                      · {document.kindLabel} · {new Date(document.createdAt).toLocaleDateString("ru-RU")}
                      {document.uploadedBy ? ` · ${document.uploadedBy.name}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
              <div className="grid gap-3 sm:grid-cols-2 [&>*]:min-w-0">
                <div className="space-y-1.5">
                  <Label htmlFor="paid-document-kind">Вид документа</Label>
                  <select
                    id="paid-document-kind"
                    data-testid="paid-work-document-kind"
                    className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
                    value={documentKind}
                    onChange={(event) => setDocumentKind(event.target.value as PaidWorkDocumentKindValue)}
                  >
                    {PAID_WORK_DOCUMENT_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {PAID_WORK_DOCUMENT_LABELS[kind]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="paid-document-file">Файл</Label>
                  <Input
                    key={fileInputVersion}
                    id="paid-document-file"
                    data-testid="paid-work-document-file"
                    type="file"
                    accept={documentKind === "INVOICE" ? "application/pdf" : ".pdf,.docx,.xlsx,image/jpeg,image/png,image/webp"}
                    className="w-full min-w-0"
                    onChange={(event) => {
                      setDocumentFile(event.target.files?.[0] ?? null)
                      setDocumentKey(crypto.randomUUID())
                    }}
                  />
                </div>
              </div>
              <Button
                type="button"
                variant="outline"
                data-testid="paid-work-document-upload"
                disabled={!documentFile || saving}
                onClick={() => void upload()}
              >
                Загрузить документ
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
