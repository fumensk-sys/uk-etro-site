import type { ComponentProps, ReactNode } from "react"
import {
  AlarmClock,
  BadgeCheck,
  Ban,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleX,
  Clock,
  Eye,
  EyeOff,
  FileEdit,
  FileText,
  Gauge,
  Globe,
  History,
  Hourglass,
  Inbox,
  Link2,
  Lock,
  Pause,
  Receipt,
  ScanSearch,
  Send,
  ShieldAlert,
  ShieldCheck,
  Split,
  Stamp,
  TriangleAlert,
  UserCheck,
  Wrench,
  type LucideIcon,
} from "lucide-react"
import { cn } from "@/lib/utils"

export type StatusTone =
  | "neutral"
  | "info"
  | "progress"
  | "success"
  | "approval"
  | "payment"
  | "warning"
  | "danger"
  | "quarantine"
  | "external"

export type StatusVariant = "solid" | "outline" | "dashed"

export type StatusDefinition = {
  label: string
  tone: StatusTone
  icon?: LucideIcon
  variant?: StatusVariant
  live?: boolean
}

export const STATUS = {
  // Заявки
  new: { label: "Новая", tone: "info", icon: CircleDot },
  assigned: { label: "Назначена", tone: "info", icon: UserCheck },
  accepted: { label: "Принята", tone: "progress", icon: UserCheck },
  in_progress: { label: "В работе", tone: "progress", icon: Wrench, live: true },
  clarification: { label: "Уточнение", tone: "warning", icon: Clock },
  paused: { label: "Пауза", tone: "neutral", icon: Pause },
  approval: { label: "На согласовании", tone: "approval", icon: Stamp },
  returned: { label: "Возвращена на доработку", tone: "danger", icon: TriangleAlert },
  done: { label: "Выполнена", tone: "success", icon: CircleCheck },
  rejected: { label: "Отклонена", tone: "danger", icon: CircleX },
  cancelled: { label: "Отменена", tone: "neutral", icon: Ban },
  overdue: { label: "Просрочена", tone: "warning", icon: AlarmClock },

  // Платные работы
  not_required: { label: "По договору", tone: "neutral", icon: FileText },
  pending: { label: "Требует согласования", tone: "warning", icon: Clock },
  awaiting_pay: { label: "Ожидает оплаты", tone: "payment", icon: Receipt },
  paid: { label: "Оплачено", tone: "success", icon: BadgeCheck },
  allowed_unpaid: { label: "Разрешено до оплаты", tone: "progress", icon: ShieldCheck, variant: "outline" },

  // Приборы учёта и начисления
  reading_submitted: { label: "На проверке", tone: "info", icon: Clock },
  reading_ok: { label: "Показание принято", tone: "success", icon: Gauge },
  reading_returned: { label: "Возвращено", tone: "danger", icon: CircleX },
  reading_missing: { label: "Нет показания — не рассчитано", tone: "warning", icon: CircleDashed, variant: "dashed" },
  charge_draft: { label: "Черновик", tone: "info", icon: FileEdit },
  charge_superseded: { label: "Заменён", tone: "neutral", icon: History },
  tariff_split: { label: "Смена тарифа", tone: "info", icon: Split, variant: "outline" },

  // Переписка и карантин
  mail_unsorted: { label: "Не разобрано", tone: "info", icon: Inbox },
  mail_linked: { label: "Привязано", tone: "success", icon: Link2 },
  mail_staff_linked: { label: "Привязано в УК", tone: "success", icon: UserCheck },
  mail_ambiguous: { label: "Неоднозначное совпадение", tone: "warning", icon: TriangleAlert },
  mail_unmatched: { label: "Без привязки", tone: "neutral", icon: CircleDashed },
  mail_internal: { label: "Скрыто от арендатора", tone: "neutral", icon: Lock },
  mail_published: { label: "Опубликовано арендатору", tone: "external", icon: Send },
  av_scanning: { label: "На проверке", tone: "quarantine", icon: ScanSearch },
  av_blocked: { label: "Заблокировано", tone: "danger", icon: ShieldAlert },
  av_clean: { label: "Чисто", tone: "success", icon: ShieldCheck },

  // Договоры и помещения
  contract_active: { label: "Действует", tone: "success", icon: BadgeCheck },
  contract_expired: { label: "Срок истёк", tone: "warning", icon: Clock },
  contract_terminated: { label: "Расторгнут", tone: "danger", icon: CircleX },
  contract_archived: { label: "В архиве", tone: "neutral", icon: Ban },
  premise_free: { label: "Свободно", tone: "success", icon: CircleCheck },
  premise_soon: { label: "Скоро освободится", tone: "payment", icon: Hourglass },
  premise_occupied: { label: "Занято", tone: "neutral", icon: Lock },
  premise_maintenance: { label: "На ремонте", tone: "warning", icon: Wrench },
  visibility_public: { label: "Видно на сайте", tone: "external", icon: Globe },
  visibility_hidden: { label: "Скрыто", tone: "danger", icon: EyeOff },
  visibility_auto: { label: "По занятости", tone: "neutral", icon: Eye },

  // Почтовая очередь EmailOutbox
  email_failed: { label: "Ошибка отправки", tone: "danger", icon: ShieldAlert },
  email_pending: { label: "В очереди", tone: "info", icon: Clock },
  email_sending: { label: "Отправляется", tone: "progress", icon: Send, live: true },
  email_sent: { label: "Отправлено", tone: "success", icon: CircleCheck },
  email_skipped: { label: "Пропущено", tone: "neutral", icon: Ban },
  email_expired: { label: "Просрочено", tone: "warning", icon: AlarmClock },

  // ЭДО СБИС (Saby API)
  edo_draft: { label: "Черновик", tone: "neutral", icon: FileEdit },
  edo_sent: { label: "Отправлен", tone: "info", icon: Send },
  edo_delivered: { label: "Доставлен", tone: "progress", icon: Inbox },
  edo_signed: { label: "Подписан", tone: "success", icon: BadgeCheck },
  edo_rejected: { label: "Отклонён", tone: "danger", icon: CircleX },
  edo_clarification: { label: "Уточнение", tone: "warning", icon: Clock },
  edo_cancelled: { label: "Аннулирован", tone: "neutral", icon: Ban },
  edo_error: { label: "Ошибка", tone: "danger", icon: ShieldAlert },
} as const satisfies Record<string, StatusDefinition>

export type StatusKey = keyof typeof STATUS

type StatusBadgeProps = Omit<ComponentProps<"span">, "children"> & {
  status?: StatusKey
  tone?: StatusTone
  icon?: LucideIcon | null
  variant?: StatusVariant
  live?: boolean
  label?: ReactNode
  children?: ReactNode
}

/**
 * Единый статусный бейдж УК «ЭТРО» (10 тонов без жёлтого, WCAG AA ≥ 5.11:1).
 * Смысл всегда дублируется иконкой Lucide и русской подписью.
 */
export function StatusBadge({
  status,
  tone,
  icon,
  variant,
  live,
  label,
  children,
  className,
  ...props
}: StatusBadgeProps) {
  const def: StatusDefinition | undefined = status ? STATUS[status] : undefined
  const resolvedTone = tone ?? def?.tone ?? "neutral"
  const resolvedVariant = variant ?? def?.variant
  const resolvedLive = live ?? def?.live ?? false
  const Icon = icon === undefined ? def?.icon : icon
  const content = children ?? label ?? def?.label

  return (
    <span
      {...props}
      className={cn("status-badge", className)}
      data-tone={resolvedTone}
      data-variant={resolvedVariant && resolvedVariant !== "solid" ? resolvedVariant : undefined}
      data-live={resolvedLive ? "" : undefined}
    >
      {Icon ? <Icon aria-hidden="true" /> : null}
      {content}
    </span>
  )
}

const REQUEST_STATUS_MAP: Record<string, StatusKey> = {
  NEW: "new",
  ASSIGNED: "assigned",
  ACCEPTED: "accepted",
  IN_PROGRESS: "in_progress",
  CLARIFICATION: "clarification",
  PAUSED: "paused",
  ON_APPROVAL: "approval",
  RETURNED: "returned",
  DONE: "done",
  REJECTED: "rejected",
  CANCELLED: "cancelled",
}

export function requestStatusKey(status: string | null | undefined): StatusKey {
  const key = (status ?? "").trim().toUpperCase()
  return REQUEST_STATUS_MAP[key] ?? "new"
}

export function priorityTone(priority: string | null | undefined): StatusTone {
  const key = (priority ?? "").trim().toUpperCase()
  if (key === "HIGH") return "danger"
  if (key === "MEDIUM") return "info"
  return "neutral"
}
