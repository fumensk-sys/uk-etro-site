import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CircleQuestionMark } from "lucide-react"
import { cn } from "@/lib/utils"
import { DIRECTION_LABELS, TRIAGE_LABELS, TRIAGE_PILL, type MailDirection, type MailTriage } from "./mail-shared"

const DIRECTION_ICONS = {
  INBOUND: ArrowDownLeft,
  OUTBOUND: ArrowUpRight,
  INTERNAL: ArrowLeftRight,
  UNKNOWN: CircleQuestionMark,
} as const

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
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold before:h-1.5 before:w-1.5 before:rounded-full before:bg-current",
        TRIAGE_PILL[status],
        className,
      )}
    >
      {TRIAGE_LABELS[status]}
    </span>
  )
}
