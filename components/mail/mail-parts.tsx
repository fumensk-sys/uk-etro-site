import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Bell, Building2, CircleQuestionMark, FileText, Inbox, Mail, User, Wrench } from "lucide-react"
import { StatusBadge } from "@/components/ui/status-badge"
import { cn } from "@/lib/utils"
import {
  DEFAULT_MAILBOX_TAGS,
  DIRECTION_LABELS,
  resolveMailboxBadge,
  resolveTriageBadge,
  type MailboxTagConfig,
  type MailboxTagIcon,
  type MailDirection,
  type MailLinkView,
  type MailRecipientPreview,
  type MailServiceMailboxPreview,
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

export function mailboxIconComponent(icon: MailboxTagIcon | undefined, kind: "service" | "staff" = "service") {
  if (kind === "staff") return User
  if (icon === "building") return Building2
  if (icon === "wrench") return Wrench
  if (icon === "bell") return Bell
  if (icon === "inbox") return Inbox
  if (icon === "file") return FileText
  return Mail
}

/** Компактный бейдж ящика назначения (или ящика отправки для OUTBOUND) в карточке списка писем. */
export function MailboxBadge({
  direction,
  serviceMailbox,
  recipientPreview,
  mailboxTags = DEFAULT_MAILBOX_TAGS,
  className,
}: {
  direction: MailDirection
  serviceMailbox?: MailServiceMailboxPreview | null
  recipientPreview?: MailRecipientPreview | null
  mailboxTags?: readonly MailboxTagConfig[]
  className?: string
}) {
  const badge = resolveMailboxBadge({ direction, serviceMailbox, recipientPreview }, mailboxTags)
  if (!badge) return null
  const Icon = mailboxIconComponent(badge.icon, badge.kind)

  return (
    <StatusBadge
      tone={badge.tone}
      variant={badge.variant}
      icon={Icon}
      title={badge.title}
      data-testid="mail-mailbox-badge"
      data-mailbox-address={badge.address}
      className={cn(
        "min-w-0 max-w-full",
        badge.kind === "staff" && "max-w-[14rem] sm:max-w-[16rem]",
        className,
      )}
    >
      <span className="truncate">
        {badge.prefix}: {badge.label}
      </span>
      {badge.extraCount > 0 ? (
        <span className="shrink-0 tabular-nums" aria-label={`и ещё ${badge.extraCount}`}>
          {" "}+{badge.extraCount}
        </span>
      ) : null}
    </StatusBadge>
  )
}
