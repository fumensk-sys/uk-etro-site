import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, CircleQuestionMark } from "lucide-react"
import { StatusBadge } from "@/components/ui/status-badge"
import { cn } from "@/lib/utils"
import {
  DIRECTION_LABELS,
  resolveTriageBadge,
  type MailDirection,
  type MailLinkView,
  type MailTriage,
} from "./mail-shared"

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

export function TriagePill({
  status,
  links,
  className,
}: {
  status: MailTriage
  links?: readonly MailLinkView[]
  className?: string
}) {
  const resolved = resolveTriageBadge(status, links)
  return (
    <StatusBadge status={resolved.statusKey} className={className}>
      {resolved.label}
    </StatusBadge>
  )
}
