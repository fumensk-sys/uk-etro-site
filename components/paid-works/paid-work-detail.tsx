"use client"

import { useMemo, useRef, useState } from "react"
import Link from "next/link"
import { Download, Eye, FileText, History, MessageSquareQuote, Paperclip, RotateCw, ShieldCheck, TriangleAlert, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible } from "@/components/ui/motion"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { FilePreviewDialog, previewKindOf, type PreviewFile } from "@/components/tenant/file-preview"
import { createUploadItem, formatFileSize, uploadFile, UploadList, type UploadItem } from "@/components/tenant/upload"
import { PAID_WORK_DOCUMENT_KINDS, type PaidWorkDocumentKindValue } from "@/lib/paid-works/documents"
import type { PaidWorkStatusValue } from "@/lib/paid-works/status"
import type { PaidWorkActionName } from "@/lib/paid-works/workflow"
import { formatRequestNumber } from "@/lib/requests/number"
import { cn } from "@/lib/utils"
import {
  actionLabel,
  EVENT_LABELS,
  formatDate,
  formatDateTime,
  money,
  PaidWorkStatusPill,
  type PaidWork,
} from "./paid-work"

// Карточка согласования платных работ (ТЗ 3.4, сценарий 6): запрос мастера, сумма и условия, КП, договор и счёт в PDF
// с предпросмотром без скачивания, отметка оплаты или разрешение до оплаты с обязательным основанием, отказ, история.
// Права и допустимые действия определяет сервер (work.actions); здесь только представление и проверка полей.

const MB = 1024 * 1024
const PDF_ONLY: readonly PaidWorkDocumentKindValue[] = ["PROPOSAL", "CONTRACT", "INVOICE"]
const KIND_SHORT: Record<PaidWorkDocumentKindValue, string> = {
  PROPOSAL: "КП",
  CONTRACT: "Договор",
  INVOICE: "Счёт",
  PAYMENT: "Подтверждение оплаты",
  OTHER: "Другой документ",
}
const IMAGE_OR_PDF = /\.(pdf|jpe?g|png|webp)$/i

/** Проверка до отправки: КП, договор и счёт — только PDF (по расширению и первым байтам), до 30 МБ; остальное — PDF или фото. */
async function validateDocument(file: File, kind: PaidWorkDocumentKindValue): Promise<string | null> {
  if (file.size === 0) return "Файл пустой."
  if (file.size > 30 * MB) return "Файл больше 30 МБ."
  const pdfOnly = PDF_ONLY.includes(kind)
  if (pdfOnly && !/\.pdf$/i.test(file.name)) return "Для КП, договора и счёта нужен файл в формате PDF."
  if (!pdfOnly && !IMAGE_OR_PDF.test(file.name)) return "Допустимы PDF и фото JPG, PNG, WebP."
  if (/\.pdf$/i.test(file.name)) {
    const head = new TextDecoder("latin1").decode(await file.slice(0, 5).arrayBuffer())
    if (head !== "%PDF-") return "Файл не похож на PDF: расширение .pdf, но содержимое другое."
  }
  return null
}

const parseMoney = (value: string): string | null => {
  const normalized = value.replace(/[\s  ]/g, "").replace(",", ".")
  return /^\d{1,10}(\.\d{1,2})?$/.test(normalized) && Number(normalized) > 0 ? normalized : null
}

function textLabelFor(action: PaidWorkActionName | "", status: PaidWorkStatusValue): string {
  switch (action) {
    case "require":
      return "Основание: договор и категория работ"
    case "include":
      return actionLabel(action, status) === "Входит в договор" ? "По какому договору работы входят в обслуживание" : "Комментарий"
    case "permit_before_payment":
      return "Основание разрешения до оплаты (обязательно)"
    case "decline":
      return "Причина отказа (её увидит исполнитель)"
    case "terms":
    case "approve":
      return "Условия выполнения (видит исполнитель)"
    default:
      return "Комментарий"
  }
}

const ACTION_HINTS: Partial<Record<PaidWorkActionName, string>> = {
  approve: "Зафиксируйте сумму и условия. Заявка встанет в ожидание оплаты.",
  permit_before_payment: "Мастер сможет начать работы до оплаты. Основание сохраняется в истории и журнале.",
  record_payment: "Укажите фактическую сумму и дату поступления. После этого работы идут как оплаченные.",
  decline: "Маршрут завершается, мастер увидит причину отказа.",
  include: "Заявка вернётся мастеру как работы по договору.",
}

type FieldErrors = Partial<Record<"text" | "amount" | "paidAt" | "form", string>>

export function PaidWorkDetail({
  work,
  onChange,
  onRefreshQueue,
}: {
  work: PaidWork
  onChange: (work: PaidWork) => void
  onRefreshQueue: () => void | Promise<void>
}) {
  const [action, setAction] = useState<PaidWorkActionName | "">("")
  const [text, setText] = useState("")
  const [amount, setAmount] = useState(work.amount ?? "")
  const [paidAt, setPaidAt] = useState("")
  const [errors, setErrors] = useState<FieldErrors>({})
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState("")
  const [warning, setWarning] = useState("")
  const [descriptionOpen, setDescriptionOpen] = useState(false)

  const [kind, setKind] = useState<PaidWorkDocumentKindValue>("PROPOSAL")
  const [item, setItem] = useState<UploadItem | null>(null)
  const [documentError, setDocumentError] = useState("")
  const [documentKey, setDocumentKey] = useState("")
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const status = work.status
  const actions = work.actions
  const needsAmount = action === "terms" || action === "approve" || action === "record_payment"
  // Локальная дата в формате YYYY-MM-DD: дата оплаты в будущем сервер отклоняет.
  const today = new Date().toLocaleDateString("sv-SE")

  const previewFiles = useMemo<PreviewFile[]>(
    () =>
      work.documents
        .map((document) => ({
          id: document.id,
          url: document.url,
          name: document.fileName,
          fileName: document.fileName,
          mimeType: document.mime ?? null,
          size: document.size,
          kind: previewKindOf(document.fileName, null, document.mime),
        }))
        .filter((file) => file.kind !== "other"),
    [work.documents],
  )

  function chooseAction(next: PaidWorkActionName) {
    const chosen = next === action ? "" : next
    setAction(chosen)
    // Условия, уже сохранённые в согласовании, подставляются в поле: открытие формы ничего не стирает.
    setText(chosen === "terms" || chosen === "approve" ? work.conditions : "")
    setErrors({})
    setNotice("")
    setWarning("")
    setAmount(work.amount ?? "")
  }

  function validate(): FieldErrors {
    const found: FieldErrors = {}
    const value = text.trim()
    switch (action) {
      case "require":
        if (!value) found.text = "Укажите основание: договор и категорию работ."
        break
      case "include":
        if (!value) found.text = "Укажите, по какому договору работы входят в обслуживание."
        break
      case "comment":
        if (!value) found.text = "Напишите комментарий."
        break
      case "permit_before_payment":
        if (value.length < 10) found.text = "Основание обязательно: напишите, почему можно начинать до оплаты (не короче 10 символов)."
        break
      case "decline":
        if (value.length < 3) found.text = "Укажите причину отказа (не короче 3 символов)."
        break
      case "terms":
        if (!amount.trim() && !value) found.amount = "Укажите сумму или условия."
        else if (amount.trim() && !parseMoney(amount)) found.amount = "Сумма — положительное число, до двух знаков после запятой."
        break
      case "approve":
        if (!amount.trim() && !work.amount) found.amount = "Зафиксируйте сумму работ."
        else if (amount.trim() && !parseMoney(amount)) found.amount = "Сумма — положительное число, до двух знаков после запятой."
        break
      case "record_payment":
        if (!parseMoney(amount)) found.amount = "Укажите сумму оплаты: положительное число, до двух знаков после запятой."
        if (!paidAt) found.paidAt = "Укажите дату оплаты."
        else if (paidAt > today) found.paidAt = "Дата оплаты не может быть в будущем."
        break
    }
    return found
  }

  function body(): Record<string, unknown> | null {
    switch (action) {
      case "require":
        return { action, basis: text.trim() }
      case "include":
      case "comment":
        return { action, comment: text.trim() }
      case "terms":
      case "approve":
        return {
          action,
          amount: amount.trim() || undefined,
          conditions: text.trim() === work.conditions.trim() ? undefined : text.trim(),
        }
      case "record_payment":
        // Сегодняшняя дата — текущий момент (полдень мог бы оказаться «в будущем»), прошлая — полдень этого дня.
        return { action, paidAmount: amount, paidAt: (paidAt === today ? new Date() : new Date(`${paidAt}T12:00:00`)).toISOString() }
      case "permit_before_payment":
      case "decline":
        return { action, reason: text.trim() }
      default:
        return null
    }
  }

  async function submit() {
    const found = validate()
    setErrors(found)
    if (Object.keys(found).length > 0) return
    const payload = body()
    if (!payload) return
    setSaving(true)
    setNotice("")
    setWarning("")
    try {
      const response = await fetch(`/api/paid-works/${work.requestId}`, {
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
        details?: Array<{ field?: string; message?: string }>
      }
      if (!response.ok || !data.paidWork) {
        const issue = Array.isArray(data.details) ? data.details[0] : undefined
        const field = issue?.field === "amount" || issue?.field === "paidAmount" ? "amount" : issue?.field === "paidAt" ? "paidAt" : "text"
        setErrors(issue?.message ? { [field]: issue.message } : { form: data.error || "Не удалось сохранить." })
        return
      }
      onChange(data.paidWork)
      setAction("")
      setText("")
      setPaidAt("")
      setAmount(data.paidWork.amount ?? "")
      if (data.warning) setWarning(data.warning)
      else setNotice(data.request ? "Решение сохранено, заявка возвращена исполнителю." : "Сохранено.")
      await onRefreshQueue()
    } catch {
      setErrors({ form: "Нет связи с сервером. Проверьте соединение и повторите." })
    } finally {
      setSaving(false)
    }
  }

  async function pickDocument(file: File | undefined) {
    if (!file) return
    setDocumentError("")
    const problem = await validateDocument(file, kind)
    if (problem) {
      setItem(null)
      setDocumentError(`«${file.name}»: ${problem}`)
      return
    }
    setItem(createUploadItem(file))
    setDocumentKey(crypto.randomUUID())
  }

  async function sendDocument() {
    if (!item) return
    setDocumentError("")
    setNotice("")
    setItem({ ...item, status: "uploading", progress: 0, error: undefined })
    const result = await uploadFile<{ paidWork?: PaidWork }>(
      `/api/paid-works/${work.requestId}/documents`,
      item.file,
      (progress) => setItem((current) => (current ? { ...current, progress } : current)),
      { fields: { kind }, headers: { "idempotency-key": documentKey } },
    )
    if (result.ok && result.data.paidWork) {
      onChange(result.data.paidWork)
      setItem(null)
      setNotice("Документ добавлен.")
      return
    }
    setItem({ ...item, status: "failed", error: result.ok ? "не удалось загрузить" : result.error })
  }

  const decisionActions = actions.filter((name) => name !== "comment")
  const showComment = actions.includes("comment")

  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <p className="font-mono text-xs tabular-nums text-muted-foreground" data-testid="paid-work-request-number">
              Заявка {formatRequestNumber(work.requestNumber, work.requestId)}
            </p>
            <h2 className="mt-0.5 break-words text-lg font-semibold leading-snug">{work.subject}</h2>
          </div>
          <PaidWorkStatusPill status={status} label={work.statusLabel} testId="paid-work-status" className="text-sm" />
        </div>
        {work.awaitingDecision ? (
          <p className="flex gap-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden="true" />
            <span>
              Исполнитель передал заявку на согласование. После решения она вернётся к нему: при согласовании, оплате или разрешении
              до оплаты — к выполнению, при отказе — с причиной.
            </span>
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="rounded-lg border border-success/30 bg-success/10 px-3 py-2 text-sm text-success">
            {notice}
          </p>
        ) : null}
        {warning ? (
          <p role="alert" className="rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
            {warning}
          </p>
        ) : null}
      </header>

      <section aria-labelledby="pw-master" className="space-y-2">
        <h3 id="pw-master" className="flex items-center gap-2 text-sm font-semibold">
          <MessageSquareQuote className="size-4 text-muted-foreground" aria-hidden="true" />
          Описание работ от мастера
        </h3>
        {work.submission ? (
          <blockquote className="rounded-xl border border-border bg-background-secondary/70 px-4 py-3" data-testid="paid-work-submission">
            <p className="whitespace-pre-line break-words text-sm">{work.submission.comment}</p>
            <footer className="mt-2 text-xs text-muted-foreground">
              {work.submission.actor?.name ?? "Мастер"} ·{" "}
              <time dateTime={work.submission.at} className="tabular-nums">
                {formatDateTime(work.submission.at)}
              </time>
            </footer>
          </blockquote>
        ) : (
          <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
            Мастер не передавал эту заявку на согласование: признак поставил договорной отдел.
          </p>
        )}
        {work.requestDescription ? (
          <div>
            <Button
              type="button"
              variant="ghost"
              className="min-h-11 px-2 text-primary"
              aria-expanded={descriptionOpen}
              aria-controls="pw-request-description"
              onClick={() => setDescriptionOpen((open) => !open)}
            >
              {descriptionOpen ? "Скрыть описание заявки арендатора" : "Показать описание заявки арендатора"}
            </Button>
            <Collapsible open={descriptionOpen} id="pw-request-description">
              <p className="whitespace-pre-line break-words rounded-xl bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
                {work.requestDescription}
              </p>
            </Collapsible>
          </div>
        ) : null}
      </section>

      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 [&>*]:min-w-0">
        <div>
          <dt className="text-muted-foreground">Объект</dt>
          <dd className="break-words">{work.object || "—"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Исполнитель</dt>
          <dd>{work.assigneeName ?? "не назначен"}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Статус заявки</dt>
          <dd data-testid="paid-work-request-status">{work.requestStatusLabel}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Сумма работ</dt>
          <dd className="tabular-nums" data-testid="paid-work-amount">{money(work.amount)}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Оплата</dt>
          <dd className="tabular-nums">
            {work.paidAt ? `${money(work.paidAmount)}, ${formatDate(work.paidAt)}` : "не получена"}
          </dd>
        </div>
        {work.decidedAt ? (
          <div>
            <dt className="text-muted-foreground">Решение принято</dt>
            <dd className="tabular-nums">
              {formatDate(work.decidedAt)}
              {work.decidedBy ? <span className="font-sans"> · {work.decidedBy.name}</span> : null}
            </dd>
          </div>
        ) : null}
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Основание</dt>
          <dd className="whitespace-pre-wrap break-words">{work.basis || "—"}</dd>
        </div>
        <div className="sm:col-span-2">
          <dt className="text-muted-foreground">Условия (видит исполнитель)</dt>
          <dd className="whitespace-pre-wrap break-words">{work.conditions || "—"}</dd>
        </div>
        {work.permitReason ? (
          <div className="sm:col-span-2" data-testid="paid-work-permit-reason">
            <dt className="text-muted-foreground">Основание разрешения до оплаты</dt>
            <dd className="break-words">{work.permitReason}</dd>
          </div>
        ) : null}
        {work.declineReason ? (
          <div className="sm:col-span-2">
            <dt className="text-muted-foreground">Причина отказа</dt>
            <dd className="break-words">{work.declineReason}</dd>
          </div>
        ) : null}
      </dl>
      {work.canOpenRequest ? (
        <p className="text-sm">
          <Link href={`/admin/requests/${work.requestId}`} className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline">
            Открыть заявку {formatRequestNumber(work.requestNumber, work.requestId)}
          </Link>
        </p>
      ) : null}

      <section aria-labelledby="pw-decision" className="space-y-3 border-t pt-5">
        <h3 id="pw-decision" className="text-sm font-semibold">Решение</h3>
        {decisionActions.length === 0 && !showComment ? (
          <p className="text-sm text-muted-foreground">По этой заявке решений больше не требуется.</p>
        ) : (
          <>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Действие по платным работам">
              {[...decisionActions, ...(showComment ? (["comment"] as PaidWorkActionName[]) : [])].map((name) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={action === name}
                  data-testid={`paid-work-action-${name}`}
                  onClick={() => chooseAction(name)}
                  className={cn(
                    "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    action === name
                      ? name === "decline"
                        ? "border-destructive bg-destructive text-white"
                        : "border-primary bg-primary text-primary-foreground"
                      : "border-input bg-card hover:bg-accent",
                  )}
                >
                  {actionLabel(name, status)}
                </button>
              ))}
            </div>

            {action ? (
              <div className="space-y-4 rounded-xl border bg-background-secondary/50 p-4" data-testid="paid-work-form">
                {ACTION_HINTS[action] ? <p className="text-sm text-muted-foreground">{ACTION_HINTS[action]}</p> : null}
                {needsAmount ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="paid-amount">{action === "record_payment" ? "Сумма оплаты, ₽" : "Сумма работ, ₽"}</Label>
                    <Input
                      id="paid-amount"
                      inputMode="decimal"
                      className="h-12 text-base tabular-nums md:text-base"
                      value={amount}
                      aria-invalid={Boolean(errors.amount)}
                      aria-describedby={errors.amount ? "paid-amount-error" : undefined}
                      onChange={(event) => setAmount(event.target.value)}
                      placeholder="48 000,00"
                    />
                    {errors.amount ? <p id="paid-amount-error" className="text-sm text-destructive">{errors.amount}</p> : null}
                  </div>
                ) : null}
                {action === "record_payment" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="paid-at">Дата оплаты</Label>
                    <Input
                      id="paid-at"
                      type="date"
                      max={today}
                      className="h-12 text-base tabular-nums md:text-base"
                      value={paidAt}
                      aria-invalid={Boolean(errors.paidAt)}
                      aria-describedby={errors.paidAt ? "paid-at-error" : undefined}
                      onChange={(event) => setPaidAt(event.target.value)}
                    />
                    {errors.paidAt ? <p id="paid-at-error" className="text-sm text-destructive">{errors.paidAt}</p> : null}
                  </div>
                ) : null}
                {action !== "record_payment" ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="paid-text">{textLabelFor(action, status)}</Label>
                    <Textarea
                      id="paid-text"
                      rows={3}
                      className="min-h-24 text-base md:text-sm"
                      value={text}
                      aria-invalid={Boolean(errors.text)}
                      aria-describedby={errors.text ? "paid-text-error" : undefined}
                      onChange={(event) => setText(event.target.value)}
                    />
                    {errors.text ? <p id="paid-text-error" className="text-sm text-destructive">{errors.text}</p> : null}
                  </div>
                ) : null}
                {errors.form ? (
                  <p role="alert" className="text-sm text-destructive">{errors.form}</p>
                ) : null}
                <Button
                  type="button"
                  size="lg"
                  variant={action === "decline" ? "destructive" : "default"}
                  className="w-full sm:w-auto"
                  data-testid="paid-work-submit"
                  disabled={saving}
                  onClick={() => void submit()}
                >
                  {saving ? "Сохранение…" : errors.form ? (<><RotateCw /> Повторить</>) : actionLabel(action, status)}
                </Button>
              </div>
            ) : null}
          </>
        )}
      </section>

      <section aria-labelledby="pw-docs" className="space-y-3 border-t pt-5">
        <h3 id="pw-docs" className="flex items-center gap-2 text-sm font-semibold">
          <Paperclip className="size-4 text-muted-foreground" aria-hidden="true" />
          КП, договор, счёт
        </h3>
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          Документы и суммы видят только договорной отдел и администратор. Исполнитель и арендатор их не получают.
        </p>
        {work.documents.length === 0 ? (
          <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">Документов пока нет. Приложите КП, договор или счёт в PDF.</p>
        ) : null}
        <ul data-testid="paid-work-documents" className="space-y-2">
          {work.documents.map((document) => {
            const index = previewFiles.findIndex((file) => file.id === document.id)
            return (
              <li key={document.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-3 py-2">
                <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0 flex-1 basis-44">
                  <span className="block truncate text-sm font-medium">{document.fileName}</span>
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {document.kindLabel} · {formatFileSize(document.size)} · {formatDate(document.createdAt)}
                    {document.uploadedBy ? <span className="font-sans"> · {document.uploadedBy.name}</span> : null}
                  </span>
                </span>
                <span className="flex gap-2">
                  {index >= 0 ? (
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => setPreviewIndex(index)}>
                      <Eye /> Просмотр
                    </Button>
                  ) : null}
                  <Button asChild variant="outline" className="min-h-11">
                    <a href={document.url} download={document.fileName}>
                      <Download /> Скачать
                    </a>
                  </Button>
                </span>
              </li>
            )
          })}
        </ul>

        <div className="space-y-3 rounded-xl border border-dashed bg-card/60 p-4">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Вид документа">
            {PAID_WORK_DOCUMENT_KINDS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={kind === value}
                data-testid={`paid-work-document-kind-${value}`}
                disabled={item?.status === "uploading"}
                onClick={() => {
                  setKind(value)
                  setItem(null)
                  setDocumentError("")
                }}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:opacity-50",
                  kind === value ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-accent",
                )}
              >
                {KIND_SHORT[value]}
              </button>
            ))}
          </div>
          <input
            ref={fileInput}
            type="file"
            className="sr-only"
            tabIndex={-1}
            aria-label="Файл документа"
            data-testid="paid-work-document-file"
            accept={PDF_ONLY.includes(kind) ? "application/pdf,.pdf" : "application/pdf,.pdf,image/jpeg,image/png,image/webp"}
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.target.value = ""
              void pickDocument(file)
            }}
          />
          <Button type="button" variant="outline" size="lg" className="w-full sm:w-auto" onClick={() => fileInput.current?.click()} disabled={item?.status === "uploading"}>
            <Paperclip /> {PDF_ONLY.includes(kind) ? "Выбрать PDF" : "Выбрать PDF или фото"}
          </Button>
          <p className="text-xs text-muted-foreground">
            {PDF_ONLY.includes(kind)
              ? "КП, договор и счёт принимаются только в PDF, до 30 МБ."
              : "PDF или фото JPG, PNG, WebP, до 30 МБ."}
          </p>
          {documentError ? <p role="alert" className="text-sm text-destructive">{documentError}</p> : null}
          {item ? (
            <>
              <UploadList
                items={[item]}
                busy={item.status === "uploading"}
                onRetry={() => void sendDocument()}
                onRemove={() => setItem(null)}
              />
              {item.status === "ready" || item.status === "failed" ? (
                <Button type="button" size="lg" className="w-full sm:w-auto" data-testid="paid-work-document-upload" onClick={() => void sendDocument()}>
                  <Upload /> Загрузить документ
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      </section>

      <section aria-labelledby="pw-history" className="space-y-3 border-t pt-5">
        <h3 id="pw-history" className="flex items-center gap-2 text-sm font-semibold">
          <History className="size-4 text-muted-foreground" aria-hidden="true" />
          История решений
        </h3>
        {work.events.length === 0 ? <p className="text-sm text-muted-foreground">Событий нет.</p> : null}
        <ol className="flex flex-col" data-testid="paid-work-history">
          {work.events.map((event, index) => {
            const last = index === work.events.length - 1
            return (
              <li key={event.id} aria-current={last ? "step" : undefined} className="relative min-w-0 pb-4 pl-8 last:pb-0">
                {!last ? <span aria-hidden="true" className="absolute -bottom-1 left-[7.5px] top-6 w-px bg-border" /> : null}
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute left-0 top-1 size-4 rounded-full border-2",
                    last ? "border-primary bg-primary ring-4 ring-primary/15" : "border-primary/60 bg-card",
                  )}
                />
                <p className={cn("break-words text-sm", last ? "font-semibold" : "font-medium")}>
                  {EVENT_LABELS[event.type] ?? event.type}
                  {event.from && event.to ? <span className="font-normal text-muted-foreground">: {event.from} → {event.to}</span> : null}
                </p>
                {event.comment ? <p className="mt-0.5 whitespace-pre-wrap break-words text-sm">{event.comment}</p> : null}
                <p className="mt-0.5 text-xs text-muted-foreground">
                  <time dateTime={event.createdAt} className="tabular-nums">{formatDateTime(event.createdAt)}</time>
                  {event.actor ? ` · ${event.actor.name}` : ""}
                </p>
              </li>
            )
          })}
        </ol>
      </section>

      <FilePreviewDialog files={previewFiles} index={previewIndex} onIndexChange={setPreviewIndex} />
    </div>
  )
}
