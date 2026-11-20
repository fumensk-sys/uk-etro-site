import { cn } from "@/lib/utils"
import type { PaidWorkStatusValue } from "@/lib/paid-works/status"
import type { PaidWorkActionName } from "@/lib/paid-works/workflow"

// Платные работы для договорного отдела (экран 3, ТЗ 3.4): общие типы ответа /api/paid-works, подписи и пилюля статуса.
// Суммы и документы приходят только ADMIN и CONTRACT_OFFICER; мастеру и арендатору эти данные API не отдаёт.
export type PaidWork = {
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
  /** Описание заявки арендатора. */
  requestDescription?: string
  /** Описание дополнительных работ от мастера при передаче на согласование. */
  submission?: { comment: string; at: string; actor: { name: string } | null } | null
  basis: string
  conditions: string
  amount: string | null
  paidAmount: string | null
  paidAt: string | null
  permitReason: string | null
  declineReason: string | null
  decidedAt: string | null
  requiredBy?: { name: string } | null
  decidedBy?: { name: string } | null
  documents: PaidWorkDocument[]
  events: PaidWorkEvent[]
}

export type PaidWorkDocument = {
  id: string
  kind?: string
  kindLabel: string
  fileName: string
  mime?: string
  size: number
  url: string
  uploadedBy: { name: string } | null
  createdAt: string
}

export type PaidWorkEvent = {
  id: string
  type: string
  actor: { name: string } | null
  from: string | null
  to: string | null
  comment: string | null
  createdAt: string
}

export const ACTION_LABELS: Record<PaidWorkActionName, string> = {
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
export function actionLabel(name: PaidWorkActionName, status: PaidWorkStatusValue): string {
  if (name === "include" && (status === "APPROVED_PAID" || status === "APPROVED_BEFORE_PAYMENT")) {
    return "Вернуть исполнителю"
  }
  return ACTION_LABELS[name]
}

export const EVENT_LABELS: Record<string, string> = {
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

export const money = (value: string | null) =>
  value ? `${Number(value).toLocaleString("ru-RU", { minimumFractionDigits: 2 })} ₽` : "—"

export const formatDateTime = (value: string) =>
  new Date(value).toLocaleString("ru-RU", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" })

export const formatDate = (value: string) => new Date(value).toLocaleDateString("ru-RU")

// Цвета из таблицы DESIGN.md п. 1 (без жёлтого): ожидание — терракот, оплата — синий, готово — зелёный.
const PILL: Record<PaidWorkStatusValue, string> = {
  NOT_REQUIRED: "bg-muted text-muted-foreground",
  PENDING: "bg-[#f6e6dc] text-[#9a431c]",
  AWAITING_PAYMENT: "bg-[#e6eef3] text-[#2f5a75]",
  APPROVED_PAID: "bg-[#e0ede3] text-[#2a6439]",
  APPROVED_BEFORE_PAYMENT: "bg-[#e1e9dd] text-[#2c4a33]",
  DECLINED: "bg-[#f8e3e0] text-[#a8231b]",
}

/** Полоса слева на карточках списка. */
export const STATUS_STRIPE: Record<PaidWorkStatusValue, string> = {
  NOT_REQUIRED: "border-l-muted-foreground/50",
  PENDING: "border-l-warning",
  AWAITING_PAYMENT: "border-l-info",
  APPROVED_PAID: "border-l-success",
  APPROVED_BEFORE_PAYMENT: "border-l-primary",
  DECLINED: "border-l-destructive",
}

export function PaidWorkStatusPill({
  status,
  label,
  className,
  testId,
}: {
  status: PaidWorkStatusValue
  label: string
  className?: string
  testId?: string
}) {
  return (
    <span
      data-testid={testId}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold before:h-1.5 before:w-1.5 before:rounded-full before:bg-current",
        PILL[status],
        className,
      )}
    >
      {label}
    </span>
  )
}
