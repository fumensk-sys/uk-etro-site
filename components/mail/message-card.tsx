"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import {
  ArrowLeft,
  Ban,
  Download,
  Eye,
  ImageOff,
  Link2,
  Lock,
  MessageSquarePlus,
  Paperclip,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Undo2,
  Unlink,
  Wrench,
} from "lucide-react"
import { InlineDocumentViewerDialog, type InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { SlidingTabs } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusBadge } from "@/components/ui/status-badge"
import { Textarea } from "@/components/ui/textarea"
import { StatusPill } from "@/components/employee/status-pill"
import { DeleteEntityButton } from "@/components/admin/delete-entity-button"
import { formatAttachmentTypeLabel } from "@/lib/mail/attachment-mime"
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
  | { kind: "note"; seq: number }
  | { kind: "publish"; seq: number }

type CardState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; message: MailDetail }

type LocalColleagueNote = { id: string; text: string; createdAt: string }

function notesStorageKey(messageId: string) {
  return `uketro:mail:internal-notes:${messageId}`
}

function readLocalNotes(messageId: string): LocalColleagueNote[] {
  if (typeof window === "undefined") return []
  try {
    const raw = window.localStorage.getItem(notesStorageKey(messageId))
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed)
      ? parsed.filter(
          (item): item is LocalColleagueNote =>
            Boolean(item) && typeof item.id === "string" && typeof item.text === "string" && typeof item.createdAt === "string",
        )
      : []
  } catch {
    return []
  }
}

function writeLocalNotes(messageId: string, notes: LocalColleagueNote[]) {
  if (typeof window === "undefined") return
  try {
    if (notes.length === 0) window.localStorage.removeItem(notesStorageKey(messageId))
    else window.localStorage.setItem(notesStorageKey(messageId), JSON.stringify(notes))
  } catch {
    // Квота или приватный режим — заметка остаётся в памяти текущей вкладки.
  }
}

/** Очищенный сервером HTML кладётся только в iframe без scripts и same-origin; CSP внутри документа дополнительно режет внешние ресурсы. */
function buildSrcDoc(html: string) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><base target="_blank"><style>body{margin:12px;font:14px/1.55 Onest,Arial,sans-serif;color:#20251f;background:#fffefa;word-wrap:break-word}img{max-width:100%;height:auto}table{max-width:100%}</style></head><body>${html}</body></html>`
}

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
  /** Команда с клавиатуры от MailWorkspace (1/2/3, D, M, N, P). */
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
    <article className="min-w-0 space-y-5" aria-label="Карточка письма" aria-busy={state.status === "loading"}>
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
      <Skeleton variant="shimmer" className="h-7 w-3/4" />
      <Skeleton variant="shimmer" className="h-4 w-1/2" />
      <Skeleton variant="shimmer" className="h-24 w-full" />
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
  const [view, setView] = useState<"text" | "html">(message.html ? "html" : "text")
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
  const [localNotes, setLocalNotes] = useState<LocalColleagueNote[]>(() => readLocalNotes(message.id))
  const noteInputRef = useRef<HTMLTextAreaElement>(null)
  const lastSeqRef = useRef<number>(hotkeyCommand?.seq ?? 0)
  const srcDoc = useMemo(() => (message.html ? buildSrcDoc(message.html) : null), [message.html])
  const inQueue = message.triageStatus === "AMBIGUOUS" || message.triageStatus === "UNMATCHED" || message.triageStatus === "PENDING"
  const candidates = useMemo(() => message.suggestedCounterparties ?? [], [message.suggestedCounterparties])
  const staffCandidates = useMemo(() => message.suggestedStaff ?? [], [message.suggestedStaff])
  const departmentCandidates = useMemo(() => message.suggestedDepartments ?? [], [message.suggestedDepartments])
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

  // Реакция на горячие клавиши очереди (1/2/3, D, M, N, P).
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
        case "note":
          openNoteForm()
          break
        case "publish":
          setPublishing(true)
          break
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [hotkeyCommand, candidates, openNoteForm, quickLinkCounterparty])

  const grouped = (["FROM", "REPLY_TO", "TO", "CC"] as const)
    .map((role) => ({ role, people: message.participants.filter((item) => item.role === role) }))
    .filter((group) => group.people.length > 0)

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

  function saveLocalNote(event: React.FormEvent) {
    event.preventDefault()
    const clean = noteDraft.trim()
    if (!clean) return
    const next: LocalColleagueNote[] = [
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, text: clean, createdAt: new Date().toISOString() },
      ...localNotes,
    ]
    setLocalNotes(next)
    writeLocalNotes(message.id, next)
    setNoteDraft("")
    setNoteOpen(false)
    setNotice("Внутренняя заметка для коллег сохранена (арендатор её не видит).")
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

  return (
    <>
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <TriagePill status={message.triageStatus} links={message.links} />
          <DirectionBadge direction={message.direction} showLabel />
          {publications.length > 0 ? (
            <StatusBadge status="mail_published" label={`Опубликовано арендатору (${publications.length})`} />
          ) : (
            <StatusBadge status="mail_internal" label="Скрыто от арендатора" />
          )}
        </div>
        <h2 className="break-words text-xl font-semibold leading-snug">{message.subject || "Без темы"}</h2>
        <p className="text-sm text-muted-foreground tabular-nums">
          {senderName(message, message.mailboxTags)} · {formatDateTime(message.sentAt ?? message.receivedAt)}
        </p>
      </header>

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

      {/* Кнопки действий по письму: заметка для коллег, публикация арендатору и создание заявки */}
      <div className="space-y-2.5 rounded-xl border border-border bg-[var(--surface-sunken)]/50 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-2 bg-card"
            data-testid="mail-action-internal-note"
            onClick={openNoteForm}
          >
            <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
            Заметка для коллег
            <kbd className="hidden rounded border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">
              N
            </kbd>
          </Button>
          <Button
            type="button"
            className="min-h-11 gap-2"
            data-testid="mail-action-publish"
            onClick={() => setPublishing(true)}
          >
            <Eye className="size-4" aria-hidden="true" />
            Опубликовать арендатору
            <kbd className="hidden rounded border border-primary-foreground/30 bg-primary-foreground/15 px-1.5 py-0.5 font-mono text-[11px] sm:inline">
              P
            </kbd>
          </Button>
          <Button
            type="button"
            variant="outline"
            className="min-h-11 gap-2 bg-card"
            data-testid="mail-action-create-request"
            onClick={() => setCreatingRequest(true)}
          >
            <Wrench className="size-4 text-primary" aria-hidden="true" />
            {linkedRequests.length > 0 ? "Создать ещё заявку" : "Создать заявку"}
          </Button>
        </div>

        {linkedRequests.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border/60 pt-2.5 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Связанные заявки:</span>
            {linkedRequests.map((req) => (
              <Link
                key={req.id}
                href={`/admin/requests/${req.id}`}
                data-testid="mail-linked-request-badge"
                className="inline-flex min-h-9 max-w-full min-w-0 items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs font-medium text-foreground transition-colors hover:border-primary/50 hover:bg-accent/50"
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

      {/* Визуальное разделение: «Внутреннее — арендатор не видит» (Lock + пунктир) и «Видно арендатору» (Eye + латунная полоса) */}
      <div className="grid gap-3">
        <section
          aria-labelledby="mail-internal-heading"
          data-testid="mail-internal-section"
          className="space-y-3 rounded-xl border border-dashed border-border bg-[var(--surface-sunken)]/55 p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="mail-internal-heading" className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
              Внутреннее — арендатор не видит
            </h3>
            {!noteOpen ? (
              <Button type="button" variant="ghost" size="sm" className="min-h-10 gap-1.5" onClick={openNoteForm}>
                <MessageSquarePlus className="size-4" aria-hidden="true" />
                Добавить заметку
              </Button>
            ) : null}
          </div>

          {noteOpen ? (
            <form onSubmit={saveLocalNote} className="space-y-2.5" data-testid="mail-internal-note-form">
              <Textarea
                ref={noteInputRef}
                rows={3}
                maxLength={1000}
                placeholder="Заметка для сотрудников УК (арендатор никогда не увидит этот текст)…"
                aria-label="Текст внутренней заметки для коллег"
                value={noteDraft}
                onChange={(event) => setNoteDraft(event.target.value)}
              />
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Button type="button" variant="outline" className="min-h-10" onClick={() => setNoteOpen(false)}>
                  Отмена
                </Button>
                <Button type="submit" className="min-h-10" disabled={!noteDraft.trim()}>
                  Сохранить заметку
                </Button>
              </div>
            </form>
          ) : null}

          {localNotes.length === 0 && internalPublicationComments.length === 0 && !noteOpen ? (
            <p className="text-sm text-muted-foreground">
              Внутренних заметок пока нет. Всё содержимое этого блока остаётся внутри УК и не попадает в кабинет арендатора.
            </p>
          ) : null}

          {localNotes.length > 0 ? (
            <ul className="space-y-2">
              {localNotes.map((note) => (
                <li key={note.id} className="flex items-start justify-between gap-3 rounded-lg border border-dashed border-border bg-card/85 px-3 py-2 text-sm">
                  <div className="min-w-0 space-y-0.5">
                    <p className="whitespace-pre-wrap break-words text-foreground">{note.text}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">Локальная заметка · {formatDateTime(note.createdAt)}</p>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="size-9 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label="Удалить заметку"
                    onClick={() => removeLocalNote(note.id)}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}

          {internalPublicationComments.length > 0 ? (
            <ul className="space-y-2">
              {internalPublicationComments.map((pub) => (
                <li key={pub.id} className="rounded-lg border border-dashed border-border bg-card/75 px-3 py-2 text-sm">
                  <p className="whitespace-pre-wrap break-words text-foreground">{pub.comment}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    Внутренний комментарий к публикации ({pub.counterpartyName}) · {formatDateTime(pub.publishedAt)}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </section>

        <section
          aria-labelledby="mail-published-heading"
          data-testid="mail-published-section"
          className="space-y-3 rounded-xl border border-border border-l-4 border-l-[var(--brass)] bg-card p-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="mail-published-heading" className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <Eye className="size-4 text-brass" aria-hidden="true" />
              Видно арендатору
            </h3>
            {publications.length > 0 ? (
              <StatusBadge status="mail_published" label={`Активных публикаций: ${publications.length}`} />
            ) : (
              <StatusBadge status="mail_internal" label="Скрыто от арендатора" />
            )}
          </div>
          {publications.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Арендатору ничего не опубликовано. Привязка письма к контрагенту не открывает его в кабинете арендатора.
            </p>
          ) : (
            <ul className="space-y-2">
              {publications.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border/80 bg-[var(--surface-sunken)]/45 px-3 py-2 text-sm">
                  <span className="min-w-0 break-words">
                    <span className="font-medium text-foreground">{item.counterpartyName}</span>:{" "}
                    {item.hasExcerpt ? "выдержка" : item.includeBody ? "текст письма" : "без текста"}, вложений:{" "}
                    <span className="tabular-nums">{item.attachmentIds.length}</span>
                    <span className="block text-xs text-muted-foreground tabular-nums">{formatDateTime(item.publishedAt)}</span>
                  </span>
                  <Button type="button" variant="outline" size="sm" className="min-h-10" onClick={() => void revokePublication(item.id)}>
                    Отозвать
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="mail-participants" className="rounded-xl border border-border bg-card p-4">
        <h3 id="mail-participants" className="text-sm font-semibold">
          Участники
        </h3>
        <dl className="mt-2 space-y-1.5 text-sm">
          {grouped.map((group) => (
            <div key={group.role} className="grid gap-x-3 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground">{PARTICIPANT_LABELS[group.role]}</dt>
              <dd className="min-w-0 break-words">
                {group.people.map((person) => formatParticipantLabel(person, message.mailboxTags)).join(", ")}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-2 text-xs text-muted-foreground">Скрытые копии почтовый шлюз не передаёт.</p>
      </section>

      <section aria-labelledby="mail-links" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="mail-links" className="text-sm font-semibold">
            Связи
          </h3>
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setLinking(true)}>
            <Link2 aria-hidden="true" />
            Связать
          </Button>
        </div>
        {inQueue && (staffCandidates.length > 0 || departmentCandidates.length > 0) ? (
          <div className="space-y-1.5 rounded-lg border border-border/70 bg-[var(--surface-sunken)]/45 p-3">
            <p className="text-xs font-medium text-muted-foreground">Быстрая привязка внутри УК (сотрудники и подразделения из письма):</p>
            <div className="flex flex-wrap gap-2">
              {staffCandidates.slice(0, 3).map((staff) => (
                <Button
                  key={staff.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 gap-2 bg-card"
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
                  className="min-h-11 gap-2 bg-card"
                  disabled={quickLinkBusy !== null}
                  onClick={() => void quickLinkDepartment(dept)}
                >
                  <span className="max-w-[14rem] truncate">Подразделение: {dept.name}</span>
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {inQueue && candidates.length > 0 && message.direction !== "INTERNAL" ? (
          <div className="space-y-1.5 rounded-lg border border-border/70 bg-[var(--surface-sunken)]/45 p-3">
            <p className="text-xs font-medium text-muted-foreground">Быстрая привязка к кандидату (клавиши 1, 2, 3):</p>
            <div className="flex flex-wrap gap-2">
              {candidates.slice(0, 3).map((candidate, index) => (
                <Button
                  key={candidate.id}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="min-h-11 gap-2 bg-card"
                  disabled={quickLinkBusy !== null}
                  onClick={() => void quickLinkCounterparty(candidate)}
                >
                  <kbd className="rounded border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-xs font-semibold">
                    {index + 1}
                  </kbd>
                  <span className="max-w-[14rem] truncate">{candidate.name}</span>
                </Button>
              ))}
            </div>
          </div>
        ) : null}
        {message.links.length === 0 ? (
          <p className="text-sm text-muted-foreground">Письмо ни с чем не связано.</p>
        ) : (
          <ul className="space-y-2">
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
                <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block text-xs text-muted-foreground">
                      {kindLabel} ·{" "}
                      {link.method === "AUTO"
                        ? link.autolinkDomain
                          ? `автоматически по домену @${link.autolinkDomain}`
                          : "автоматически по адресу или цепочке"
                        : "вручную"}
                    </span>
                    {link.counterparty ? (
                      <Link href={`/admin/counterparties/${link.counterparty.id}`} className="font-medium underline-offset-4 hover:underline">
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
                  <Button type="button" variant="ghost" className="min-h-11" onClick={() => setAction({ kind: "unlink", link })} aria-label={`Отвязать: ${name}`}>
                    <Unlink aria-hidden="true" />
                    Отвязать
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
        <p className="text-xs text-muted-foreground">Связь с арендатором не публикует письмо в его кабинете: публикация выбирается отдельно.</p>
      </section>

      <section aria-labelledby="mail-body" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="mail-body" className="text-sm font-semibold">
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
              title={`Письмо: ${message.subject || "без темы"}`}
              sandbox=""
              srcDoc={srcDoc}
              referrerPolicy="no-referrer"
              loading="lazy"
              className="h-[26rem] w-full rounded-xl border border-border bg-card"
            />
          </div>
        ) : message.text.trim() ? (
          <pre className="max-h-[26rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-card p-4 font-sans text-sm leading-relaxed">
            {message.text}
          </pre>
        ) : (
          <p className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">В письме нет текста.</p>
        )}
      </section>

      <section aria-labelledby="mail-attachments" className="space-y-3">
        <h3 id="mail-attachments" className="flex items-center gap-2 text-sm font-semibold">
          <Paperclip className="size-4" aria-hidden="true" />
          Вложения <span className="tabular-nums text-muted-foreground">({message.attachments.length})</span>
        </h3>
        {message.attachments.length === 0 ? (
          <p className="text-sm text-muted-foreground">Вложений нет.</p>
        ) : (
          <ul className="space-y-2">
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

      {message.thread.length > 0 ? (
        <section aria-labelledby="mail-thread" className="space-y-2">
          <h3 id="mail-thread" className="text-sm font-semibold">
            Другие письма цепочки <span className="tabular-nums text-muted-foreground">({message.thread.length})</span>
          </h3>
          <ul className="space-y-2">
            {message.thread.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onOpenMessage(item.id)}
                  className="flex min-h-11 w-full items-center gap-3 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm outline-none transition-colors hover:bg-accent/60 focus-visible:ring-[3px] focus-visible:ring-ring/50"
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

      <footer className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:flex-wrap">
        {inQueue ? (
          <>
            {message.triageStatus !== "UNMATCHED" ? (
              <Button type="button" variant="outline" className="min-h-11" onClick={() => setAction({ kind: "triage", status: "UNMATCHED" })}>
                <Ban aria-hidden="true" />
                Не относится к контрагентам
              </Button>
            ) : null}
            <Button type="button" variant="outline" className="min-h-11 gap-2" onClick={() => setAction({ kind: "triage", status: "DISMISSED" })}>
              Отклонить письмо
              <kbd className="hidden rounded border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">
                D
              </kbd>
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 gap-2"
              onClick={() =>
                setAction({
                  kind: "triage",
                  status: "DISMISSED",
                  presetTitle: "Отметить как дубль письма",
                  presetReason: "Дубль письма",
                })
              }
            >
              Дубль
              <kbd className="hidden rounded border border-border bg-[var(--surface-sunken)] px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">
                M
              </kbd>
            </Button>
          </>
        ) : null}
        {message.triageStatus === "DISMISSED" ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setAction({ kind: "triage", status: "UNMATCHED" })}>
            <Undo2 aria-hidden="true" />
            Вернуть в очередь
          </Button>
        ) : null}
        {canDelete ? (
          <DeleteEntityButton
            endpoint={`/api/mail/messages/${encodeURIComponent(message.id)}`}
            entityLabel={`Письмо «${message.subject || "без темы"}»`}
            triggerLabel="Удалить письмо"
            data-testid="mail-delete"
            className="min-h-11 text-destructive sm:ml-auto"
            onDeleted={onDeleted}
          />
        ) : null}
      </footer>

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
      className={cn(
        "relative flex flex-col gap-2 overflow-hidden rounded-xl border border-border bg-card py-3 pl-5 pr-3 sm:flex-row sm:items-center sm:justify-between",
        "before:absolute before:inset-y-0 before:left-0 before:w-1.5",
        blocked ? (quarantined ? "before:bg-destructive" : "before:bg-warning") : "before:bg-success",
      )}
    >
      <div className="min-w-0 text-sm">
        {canOpen ? (
          <button
            type="button"
            onClick={onPreview}
            className="min-h-8 max-w-full break-words text-left font-medium text-foreground underline-offset-4 outline-none transition-colors hover:text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {attachment.fileName}
          </button>
        ) : (
          <p className="break-words font-medium">{attachment.fileName}</p>
        )}
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatFileSize(attachment.size)} · {typeLabel}
        </p>
        <p className={cn("mt-1 flex items-center gap-1.5 text-xs", blocked ? (quarantined ? "text-destructive" : "text-warning") : "text-success")}>
          {blocked ? <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          {blocked ?? "Проверен, доступен к просмотру и скачиванию"}
        </p>
      </div>
      {canOpen && attachment.downloadUrl ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" className="min-h-11" onClick={onPreview} aria-label={`Просмотр: ${attachment.fileName}`}>
            <Eye aria-hidden="true" />
            Просмотр
          </Button>
          <Button asChild variant="outline" className="min-h-11">
            <a href={attachment.downloadUrl} download={attachment.fileName} aria-label={`Скачать: ${attachment.fileName}`}>
              <Download aria-hidden="true" />
              Скачать
            </a>
          </Button>
        </div>
      ) : null}
    </li>
  )
}
