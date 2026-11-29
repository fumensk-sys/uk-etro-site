"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { DeleteEntityButton } from "@/components/admin/delete-entity-button"
import { notifyInquiriesChanged } from "@/components/inquiries/use-inquiry-count"
import { formatAttachmentSize } from "@/lib/inquiries/attachment-limits"
import { INQUIRY_STATUS_LABELS, type InquiryStatus } from "@/lib/inquiries/labels"
import { INQUIRY_TRANSITIONS, canAssignInquiries } from "@/lib/inquiries/workflow"

type Person = { id: string; name: string } | null

type InquiryEvent = {
  id: string
  typeLabel: string
  actor: Person
  from: { label: string } | null
  to: { label: string } | null
  comment: string | null
  createdAt: string
}

type Inquiry = {
  id: string
  numberLabel: string
  status: InquiryStatus
  statusLabel: string
  sourceLabel: string
  serviceTitle: string
  scopeLabel: string | null
  name: string
  organization: string
  phone: string
  email: string
  objectAddress: string
  comment: string
  assignee: Person
  counterpartyId: string | null
  requestId: string | null
  closeReason: string | null
  consentVersion: string
  consentAt: string | null
  createdAt: string
  attachments?: { id: string; name: string; mime: string; size: number; url: string }[]
  events: InquiryEvent[]
}

type Option = { id: string; label: string }

const selectClass = "h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"

/** Карточка обращения ТЗ 3.1.3: данные заявителя, история, статус, ответственный и связи. */
export default function AdminInquiryPage() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const [inquiry, setInquiry] = useState<Inquiry | null>(null)
  const [role, setRole] = useState("")
  const [staff, setStaff] = useState<Option[]>([])
  const [tenants, setTenants] = useState<Option[]>([])
  const [requests, setRequests] = useState<Option[]>([])
  const [errorMessage, setErrorMessage] = useState("")
  const [saving, setSaving] = useState(false)
  const [nextStatus, setNextStatus] = useState("")
  const [note, setNote] = useState("")
  const [assigneeId, setAssigneeId] = useState("")
  const [counterpartyId, setCounterpartyId] = useState("")
  const [requestId, setRequestId] = useState("")

  const show = useCallback((value: Inquiry) => {
    setInquiry(value)
    setNextStatus("")
    setNote("")
    setAssigneeId(value.assignee?.id ?? "")
    setCounterpartyId(value.counterpartyId ?? "")
    setRequestId(value.requestId ?? "")
  }, [])

  const load = useCallback(async () => {
    const [inquiryRes, meRes] = await Promise.all([
      fetch(`/api/inquiries/${id}`, { credentials: "include", cache: "no-store" }),
      fetch("/api/users/me", { credentials: "include", cache: "no-store" }),
    ])
    const data = (await inquiryRes.json().catch(() => ({}))) as { inquiry?: Inquiry; error?: string }
    if (!inquiryRes.ok || !data.inquiry) {
      setErrorMessage(data.error || "Не удалось загрузить обращение.")
      return
    }
    show(data.inquiry)
    const me = (await meRes.json().catch(() => ({}))) as { user?: { role?: string }; role?: string }
    const currentRole = me.user?.role ?? me.role ?? ""
    setRole(currentRole)
    if (currentRole !== "ADMIN") return

    const [usersRes, requestsRes] = await Promise.all([
      fetch("/api/users", { credentials: "include", cache: "no-store" }),
      fetch("/api/requests", { credentials: "include", cache: "no-store" }),
    ])
    if (usersRes.ok) {
      type User = { id: string; firstName?: string; lastName?: string; email?: string; role: string; isActive?: boolean }
      const users = ((await usersRes.json()) as { users?: User[] }).users ?? []
      const label = (user: User) => `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim() || user.email || user.id
      setStaff(
        users
          .filter((user) => user.role !== "TENANT" && user.isActive !== false)
          .map((user) => ({ id: user.id, label: label(user) })),
      )
      setTenants(users.filter((user) => user.role === "TENANT").map((user) => ({ id: user.id, label: label(user) })))
    }
    if (requestsRes.ok) {
      const list = ((await requestsRes.json()) as { requests?: { id: string; title: string }[] }).requests ?? []
      setRequests(list.map((request) => ({ id: request.id, label: request.title })))
    }
  }, [id, show])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- карточка загружается при открытии
    void load()
  }, [load])

  async function send(body: Record<string, unknown>) {
    setSaving(true)
    setErrorMessage("")
    const response = await fetch(`/api/inquiries/${id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
    const data = (await response.json().catch(() => ({}))) as { inquiry?: Inquiry; error?: string }
    setSaving(false)
    if (!response.ok || !data.inquiry) {
      setErrorMessage(data.error || "Не удалось сохранить.")
      return
    }
    show(data.inquiry)
    notifyInquiriesChanged()
  }

  async function createRequest() {
    setSaving(true)
    setErrorMessage("")
    const response = await fetch(`/api/inquiries/${id}/request`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" },
      body: "{}",
    })
    const data = (await response.json().catch(() => ({}))) as { requestId?: string; error?: string }
    setSaving(false)
    if (!response.ok) {
      setErrorMessage(data.error || "Не удалось создать заявку.")
      return
    }
    await load()
  }

  if (!inquiry) {
    return (
      <div className="space-y-4">
        <Link href="/admin/inquiries" className="text-sm text-primary">
          ← Все обращения
        </Link>
        {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : <p className="text-sm">Загрузка…</p>}
      </div>
    )
  }

  const transitions = INQUIRY_TRANSITIONS[inquiry.status]
  const closing = nextStatus === "CLOSED"
  const details = [
    { label: "Источник", value: inquiry.sourceLabel },
    { label: "Услуга", value: inquiry.serviceTitle || "—" },
    { label: "Территория", value: inquiry.scopeLabel ?? "—" },
    { label: "Организация", value: inquiry.organization || "—" },
    { label: "Имя", value: inquiry.name || "—" },
    { label: "Телефон", value: inquiry.phone },
    { label: "Электронная почта", value: inquiry.email || "—" },
    { label: "Адрес объекта", value: inquiry.objectAddress || "—" },
    { label: "Ответственный", value: inquiry.assignee?.name ?? "не назначен" },
    {
      label: "Согласие",
      value: inquiry.consentAt
        ? `${inquiry.consentVersion}, ${new Date(inquiry.consentAt).toLocaleString("ru-RU")}`
        : "получено на форме",
    },
  ]

  return (
    <div className="space-y-6">
      <Link href="/admin/inquiries" className="text-sm text-primary">
        ← Все обращения
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold">Обращение {inquiry.numberLabel}</h1>
        <span className="rounded-full bg-muted px-3 py-1 text-sm">{inquiry.statusLabel}</span>
        {role === "ADMIN" ? (
          <span className="ml-auto">
            <DeleteEntityButton
              endpoint={`/api/inquiries/${inquiry.id}`}
              entityLabel={`Обращение ${inquiry.numberLabel}`}
              triggerLabel="Удалить обращение"
              redirectTo="/admin/inquiries"
              data-testid="inquiry-delete"
              onDeleted={() => notifyInquiriesChanged()}
            />
          </span>
        ) : null}
      </div>
      {inquiry.closeReason ? <p className="text-sm">Причина закрытия: {inquiry.closeReason}</p> : null}
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}

      <div className="grid gap-6 lg:grid-cols-[1.3fr_1fr]">
        <div className="min-w-0 space-y-6">
          <dl className="grid gap-3 sm:grid-cols-2">
            {details.map((item) => (
              <div key={item.label} className="min-w-0 rounded-xl border border-border px-4 py-3">
                <dt className="text-xs text-muted-foreground">{item.label}</dt>
                <dd className="mt-0.5 break-words text-sm">{item.value}</dd>
              </div>
            ))}
          </dl>
          {inquiry.comment ? (
            <div>
              <h2 className="font-medium">Описание</h2>
              <p className="mt-2 whitespace-pre-wrap text-sm">{inquiry.comment}</p>
            </div>
          ) : null}

          {inquiry.attachments && inquiry.attachments.length > 0 ? (
            <div>
              <h2 className="font-medium">Вложения заявителя</h2>
              <ul className="mt-2 space-y-2" data-testid="inquiry-attachments">
                {inquiry.attachments.map((file) => (
                  <li key={file.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <a
                      href={file.url}
                      target="_blank"
                      rel="noopener"
                      className="min-w-0 break-all text-primary underline underline-offset-4"
                    >
                      {file.name}
                    </a>
                    <span className="text-xs tabular-nums text-muted-foreground">{formatAttachmentSize(file.size)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div>
            <h2 className="font-medium">История</h2>
            <ol className="mt-3 space-y-3 border-l border-border pl-4">
              {inquiry.events.map((event) => (
                <li key={event.id} className="text-sm">
                  <p>
                    <span className="font-medium">{event.typeLabel}</span>
                    {event.from && event.to ? `: ${event.from.label} → ${event.to.label}` : null}
                  </p>
                  {event.comment ? <p className="mt-0.5 whitespace-pre-wrap">{event.comment}</p> : null}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {new Date(event.createdAt).toLocaleString("ru-RU")}
                    {event.actor ? ` · ${event.actor.name}` : " · система"}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </div>

        <div className="min-w-0 space-y-6">
          <section className="space-y-3 rounded-xl border border-border p-4">
            <h2 className="font-medium">Статус</h2>
            <Label htmlFor="inquiry-status">Перевести в</Label>
            <select
              id="inquiry-status"
              className={selectClass}
              value={nextStatus}
              onChange={(event) => setNextStatus(event.target.value)}
            >
              <option value="">Выберите статус</option>
              {transitions.map((value) => (
                <option key={value} value={value}>
                  {INQUIRY_STATUS_LABELS[value]}
                </option>
              ))}
            </select>
            <Label htmlFor="inquiry-note">{closing ? "Причина отказа или закрытия" : "Комментарий"}</Label>
            <Textarea id="inquiry-note" value={note} onChange={(event) => setNote(event.target.value)} rows={3} />
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Button
                type="button"
                disabled={saving || !nextStatus}
                onClick={() =>
                  void send(
                    closing
                      ? { action: "status", status: nextStatus, closeReason: note }
                      : { action: "status", status: nextStatus, comment: note },
                  )
                }
              >
                Сменить статус
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={saving || !note.trim() || Boolean(nextStatus)}
                onClick={() => void send({ action: "comment", comment: note })}
              >
                Добавить комментарий
              </Button>
            </div>
          </section>

          {inquiry.status === "AGREED" && !inquiry.requestId ? (
            <section className="space-y-3 rounded-xl border border-border p-4">
              <h2 className="font-medium">Рабочая заявка</h2>
              <p className="text-xs text-muted-foreground">
                Заявка создаётся по адресу объекта. Внешняя услуга сразу уходит на согласование платных работ.
              </p>
              <Button type="button" disabled={saving} onClick={() => void createRequest()}>
                Создать рабочую заявку
              </Button>
            </section>
          ) : null}

          {canAssignInquiries(role) ? (
            <section className="space-y-3 rounded-xl border border-border p-4">
              <h2 className="font-medium">Ответственный</h2>
              <select
                aria-label="Ответственный"
                className={selectClass}
                value={assigneeId}
                onChange={(event) => setAssigneeId(event.target.value)}
              >
                <option value="">Не назначен</option>
                {staff.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                variant="outline"
                disabled={saving || assigneeId === (inquiry.assignee?.id ?? "")}
                onClick={() => void send({ action: "assign", assigneeId: assigneeId || null })}
              >
                Назначить
              </Button>
            </section>
          ) : null}

          {role === "ADMIN" ? (
            <section className="space-y-3 rounded-xl border border-border p-4">
              <h2 className="font-medium">Связи</h2>
              <p className="text-xs text-muted-foreground">
                Согласованное обращение связывается с контрагентом и рабочей заявкой; история сохраняется.
              </p>
              <Label htmlFor="inquiry-counterparty">Контрагент</Label>
              <select
                id="inquiry-counterparty"
                className={selectClass}
                value={counterpartyId}
                onChange={(event) => setCounterpartyId(event.target.value)}
              >
                <option value="">Не выбран</option>
                {tenants.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <Label htmlFor="inquiry-request">Рабочая заявка</Label>
              <select
                id="inquiry-request"
                className={selectClass}
                value={requestId}
                onChange={(event) => setRequestId(event.target.value)}
              >
                <option value="">Не выбрана</option>
                {requests.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                <Button
                  type="button"
                  variant="outline"
                  disabled={
                    saving ||
                    inquiry.status === "CLOSED" ||
                    (counterpartyId === (inquiry.counterpartyId ?? "") && requestId === (inquiry.requestId ?? ""))
                  }
                  onClick={() =>
                    void send({ action: "link", counterpartyId: counterpartyId || null, requestId: requestId || null })
                  }
                >
                  Сохранить связи
                </Button>
                {inquiry.requestId ? (
                  <Link href={`/admin/requests/${inquiry.requestId}`} className="text-sm text-primary">
                    Открыть заявку
                  </Link>
                ) : null}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  )
}
