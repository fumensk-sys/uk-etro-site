"use client"

import { useEffect, useId, useState } from "react"
import { Check, Info, Search, TriangleAlert } from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SlidingTabs } from "@/components/ui/motion"
import { Textarea } from "@/components/ui/textarea"
import { StatusPill } from "@/components/employee/status-pill"
import { cn } from "@/lib/utils"
import { attachmentUnavailable, formatFileSize, type MailAttachment, type MailDetail, type MailLinkView } from "./mail-shared"

/* ───────────── Действие с обязательной причиной (отвязать, отклонить, вернуть в очередь) ───────────── */

export type ReasonDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  /** Возвращает текст ошибки по-русски или null, если действие выполнено. */
  onConfirm: (reason: string) => Promise<string | null>
}

export function ReasonDialog({ open, onOpenChange, ...rest }: ReasonDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>{open ? <ReasonForm {...rest} onCancel={() => onOpenChange(false)} /> : null}</DialogContent>
    </Dialog>
  )
}

function ReasonForm({
  title,
  description,
  confirmLabel,
  destructive,
  onConfirm,
  onCancel,
}: Omit<ReasonDialogProps, "open" | "onOpenChange"> & { onCancel: () => void }) {
  const [reason, setReason] = useState("")
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const fieldId = useId()
  const valid = reason.trim().length >= 3

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!valid || pending) return
    setPending(true)
    setError("")
    const failure = await onConfirm(reason.trim())
    setPending(false)
    if (failure) setError(failure)
  }

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>
      <div className="space-y-1.5">
        <Label htmlFor={fieldId}>Причина (не меньше 3 символов)</Label>
        <Textarea id={fieldId} rows={3} required minLength={3} maxLength={1000} value={reason} onChange={(event) => setReason(event.target.value)} />
        <p className="text-xs text-muted-foreground">Причина попадёт в журнал действий.</p>
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-11" onClick={onCancel} disabled={pending}>
          Отмена
        </Button>
        <Button type="submit" variant={destructive ? "destructive" : "default"} className="min-h-11" disabled={!valid || pending}>
          {pending ? "Сохраняю…" : confirmLabel}
        </Button>
      </DialogFooter>
    </form>
  )
}

/* ───────────── Связать письмо с контрагентом или заявкой ───────────── */

type CounterpartyOption = { id: string; name: string; inn: string | null; contractsCount: number; isArchived?: boolean }
type RequestOption = { id: string; subject: string; status: string; premise?: { number: string } | null }

export function LinkDialog({
  open,
  onOpenChange,
  messageId,
  links,
  suggestion,
  onLinked,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  messageId: string
  links: MailLinkView[]
  /** Подсказка для поиска: адрес или название из письма. */
  suggestion?: string
  onLinked: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="max-h-[90vh] overflow-y-auto">
        {open ? (
          <LinkForm messageId={messageId} links={links} suggestion={suggestion} onCancel={() => onOpenChange(false)} onLinked={onLinked} />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function LinkForm({
  messageId,
  links,
  suggestion,
  onCancel,
  onLinked,
}: {
  messageId: string
  links: MailLinkView[]
  suggestion?: string
  onCancel: () => void
  onLinked: () => void
}) {
  const [kind, setKind] = useState<"counterparty" | "request">("counterparty")
  const [query, setQuery] = useState("")
  const [includeArchived, setIncludeArchived] = useState(false)
  const [counterparties, setCounterparties] = useState<CounterpartyOption[]>([])
  const [requests, setRequests] = useState<RequestOption[]>([])
  const [searching, setSearching] = useState(true)
  const [searchError, setSearchError] = useState("")
  const [selected, setSelected] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const searchId = useId()

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(async () => {
      setSearching(true)
      const q = encodeURIComponent(query.trim())
      const result =
        kind === "counterparty"
          ? await requestJson<{ items?: CounterpartyOption[] }>(
              `/api/counterparties?pageSize=8${q ? `&q=${q}` : ""}${includeArchived ? "&includeArchived=true" : ""}`,
            )
          : await requestJson<{ items?: RequestOption[] }>(`/api/requests?pageSize=8${q ? `&q=${q}` : ""}`)
      if (cancelled) return
      setSearching(false)
      if (!result.ok) {
        setSearchError(result.error)
        return
      }
      setSearchError("")
      if (kind === "counterparty") setCounterparties((result.data as { items?: CounterpartyOption[] }).items ?? [])
      else setRequests((result.data as { items?: RequestOption[] }).items ?? [])
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [kind, query, includeArchived])

  const linkedCounterparties = new Set(links.flatMap((link) => (link.counterparty ? [link.counterparty.id] : [])))
  const linkedRequests = new Set(links.flatMap((link) => (link.request ? [link.request.id] : [])))

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!selected || pending) return
    setPending(true)
    setError("")
    const result = await requestJson(`/api/mail/messages/${encodeURIComponent(messageId)}/links`, {
      method: "POST",
      body: kind === "counterparty" ? { counterpartyId: selected } : { requestId: selected },
    })
    setPending(false)
    if (!result.ok) {
      setError(result.code === "ALREADY_LINKED" ? "Это письмо уже связано с выбранным объектом." : result.error)
      return
    }
    onLinked()
  }

  const rows = kind === "counterparty" ? counterparties : requests

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Связать письмо</DialogTitle>
        <DialogDescription>
          Связь с контрагентом выводит письмо из очереди разбора. Связь не публикует письмо в кабинете арендатора.
        </DialogDescription>
      </DialogHeader>
      <SlidingTabs
        ariaCurrent="true"
        activeId={kind}
        items={[
          { id: "counterparty", label: "Контрагент" },
          { id: "request", label: "Заявка" },
        ]}
        onSelect={(id) => {
          setKind(id as "counterparty" | "request")
          setSelected(null)
          setQuery("")
        }}
      />
      <div className="space-y-1.5">
        <Label htmlFor={searchId}>{kind === "counterparty" ? "Название или ИНН контрагента" : "Тема или номер заявки"}</Label>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id={searchId}
            className="min-h-11 pl-9"
            value={query}
            placeholder={kind === "counterparty" && suggestion ? suggestion : undefined}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
      </div>
      {kind === "counterparty" ? (
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4"
            checked={includeArchived}
            onChange={(event) => {
              setIncludeArchived(event.target.checked)
              setSelected(null)
            }}
          />
          Искать и в архивных контрагентах
        </label>
      ) : null}
      <div className="min-h-[8rem]" aria-live="polite">
        {searchError ? (
          <p className="text-sm text-destructive" role="alert">
            {searchError}
          </p>
        ) : searching && rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ищу…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Ничего не найдено. Измените запрос.</p>
        ) : (
          <ul className="space-y-2" aria-label="Результаты поиска">
            {(kind === "counterparty" ? counterparties : requests).map((row) => {
              const already = kind === "counterparty" ? linkedCounterparties.has(row.id) : linkedRequests.has(row.id)
              const active = selected === row.id
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    disabled={already}
                    aria-pressed={active}
                    onClick={() => setSelected(row.id)}
                    className={cn(
                      "flex min-h-11 w-full items-center justify-between gap-3 rounded-xl border px-3 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-60",
                      active ? "border-primary bg-accent" : "border-border bg-card hover:bg-accent/60",
                    )}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{"name" in row ? row.name : row.subject}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {"name" in row
                          ? `${row.inn ? `ИНН ${row.inn}` : "ИНН не указан"} · договоров: ${row.contractsCount}${row.isArchived ? " · архив" : ""}`
                          : row.premise?.number
                            ? `Помещение ${row.premise.number}`
                            : "Внешний объект"}
                      </span>
                    </span>
                    {already ? (
                      <span className="shrink-0 text-xs text-muted-foreground">Уже связано</span>
                    ) : "status" in row ? (
                      <StatusPill status={row.status} className="shrink-0" />
                    ) : active ? (
                      <Check className="size-4 shrink-0 text-primary" aria-label="Выбрано" />
                    ) : null}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-11" onClick={onCancel} disabled={pending}>
          Отмена
        </Button>
        <Button type="submit" className="min-h-11" disabled={!selected || pending}>
          {pending ? "Связываю…" : "Связать"}
        </Button>
      </DialogFooter>
    </form>
  )
}

/* ───────────── Публикация арендатору (серверного API пока нет) ───────────── */

/** Серверный API публикации письма в кабинет арендатора не реализован (handoff 2.2: привязка письмо не публикует). */
export const PUBLISH_API_AVAILABLE = false

export function PublishDialog({
  open,
  onOpenChange,
  message,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  message: MailDetail
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false} className="max-h-[90vh] overflow-y-auto">
        {open ? <PublishForm message={message} onCancel={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function PublishForm({ message, onCancel }: { message: MailDetail; onCancel: () => void }) {
  const [text, setText] = useState(false)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirmed, setConfirmed] = useState(false)
  const confirmId = useId()
  const counterparties = message.links.flatMap((link) => (link.counterparty ? [link.counterparty] : []))
  const selectedCount = (text ? 1 : 0) + picked.size
  const nothingSelected = selectedCount === 0

  function toggle(attachment: MailAttachment, on: boolean) {
    setPicked((current) => {
      const next = new Set(current)
      if (on) next.add(attachment.id)
      else next.delete(attachment.id)
      return next
    })
  }

  const formReady = counterparties.length > 0 && !nothingSelected && confirmed

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
      }}
      className="grid gap-4"
    >
      <DialogHeader>
        <DialogTitle>Опубликовать арендатору</DialogTitle>
        <DialogDescription>
          По умолчанию ничего не публикуется: отметьте, что именно увидит арендатор в своём кабинете.
        </DialogDescription>
      </DialogHeader>

      <div className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 p-3 text-sm text-warning" role="note">
        <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <p>
          Выбранное станет видно арендатору в его личном кабинете. Остальная переписка и скрытые вложения не публикуются.
        </p>
      </div>

      <div className="text-sm">
        <p className="font-medium">Арендатор</p>
        {counterparties.length > 0 ? (
          <p className="text-muted-foreground">{counterparties.map((item) => item.name).join(", ")}</p>
        ) : (
          <p className="text-muted-foreground">Письмо не связано с контрагентом: сначала свяжите его через «Связать».</p>
        )}
      </div>

      <fieldset className="space-y-2">
        <legend className="mb-1 text-sm font-medium">Что опубликовать</legend>
        <label className="flex min-h-11 items-start gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-sm">
          <input type="checkbox" className="mt-0.5 size-4" checked={text} onChange={(event) => setText(event.target.checked)} />
          <span>
            Текст письма
            <span className="block text-xs text-muted-foreground">Скрыт, пока вы его не отметите</span>
          </span>
        </label>
        {message.attachments.length === 0 ? (
          <p className="text-sm text-muted-foreground">Во вложениях ничего нет.</p>
        ) : (
          message.attachments.map((attachment) => {
            const blocked = attachmentUnavailable(attachment)
            return (
              <label
                key={attachment.id}
                className={cn(
                  "flex min-h-11 items-start gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-sm",
                  blocked && "opacity-70",
                )}
              >
                <input
                  type="checkbox"
                  className="mt-0.5 size-4"
                  disabled={Boolean(blocked)}
                  checked={picked.has(attachment.id)}
                  onChange={(event) => toggle(attachment, event.target.checked)}
                />
                <span className="min-w-0">
                  <span className="block break-words">{attachment.fileName}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {blocked ?? `${formatFileSize(attachment.size)}, проверен`}
                  </span>
                </span>
              </label>
            )
          })
        )}
      </fieldset>

      <p className="text-sm tabular-nums" role="status" aria-live="polite">
        {nothingSelected
          ? "Ничего не выбрано: арендатор ничего не увидит."
          : `Будет опубликовано: ${text ? "текст письма" : "без текста"}, вложений: ${picked.size}.`}
      </p>

      <label className="flex min-h-11 items-start gap-3 text-sm" htmlFor={confirmId}>
        <input id={confirmId} type="checkbox" className="mt-0.5 size-4" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
        Понимаю, что выбранное будет опубликовано в кабинете арендатора
      </label>

      {!PUBLISH_API_AVAILABLE ? (
        <div className="flex items-start gap-2 rounded-xl border border-border bg-muted/60 p-3 text-sm text-muted-foreground" role="note">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>Публикация станет доступна после доработки сервера. Сейчас письма в кабинет арендатора не передаются.</p>
        </div>
      ) : null}

      <DialogFooter>
        <Button type="button" variant="outline" className="min-h-11" onClick={onCancel}>
          Закрыть
        </Button>
        <Button type="submit" className="min-h-11" disabled={!PUBLISH_API_AVAILABLE || !formReady}>
          Опубликовать
        </Button>
      </DialogFooter>
    </form>
  )
}
