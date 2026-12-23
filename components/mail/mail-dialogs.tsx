"use client"

import { useEffect, useId, useMemo, useRef, useState } from "react"
import {
  Archive,
  Building2,
  Check,
  Copy,
  Eye,
  EyeOff,
  Info,
  Keyboard,
  Lock,
  Search,
  ShieldAlert,
  TriangleAlert,
  UserCheck,
  UserPlus,
  X,
} from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { SlidingTabs } from "@/components/ui/motion"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { StatusBadge } from "@/components/ui/status-badge"
import { Textarea } from "@/components/ui/textarea"
import { StatusPill } from "@/components/employee/status-pill"
import {
  evaluatePublishGuard,
  isAttachmentPublishable,
  resolvePublishSelection,
  type PublishTextMode,
} from "@/lib/mail/publish-guard"
import { ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"
import { cn } from "@/lib/utils"
import {
  DEPARTMENT_KIND_LABELS,
  attachmentUnavailable,
  formatDateTime,
  formatFileSize,
  staffFullName,
  type MailAttachment,
  type MailDepartmentLink,
  type MailDetail,
  type MailDirection,
  type MailLinkView,
  type MailPublicationView,
  type MailStaffLink,
} from "./mail-shared"

/* ───────────── Действие с обязательной причиной (отвязать, отклонить, вернуть в очередь) ───────────── */

export type ReasonDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  destructive?: boolean
  initialReason?: string
  /** Возвращает текст ошибки по-русски или null, если действие выполнено. */
  onConfirm: (reason: string) => Promise<string | null>
}

export function ReasonDialog({ open, onOpenChange, ...rest }: ReasonDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88dvh,740px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-lg"
      >
        {open ? <ReasonForm {...rest} onCancel={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function ReasonForm({
  title,
  description,
  confirmLabel,
  destructive,
  initialReason = "",
  onConfirm,
  onCancel,
}: Omit<ReasonDialogProps, "open" | "onOpenChange"> & { onCancel: () => void }) {
  const [reason, setReason] = useState(initialReason)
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
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 min-w-0 border-b border-border/70 px-5 pt-4 pb-3.5 sm:px-6 sm:pt-5">
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="min-w-0 flex-1 text-left">
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-mr-1.5 -mt-1.5 min-h-11 min-w-11 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Закрыть окно"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
        <Label htmlFor={fieldId}>Причина (не меньше 3 символов)</Label>
        <Textarea
          id={fieldId}
          rows={3}
          required
          minLength={3}
          maxLength={1000}
          className="text-base md:text-base"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">Причина попадёт в журнал действий.</p>
      </div>

      <div className="shrink-0 min-w-0 space-y-3 border-t border-border bg-popover px-5 py-3.5 sm:px-6">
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
      </div>
    </form>
  )
}

/* ───────────── Связать письмо с контрагентом, сотрудником УК, подразделением или заявкой ───────────── */

type CounterpartyOption = { id: string; name: string; inn: string | null; contractsCount: number; isArchived?: boolean }
type RequestOption = { id: string; subject: string; status: string; premise?: { number: string } | null }
type LinkTargetKind = "counterparty" | "staff" | "department" | "request"

export function LinkDialog({
  open,
  onOpenChange,
  messageId,
  direction,
  links,
  suggestion,
  onLinked,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  messageId: string
  direction?: MailDirection
  links: MailLinkView[]
  /** Подсказка для поиска: адрес или название из письма. */
  suggestion?: string
  onLinked: () => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88dvh,740px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        {open ? (
          <LinkForm
            messageId={messageId}
            direction={direction}
            links={links}
            suggestion={suggestion}
            onCancel={() => onOpenChange(false)}
            onLinked={onLinked}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function LinkForm({
  messageId,
  direction,
  links,
  suggestion,
  onCancel,
  onLinked,
}: {
  messageId: string
  direction?: MailDirection
  links: MailLinkView[]
  suggestion?: string
  onCancel: () => void
  onLinked: () => void
}) {
  const defaultKind: LinkTargetKind =
    direction === "INTERNAL" && !links.some((link) => link.counterparty) ? "staff" : "counterparty"
  const [kind, setKind] = useState<LinkTargetKind>(defaultKind)
  const [query, setQuery] = useState("")
  const [includeArchived, setIncludeArchived] = useState(false)
  const [alsoLinkDepartment, setAlsoLinkDepartment] = useState(true)
  const [counterparties, setCounterparties] = useState<CounterpartyOption[]>([])
  const [staffList, setStaffList] = useState<MailStaffLink[]>([])
  const [departments, setDepartments] = useState<MailDepartmentLink[]>([])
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
      let endpoint = `/api/counterparties?pageSize=8${q ? `&q=${q}` : ""}${includeArchived ? "&includeArchived=true" : ""}`
      if (kind === "staff") endpoint = `/api/mail/link-targets?kind=staff${q ? `&q=${q}` : ""}`
      else if (kind === "department") endpoint = `/api/mail/link-targets?kind=department${q ? `&q=${q}` : ""}`
      else if (kind === "request") endpoint = `/api/requests?pageSize=8${q ? `&q=${q}` : ""}`

      const result = await requestJson<{ items?: unknown[] }>(endpoint)
      if (cancelled) return
      setSearching(false)
      if (!result.ok) {
        setSearchError(result.error)
        return
      }
      setSearchError("")
      const items = result.data.items ?? []
      if (kind === "counterparty") setCounterparties(items as CounterpartyOption[])
      else if (kind === "staff") setStaffList(items as MailStaffLink[])
      else if (kind === "department") setDepartments(items as MailDepartmentLink[])
      else setRequests(items as RequestOption[])
    }, 250)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [kind, query, includeArchived])

  const linkedCounterparties = useMemo(
    () => new Set(links.flatMap((link) => (link.counterparty ? [link.counterparty.id] : []))),
    [links],
  )
  const linkedStaff = useMemo(
    () => new Set(links.flatMap((link) => (link.staffUser ? [link.staffUser.id] : []))),
    [links],
  )
  const linkedDepartments = useMemo(
    () => new Set(links.flatMap((link) => (link.department ? [link.department.id] : []))),
    [links],
  )
  const linkedRequests = useMemo(
    () => new Set(links.flatMap((link) => (link.request ? [link.request.id] : []))),
    [links],
  )

  const selectedStaffObj = kind === "staff" && selected ? staffList.find((item) => item.id === selected) ?? null : null
  const canAlsoLinkDepartment = Boolean(
    selectedStaffObj?.department && !linkedDepartments.has(selectedStaffObj.department.id),
  )

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!selected || pending) return
    setPending(true)
    setError("")
    let body: Record<string, string>
    if (kind === "counterparty") body = { counterpartyId: selected }
    else if (kind === "request") body = { requestId: selected }
    else if (kind === "department") body = { departmentId: selected }
    else {
      body = { staffUserId: selected }
      if (canAlsoLinkDepartment && alsoLinkDepartment && selectedStaffObj?.department) {
        body.departmentId = selectedStaffObj.department.id
      }
    }

    const result = await requestJson(`/api/mail/messages/${encodeURIComponent(messageId)}/links`, {
      method: "POST",
      body,
    })
    setPending(false)
    if (!result.ok) {
      setError(result.code === "ALREADY_LINKED" ? "Это письмо уже связано с выбранным объектом." : result.error)
      return
    }
    onLinked()
  }

  const searchLabel =
    kind === "counterparty"
      ? "Название или ИНН контрагента"
      : kind === "staff"
        ? "ФИО, почта или подразделение сотрудника УК"
        : kind === "department"
          ? "Название или почта подразделения УК"
          : "Тема или номер заявки"

  const rowsCount =
    kind === "counterparty"
      ? counterparties.length
      : kind === "staff"
        ? staffList.length
        : kind === "department"
          ? departments.length
          : requests.length

  return (
    <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="mail-link-dialog-form">
      <div className="shrink-0 min-w-0 space-y-2.5 border-b border-border/70 px-5 pt-4 pb-3 sm:px-6 sm:pt-4">
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="min-w-0 flex-1 text-left">
            <DialogTitle>Связать письмо</DialogTitle>
            <DialogDescription>Упорядочивает письмо внутри УК, не публикует его арендатору.</DialogDescription>
          </DialogHeader>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-mr-1.5 -mt-1.5 min-h-11 min-w-11 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Закрыть окно"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>

        <div className="sm:hidden">
          <select
            aria-label="Тип объекта для привязки"
            className="h-11 w-full rounded-lg border border-input bg-card px-3 text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as LinkTargetKind)
              setSelected(null)
              setQuery("")
              setError("")
            }}
          >
            <option value="counterparty">Контрагент</option>
            <option value="staff">Сотрудник УК</option>
            <option value="department">Подразделение</option>
            <option value="request">Заявка</option>
          </select>
        </div>
        <div className="hidden sm:block">
          <SlidingTabs
            ariaCurrent="true"
            activeId={kind}
            className="scroll-fade-x snap-x snap-proximity pb-0.5"
            itemClassName="snap-start px-3.5"
            items={[
              { id: "counterparty", label: "Контрагент" },
              { id: "staff", label: "Сотрудник УК" },
              { id: "department", label: "Подразделение" },
              { id: "request", label: "Заявка" },
            ]}
            onSelect={(id) => {
              setKind(id as LinkTargetKind)
              setSelected(null)
              setQuery("")
              setError("")
            }}
          />
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor={searchId} className="sr-only">
            {searchLabel}
          </Label>
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              id={searchId}
              className="min-h-11 pl-9 text-base md:text-base"
              value={query}
              placeholder={(kind === "counterparty" || kind === "staff") && suggestion ? suggestion : searchLabel}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
          {kind === "counterparty" ? (
            <Button
              type="button"
              variant={includeArchived ? "secondary" : "outline"}
              aria-pressed={includeArchived}
              title="Искать и в архивных контрагентах"
              className={cn(
                "min-h-11 shrink-0 gap-1.5 px-3",
                includeArchived && "border-primary/50 text-primary",
              )}
              onClick={() => {
                setIncludeArchived((current) => !current)
                setSelected(null)
              }}
            >
              <Archive className="size-4 shrink-0" aria-hidden="true" />
              <span>Архив</span>
            </Button>
          ) : null}
        </div>
      </div>

      <div
        className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-5 py-3 sm:px-6"
        aria-live="polite"
        data-testid="mail-link-dialog-list"
      >
        {searchError ? (
          <p className="text-sm text-destructive" role="alert">
            {searchError}
          </p>
        ) : searching && rowsCount === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">Ищу…</p>
        ) : rowsCount === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">Ничего не найдено. Измените запрос.</p>
        ) : (
          <ul
            className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card"
            aria-label="Результаты поиска"
          >
            {kind === "counterparty"
              ? counterparties.map((row) => {
                  const already = linkedCounterparties.has(row.id)
                  const active = selected === row.id
                  return (
                    <li key={row.id} className="min-w-0">
                      <button
                        type="button"
                        disabled={already}
                        aria-pressed={active}
                        onClick={() => setSelected(row.id)}
                        className={cn(
                          "flex min-h-[52px] w-full min-w-0 items-center justify-between gap-3 px-3.5 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 disabled:opacity-60",
                          active ? "bg-accent" : "hover:bg-accent/50",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-foreground" title={row.name}>
                            {row.name}
                          </span>
                          <span className="block truncate text-xs text-muted-foreground tabular-nums">
                            {`${row.inn ? `ИНН ${row.inn}` : "ИНН не указан"} · договоров: ${row.contractsCount}${row.isArchived ? " · архив" : ""}`}
                          </span>
                        </span>
                        {already ? (
                          <span className="shrink-0 text-xs text-muted-foreground">Уже связано</span>
                        ) : active ? (
                          <Check className="size-4 shrink-0 text-primary" aria-label="Выбрано" />
                        ) : null}
                      </button>
                    </li>
                  )
                })
              : null}

            {kind === "staff"
              ? staffList.map((row) => {
                  const already = linkedStaff.has(row.id)
                  const active = selected === row.id
                  const roleLabel = ROLE_LABELS[row.role as ProductionRole] ?? row.role
                  return (
                    <li key={row.id} className="min-w-0">
                      <button
                        type="button"
                        disabled={already}
                        aria-pressed={active}
                        onClick={() => setSelected(row.id)}
                        className={cn(
                          "flex min-h-[52px] w-full min-w-0 items-center justify-between gap-3 px-3.5 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 disabled:opacity-60",
                          active ? "bg-accent" : "hover:bg-accent/50",
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2.5">
                          <UserCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-foreground">{staffFullName(row)}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {roleLabel}
                              {row.department ? ` · ${row.department.name}` : ""}
                              {` · ${row.email}`}
                            </span>
                          </span>
                        </span>
                        {already ? (
                          <span className="shrink-0 text-xs text-muted-foreground">Уже связано</span>
                        ) : active ? (
                          <Check className="size-4 shrink-0 text-primary" aria-label="Выбрано" />
                        ) : null}
                      </button>
                    </li>
                  )
                })
              : null}

            {kind === "department"
              ? departments.map((row) => {
                  const already = linkedDepartments.has(row.id)
                  const active = selected === row.id
                  return (
                    <li key={row.id} className="min-w-0">
                      <button
                        type="button"
                        disabled={already}
                        aria-pressed={active}
                        onClick={() => setSelected(row.id)}
                        className={cn(
                          "flex min-h-[52px] w-full min-w-0 items-center justify-between gap-3 px-3.5 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 disabled:opacity-60",
                          active ? "bg-accent" : "hover:bg-accent/50",
                        )}
                      >
                        <span className="flex min-w-0 flex-1 items-center gap-2.5">
                          <Building2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate font-medium text-foreground">{row.name}</span>
                            <span className="block truncate text-xs text-muted-foreground">
                              {DEPARTMENT_KIND_LABELS[row.kind] ?? row.kind}
                              {row.email ? ` · ${row.email}` : ""}
                            </span>
                          </span>
                        </span>
                        {already ? (
                          <span className="shrink-0 text-xs text-muted-foreground">Уже связано</span>
                        ) : active ? (
                          <Check className="size-4 shrink-0 text-primary" aria-label="Выбрано" />
                        ) : null}
                      </button>
                    </li>
                  )
                })
              : null}

            {kind === "request"
              ? requests.map((row) => {
                  const already = linkedRequests.has(row.id)
                  const active = selected === row.id
                  return (
                    <li key={row.id} className="min-w-0">
                      <button
                        type="button"
                        disabled={already}
                        aria-pressed={active}
                        onClick={() => setSelected(row.id)}
                        className={cn(
                          "flex min-h-[52px] w-full min-w-0 items-center justify-between gap-3 px-3.5 py-2 text-left text-sm outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50 disabled:opacity-60",
                          active ? "bg-accent" : "hover:bg-accent/50",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-foreground">{row.subject}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {row.premise?.number ? `Помещение ${row.premise.number}` : "Внешний объект"}
                          </span>
                        </span>
                        {already ? (
                          <span className="shrink-0 text-xs text-muted-foreground">Уже связано</span>
                        ) : (
                          <StatusPill status={row.status} className="shrink-0" />
                        )}
                      </button>
                    </li>
                  )
                })
              : null}
          </ul>
        )}
      </div>

      <div
        className="shrink-0 min-w-0 space-y-3 border-t border-border bg-popover px-5 py-3.5 sm:px-6"
        data-testid="mail-link-dialog-footer"
      >
        {canAlsoLinkDepartment && selectedStaffObj?.department ? (
          <label className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-[var(--surface-sunken)]/50 px-3 py-2 text-sm">
            <input
              type="checkbox"
              className="size-4 shrink-0 accent-primary"
              checked={alsoLinkDepartment}
              onChange={(event) => setAlsoLinkDepartment(event.target.checked)}
            />
            <span className="min-w-0 flex-1 break-words">
              Также привязать к подразделению «{selectedStaffObj.department.name}»
            </span>
          </label>
        ) : null}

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
      </div>
    </form>
  )
}

/* ───────────── Публикация арендатору (сценарий 9): явно, по выбору сотрудника ───────────── */

type CreatedTenantAccountBanner = {
  email: string
  temporaryPassword: string | null
  inviteStatus: "sent" | "queued" | "not-configured" | "failed" | "skipped"
}

export function PublishDialog({
  open,
  onOpenChange,
  message,
  canCreateTenantAccount = false,
  onTenantAccountCreated,
  onPublished,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  message: MailDetail
  canCreateTenantAccount?: boolean
  onTenantAccountCreated?: () => void
  onPublished?: () => void
}) {
  const keepInternalRef = useRef<HTMLButtonElement>(null)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88dvh,740px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          keepInternalRef.current?.focus()
        }}
      >
        {open ? (
          <PublishForm
            message={message}
            canCreateTenantAccount={canCreateTenantAccount}
            keepInternalRef={keepInternalRef}
            onTenantAccountCreated={onTenantAccountCreated}
            onPublished={onPublished}
            onCancel={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function inviteStatusText(status: CreatedTenantAccountBanner["inviteStatus"]): string | null {
  if (status === "sent") return "Приглашение со ссылкой для задания пароля отправлено арендатору."
  if (status === "queued") return "Приглашение со ссылкой для задания пароля поставлено в очередь отправки."
  if (status === "not-configured") return "Почтовый канал не настроен — передайте временный пароль арендатору вручную."
  if (status === "failed") return "Не удалось отправить приглашение по почте — передайте временный пароль арендатору вручную."
  return null
}

function PublishForm({
  message,
  canCreateTenantAccount,
  keepInternalRef,
  onTenantAccountCreated,
  onPublished,
  onCancel,
}: {
  message: MailDetail
  canCreateTenantAccount: boolean
  keepInternalRef: React.RefObject<HTMLButtonElement | null>
  onTenantAccountCreated?: () => void
  onPublished?: () => void
  onCancel: () => void
}) {
  const counterparties = useMemo(
    () => message.links.flatMap((link) => (link.counterparty ? [link.counterparty] : [])),
    [message.links],
  )
  const [counterpartyId, setCounterpartyId] = useState(counterparties[0]?.id ?? "")
  const [textMode, setTextMode] = useState<PublishTextMode>("none")
  const [excerpt, setExcerpt] = useState("")
  const [comment, setComment] = useState("")
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [confirmed, setConfirmed] = useState(false)
  const [allowForeignDomain, setAllowForeignDomain] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")
  const [done, setDone] = useState("")
  const [publications, setPublications] = useState<MailPublicationView[]>([])
  const [createdAccounts, setCreatedAccounts] = useState<Record<string, CreatedTenantAccountBanner>>({})
  const [missingAccountOverrides, setMissingAccountOverrides] = useState<Record<string, boolean>>({})
  const [createOpen, setCreateOpen] = useState(false)
  const [copiedPasswordFor, setCopiedPasswordFor] = useState<string | null>(null)

  const publishFormId = useId()
  const createPanelId = useId()
  const confirmId = useId()
  const foreignConfirmId = useId()
  const modeNoneId = useId()
  const modeFullId = useId()
  const modeExcerptId = useId()
  const messageId = encodeURIComponent(message.id)

  const selectedCounterparty = counterparties.find((item) => item.id === counterpartyId) ?? null
  const createdBanner = counterpartyId ? (createdAccounts[counterpartyId] ?? null) : null
  const forcedMissing = counterpartyId ? Boolean(missingAccountOverrides[counterpartyId]) : false
  const hasPortalAccount = Boolean(
    selectedCounterparty &&
      (createdBanner !== null || (!forcedMissing && selectedCounterparty.hasActivePortalAccount !== false)),
  )

  const selection = useMemo(
    () => resolvePublishSelection({ textMode, excerpt, selectedAttachmentIds: [...picked] }),
    [textMode, excerpt, picked],
  )

  const guard = useMemo(() => {
    const knownEmails = [
      ...(selectedCounterparty?.emails ?? []),
      ...(createdBanner?.email ? [createdBanner.email] : []),
    ]
    return evaluatePublishGuard({
      participants: message.participants,
      fromAddress: message.fromAddress,
      subject: message.subject,
      bodyText: message.text,
      includeBody: selection.includeBody,
      customExcerpt: selection.customExcerpt,
      attachments: message.attachments,
      selectedAttachmentIds: [...picked],
      ownDomains: message.ownDomains ?? ["uketro.ru"],
      serviceMailboxTags: message.mailboxTags,
      counterpartyEmails: knownEmails,
      allowForeignDomain,
    })
  }, [message, selectedCounterparty, createdBanner, selection, picked, allowForeignDomain])

  function applyPublications(items: MailPublicationView[] | undefined) {
    setPublications((items ?? []).filter((item) => !item.revokedAt))
  }

  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(async () => {
      const result = await requestJson<{ items?: MailPublicationView[] }>(`/api/mail/messages/${messageId}/publish`)
      if (cancelled || !result.ok) return
      applyPublications(result.data.items)
    }, 0)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [messageId])

  async function loadPublications() {
    const result = await requestJson<{ items?: MailPublicationView[] }>(`/api/mail/messages/${messageId}/publish`)
    if (result.ok) applyPublications(result.data.items)
  }

  function toggle(attachment: MailAttachment, on: boolean) {
    if (!isAttachmentPublishable(attachment)) return
    setPicked((current) => {
      const next = new Set(current)
      if (on) next.add(attachment.id)
      else next.delete(attachment.id)
      return next
    })
  }

  const formReady =
    Boolean(counterpartyId) &&
    hasPortalAccount &&
    selection.valid &&
    confirmed &&
    guard.canPublish &&
    !pending

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!formReady) return
    setPending(true)
    setError("")
    setDone("")
    const result = await requestJson(`/api/mail/messages/${messageId}/publish`, {
      method: "POST",
      body: {
        counterpartyId,
        includeBody: selection.includeBody,
        ...(selection.customExcerpt ? { customExcerpt: selection.customExcerpt } : {}),
        attachmentIds: [...picked],
        ...(comment.trim() ? { comment: comment.trim() } : {}),
        ...(allowForeignDomain ? { allowForeignDomain: true } : {}),
      },
    })
    setPending(false)
    if (!result.ok) {
      if (result.code === "TENANT_NOT_REGISTERED" && counterpartyId) {
        setMissingAccountOverrides((current) => ({ ...current, [counterpartyId]: true }))
        setError("")
        return
      }
      setError(result.error)
      return
    }
    setDone("Опубликовано: арендатор увидит выбранное в своём кабинете.")
    setConfirmed(false)
    setAllowForeignDomain(false)
    setPicked(new Set())
    setTextMode("none")
    setExcerpt("")
    setComment("")
    await loadPublications()
    onPublished?.()
  }

  async function revoke(publicationId: string) {
    setError("")
    const result = await requestJson(`/api/mail/messages/${messageId}/publish/${encodeURIComponent(publicationId)}`, {
      method: "DELETE",
    })
    if (!result.ok) {
      setError(result.error)
      return
    }
    setDone("Публикация отозвана: арендатор её больше не видит.")
    await loadPublications()
    onPublished?.()
  }

  async function copyPassword(cpId: string, value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedPasswordFor(cpId)
      window.setTimeout(() => {
        setCopiedPasswordFor((current) => (current === cpId ? null : current))
      }, 2500)
    } catch {
      // В недоступном буфере обмена пользователь может выделить и скопировать вручную.
    }
  }

  const foreignSet = new Set(guard.foreignAddresses)

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 min-w-0 border-b border-border/70 px-5 pt-4 pb-3 sm:px-6 sm:pt-4">
        <div className="flex items-start justify-between gap-3">
          <DialogHeader className="min-w-0 flex-1 text-left">
            <DialogTitle className="flex items-center gap-2">
              <Eye className="size-5 shrink-0 text-brass" aria-hidden="true" />
              Опубликовать арендатору
            </DialogTitle>
            <DialogDescription>
              По умолчанию ничего не публикуется и все вложения сняты. Проверьте получателя, содержимое и предупреждения перед публикацией.
            </DialogDescription>
          </DialogHeader>
          <DialogClose asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="-mr-1.5 -mt-1.5 min-h-11 min-w-11 shrink-0 text-muted-foreground hover:text-foreground"
              aria-label="Закрыть окно"
            >
              <X className="size-4" aria-hidden="true" />
            </Button>
          </DialogClose>
        </div>
      </div>

      <div
        className="relative min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6"
        data-testid="publish-dialog-body"
      >
      <div className="space-y-2 rounded-xl border border-border bg-[var(--surface-sunken)]/60 p-3 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="font-medium text-foreground">Получатель в кабинете арендатора</p>
          <StatusBadge status="mail_published" label="Внешняя публикация" />
        </div>
        {counterparties.length === 0 ? (
          <p className="text-muted-foreground">Письмо не связано с контрагентом: сначала свяжите его через «Связать».</p>
        ) : counterparties.length === 1 ? (
          <div>
            <p className="font-medium text-foreground">{counterparties[0]!.name}</p>
            {counterparties[0]!.emails && counterparties[0]!.emails.length > 0 ? (
              <p className="text-xs text-muted-foreground">Адреса контрагента: {counterparties[0]!.emails.join(", ")}</p>
            ) : (
              <p className="text-xs text-muted-foreground">В карточке контрагента не указаны адреса электронной почты.</p>
            )}
          </div>
        ) : (
          <div className="space-y-1">
            <select
              className="min-h-11 w-full rounded-md border border-input bg-card px-3 text-base"
              value={counterpartyId}
              onChange={(event) => {
                setCounterpartyId(event.target.value)
                setAllowForeignDomain(false)
                setCreateOpen(false)
                setError("")
              }}
              aria-label="Арендатор"
            >
              {counterparties.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            {selectedCounterparty?.emails && selectedCounterparty.emails.length > 0 ? (
              <p className="text-xs text-muted-foreground">Адреса: {selectedCounterparty.emails.join(", ")}</p>
            ) : null}
          </div>
        )}

        {message.participants.length > 0 ? (
          <div className="border-t border-border/70 pt-2">
            <p className="text-xs font-medium text-muted-foreground">Участники переписки (арендатору не передаются):</p>
            <ul className="mt-1 flex flex-wrap gap-1.5">
              {message.participants.slice(0, 8).map((person, index) => {
                const isForeign = foreignSet.has(person.address.trim().toLowerCase())
                return (
                  <li
                    key={`${person.role}-${person.address}-${index}`}
                    className={cn(
                      "max-w-full break-all rounded-full border px-2 py-0.5 text-xs tabular-nums",
                      isForeign
                        ? "border-destructive/40 bg-destructive/10 font-medium text-destructive"
                        : "border-border bg-card text-muted-foreground",
                    )}
                  >
                    {person.address}
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
      </div>

      {/* Inline-блок подключения учётной записи арендатора (отдельная форма, без вложения в publish-form) */}
      {selectedCounterparty && !hasPortalAccount ? (
        <section
          aria-labelledby="publish-no-account-heading"
          data-testid="publish-no-account-notice"
          className="space-y-3 rounded-xl border border-info/35 bg-info/10 p-3.5 text-sm"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <Info className="mt-0.5 size-4 shrink-0 text-info" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <h3 id="publish-no-account-heading" className="font-semibold text-foreground">
                  У контрагента ещё нет учётной записи в кабинете
                </h3>
                {canCreateTenantAccount ? (
                  <p className="text-muted-foreground">
                    Создайте учётную запись арендатора прямо здесь — письмо и выбранные настройки останутся открытыми.
                  </p>
                ) : (
                  <p className="text-foreground/90" data-testid="publish-no-account-officer-hint">
                    Учётную запись может создать администратор — передайте запрос на подключение.
                  </p>
                )}
              </div>
            </div>
            {canCreateTenantAccount ? (
              <Button
                type="button"
                variant={createOpen ? "outline" : "default"}
                className="min-h-11 shrink-0 gap-2"
                aria-expanded={createOpen}
                aria-controls={createPanelId}
                data-testid="publish-create-account-toggle"
                onClick={() => setCreateOpen((value) => !value)}
              >
                <UserPlus className="size-4" aria-hidden="true" />
                {createOpen ? "Скрыть форму" : "Создать учётную запись"}
              </Button>
            ) : null}
          </div>

          {canCreateTenantAccount && createOpen ? (
            <InlineTenantCreateForm
              panelId={createPanelId}
              counterparty={selectedCounterparty}
              onCancel={() => setCreateOpen(false)}
              onCreated={(banner) => {
                setCreatedAccounts((current) => ({ ...current, [selectedCounterparty.id]: banner }))
                setMissingAccountOverrides((current) => {
                  const next = { ...current }
                  delete next[selectedCounterparty.id]
                  return next
                })
                setCreateOpen(false)
                setError("")
                onTenantAccountCreated?.()
              }}
            />
          ) : null}
        </section>
      ) : null}

      {createdBanner && selectedCounterparty ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="publish-account-created-banner"
          className="space-y-2 rounded-xl border border-success/35 bg-success/10 p-3.5 text-sm"
        >
          <p className="flex items-center gap-2 font-semibold text-success">
            <Check className="size-4 shrink-0" aria-hidden="true" />
            Учётная запись арендатора создана и подключена ({createdBanner.email})
          </p>
          {createdBanner.temporaryPassword ? (
            <div className="space-y-1.5 rounded-lg border border-border bg-card p-3">
              <p className="text-xs text-muted-foreground">
                Временный пароль показывается один раз — скопируйте его перед закрытием окна:
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <code
                  className="min-w-0 flex-1 break-all rounded-md border border-border bg-[var(--surface-sunken)] px-2.5 py-2 font-mono text-sm tabular-nums text-foreground"
                  data-testid="publish-temp-password"
                >
                  {createdBanner.temporaryPassword}
                </code>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11 shrink-0 gap-1.5"
                  onClick={() => void copyPassword(selectedCounterparty.id, createdBanner.temporaryPassword!)}
                >
                  {copiedPasswordFor === selectedCounterparty.id ? (
                    <>
                      <Check className="size-4 text-success" aria-hidden="true" />
                      Скопировано
                    </>
                  ) : (
                    <>
                      <Copy className="size-4" aria-hidden="true" />
                      Скопировать
                    </>
                  )}
                </Button>
              </div>
            </div>
          ) : null}
          {inviteStatusText(createdBanner.inviteStatus) ? (
            <p className="text-xs text-foreground/90">{inviteStatusText(createdBanner.inviteStatus)}</p>
          ) : null}
        </div>
      ) : null}

      <form
        id={publishFormId}
        onSubmit={(event) => void submit(event)}
        className="flex min-w-0 flex-col gap-4"
        data-testid="publish-dialog-form"
      >
        {/* Предупреждения publish-guard: суммы, «внутреннее», посторонний домен */}
        {guard.warnings.length > 0 ? (
          <div className="space-y-2" data-testid="publish-guard-warnings">
            {guard.warnings.map((warning) => (
              <div
                key={warning.code}
                role="alert"
                data-testid={warning.code === "FOREIGN_DOMAIN" ? "publish-foreign-domain-alert" : `publish-warning-${warning.code.toLowerCase()}`}
                className={cn(
                  "flex items-start gap-2.5 rounded-xl border p-3 text-sm",
                  warning.severity === "blocking"
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-warning/40 bg-warning/10 text-warning",
                )}
              >
                {warning.severity === "blocking" ? (
                  <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                )}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <p className="break-words font-semibold">{warning.title}</p>
                  <p className="break-words [overflow-wrap:anywhere] text-foreground/90">{warning.detail}</p>
                </div>
              </div>
            ))}
          </div>
        ) : null}

        <fieldset className="min-w-0 space-y-2.5">
          <legend className="mb-1 text-sm font-medium">Текст письма для арендатора</legend>
          <RadioGroup
            value={textMode}
            onValueChange={(value) => setTextMode(value as PublishTextMode)}
            className="grid min-w-0 gap-2"
            aria-label="Режим публикации текста письма"
          >
            <label
              htmlFor={modeNoneId}
              className={cn(
                "relative flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors",
                textMode === "none" ? "border-primary bg-accent/60" : "border-border bg-card hover:bg-accent/40",
              )}
            >
              <RadioGroupItem
                id={modeNoneId}
                value="none"
                className="relative shrink-0 after:absolute after:-inset-3.5 after:content-['']"
                data-testid="publish-mode-none"
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-foreground">Без текста</span>
                <span className="block text-xs text-muted-foreground">Опубликовать только отмеченные вложения</span>
              </span>
            </label>

            <label
              htmlFor={modeFullId}
              className={cn(
                "relative flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition-colors",
                textMode === "full" ? "border-primary bg-accent/60" : "border-border bg-card hover:bg-accent/40",
              )}
            >
              <RadioGroupItem
                id={modeFullId}
                value="full"
                className="relative shrink-0 after:absolute after:-inset-3.5 after:content-['']"
                data-testid="publish-mode-full"
              />
              <span className="min-w-0 flex-1">
                <span className="font-medium text-foreground">Текст письма целиком</span>
                <span className="block text-xs text-muted-foreground">Арендатор увидит весь основной текст этого письма</span>
              </span>
            </label>

            <div
              className={cn(
                "min-w-0 space-y-2 rounded-xl border px-3 py-2.5 text-sm transition-colors",
                textMode === "excerpt" ? "border-primary bg-accent/60" : "border-border bg-card hover:bg-accent/40",
              )}
            >
              <label htmlFor={modeExcerptId} className="relative flex min-h-11 min-w-0 cursor-pointer items-center gap-3">
                <RadioGroupItem
                  id={modeExcerptId}
                  value="excerpt"
                  className="relative shrink-0 after:absolute after:-inset-3.5 after:content-['']"
                  data-testid="publish-mode-excerpt"
                />
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-foreground">Только выдержка</span>
                  <span className="block text-xs text-muted-foreground">Арендатор увидит только текст, введённый ниже</span>
                </span>
              </label>
              {textMode === "excerpt" ? (
                <div className="grid gap-1.5 pl-7">
                  <Label htmlFor="publish-excerpt" className="text-sm">
                    Текст выдержки
                  </Label>
                  <Textarea
                    id="publish-excerpt"
                    className="text-base md:text-base"
                    value={excerpt}
                    maxLength={5000}
                    rows={3}
                    placeholder="Введите фрагмент письма, который нужно показать арендатору…"
                    onChange={(event) => setExcerpt(event.target.value)}
                  />
                </div>
              ) : null}
            </div>
          </RadioGroup>

          {message.attachments.length === 0 ? (
            <p className="text-sm text-muted-foreground">Во вложениях ничего нет.</p>
          ) : (
            <div className="space-y-1.5 pt-1">
              <p className="text-xs text-muted-foreground">Вложения (все сняты по умолчанию; карантин и непроверенные заблокированы):</p>
              {message.attachments.map((attachment) => {
                const blocked = attachmentUnavailable(attachment)
                const quarantined = attachment.state === "QUARANTINED" || attachment.scanStatus === "INFECTED"
                return (
                  <label
                    key={attachment.id}
                    className={cn(
                      "flex min-h-11 items-start gap-3 rounded-xl border border-border bg-card px-3 py-2.5 text-sm",
                      blocked && "bg-[var(--surface-sunken)]/50 opacity-75",
                    )}
                  >
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 accent-primary"
                      disabled={Boolean(blocked)}
                      checked={picked.has(attachment.id)}
                      onChange={(event) => toggle(attachment, event.target.checked)}
                    />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="block break-words [overflow-wrap:anywhere] font-medium">{attachment.fileName}</span>
                      <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground tabular-nums">
                        <span>{formatFileSize(attachment.size)}</span>
                        {blocked ? (
                          <StatusBadge status={quarantined ? "av_blocked" : "av_scanning"} label={blocked} />
                        ) : (
                          <StatusBadge status="av_clean" label="Проверен" />
                        )}
                      </span>
                    </span>
                  </label>
                )
              })}
            </div>
          )}
        </fieldset>

        <div className="grid gap-1.5">
          <Label htmlFor="publish-comment" className="text-sm">
            Внутренний комментарий для коллег (арендатору не виден, попадает в журнал)
          </Label>
          <Input
            id="publish-comment"
            className="min-h-11 text-base md:text-base"
            value={comment}
            maxLength={1000}
            onChange={(event) => setComment(event.target.value)}
          />
        </div>

        <p className="text-sm font-medium tabular-nums" role="status" aria-live="polite" data-testid="publish-summary">
          {selection.summary}
        </p>

        {guard.requiresForeignDomainConfirmation ? (
          <label
            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2.5 text-sm font-medium text-destructive"
            htmlFor={foreignConfirmId}
          >
            <input
              id={foreignConfirmId}
              data-testid="publish-confirm-foreign-domain"
              type="checkbox"
              className="size-4 shrink-0 accent-destructive"
              checked={allowForeignDomain}
              onChange={(event) => setAllowForeignDomain(event.target.checked)}
            />
            <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere]">
              Подтверждаю публикацию, несмотря на посторонние домены ({guard.foreignDomains.join(", ")}) в переписке
            </span>
          </label>
        ) : null}

        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm" htmlFor={confirmId}>
          <input
            id={confirmId}
            type="checkbox"
            className="size-4 shrink-0 accent-primary"
            checked={confirmed}
            onChange={(event) => setConfirmed(event.target.checked)}
          />
          <span>Понимаю, что выбранное будет опубликовано в кабинете арендатора</span>
        </label>

        {publications.length > 0 ? (
          <div className="grid gap-2 text-sm">
            <p className="font-medium">Уже опубликовано арендатору</p>
            <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card">
              {publications.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                >
                  <span className="min-w-0 flex-1 break-words">
                    {item.counterpartyName}: {item.hasExcerpt ? "выдержка" : item.includeBody ? "текст" : "без текста"}, вложений:{" "}
                    {item.attachmentIds.length}
                    <span className="block text-xs text-muted-foreground tabular-nums">{formatDateTime(item.publishedAt)}</span>
                  </span>
                  <Button type="button" variant="outline" className="min-h-11 shrink-0" onClick={() => void revoke(item.id)}>
                    Отозвать
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </form>
      </div>

      <div
        className="shrink-0 min-w-0 space-y-2.5 border-t border-border bg-popover px-5 py-3.5 sm:px-6"
        data-testid="publish-dialog-footer"
      >
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        {done ? (
          <p className="flex items-center gap-2 text-sm text-success" role="status">
            <Check className="size-4 shrink-0" aria-hidden="true" />
            {done}
          </p>
        ) : null}

        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            ref={keepInternalRef}
            type="button"
            variant="outline"
            className="min-h-11"
            data-testid="publish-keep-internal"
            onClick={onCancel}
          >
            <Lock className="size-4" aria-hidden="true" />
            Оставить внутренним
          </Button>
          <Button type="submit" form={publishFormId} className="min-h-11" disabled={!formReady} data-testid="publish-submit">
            <Eye className="size-4" aria-hidden="true" />
            {pending ? "Публикую…" : "Опубликовать арендатору"}
          </Button>
        </DialogFooter>
      </div>
    </div>
  )
}

function InlineTenantCreateForm({
  panelId,
  counterparty,
  onCancel,
  onCreated,
}: {
  panelId: string
  counterparty: NonNullable<MailLinkView["counterparty"]>
  onCancel: () => void
  onCreated: (banner: CreatedTenantAccountBanner) => void
}) {
  const knownEmails = useMemo(
    () => [...new Set((counterparty.emails ?? []).map((item) => item.trim().toLowerCase()).filter(Boolean))],
    [counterparty.emails],
  )
  const [email, setEmail] = useState(knownEmails[0] ?? "")
  const [contactName, setContactName] = useState(counterparty.name)
  const [phone, setPhone] = useState(counterparty.phones?.[0] ?? "")
  const [passwordMode, setPasswordMode] = useState<"generate" | "manual">("generate")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [sendInvite, setSendInvite] = useState(true)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  const emailId = useId()
  const nameId = useId()
  const phoneId = useId()
  const passId = useId()
  const passGenId = useId()
  const passManualId = useId()
  const inviteId = useId()

  async function submitCreate(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    setError("")
    const trimmedEmail = email.trim().toLowerCase()
    const trimmedName = contactName.trim()
    if (!trimmedEmail || !trimmedEmail.includes("@")) {
      setError("Укажите корректную электронную почту арендатора.")
      return
    }
    if (!trimmedName) {
      setError("Укажите имя контактного лица или название организации.")
      return
    }
    if (passwordMode === "manual" && password.length < 12) {
      setError("Пароль должен содержать не менее 12 символов.")
      return
    }
    setPending(true)
    const result = await requestJson<{
      counterparty?: { portalAccountEmail?: string }
      temporaryPassword?: string | null
      inviteStatus?: CreatedTenantAccountBanner["inviteStatus"]
    }>(`/api/admin/counterparties/${encodeURIComponent(counterparty.id)}/tenant-account`, {
      method: "POST",
      body: {
        email: trimmedEmail,
        contactName: trimmedName,
        ...(phone.trim() ? { phone: phone.trim() } : {}),
        passwordMode,
        ...(passwordMode === "manual" ? { password } : {}),
        sendInvite,
      },
    })
    setPending(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    onCreated({
      email: result.data.counterparty?.portalAccountEmail ?? trimmedEmail,
      temporaryPassword: result.data.temporaryPassword ?? null,
      inviteStatus: result.data.inviteStatus ?? "skipped",
    })
  }

  return (
    <form
      id={panelId}
      onSubmit={(event) => void submitCreate(event)}
      data-testid="publish-create-account-form"
      className="space-y-3 rounded-xl border border-border bg-card p-3.5"
    >
      <div className="space-y-1.5">
        <Label htmlFor={emailId}>Электронная почта для входа</Label>
        {knownEmails.length > 0 ? (
          <div className="space-y-1">
            <p className="text-xs text-muted-foreground">Известные адреса контрагента (нажмите, чтобы подставить):</p>
            <div className="flex flex-wrap gap-1.5">
              {knownEmails.map((candidate) => {
                const active = email.trim().toLowerCase() === candidate
                return (
                  <Button
                    key={candidate}
                    type="button"
                    variant={active ? "default" : "outline"}
                    size="sm"
                    aria-pressed={active}
                    className="min-h-11 max-w-full truncate text-sm"
                    onClick={() => setEmail(candidate)}
                  >
                    {candidate}
                  </Button>
                )
              })}
            </div>
          </div>
        ) : null}
        <Input
          id={emailId}
          type="email"
          required
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          className="min-h-11 text-base md:text-base"
          placeholder="director@company.ru"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={nameId}>Имя контактного лица / название</Label>
          <Input
            id={nameId}
            required
            maxLength={200}
            className="min-h-11 text-base md:text-base"
            value={contactName}
            onChange={(event) => setContactName(event.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={phoneId}>Телефон (необязательно)</Label>
          <Input
            id={phoneId}
            type="tel"
            maxLength={40}
            className="min-h-11 text-base md:text-base"
            placeholder="+7 (___) ___-__-__"
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </div>
      </div>

      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-medium">Временный пароль</legend>
        <RadioGroup
          value={passwordMode}
          onValueChange={(value) => setPasswordMode(value as "generate" | "manual")}
          className="grid min-w-0 gap-2"
        >
          <label
            htmlFor={passGenId}
            className={cn(
              "relative flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm",
              passwordMode === "generate" ? "border-primary bg-accent/50" : "border-border bg-card",
            )}
          >
            <RadioGroupItem
              id={passGenId}
              value="generate"
              className="relative shrink-0 after:absolute after:-inset-3.5 after:content-['']"
            />
            <span className="min-w-0 flex-1 break-words">Сгенерировать автоматически (покажем один раз с кнопкой копирования)</span>
          </label>
          <label
            htmlFor={passManualId}
            className={cn(
              "relative flex min-h-11 min-w-0 cursor-pointer items-center gap-3 rounded-lg border px-3 py-2 text-sm",
              passwordMode === "manual" ? "border-primary bg-accent/50" : "border-border bg-card",
            )}
          >
            <RadioGroupItem
              id={passManualId}
              value="manual"
              className="relative shrink-0 after:absolute after:-inset-3.5 after:content-['']"
            />
            <span className="min-w-0 flex-1 break-words">Задать вручную (не менее 12 символов)</span>
          </label>
        </RadioGroup>

        {passwordMode === "manual" ? (
          <div className="space-y-1.5 pt-1">
            <Label htmlFor={passId}>Пароль (не менее 12 символов)</Label>
            <div className="flex gap-2">
              <Input
                id={passId}
                name="temporaryTenantPassword"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                required
                className="min-h-11 flex-1 text-base md:text-base"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                className="min-h-11 shrink-0"
                aria-pressed={showPassword}
                aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                onClick={() => setShowPassword((value) => !value)}
              >
                {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
              </Button>
            </div>
          </div>
        ) : null}
      </fieldset>

      <label htmlFor={inviteId} className="flex min-h-11 items-start gap-2.5 text-sm">
        <input
          id={inviteId}
          type="checkbox"
          className="mt-0.5 size-4 accent-primary"
          checked={sendInvite}
          onChange={(event) => setSendInvite(event.target.checked)}
        />
        <span>Отправить арендатору письмо-приглашение со ссылкой для задания пароля</span>
      </label>

      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button type="button" variant="outline" className="min-h-11" onClick={onCancel} disabled={pending}>
          Отмена
        </Button>
        <Button type="submit" className="min-h-11" disabled={pending} data-testid="publish-create-account-submit">
          {pending ? "Создаю учётную запись…" : "Создать и подключить"}
        </Button>
      </div>
    </form>
  )
}

/* ───────────── Справка по горячим клавишам очереди разбора (?) ───────────── */

const MAIL_SHORTCUTS: Array<{ keys: string[]; label: string }> = [
  { keys: ["J", "K"], label: "Следующее / предыдущее письмо в списке" },
  { keys: ["1", "2", "3"], label: "Быстро связать с 1-м, 2-м или 3-м кандидатом" },
  { keys: ["/"], label: "Перейти в строку поиска" },
  { keys: ["D"], label: "Отклонить письмо из очереди" },
  { keys: ["M"], label: "Отметить как дубль письма" },
  { keys: ["P"], label: "Открыть диалог публикации арендатору" },
  { keys: ["?"], label: "Показать или скрыть эту справку" },
]

export function ShortcutsHelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88dvh,740px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-md"
        data-testid="mail-shortcuts-dialog"
      >
        <div className="shrink-0 min-w-0 border-b border-border/70 px-5 pt-4 pb-3.5 sm:px-6 sm:pt-5">
          <div className="flex items-start justify-between gap-3">
            <DialogHeader className="min-w-0 flex-1 text-left">
              <DialogTitle className="flex items-center gap-2">
                <Keyboard className="size-5 shrink-0 text-primary" aria-hidden="true" />
                Горячие клавиши разбора почты
              </DialogTitle>
              <DialogDescription>
                Работают в русской и английской раскладке и автоматически отключаются при вводе текста в полях.
              </DialogDescription>
            </DialogHeader>
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="-mr-1.5 -mt-1.5 min-h-11 min-w-11 shrink-0 text-muted-foreground hover:text-foreground"
                aria-label="Закрыть окно"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </DialogClose>
          </div>
        </div>
        <div className="relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain px-5 py-2 sm:px-6">
          <dl className="divide-y divide-border/70 text-sm">
            {MAIL_SHORTCUTS.map((item) => (
              <div key={item.label} className="flex items-center justify-between gap-4 py-2.5">
                <dt className="min-w-0 flex-1 break-words text-foreground">{item.label}</dt>
                <dd className="flex shrink-0 items-center gap-1">
                  {item.keys.map((key) => (
                    <kbd
                      key={key}
                      className="inline-flex min-w-7 items-center justify-center rounded-md border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-xs font-semibold text-foreground"
                    >
                      {key}
                    </kbd>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="shrink-0 min-w-0 border-t border-border bg-popover px-5 py-3.5 sm:px-6">
          <DialogFooter>
            <Button type="button" variant="outline" className="min-h-11" onClick={() => onOpenChange(false)}>
              Закрыть
            </Button>
          </DialogFooter>
        </div>
      </DialogContent>
    </Dialog>
  )
}
