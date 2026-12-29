"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  ArrowLeft,
  Ban,
  ChevronDown,
  Copy,
  Download,
  Eye,
  ImageOff,
  Link2,
  Lock,
  MessageSquarePlus,
  MoreHorizontal,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
  Unlink,
  Wrench,
} from "lucide-react"
import { InlineDocumentViewerDialog, type InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import { StatusPill } from "@/components/employee/status-pill"
import { requestJson } from "@/components/meters/http"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SlidingTabs } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge } from "@/components/ui/status-badge"
import { Textarea } from "@/components/ui/textarea"
import { formatAttachmentTypeLabel } from "@/lib/mail/attachment-mime"
import { buildMailIframeSrcDoc, estimateMailFrameHeight } from "@/lib/mail/html-preview"
import { formatRequestNumber } from "@/lib/requests/number"
import { ROLE_LABELS, type ProductionRole } from "@/lib/role-policy"
import { cn } from "@/lib/utils"
import { CreateRequestDialog } from "./create-request-dialog"
import { LinkDialog, PublishDialog, ReasonDialog } from "./mail-dialogs"
import { DirectionBadge, TriagePill } from "./mail-parts"
import {
  DEPARTMENT_KIND_LABELS,
  PARTICIPANT_LABELS,
  attachmentUnavailable,
  formatBreakableText,
  formatDateTime,
  formatFileSize,
  formatParticipantLabel,
  senderName,
  staffFullName,
  type MailAttachment,
  type MailDepartmentLink,
  type MailDetail,
  type MailLinkView,
  type MailPublicationView,
  type MailStaffLink,
} from "./mail-shared"

export type MailHotkeyCommand =
  | { kind: "link-candidate"; candidateIndex: number; seq: number }
  | { kind: "dismiss"; seq: number }
  | { kind: "duplicate"; seq: number }
  | { kind: "publish"; seq: number }

type CardState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; message: MailDetail }

type LocalPersonalNote = { id: string; text: string; createdAt: string }

export function notesStorageKey(messageId: string) {
  return `uketro:mail:internal-notes:${messageId}`
}

function readLocalNotes(messageId: string): LocalPersonalNote[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(notesStorageKey(messageId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is LocalPersonalNote =>
            Boolean(item) && typeof item.id === "string" && typeof item.text === "string" && typeof item.createdAt === "string",
        )
      : []
  } catch {
    return []
  }
}

function writeLocalNotes(messageId: string, notes: LocalPersonalNote[]) {
  if (typeof window === "undefined") return
  try {
    if (notes.length === 0) window.localStorage.removeItem(notesStorageKey(messageId))
    else window.localStorage.setItem(notesStorageKey(messageId), JSON.stringify(notes))
  } catch {
    // Квота или приватный режим — пометка остаётся в памяти текущей вкладки.
  }
}

const ACTION_BTN_CLASS = "min-h-11 gap-1.5 px-3.5 [@media(hover:hover)_and_(pointer:fine)]:min-h-10"

export function MessageCard({
  messageId,
  onBack,
  onOpenMessage,
  onChanged,
  onDeleted,
  canDelete = false,
  canCreateTenantAccount = false,
  hotkeyCommand = null,
}: {
  messageId: string
  onBack?: () => void
  onOpenMessage: (id: string) => void
  /** Письмо изменилось (связь, отбор): список и значок в меню обновляются. */
  onChanged: () => void
  /** Письмо удалено: выбор сбрасывается, список перечитывается. */
  onDeleted?: () => void
  /** Кнопка полного удаления: только ADMIN. */
  canDelete?: boolean
  /** Создание учётной записи арендатора из диалога публикации: только ADMIN. */
  canCreateTenantAccount?: boolean
  /** Команда с клавиатуры от MailWorkspace (1/2/3, D, M, P). */
  hotkeyCommand?: MailHotkeyCommand | null
}) {
  const [state, setState] = useState<CardState>({ status: "loading" })
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await requestJson<{ message: MailDetail }>(`/api/mail/messages/${encodeURIComponent(messageId)}`)
      if (cancelled) return
      setState(result.ok ? { status: "ready", message: result.data.message } : { status: "error", message: result.error })
    })()
    return () => {
      cancelled = true
    }
  }, [messageId, nonce])

  const reload = () => setNonce((value) => value + 1)

  return (
    <article className="min-w-0 space-y-4" aria-label="Карточка письма" aria-busy={state.status === "loading"}>
      {onBack ? (
        <Button type="button" variant="outline" className="min-h-11 lg:hidden" onClick={onBack}>
          <ArrowLeft aria-hidden="true" />К списку писем
        </Button>
      ) : null}
      {state.status === "loading" ? <CardSkeleton /> : null}
      {state.status === "error" ? (
        <div className="space-y-3 rounded-xl border border-destructive/30 bg-card p-4" role="alert">
          <p className="text-sm text-destructive">{state.message}</p>
          <Button type="button" variant="outline" className="min-h-11" onClick={reload}>
            <RefreshCw aria-hidden="true" />
            Повторить
          </Button>
        </div>
      ) : null}
      {state.status === "ready" ? (
        <CardBody
          key={state.message.id}
          message={state.message}
          canDelete={canDelete}
          canCreateTenantAccount={canCreateTenantAccount || Boolean(state.message.canManageTenantAccounts)}
          hotkeyCommand={hotkeyCommand}
          onDeleted={onDeleted}
          onOpenMessage={onOpenMessage}
          onReloadOnly={reload}
          onChanged={() => {
            reload()
            onChanged()
          }}
        />
      ) : null}
    </article>
  )
}

function CardSkeleton() {
  return (
    <div className="space-y-3" aria-hidden="true">
      <Skeleton variant="shimmer" className="h-6 w-3/4" />
      <Skeleton variant="shimmer" className="h-4 w-1/2" />
      <Skeleton variant="shimmer" className="h-11 w-full" />
      <Skeleton variant="shimmer" className="h-48 w-full" />
    </div>
  )
}

type Action =
  | { kind: "unlink"; link: MailLinkView }
  | { kind: "triage"; status: "DISMISSED" | "UNMATCHED"; presetReason?: string; presetTitle?: string }
  | null

function CardBody({
  message,
  onOpenMessage,
  onReloadOnly,
  onChanged,
  onDeleted,
  canDelete,
  canCreateTenantAccount,
  hotkeyCommand,
}: {
  message: MailDetail
  onOpenMessage: (id: string) => void
  onReloadOnly: () => void
  onChanged: () => void
  onDeleted?: () => void
  canDelete?: boolean
  canCreateTenantAccount: boolean
  hotkeyCommand: MailHotkeyCommand | null
}) {
  const router = useRouter()
  const [view, setView] = useState<"text" | "html">(message.html ? "html" : "text")
  const [subjectExpanded, setSubjectExpanded] = useState(false)
  const [action, setAction] = useState<Action>(null)
  const [linking, setLinking] = useState(false)
  const [quickLinkBusy, setQuickLinkBusy] = useState<string | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [creatingRequest, setCreatingRequest] = useState(false)
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)
  const [notice, setNotice] = useState("")
  const [createdRequestLink, setCreatedRequestLink] = useState<{ id: string; formattedNumber: string } | null>(null)
  const [publications, setPublications] = useState<MailPublicationView[]>([])
  const [pubNonce, setPubNonce] = useState(0)
  const [noteOpen, setNoteOpen] = useState(false)
  const [noteDraft, setNoteDraft] = useState("")
  const [localNotes, setLocalNotes] = useState<LocalPersonalNote[]>(() => readLocalNotes(message.id))
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState("")
  const noteInputRef = useRef<HTMLTextAreaElement>(null)
  const lastSeqRef = useRef<number>(hotkeyCommand?.seq ?? 0)

  const srcDoc = useMemo(() => (message.html ? buildMailIframeSrcDoc(message.html) : null), [message.html])
  const frameHeight = useMemo(
    () => (message.html ? estimateMailFrameHeight(message.html, message.text) : 240),
    [message.html, message.text],
  )
  const inQueue = message.triageStatus === "AMBIGUOUS" || message.triageStatus === "UNMATCHED" || message.triageStatus === "PENDING"
  const hasLinks = message.links.length > 0
  const candidates = useMemo(() => message.suggestedCounterparties ?? [], [message.suggestedCounterparties])
  const staffCandidates = useMemo(() => message.suggestedStaff ?? [], [message.suggestedStaff])
  const departmentCandidates = useMemo(() => message.suggestedDepartments ?? [], [message.suggestedDepartments])
  const hasQuickCandidates =
    inQueue &&
    (staffCandidates.length > 0 ||
      departmentCandidates.length > 0 ||
      (candidates.length > 0 && message.direction !== "INTERNAL"))

  const linkedRequests = useMemo(
    () =>
      message.links
        .map((link) => link.request)
        .filter((req): req is NonNullable<MailLinkView["request"]> => Boolean(req)),
    [message.links],
  )

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await requestJson<{ items?: MailPublicationView[] }>(
        `/api/mail/messages/${encodeURIComponent(message.id)}/publish`,
      )
      if (cancelled || !result.ok) return
      setPublications((result.data.items ?? []).filter((item) => !item.revokedAt))
    })()
    return () => {
      cancelled = true
    }
  }, [message.id, pubNonce])

  const openNoteForm = useCallback(() => {
    setNoteOpen(true)
    window.setTimeout(() => {
      noteInputRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" })
      noteInputRef.current?.focus()
    }, 20)
  }, [])

  const quickLinkCounterparty = useCallback(
    async (candidate: { id: string; name: string }) => {
      if (quickLinkBusy) return
      setQuickLinkBusy(candidate.id)
      const result = await requestJson(`/api/mail/messages/${encodeURIComponent(message.id)}/links`, {
        method: "POST",
        body: { counterpartyId: candidate.id },
      })
      setQuickLinkBusy(null)
      if (!result.ok) {
        setNotice(result.error)
        return
      }
      setNotice(`Письмо связано с «${candidate.name}».`)
      onChanged()
    },
    [message.id, onChanged, quickLinkBusy],
  )

  const quickLinkStaff = useCallback(
    async (staff: MailStaffLink) => {
      if (quickLinkBusy) return
      setQuickLinkBusy(`staff:${staff.id}`)
      const result = await requestJson(`/api/mail/messages/${encodeURIComponent(message.id)}/links`, {
        method: "POST",
        body: { staffUserId: staff.id },
      })
      setQuickLinkBusy(null)
      if (!result.ok) {
        setNotice(result.error)
        return
      }
      setNotice(`Письмо привязано к сотруднику УК «${staffFullName(staff)}».`)
      onChanged()
    },
    [message.id, onChanged, quickLinkBusy],
  )

  const quickLinkDepartment = useCallback(
    async (department: MailDepartmentLink) => {
      if (quickLinkBusy) return
      setQuickLinkBusy(`dept:${department.id}`)
      const result = await requestJson(`/api/mail/messages/${encodeURIComponent(message.id)}/links`, {
        method: "POST",
        body: { departmentId: department.id },
      })
      setQuickLinkBusy(null)
      if (!result.ok) {
        setNotice(result.error)
        return
      }
      setNotice(`Письмо привязано к подразделению «${department.name}».`)
      onChanged()
    },
    [message.id, onChanged, quickLinkBusy],
  )

  // Реакция на горячие клавиши очереди (1/2/3, D, M, P).
  useEffect(() => {
    if (!hotkeyCommand || hotkeyCommand.seq === lastSeqRef.current) return
    lastSeqRef.current = hotkeyCommand.seq
    const timer = window.setTimeout(() => {
      switch (hotkeyCommand.kind) {
        case "link-candidate": {
          const target = candidates[hotkeyCommand.candidateIndex]
          if (target) void quickLinkCounterparty(target)
          else setLinking(true)
          break
        }
        case "dismiss":
          setAction({ kind: "triage", status: "DISMISSED" })
          break
        case "duplicate":
          setAction({
            kind: "triage",
            status: "DISMISSED",
            presetTitle: "Отметить как дубль письма",
            presetReason: "Дубль письма",
          })
          break
        case "publish":
          setPublishing(true)
          break
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [hotkeyCommand, candidates, quickLinkCounterparty])

  const grouped = useMemo(
    () =>
      (["FROM", "REPLY_TO", "TO", "CC"] as const)
        .map((role) => ({ role, people: message.participants.filter((item) => item.role === role) }))
        .filter((group) => group.people.length > 0),
    [message.participants],
  )

  const recipientSummary = useMemo(() => {
    const recipients = message.participants.filter((item) => item.role === "TO")
    if (recipients.length === 0) return ""
    const first = recipients[0]!
    const firstLabel = first.name?.trim() || first.address
    return recipients.length > 1 ? `${firstLabel} +${recipients.length - 1}` : firstLabel
  }, [message.participants])

  const previewFiles = useMemo<InlineDocumentFile[]>(
    () =>
      message.attachments
        .filter((attachment) => !attachmentUnavailable(attachment) && Boolean(attachment.downloadUrl))
        .map((attachment) => ({
          id: attachment.id,
          url: attachment.downloadUrl as string,
          name: attachment.fileName,
          mimeType: attachment.mimeType,
          detectedType: attachment.detectedType,
          declaredType: attachment.declaredType,
          size: attachment.size,
        })),
    [message.attachments],
  )

  const openAttachmentPreview = useCallback(
    (attachmentId: string) => {
      const idx = previewFiles.findIndex((item) => item.id === attachmentId)
      if (idx >= 0) setPreviewIndex(idx)
    },
    [previewFiles],
  )

  const internalPublicationComments = publications.filter((item) => item.comment?.trim())
  const hasVisibilityOrNotes =
    publications.length > 0 || localNotes.length > 0 || internalPublicationComments.length > 0 || noteOpen

  function saveLocalNote(event: React.FormEvent) {
    event.preventDefault()
    const clean = noteDraft.trim()
    if (!clean) return
    const next: LocalPersonalNote[] = [
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text: clean, createdAt: new Date().toISOString() },
      ...localNotes,
    ]
    setLocalNotes(next)
    writeLocalNotes(message.id, next)
    setNoteDraft("")
    setNoteOpen(false)
    setNotice("Личная пометка сохранена в этом браузере (коллеги и арендатор её не увидят).")
  }

  function removeLocalNote(noteId: string) {
    const next = localNotes.filter((item) => item.id !== noteId)
    setLocalNotes(next)
    writeLocalNotes(message.id, next)
  }

  async function revokePublication(publicationId: string) {
    const result = await requestJson(
      `/api/mail/messages/${encodeURIComponent(message.id)}/publish/${encodeURIComponent(publicationId)}`,
      { method: "DELETE" },
    )
    if (!result.ok) {
      setNotice(result.error)
      return
    }
    setNotice("Публикация отозвана: арендатор её больше не видит.")
    setPubNonce((value) => value + 1)
  }

  async function runTriage(status: "DISMISSED" | "UNMATCHED", reason: string) {
    const result = await requestJson(`/api/mail/messages/${encodeURIComponent(message.id)}`, { method: "PATCH", body: { triageStatus: status, reason } })
    if (!result.ok) return result.error
    setAction(null)
    setNotice(status === "DISMISSED" ? "Письмо отклонено и убрано из очереди." : "Письмо отмечено как не относящееся к контрагентам.")
    onChanged()
    return null
  }

  async function runUnlink(link: MailLinkView, reason: string) {
    const result = await requestJson(`/api/mail/messages/${encodeURIComponent(message.id)}/links/${encodeURIComponent(link.id)}`, {
      method: "DELETE",
      body: { reason },
    })
    if (!result.ok) return result.error
    setAction(null)
    setNotice("Связь снята, причина записана в журнал.")
    onChanged()
    return null
  }

  async function runDelete() {
    setDeleteBusy(true)
    setDeleteError("")
    try {
      const response = await fetch(`/api/mail/messages/${encodeURIComponent(message.id)}`, {
        method: "DELETE",
        credentials: "include",
      })
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setDeleteError(data.error || "Не удалось удалить письмо. Попробуйте ещё раз.")
        return
      }
      setDeleteOpen(false)
      router.refresh()
      onDeleted?.()
    } catch {
      setDeleteError("Нет связи с сервером. Повторите попытку.")
    } finally {
      setDeleteBusy(false)
    }
  }

  const subjectText = message.subject || "Без темы"
  const isLongSubject = subjectText.length > 90

  return (
    <>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <TriagePill status={message.triageStatus} links={message.links} />
          <DirectionBadge direction={message.direction} showLabel />
          {publications.length > 0 ? (
            <StatusBadge status="mail_published" label={`Опубликовано арендатору (${publications.length})`} />
          ) : (
            <StatusBadge status="mail_internal" label="Скрыто от арендатора" />
          )}
        </div>

        <div>
          <h2
            title={subjectText}
            className={cn(
              "break-words text-lg font-semibold leading-snug text-foreground",
              !subjectExpanded && "line-clamp-3",
            )}
          >
            {formatBreakableText(subjectText)}
          </h2>
          {isLongSubject ? (
            <button
              type="button"
              onClick={() => setSubjectExpanded((value) => !value)}
              className="mt-0.5 text-xs font-medium text-primary underline-offset-4 hover:underline"
            >
              {subjectExpanded ? "Свернуть тему" : "Показать тему целиком"}
            </button>
          ) : null}
        </div>

        <p className="break-words text-sm text-muted-foreground tabular-nums">
          <span className="font-medium text-foreground">{senderName(message, message.mailboxTags)}</span>
          {recipientSummary ? <span> → {recipientSummary}</span> : null}
          <span> · {formatDateTime(message.sentAt ?? message.receivedAt)}</span>
        </p>

        {grouped.length > 0 ? (
          <details className="group">
            <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 text-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
              <ChevronDown className="size-4 shrink-0 transition-transform group-open:rotate-180" aria-hidden="true" />
              <span>Участники ({message.participants.length})</span>
            </summary>
            <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2.5">
              <dl className="space-y-1.5 text-sm">
                {grouped.map((group) => (
                  <div key={group.role} className="grid gap-x-3 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
                    <dt className="text-muted-foreground">{PARTICIPANT_LABELS[group.role]}</dt>
                    <dd className="min-w-0 break-words">
                      {group.people.map((person) => formatParticipantLabel(person, message.mailboxTags)).join(", ")}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-muted-foreground">Скрытые копии почтовый шлюз не передаёт.</p>
            </div>
          </details>
        ) : null}
      </header>

      {/* Липкая панель действий: главная кнопка — «Связать» (или «Создать заявку», если письмо уже связано),
          «Опубликовать» — контурная, второстепенные действия разбора и удаление — в меню «⋯». */}
      <div className="sticky top-0 z-20 -mx-1 space-y-2 border-y border-border/70 bg-background/95 px-1 py-2.5 backdrop-blur-sm lg:-top-5 lg:-mx-5 lg:bg-card/95 lg:px-5">
        <div className="flex flex-wrap items-center gap-2">
          {!hasLinks ? (
            <>
              <Button
                type="button"
                variant="default"
                className={ACTION_BTN_CLASS}
                data-testid="mail-action-link"
                onClick={() => setLinking(true)}
              >
                <Link2 className="size-4" aria-hidden="true" />
                Связать
              </Button>
              <Button
                type="button"
                variant="outline"
                className={cn(ACTION_BTN_CLASS, "bg-card")}
                data-testid="mail-action-create-request"
                onClick={() => setCreatingRequest(true)}
              >
                <Wrench className="size-4 text-primary" aria-hidden="true" />
                {linkedRequests.length > 0 ? "Ещё заявку" : "Создать заявку"}
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="default"
                className={ACTION_BTN_CLASS}
                data-testid="mail-action-create-request"
                onClick={() => setCreatingRequest(true)}
              >
                <Wrench className="size-4" aria-hidden="true" />
                {linkedRequests.length > 0 ? "Ещё заявку" : "Создать заявку"}
              </Button>
              <Button
                type="button"
                variant="outline"
                className={cn(ACTION_BTN_CLASS, "bg-card")}
                data-testid="mail-action-link"
                onClick={() => setLinking(true)}
              >
                <Link2 className="size-4" aria-hidden="true" />
                Связать
              </Button>
            </>
          )}

          <Button
            type="button"
            variant="outline"
            className={cn(ACTION_BTN_CLASS, "bg-card")}
            data-testid="mail-action-publish"
            title="Опубликовать арендатору (клавиша P)"
            aria-label="Опубликовать арендатору"
            onClick={() => setPublishing(true)}
          >
            <Eye className="size-4 text-brass" aria-hidden="true" />
            Опубликовать
          </Button>

          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="ml-auto min-h-11 min-w-11 shrink-0 bg-card [@media(hover:hover)_and_(pointer:fine)]:min-h-10 [@media(hover:hover)_and_(pointer:fine)]:min-w-10"
                aria-label="Дополнительные действия с письмом"
                data-testid="mail-action-more"
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem className="min-h-11 sm:min-h-9" onSelect={openNoteForm}>
                <Lock aria-hidden="true" />
                <span>Личная пометка</span>
              </DropdownMenuItem>
              {inQueue ? (
                <>
                  <DropdownMenuSeparator />
                  {message.triageStatus !== "UNMATCHED" ? (
                    <DropdownMenuItem
                      className="min-h-11 sm:min-h-9"
                      onSelect={() => setAction({ kind: "triage", status: "UNMATCHED" })}
                    >
                      <Ban aria-hidden="true" />
                      <span>Не относится к контрагентам</span>
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    className="min-h-11 sm:min-h-9"
                    onSelect={() => setAction({ kind: "triage", status: "DISMISSED" })}
                  >
                    <Ban aria-hidden="true" />
                    <span>Отклонить письмо</span>
                    <DropdownMenuShortcut className="kbd-hint">D</DropdownMenuShortcut>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="min-h-11 sm:min-h-9"
                    onSelect={() =>
                      setAction({
                        kind: "triage",
                        status: "DISMISSED",
                        presetTitle: "Отметить как дубль письма",
                        presetReason: "Дубль письма",
                      })
                    }
                  >
                    <Copy aria-hidden="true" />
                    <span>Отметить как дубль</span>
                    <DropdownMenuShortcut className="kbd-hint">M</DropdownMenuShortcut>
                  </DropdownMenuItem>
                </>
              ) : null}
              {message.triageStatus === "DISMISSED" ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="min-h-11 sm:min-h-9"
                    onSelect={() => setAction({ kind: "triage", status: "UNMATCHED" })}
                  >
                    <Undo2 aria-hidden="true" />
                    <span>Вернуть в очередь</span>
                  </DropdownMenuItem>
                </>
              ) : null}
              {canDelete ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    className="min-h-11 sm:min-h-9"
                    data-testid="mail-delete"
                    onSelect={() => setDeleteOpen(true)}
                  >
                    <Trash2 aria-hidden="true" />
                    <span>Удалить письмо</span>
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {linkedRequests.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Связанные заявки:</span>
            {linkedRequests.map((req) => (
              <Link
                key={req.id}
                href={`/admin/requests/${req.id}`}
                data-testid="mail-linked-request-badge"
                className="inline-flex min-h-9 max-w-full min-w-0 items-center gap-2 rounded-full border border-border bg-background px-3 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-accent/50"
              >
                <Wrench className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span className="shrink-0 font-mono tabular-nums">{formatRequestNumber(req.number, req.id)}</span>
                <span className="min-w-0 max-w-[14rem] flex-1 truncate">{req.subject}</span>
                <span className="shrink-0">
                  <StatusPill status={req.status} />
                </span>
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      {notice ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-success" role="status">
          <span>{notice}</span>
          {createdRequestLink ? (
            <Link
              href={`/admin/requests/${createdRequestLink.id}`}
              className="font-semibold underline underline-offset-4 hover:opacity-80"
            >
              Открыть заявку {createdRequestLink.formattedNumber}
            </Link>
          ) : null}
        </div>
      ) : null}

      {/* Быстрые кандидаты для разбора в один клик — плоская полоса без вложенных карточек */}
      {hasQuickCandidates ? (
        <div className="space-y-2 border-b border-border/70 pb-3.5">
          {candidates.length > 0 && message.direction !== "INTERNAL" ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">
                Быстрая привязка к контрагенту
                <span className="kbd-hint ml-1">(клавиши 1, 2, 3)</span>:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {candidates.slice(0, 3).map((candidate, index) => (
                  <Button
                    key={candidate.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 gap-1.5 bg-background [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
                    disabled={quickLinkBusy !== null}
                    onClick={() => void quickLinkCounterparty(candidate)}
                  >
                    <kbd className="kbd-hint items-center justify-center rounded border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-xs font-semibold">
                      {index + 1}
                    </kbd>
                    <span className="max-w-[14rem] truncate">{candidate.name}</span>
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          {staffCandidates.length > 0 || departmentCandidates.length > 0 ? (
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">Быстрая привязка внутри УК:</p>
              <div className="flex flex-wrap gap-1.5">
                {staffCandidates.slice(0, 3).map((staff) => (
                  <Button
                    key={staff.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 gap-1.5 bg-background [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
                    disabled={quickLinkBusy !== null}
                    onClick={() => void quickLinkStaff(staff)}
                  >
                    <span className="max-w-[14rem] truncate">{staffFullName(staff)}</span>
                  </Button>
                ))}
                {departmentCandidates.slice(0, 3).map((dept) => (
                  <Button
                    key={dept.id}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="min-h-11 gap-1.5 bg-background [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
                    disabled={quickLinkBusy !== null}
                    onClick={() => void quickLinkDepartment(dept)}
                  >
                    <span className="max-w-[14rem] truncate">Отдел: {dept.name}</span>
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 1. Содержимое письма — сразу на первом экране */}
      <section aria-labelledby="mail-body" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="mail-body" className="text-sm font-semibold text-foreground">
            Содержимое
          </h3>
          {message.html ? (
            <SlidingTabs
              ariaCurrent="true"
              activeId={view}
              onSelect={(id) => setView(id as "text" | "html")}
              items={[
                { id: "html", label: "Письмо" },
                { id: "text", label: "Текст" },
              ]}
            />
          ) : null}
        </div>
        {view === "html" && srcDoc ? (
          <div className="space-y-2">
            {message.externalImagesBlocked ? (
              <p className="flex items-center gap-2 rounded-lg bg-secondary px-3 py-2 text-sm text-secondary-foreground" role="note">
                <ImageOff className="size-4 shrink-0" aria-hidden="true" />
                Внешние изображения заблокированы
              </p>
            ) : null}
            <iframe
              title={`Письмо: ${subjectText}`}
              sandbox=""
              srcDoc={srcDoc}
              referrerPolicy="no-referrer"
              loading="lazy"
              style={{ height: `${frameHeight}px` }}
              className="w-full rounded-xl border border-border bg-card"
            />
          </div>
        ) : message.text.trim() ? (
          <pre className="max-h-[26rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-background/60 p-4 font-sans text-sm leading-relaxed">
            {message.text}
          </pre>
        ) : (
          <p className="text-sm text-muted-foreground">В письме нет текста.</p>
        )}
      </section>

      {/* 2. Вложения — сразу после содержимого, без левых цветных полос */}
      <section aria-labelledby="mail-attachments" className="space-y-2.5 border-t border-border/70 pt-4">
        <h3 id="mail-attachments" className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Paperclip className="size-4 text-muted-foreground" aria-hidden="true" />
          Вложения <span className="tabular-nums text-muted-foreground">({message.attachments.length})</span>
        </h3>
        {message.attachments.length === 0 ? (
          <p className="text-sm text-muted-foreground">Вложений нет.</p>
        ) : (
          <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-background/50">
            {message.attachments.map((attachment) => (
              <AttachmentRow
                key={attachment.id}
                attachment={attachment}
                onPreview={() => openAttachmentPreview(attachment.id)}
              />
            ))}
          </ul>
        )}
      </section>

      {/* 3. Связи — плоская секция, с сохранением подписи автопривязки по домену (PR #42) */}
      <section aria-labelledby="mail-links" className="space-y-2.5 border-t border-border/70 pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="mail-links" className="text-sm font-semibold text-foreground">
            Связи{message.links.length > 0 ? <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">({message.links.length})</span> : null}
          </h3>
          {message.links.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 gap-1.5 [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
              onClick={() => setLinking(true)}
            >
              <Link2 className="size-4" aria-hidden="true" />
              Добавить связь
            </Button>
          ) : null}
        </div>

        {message.links.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Письмо ни с чем не связано. Связь с контрагентом не публикует письмо арендатору.
          </p>
        ) : (
          <ul className="divide-y divide-border/70">
            {message.links.map((link) => {
              const name =
                link.counterparty?.name ??
                (link.staffUser ? staffFullName(link.staffUser) : null) ??
                link.department?.name ??
                link.request?.subject ??
                "Связь"
              const kindLabel = link.counterparty
                ? "Контрагент"
                : link.staffUser
                  ? "Сотрудник УК"
                  : link.department
                    ? "Подразделение УК"
                    : "Заявка"
              const staffRoleLabel = link.staffUser
                ? ROLE_LABELS[link.staffUser.role as ProductionRole] ?? link.staffUser.role
                : null
              return (
                <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0">
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted-foreground">
                      {kindLabel} ·{" "}
                      {link.method === "AUTO"
                        ? link.autolinkDomain
                          ? `автоматически по домену @${link.autolinkDomain}`
                          : "автоматически по адресу или цепочке"
                        : "вручную"}
                    </span>
                    {link.counterparty ? (
                      <Link href={`/admin/counterparties/${link.counterparty.id}`} className="break-words font-medium underline-offset-4 hover:underline">
                        {name}
                      </Link>
                    ) : link.staffUser ? (
                      <span className="block">
                        <span className="font-medium">{name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {staffRoleLabel}
                          {link.staffUser.department ? ` · ${link.staffUser.department.name}` : ""}
                          {link.staffUser.email ? ` · ${link.staffUser.email}` : ""}
                        </span>
                      </span>
                    ) : link.department ? (
                      <span className="block">
                        <span className="font-medium">{name}</span>
                        <span className="block text-xs text-muted-foreground">
                          {DEPARTMENT_KIND_LABELS[link.department.kind] ?? link.department.kind}
                          {link.department.email ? ` · ${link.department.email}` : ""}
                        </span>
                      </span>
                    ) : link.request ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <Link href={`/admin/requests/${link.request.id}`} className="font-medium underline-offset-4 hover:underline">
                          <span className="mr-1.5 font-mono text-xs tabular-nums text-muted-foreground">
                            {formatRequestNumber(link.request.number, link.request.id)}
                          </span>
                          {name}
                        </Link>
                        <StatusPill status={link.request.status} />
                      </span>
                    ) : (
                      <span className="font-medium">{name}</span>
                    )}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 shrink-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
                    onClick={() => setAction({ kind: "unlink", link })}
                    aria-label={`Отвязать: ${name}`}
                  >
                    <Unlink aria-hidden="true" />
                    Отвязать
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* 4. Видимость для арендатора и личная пометка (схлопнуты в 1 строку, когда пусто) */}
      <section aria-label="Публикация и личные пометки" className="space-y-4 border-t border-border/70 pt-4">
        {!hasVisibilityOrNotes ? (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
            <span>Личных пометок нет · Арендатору не опубликовано</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-11 gap-1.5 [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
              onClick={openNoteForm}
            >
              <MessageSquarePlus className="size-4" aria-hidden="true" />
              Добавить пометку
            </Button>
          </div>
        ) : (
          <>
            {publications.length > 0 ? (
              <div className="space-y-2" data-testid="mail-published-section">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Eye className="size-4 text-brass" aria-hidden="true" />
                  Опубликовано арендатору <span className="font-normal tabular-nums text-muted-foreground">({publications.length})</span>
                </h3>
                <ul className="divide-y divide-border/70">
                  {publications.map((item) => (
                    <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                      <span className="min-w-0 flex-1 break-words">
                        <span className="font-medium text-foreground">{item.counterpartyName}</span>:{" "}
                        {item.hasExcerpt ? "выдержка" : item.includeBody ? "текст письма" : "без текста"}, вложений:{" "}
                        <span className="tabular-nums">{item.attachmentIds.length}</span>
                        <span className="block text-xs text-muted-foreground tabular-nums">{formatDateTime(item.publishedAt)}</span>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="min-h-11 shrink-0 [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
                        onClick={() => void revokePublication(item.id)}
                      >
                        Отозвать
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="space-y-2.5" data-testid="mail-internal-section">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
                  Личная пометка (видна только на этом компьютере)
                </h3>
                {!noteOpen ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="min-h-11 gap-1.5 [@media(hover:hover)_and_(pointer:fine)]:min-h-9"
                    onClick={openNoteForm}
                  >
                    <MessageSquarePlus className="size-4" aria-hidden="true" />
                    Добавить пометку
                  </Button>
                ) : null}
              </div>

              {noteOpen ? (
                <form onSubmit={saveLocalNote} className="space-y-2.5" data-testid="mail-internal-note-form">
                  <Textarea
                    ref={noteInputRef}
                    rows={3}
                    maxLength={1000}
                    className="max-h-40 overflow-y-auto text-base md:text-base"
                    placeholder="Личная пометка для себя — хранится только в этом браузере, коллеги и арендатор её не увидят…"
                    aria-label="Текст личной пометки"
                    value={noteDraft}
                    onChange={(event) => setNoteDraft(event.target.value)}
                  />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Button type="button" variant="outline" className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-10" onClick={() => setNoteOpen(false)}>
                      Отмена
                    </Button>
                    <Button type="submit" className="min-h-11 [@media(hover:hover)_and_(pointer:fine)]:min-h-10" disabled={!noteDraft.trim()}>
                      Сохранить пометку
                    </Button>
                  </div>
                </form>
              ) : null}

              {localNotes.length > 0 ? (
                <ul className="divide-y divide-border/70">
                  {localNotes.map((note) => (
                    <li key={note.id} className="flex items-start justify-between gap-3 py-2 text-sm first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="whitespace-pre-wrap break-words text-foreground">{note.text}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">
                          Только в этом браузере · {formatDateTime(note.createdAt)}
                        </p>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="min-h-11 min-w-11 shrink-0 text-muted-foreground hover:text-destructive [@media(hover:hover)_and_(pointer:fine)]:min-h-9 [@media(hover:hover)_and_(pointer:fine)]:min-w-9"
                        aria-label="Удалить пометку"
                        onClick={() => removeLocalNote(note.id)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : null}

              {internalPublicationComments.length > 0 ? (
                <ul className="divide-y divide-border/70 border-t border-border/60 pt-2">
                  {internalPublicationComments.map((pub) => (
                    <li key={pub.id} className="py-2 text-sm first:pt-0 last:pb-0">
                      <p className="whitespace-pre-wrap break-words text-foreground">{pub.comment}</p>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        Комментарий к публикации ({pub.counterpartyName}) · {formatDateTime(pub.publishedAt)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </>
        )}
      </section>

      {/* 5. Другие письма цепочки */}
      {message.thread.length > 0 ? (
        <section aria-labelledby="mail-thread" className="space-y-2 border-t border-border/70 pt-4">
          <h3 id="mail-thread" className="text-sm font-semibold text-foreground">
            Другие письма цепочки <span className="font-normal tabular-nums text-muted-foreground">({message.thread.length})</span>
          </h3>
          <ul className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-background/50">
            {message.thread.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpenMessage(item.id)}
                  className="flex min-h-11 w-full items-center gap-3 px-3 py-2.5 text-left text-sm outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-inset focus-visible:ring-ring/50"
                >
                  <DirectionBadge direction={item.direction} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{item.subject || "Без темы"}</span>
                    <span className="block truncate text-xs text-muted-foreground">{item.fromAddress}</span>
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{formatDateTime(item.sentAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <LinkDialog
        open={linking}
        onOpenChange={setLinking}
        messageId={message.id}
        direction={message.direction}
        links={message.links}
        suggestion={message.fromName ?? message.fromAddress}
        onLinked={() => {
          setLinking(false)
          setNotice("Письмо связано.")
          onChanged()
        }}
      />
      <ReasonDialog
        open={action?.kind === "unlink"}
        onOpenChange={(open) => !open && setAction(null)}
        title="Отвязать письмо"
        description={
          action?.kind === "unlink"
            ? `Связь с «${
                action.link.counterparty?.name ??
                (action.link.staffUser ? staffFullName(action.link.staffUser) : null) ??
                action.link.department?.name ??
                action.link.request?.subject ??
                "объектом"
              }» будет снята. Если у письма не останется других привязок к контрагенту, сотруднику или подразделению УК, оно вернётся в очередь разбора.`
            : ""
        }
        confirmLabel="Отвязать"
        destructive
        onConfirm={(reason) => (action?.kind === "unlink" ? runUnlink(action.link, reason) : Promise.resolve(null))}
      />
      <ReasonDialog
        open={action?.kind === "triage"}
        onOpenChange={(open) => !open && setAction(null)}
        title={
          action?.kind === "triage" && action.presetTitle
            ? action.presetTitle
            : action?.kind === "triage" && action.status === "DISMISSED"
              ? "Отклонить письмо"
              : action?.kind === "triage" && message.triageStatus === "DISMISSED"
                ? "Вернуть в очередь"
                : "Не относится к контрагентам"
        }
        description={
          action?.kind === "triage" && action.status === "DISMISSED"
            ? "Письмо уйдёт из очереди разбора и останется в архиве переписки."
            : action?.kind === "triage" && message.triageStatus === "DISMISSED"
              ? "Письмо снова появится в очереди ручного разбора."
              : "Ни один из предложенных контрагентов не подходит. Письмо останется в очереди как несопоставленное, пока вы его не свяжете или не отклоните."
        }
        confirmLabel={action?.kind === "triage" && action.status === "DISMISSED" ? "Отклонить" : "Подтвердить"}
        initialReason={action?.kind === "triage" ? action.presetReason : undefined}
        onConfirm={(reason) => (action?.kind === "triage" ? runTriage(action.status, reason) : Promise.resolve(null))}
      />
      <PublishDialog
        open={publishing}
        onOpenChange={setPublishing}
        message={message}
        canCreateTenantAccount={canCreateTenantAccount}
        onTenantAccountCreated={() => onReloadOnly()}
        onPublished={() => setPubNonce((value) => value + 1)}
      />
      <CreateRequestDialog
        open={creatingRequest}
        onOpenChange={setCreatingRequest}
        message={message}
        onCreated={(created) => {
          setCreatingRequest(false)
          setCreatedRequestLink({ id: created.id, formattedNumber: created.formattedNumber })
          setNotice(
            `Заявка ${created.formattedNumber} создана и связана с письмом${created.attachmentsCopied > 0 ? ` (вложений: ${created.attachmentsCopied})` : ""}.`,
          )
          onChanged()
        }}
      />
      <InlineDocumentViewerDialog files={previewFiles} index={previewIndex} onIndexChange={setPreviewIndex} />

      {canDelete ? (
        <AlertDialog
          open={deleteOpen}
          onOpenChange={(next) => {
            if (deleteBusy) return
            setDeleteOpen(next)
            if (!next) setDeleteError("")
          }}
        >
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Удалить без возможности восстановления?</AlertDialogTitle>
              <AlertDialogDescription>
                Письмо «{subjectText}». Все прикреплённые файлы, история и связи будут удалены. Действие записывается в журнал.
              </AlertDialogDescription>
            </AlertDialogHeader>
            {deleteError ? (
              <p className="text-sm text-destructive" role="alert">
                {deleteError}
              </p>
            ) : null}
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11" disabled={deleteBusy}>
                Отмена
              </AlertDialogCancel>
              <AlertDialogAction
                className="min-h-11 bg-destructive text-destructive-foreground hover:bg-destructive/90"
                disabled={deleteBusy}
                onClick={(event) => {
                  event.preventDefault()
                  void runDelete()
                }}
              >
                {deleteBusy ? "Удаление…" : "Удалить"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : null}
    </>
  )
}

function AttachmentRow({ attachment, onPreview }: { attachment: MailAttachment; onPreview: () => void }) {
  const blocked = attachmentUnavailable(attachment)
  const quarantined = attachment.state === "QUARANTINED" || attachment.scanStatus === "INFECTED"
  const canOpen = !blocked && Boolean(attachment.downloadUrl)
  const typeLabel = formatAttachmentTypeLabel({
    mimeType: attachment.mimeType,
    detectedType: attachment.detectedType,
    declaredType: attachment.declaredType,
    fileName: attachment.fileName,
  })
  return (
    <li
      data-testid="mail-attachment-row"
      className="flex flex-col gap-2 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 flex-1 text-sm">
        {canOpen ? (
          <button
            type="button"
            onClick={onPreview}
            title={attachment.fileName}
            className="min-h-8 max-w-full break-words text-left font-medium text-foreground underline-offset-4 outline-none transition-colors hover:text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {formatBreakableText(attachment.fileName)}
          </button>
        ) : (
          <p className="break-words font-medium" title={attachment.fileName}>
            {formatBreakableText(attachment.fileName)}
          </p>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatFileSize(attachment.size)} · {typeLabel}
        </p>
        <p className={cn("mt-1 flex items-center gap-1.5 text-xs", blocked ? (quarantined ? "text-destructive" : "text-warning") : "text-success")}>
          {blocked ? (
            <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldCheck className="size-3.5 shrink-0" aria-hidden="true" />
          )}
          <span>{blocked ?? "Проверен, доступен к просмотру и скачиванию"}</span>
        </p>
      </div>
      {canOpen && attachment.downloadUrl ? (
        <div className="flex shrink-0 flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            className={ACTION_BTN_CLASS}
            onClick={onPreview}
            aria-label={`Просмотр: ${attachment.fileName}`}
          >
            <Eye className="size-4" aria-hidden="true" />
            Просмотр
          </Button>
          <Button asChild variant="outline" className={ACTION_BTN_CLASS}>
            <a href={attachment.downloadUrl} download={attachment.fileName} aria-label={`Скачать: ${attachment.fileName}`}>
              <Download className="size-4" aria-hidden="true" />
              Скачать
            </a>
          </Button>
        </div>
      ) : null}
    </li>
  )
}
