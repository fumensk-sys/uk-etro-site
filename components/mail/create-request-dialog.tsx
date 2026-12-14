"use client"

import { useEffect, useId, useMemo, useState } from "react"
import Link from "next/link"
import {
  Building2,
  Check,
  Paperclip,
  Search,
  ShieldAlert,
  TriangleAlert,
  Wrench,
  X,
} from "lucide-react"
import { toast } from "sonner"
import { StatusPill } from "@/components/employee/status-pill"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { formatAttachmentTypeLabel } from "@/lib/mail/attachment-mime"
import {
  MAIL_REQUEST_CATEGORIES,
  MAIL_REQUEST_PRIORITIES,
  cleanMailDescriptionText,
  isAttachmentCopyableToRequest,
  stripMailSubjectPrefixes,
  type MailRequestCategory,
  type MailRequestPriority,
} from "@/lib/mail/request-from-mail-helpers"
import { formatRequestNumber } from "@/lib/requests/number"
import { cn } from "@/lib/utils"
import {
  DEPARTMENT_KIND_LABELS,
  attachmentUnavailable,
  formatFileSize,
  type MailDepartmentLink,
  type MailDetail,
} from "./mail-shared"

type CounterpartyOption = { id: string; name: string; inn: string | null; contractsCount?: number }

type PremiseOption = {
  id: string
  number: string
  title?: string | null
  building?: { name: string; address?: string } | null
}

type CounterpartyPremiseOption = {
  id: string
  label: string
}

export type CreatedMailRequestSummary = {
  id: string
  number: number | null
  formattedNumber: string
  subject: string
  attachmentsCopied: number
}

const CATEGORY_TO_DEPARTMENT_KIND: Record<string, string> = {
  CLEANING: "CLEANING",
  SECURITY: "SECURITY",
  DOCUMENTS: "CONTRACTS",
}

function departmentKindForCategoryLocal(category: string): string {
  return CATEGORY_TO_DEPARTMENT_KIND[category] ?? "MAINTENANCE"
}

export function CreateRequestDialog({
  open,
  onOpenChange,
  message,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  message: MailDetail
  onCreated: (created: CreatedMailRequestSummary) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88dvh,780px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        {open ? (
          <CreateRequestForm
            message={message}
            onCancel={() => onOpenChange(false)}
            onCreated={onCreated}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function CreateRequestForm({
  message,
  onCancel,
  onCreated,
}: {
  message: MailDetail
  onCancel: () => void
  onCreated: (created: CreatedMailRequestSummary) => void
}) {
  const linkedCounterparty = useMemo(
    () => message.links.find((link) => link.counterparty)?.counterparty ?? null,
    [message.links],
  )
  const existingRequests = useMemo(
    () =>
      message.links
        .map((link) => link.request)
        .filter((req): req is NonNullable<MailDetail["links"][number]["request"]> => Boolean(req)),
    [message.links],
  )
  const defaultAttachmentIds = useMemo(
    () => message.attachments.filter((att) => isAttachmentCopyableToRequest(att)).map((att) => att.id),
    [message.attachments],
  )

  const [subject, setSubject] = useState(() => stripMailSubjectPrefixes(message.subject))
  const [description, setDescription] = useState(() => cleanMailDescriptionText(message.text, message.subject))
  const [counterparty, setCounterparty] = useState<CounterpartyOption | null>(() =>
    linkedCounterparty ? { id: linkedCounterparty.id, name: linkedCounterparty.name, inn: linkedCounterparty.inn } : null,
  )
  const [cpQuery, setCpQuery] = useState("")
  const [cpResults, setCpResults] = useState<CounterpartyOption[]>([])
  const [cpSearching, setCpSearching] = useState(false)

  const [cpPremises, setCpPremises] = useState<CounterpartyPremiseOption[]>([])
  const [allPremises, setAllPremises] = useState<PremiseOption[]>([])
  const [premisesLoading, setPremisesLoading] = useState(true)
  const [objectMode, setObjectMode] = useState<"premise" | "external">("premise")
  const [premiseId, setPremiseId] = useState("")
  const [externalAddress, setExternalAddress] = useState("")

  const [category, setCategory] = useState<MailRequestCategory>("GENERAL")
  const [departments, setDepartments] = useState<MailDepartmentLink[]>([])
  const [departmentId, setDepartmentId] = useState("")
  const [departmentManual, setDepartmentManual] = useState(false)
  const [priority, setPriority] = useState<MailRequestPriority>("MEDIUM")

  const [selectedAttachmentIds, setSelectedAttachmentIds] = useState<Set<string>>(() => new Set(defaultAttachmentIds))
  const [confirmDuplicate, setConfirmDuplicate] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState("")

  const subjectId = useId()
  const descId = useId()
  const cpSearchId = useId()
  const premiseSelectId = useId()
  const externalAddrId = useId()
  const categoryId = useId()
  const departmentSelectId = useId()
  const duplicateConfirmId = useId()

  // Загружаем справочники помещений и подразделений УК при открытии окна
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [premisesRes, deptRes] = await Promise.all([
        requestJson<{ premises?: PremiseOption[] }>("/api/helpdesk/premises"),
        requestJson<{ items?: MailDepartmentLink[] }>("/api/mail/link-targets?kind=department"),
      ])
      if (cancelled) return
      setPremisesLoading(false)
      if (premisesRes.ok) setAllPremises(premisesRes.data.premises ?? [])
      if (deptRes.ok) {
        const list = deptRes.data.items ?? []
        setDepartments(list)
        const targetKind = departmentKindForCategoryLocal("GENERAL")
        const match = list.find((dept) => dept.kind === targetKind)
        if (match) setDepartmentId(match.id)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // Подтягиваем помещения выбранного контрагента по его активным договорам
  useEffect(() => {
    if (!counterparty?.id) {
      return
    }
    let cancelled = false
    void (async () => {
      const result = await requestJson<{
        counterparty?: {
          contracts?: Array<{
            status: string
            premises: Array<{ premiseId: string; number: string; building: { name: string } }>
          }>
        }
      }>(`/api/counterparties/${encodeURIComponent(counterparty.id)}`)
      if (cancelled || !result.ok) return
      const contracts = result.data.counterparty?.contracts ?? []
      const orderedContracts = [
        ...contracts.filter((contract) => contract.status === "ACTIVE"),
        ...contracts.filter((contract) => contract.status !== "ACTIVE"),
      ]
      const unique = new Map<string, CounterpartyPremiseOption>()
      for (const contract of orderedContracts) {
        for (const premise of contract.premises) {
          if (!unique.has(premise.premiseId)) {
            unique.set(premise.premiseId, {
              id: premise.premiseId,
              label: `${premise.building.name}, пом. ${premise.number}`,
            })
          }
        }
      }
      const list = [...unique.values()]
      setCpPremises(list)
      if (list.length > 0) {
        setPremiseId((current) => current || list[0]!.id)
        setObjectMode("premise")
      }
    })()
    return () => {
      cancelled = true
    }
  }, [counterparty?.id])

  // Поиск контрагента, когда пользователь вводит запрос
  useEffect(() => {
    const trimmed = cpQuery.trim()
    if (!trimmed) return
    let cancelled = false
    const timer = window.setTimeout(async () => {
      setCpSearching(true)
      const result = await requestJson<{ items?: CounterpartyOption[] }>(
        `/api/counterparties?pageSize=6&q=${encodeURIComponent(trimmed)}`,
      )
      if (cancelled) return
      setCpSearching(false)
      if (result.ok) setCpResults(result.data.items ?? [])
    }, 220)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [cpQuery])

  function handleCategoryChange(nextCategory: MailRequestCategory) {
    setCategory(nextCategory)
    if (!departmentManual && departments.length > 0) {
      const targetKind = departmentKindForCategoryLocal(nextCategory)
      const match = departments.find((dept) => dept.kind === targetKind)
      if (match) setDepartmentId(match.id)
    }
  }

  function toggleAttachment(id: string, checked: boolean) {
    setSelectedAttachmentIds((current) => {
      const next = new Set(current)
      if (checked) next.add(id)
      else next.delete(id)
      return next
    })
  }

  function selectCounterparty(next: CounterpartyOption | null) {
    setCounterparty(next)
    setCpQuery("")
    setCpResults([])
    if (!next) {
      setCpPremises([])
    }
  }

  const cpPremiseIds = useMemo(() => new Set(cpPremises.map((item) => item.id)), [cpPremises])
  const otherPremises = useMemo(
    () => allPremises.filter((item) => !cpPremiseIds.has(item.id)),
    [allPremises, cpPremiseIds],
  )

  const canSubmit =
    !pending &&
    subject.trim().length >= 2 &&
    description.trim().length >= 2 &&
    (objectMode === "premise" ? Boolean(premiseId) : externalAddress.trim().length >= 2) &&
    (existingRequests.length === 0 || confirmDuplicate)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (!canSubmit) return
    setPending(true)
    setError("")
    const result = await requestJson<{ request: CreatedMailRequestSummary }>(
      `/api/mail/messages/${encodeURIComponent(message.id)}/create-request`,
      {
        method: "POST",
        body: {
          subject: subject.trim(),
          description: description.trim(),
          counterpartyId: counterparty?.id ?? null,
          premiseId: objectMode === "premise" ? premiseId : null,
          externalAddress: objectMode === "external" ? externalAddress.trim() : null,
          category,
          departmentId: departmentId || null,
          priority,
          attachmentIds: [...selectedAttachmentIds],
          confirmDuplicate: existingRequests.length > 0 ? confirmDuplicate : false,
        },
      },
    )
    setPending(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    toast.success(`Заявка ${result.data.request.formattedNumber} создана и привязана к письму.`)
    onCreated(result.data.request)
  }

  const candidates = message.suggestedCounterparties ?? []

  return (
    <form
      onSubmit={submit}
      className="flex min-h-0 flex-1 flex-col overflow-hidden"
      data-testid="mail-create-request-form"
    >
      <div className="shrink-0 min-w-0 border-b border-border/70 px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
        <DialogHeader className="text-left">
          <DialogTitle className="flex items-center gap-2">
            <Wrench className="size-5 text-primary" aria-hidden="true" />
            Создать заявку из письма
          </DialogTitle>
          <DialogDescription>
            Поля заполнены из письма. Заявка получит сквозной номер, привяжется к этому письму и попадёт в работу выбранного подразделения.
          </DialogDescription>
        </DialogHeader>
      </div>

      <div className="relative min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
        {existingRequests.length > 0 ? (
          <div
            role="alert"
            data-testid="mail-duplicate-request-warning"
            className="space-y-3 rounded-xl border border-warning/40 bg-warning/10 p-3.5 text-sm"
          >
            <div className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <p className="font-semibold text-foreground">По этому письму уже есть связанная заявка</p>
                <p className="text-muted-foreground">
                  Чтобы избежать дубля, откройте существующую заявку или подтвердите создание новой ниже.
                </p>
                <ul className="space-y-1.5 pt-1">
                  {existingRequests.map((req) => (
                    <li key={req.id} className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/admin/requests/${req.id}`}
                        className="font-medium text-primary underline-offset-4 hover:underline"
                      >
                        Заявка {formatRequestNumber(req.number, req.id)}: {req.subject}
                      </Link>
                      <StatusPill status={req.status} />
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <label htmlFor={duplicateConfirmId} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border border-warning/30 bg-card px-3 py-2 text-sm">
              <input
                id={duplicateConfirmId}
                type="checkbox"
                className="size-4 shrink-0 accent-primary"
                checked={confirmDuplicate}
                onChange={(event) => setConfirmDuplicate(event.target.checked)}
              />
              <span className="min-w-0 flex-1 break-words font-medium">
                Подтверждаю создание ещё одной заявки по этому письму
              </span>
            </label>
          </div>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor={subjectId}>Заголовок заявки</Label>
          <Input
            id={subjectId}
            required
            minLength={2}
            maxLength={200}
            className="min-h-11 text-base md:text-base"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
            placeholder="Кратко опишите суть заявки"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={descId}>Описание</Label>
          <Textarea
            id={descId}
            required
            rows={5}
            minLength={2}
            maxLength={10_000}
            className="text-base leading-relaxed md:text-base"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </div>

        <div className="space-y-2 rounded-xl border border-border bg-[var(--surface-sunken)]/45 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={cpSearchId} className="text-sm font-semibold">
              Контрагент
            </Label>
            {counterparty ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="min-h-10 gap-1 text-muted-foreground"
                onClick={() => selectCounterparty(null)}
              >
                <X className="size-3.5" aria-hidden="true" />
                Сменить
              </Button>
            ) : null}
          </div>

          {counterparty ? (
            <div className="flex items-center gap-2 rounded-lg border border-primary/40 bg-card px-3 py-2.5 text-sm">
              <Building2 className="size-4 shrink-0 text-primary" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium text-foreground">{counterparty.name}</p>
                {counterparty.inn ? (
                  <p className="text-xs text-muted-foreground tabular-nums">ИНН {counterparty.inn}</p>
                ) : null}
              </div>
              <Check className="size-4 shrink-0 text-primary" aria-hidden="true" />
            </div>
          ) : (
            <div className="space-y-2">
              {candidates.length > 0 ? (
                <div className="space-y-1.5">
                  <p className="text-xs text-muted-foreground">Возможные контрагенты из письма:</p>
                  <div className="flex flex-wrap gap-2">
                    {candidates.slice(0, 3).map((candidate) => (
                      <Button
                        key={candidate.id}
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 bg-card"
                        onClick={() => selectCounterparty(candidate)}
                      >
                        <Building2 className="size-4" aria-hidden="true" />
                        <span className="max-w-[14rem] truncate">{candidate.name}</span>
                      </Button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                <Input
                  id={cpSearchId}
                  className="min-h-11 bg-card pl-9 text-base md:text-base"
                  placeholder="Поиск контрагента по названию или ИНН (необязательно)…"
                  value={cpQuery}
                  onChange={(event) => setCpQuery(event.target.value)}
                />
              </div>
              {cpQuery.trim() ? (
                <div className="max-h-40 overflow-y-auto rounded-lg border border-border bg-card p-1">
                  {cpSearching ? (
                    <p className="px-2.5 py-2 text-xs text-muted-foreground">Ищу контрагентов…</p>
                  ) : cpResults.length === 0 ? (
                    <p className="px-2.5 py-2 text-xs text-muted-foreground">Контрагенты не найдены.</p>
                  ) : (
                    <ul className="space-y-1">
                      {cpResults.map((item) => (
                        <li key={item.id}>
                          <button
                            type="button"
                            onClick={() => selectCounterparty(item)}
                            className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-sm transition-colors hover:bg-accent"
                          >
                            <span className="min-w-0 truncate font-medium">{item.name}</span>
                            {item.inn ? <span className="shrink-0 text-xs text-muted-foreground tabular-nums">ИНН {item.inn}</span> : null}
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor={objectMode === "premise" ? premiseSelectId : externalAddrId}>
              Помещение или объект
            </Label>
            <div className="flex gap-1.5" role="group" aria-label="Тип объекта">
              <button
                type="button"
                aria-pressed={objectMode === "premise"}
                onClick={() => setObjectMode("premise")}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-full border px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  objectMode === "premise" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent",
                )}
              >
                Помещение комплекса
              </button>
              <button
                type="button"
                aria-pressed={objectMode === "external"}
                onClick={() => setObjectMode("external")}
                className={cn(
                  "inline-flex min-h-10 items-center rounded-full border px-3 text-xs font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                  objectMode === "external" ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-accent",
                )}
              >
                Внешний адрес
              </button>
            </div>
          </div>

          {objectMode === "premise" ? (
            <select
              id={premiseSelectId}
              className="h-11 w-full rounded-md border border-input bg-card px-3 text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-base"
              value={premiseId}
              onChange={(event) => setPremiseId(event.target.value)}
              disabled={premisesLoading}
            >
              <option value="">{premisesLoading ? "Загрузка помещений…" : "Выберите помещение"}</option>
              {cpPremises.length > 0 ? (
                <optgroup label="Помещения контрагента">
                  {cpPremises.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.label}
                    </option>
                  ))}
                </optgroup>
              ) : null}
              <optgroup label={cpPremises.length > 0 ? "Все помещения комплекса" : "Помещения комплекса"}>
                {otherPremises.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.building?.name ? `${item.building.name}, пом. ${item.number}` : `Помещение ${item.number}`}
                    {item.title ? ` (${item.title})` : ""}
                  </option>
                ))}
              </optgroup>
            </select>
          ) : (
            <Input
              id={externalAddrId}
              className="min-h-11 text-base md:text-base"
              maxLength={300}
              placeholder="Например: ул. Планетная, 30, корпус 2, прилегающая территория"
              value={externalAddress}
              onChange={(event) => setExternalAddress(event.target.value)}
            />
          )}
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={categoryId}>Категория работ</Label>
            <select
              id={categoryId}
              className="h-11 w-full rounded-md border border-input bg-card px-3 text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-base"
              value={category}
              onChange={(event) => handleCategoryChange(event.target.value as MailRequestCategory)}
            >
              {MAIL_REQUEST_CATEGORIES.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={departmentSelectId}>Подразделение-исполнитель</Label>
            <select
              id={departmentSelectId}
              className="h-11 w-full rounded-md border border-input bg-card px-3 text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 md:text-base"
              value={departmentId}
              onChange={(event) => {
                setDepartmentId(event.target.value)
                setDepartmentManual(true)
              }}
            >
              <option value="">По категории работ (автоматически)</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name} ({DEPARTMENT_KIND_LABELS[dept.kind] ?? dept.kind})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-sm font-medium text-foreground">Приоритет</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Приоритет заявки">
            {MAIL_REQUEST_PRIORITIES.map((item) => {
              const active = priority === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPriority(item.id)}
                  className={cn(
                    "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    active
                      ? item.id === "HIGH"
                        ? "border-destructive bg-destructive text-white"
                        : "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-card hover:bg-accent",
                  )}
                >
                  {item.label}
                </button>
              )
            })}
          </div>
        </div>

        {message.attachments.length > 0 ? (
          <div className="space-y-2">
            <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
              <Paperclip className="size-4 text-muted-foreground" aria-hidden="true" />
              Прикрепить вложения письма к заявке ({selectedAttachmentIds.size} из {message.attachments.length})
            </p>
            <ul className="space-y-2">
              {message.attachments.map((attachment) => {
                const blocked = attachmentUnavailable(attachment)
                const copyable = !blocked && isAttachmentCopyableToRequest(attachment)
                const checked = selectedAttachmentIds.has(attachment.id)
                const reason = blocked ?? (!copyable ? "Формат не поддерживается в заявках" : null)
                const typeLabel = formatAttachmentTypeLabel({
                  mimeType: attachment.mimeType,
                  detectedType: attachment.detectedType,
                  declaredType: attachment.declaredType,
                  fileName: attachment.fileName,
                })
                return (
                  <li key={attachment.id}>
                    <label
                      className={cn(
                        "flex min-h-11 items-start gap-3 rounded-xl border border-border px-3 py-2.5 text-sm",
                        copyable ? "cursor-pointer bg-card hover:bg-accent/40" : "cursor-not-allowed bg-[var(--surface-sunken)]/55 opacity-70",
                      )}
                    >
                      <input
                        type="checkbox"
                        className="mt-1 size-4 shrink-0 accent-primary"
                        disabled={!copyable}
                        checked={checked}
                        onChange={(event) => toggleAttachment(attachment.id, event.target.checked)}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block break-words font-medium text-foreground">{attachment.fileName}</span>
                        <span className="block text-xs text-muted-foreground tabular-nums">
                          {formatFileSize(attachment.size)} · {typeLabel}
                        </span>
                        {reason ? (
                          <span className="mt-1 flex items-center gap-1 text-xs text-warning">
                            <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
                            {reason}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </div>
        ) : null}
      </div>

      <div
        className="shrink-0 min-w-0 space-y-3 border-t border-border bg-popover px-5 py-3.5 sm:px-6"
        data-testid="mail-create-request-footer"
      >
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={onCancel} disabled={pending}>
            Отмена
          </Button>
          <Button
            type="submit"
            className="min-h-11"
            disabled={!canSubmit}
            data-testid="mail-create-request-submit"
          >
            {pending ? "Создаю заявку…" : "Создать заявку"}
          </Button>
        </DialogFooter>
      </div>
    </form>
  )
}
