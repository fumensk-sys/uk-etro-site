import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CircleQuestionMark } from "lucide-react"
import { StatusBadge, type StatusKey } from "@/components/ui/status-badge"
import { cn } from "@/lib/utils"
import { DIRECTION_LABELS, TRIAGE_LABELS, type MailDirection, type MailTriage } from "./mail-shared"

const DIRECTION_ICONS = {
  INBOUND: ArrowDownLeft,
  OUTBOUND: ArrowUpRight,
  INTERNAL: ArrowLeftRight,
  UNKNOWN: CircleQuestionMark,
} as const

const TRIAGE_STATUS_MAP: Record<MailTriage, StatusKey> = {
  PENDING: "mail_unsorted",
  MATCHED: "mail_linked",
  AMBIGUOUS: "mail_ambiguous",
  UNMATCHED: "mail_internal",
  DISMISSED: "cancelled",
}

/** Значок направления письма: иконка и подпись (для чтения с экрана — всегда текст). */
export function DirectionBadge({ direction, showLabel = false, className }: { direction: MailDirection; showLabel?: boolean; className?: string }) {
  const Icon = DIRECTION_ICONS[direction]
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-xs text-muted-foreground", className)} title={DIRECTION_LABELS[direction]}>
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
        <Icon className="size-3.5" aria-hidden="true" />
      </span>
      <span className={showLabel ? undefined : "sr-only"}>{DIRECTION_LABELS[direction]}</span>
    </span>
  )
}

export function TriagePill({ status, className }: { status: MailTriage; className?: string }) {
  return (
    <StatusBadge status={TRIAGE_STATUS_MAP[status]} className={className}>
      {TRIAGE_LABELS[status]}
    </StatusBadge>
  )
}
