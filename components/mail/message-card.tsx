"use client"

import { useEffect, useMemo, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { ArrowLeft, Ban, Download, ExternalLink, Eye, FileText, ImageOff, Link2, Paperclip, RefreshCw, Send, ShieldAlert, Undo2, Unlink } from "lucide-react"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SlidingTabs } from "@/components/ui/motion"
import { Skeleton } from "@/components/ui/skeleton"
import { StatusPill } from "@/components/employee/status-pill"
import { DeleteEntityButton } from "@/components/admin/delete-entity-button"
import { cn } from "@/lib/utils"
import { LinkDialog, PublishDialog, ReasonDialog } from "./mail-dialogs"
import { DirectionBadge, TriagePill } from "./mail-parts"
import {
  PARTICIPANT_LABELS,
  attachmentUnavailable,
  formatDateTime,
  formatFileSize,
  isImageType,
  isPdfType,
  senderName,
  type MailAttachment,
  type MailDetail,
  type MailLinkView,
} from "./mail-shared"

type CardState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; message: MailDetail }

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
          onDeleted={onDeleted}
          onOpenMessage={onOpenMessage}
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
  | { kind: "triage"; status: "DISMISSED" | "UNMATCHED" }
  | null

function CardBody({
  message,
  onOpenMessage,
  onChanged,
  onDeleted,
  canDelete,
}: {
  message: MailDetail
  onOpenMessage: (id: string) => void
  onChanged: () => void
  onDeleted?: () => void
  canDelete?: boolean
}) {
  const [view, setView] = useState<"text" | "html">(message.html ? "html" : "text")
  const [action, setAction] = useState<Action>(null)
  const [linking, setLinking] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [preview, setPreview] = useState<MailAttachment | null>(null)
  const [notice, setNotice] = useState("")
  const srcDoc = useMemo(() => (message.html ? buildSrcDoc(message.html) : null), [message.html])
  const inQueue = message.triageStatus === "AMBIGUOUS" || message.triageStatus === "UNMATCHED" || message.triageStatus === "PENDING"

  const grouped = (["FROM", "REPLY_TO", "TO", "CC"] as const)
    .map((role) => ({ role, people: message.participants.filter((item) => item.role === role) }))
    .filter((group) => group.people.length > 0)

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
          <TriagePill status={message.triageStatus} />
          <DirectionBadge direction={message.direction} showLabel />
        </div>
        <h2 className="break-words text-xl font-semibold leading-snug">{message.subject || "Без темы"}</h2>
        <p className="text-sm text-muted-foreground tabular-nums">
          {senderName(message)} · {formatDateTime(message.sentAt ?? message.receivedAt)}
        </p>
      </header>

      {notice ? (
        <p className="rounded-xl border border-success/30 bg-success/10 px-3 py-2 text-sm text-success" role="status">
          {notice}
        </p>
      ) : null}

      <section aria-labelledby="mail-participants" className="rounded-xl border border-border bg-card p-4">
        <h3 id="mail-participants" className="text-sm font-semibold">
          Участники
        </h3>
        <dl className="mt-2 space-y-1.5 text-sm">
          {grouped.map((group) => (
            <div key={group.role} className="grid gap-x-3 sm:grid-cols-[6.5rem_minmax(0,1fr)]">
              <dt className="text-muted-foreground">{PARTICIPANT_LABELS[group.role]}</dt>
              <dd className="min-w-0 break-words">
                {group.people.map((person) => (person.name ? `${person.name} <${person.address}>` : person.address)).join(", ")}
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
        {message.links.length === 0 ? (
          <p className="text-sm text-muted-foreground">Письмо ни с чем не связано.</p>
        ) : (
          <ul className="space-y-2">
            {message.links.map((link) => {
              const name = link.counterparty?.name ?? link.request?.subject ?? "Связь"
              return (
                <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 px-3 py-2 text-sm">
                  <span className="min-w-0">
                    <span className="block text-xs text-muted-foreground">
                      {link.counterparty ? "Контрагент" : "Заявка"} · {link.method === "AUTO" ? "по почтовому адресу или цепочке" : "вручную"}
                    </span>
                    {link.counterparty ? (
                      <Link href={`/admin/counterparties/${link.counterparty.id}`} className="font-medium underline-offset-4 hover:underline">
                        {name}
                      </Link>
                    ) : link.request ? (
                      <span className="inline-flex flex-wrap items-center gap-2">
                        <Link href={`/admin/requests/${link.request.id}`} className="font-medium underline-offset-4 hover:underline">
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
              <AttachmentRow key={attachment.id} attachment={attachment} onPreview={() => setPreview(attachment)} />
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
            <Button type="button" variant="outline" className="min-h-11" onClick={() => setAction({ kind: "triage", status: "DISMISSED" })}>
              Отклонить письмо
            </Button>
          </>
        ) : null}
        {message.triageStatus === "DISMISSED" ? (
          <Button type="button" variant="outline" className="min-h-11" onClick={() => setAction({ kind: "triage", status: "UNMATCHED" })}>
            <Undo2 aria-hidden="true" />
            Вернуть в очередь
          </Button>
        ) : null}
        <Button type="button" className="min-h-11 sm:ml-auto" onClick={() => setPublishing(true)}>
          <Send aria-hidden="true" />
          Опубликовать арендатору…
        </Button>
        {canDelete ? (
          <DeleteEntityButton
            endpoint={`/api/mail/messages/${encodeURIComponent(message.id)}`}
            entityLabel={`Письмо «${message.subject || "без темы"}»`}
            triggerLabel="Удалить письмо"
            data-testid="mail-delete"
            className="min-h-11 text-destructive"
            onDeleted={onDeleted}
          />
        ) : null}
      </footer>

      <LinkDialog
        open={linking}
        onOpenChange={setLinking}
        messageId={message.id}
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
        description={action?.kind === "unlink" ? `Связь с «${action.link.counterparty?.name ?? action.link.request?.subject ?? "объектом"}» будет снята. Письмо без контрагента вернётся в очередь разбора.` : ""}
        confirmLabel="Отвязать"
        destructive
        onConfirm={(reason) => (action?.kind === "unlink" ? runUnlink(action.link, reason) : Promise.resolve(null))}
      />
      <ReasonDialog
        open={action?.kind === "triage"}
        onOpenChange={(open) => !open && setAction(null)}
        title={action?.kind === "triage" && action.status === "DISMISSED" ? "Отклонить письмо" : action?.kind === "triage" && message.triageStatus === "DISMISSED" ? "Вернуть в очередь" : "Не относится к контрагентам"}
        description={
          action?.kind === "triage" && action.status === "DISMISSED"
            ? "Письмо уйдёт из очереди разбора и останется в архиве переписки."
            : action?.kind === "triage" && message.triageStatus === "DISMISSED"
              ? "Письмо снова появится в очереди ручного разбора."
              : "Ни один из предложенных контрагентов не подходит. Письмо останется в очереди как несопоставленное, пока вы его не свяжете или не отклоните."
        }
        confirmLabel={action?.kind === "triage" && action.status === "DISMISSED" ? "Отклонить" : "Подтвердить"}
        onConfirm={(reason) => (action?.kind === "triage" ? runTriage(action.status, reason) : Promise.resolve(null))}
      />
      <PublishDialog open={publishing} onOpenChange={setPublishing} message={message} />
      <PreviewDialog attachment={preview} onClose={() => setPreview(null)} />
    </>
  )
}

function AttachmentRow({ attachment, onPreview }: { attachment: MailAttachment; onPreview: () => void }) {
  const blocked = attachmentUnavailable(attachment)
  const quarantined = attachment.state === "QUARANTINED" || attachment.scanStatus === "INFECTED"
  const previewable = !blocked && (isImageType(attachment.detectedType) || isPdfType(attachment.detectedType))
  return (
    <li
      className={cn(
        "relative flex flex-col gap-2 overflow-hidden rounded-xl border border-border bg-card py-3 pl-5 pr-3 sm:flex-row sm:items-center sm:justify-between",
        "before:absolute before:inset-y-0 before:left-0 before:w-1.5",
        blocked ? (quarantined ? "before:bg-destructive" : "before:bg-warning") : "before:bg-success",
      )}
    >
      <div className="min-w-0 text-sm">
        <p className="break-words font-medium">{attachment.fileName}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {formatFileSize(attachment.size)}
          {attachment.detectedType ? ` · ${attachment.detectedType}` : ""}
        </p>
        <p className={cn("mt-1 flex items-center gap-1.5 text-xs", blocked ? (quarantined ? "text-destructive" : "text-warning") : "text-success")}>
          {blocked ? <ShieldAlert className="size-3.5 shrink-0" aria-hidden="true" /> : null}
          {blocked ?? "Проверен, можно скачать"}
        </p>
      </div>
      {!blocked && attachment.downloadUrl ? (
        <div className="flex flex-wrap gap-2">
          {previewable ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onPreview} aria-label={`Просмотр: ${attachment.fileName}`}>
              <Eye aria-hidden="true" />
              Просмотр
            </Button>
          ) : null}
          <Button asChild variant="outline" className="min-h-11">
            <a href={attachment.downloadUrl} download aria-label={`Скачать: ${attachment.fileName}`}>
              <Download aria-hidden="true" />
              Скачать
            </a>
          </Button>
        </div>
      ) : null}
    </li>
  )
}

const TOUCH_OR_MOBILE_QUERY = "(pointer: coarse), (max-width: 767px)"

function subscribeTouchOrMobile(onStoreChange: () => void) {
  const query = window.matchMedia(TOUCH_OR_MOBILE_QUERY)
  query.addEventListener("change", onStoreChange)
  return () => query.removeEventListener("change", onStoreChange)
}

function getTouchOrMobileSnapshot() {
  return window.matchMedia(TOUCH_OR_MOBILE_QUERY).matches
}

function useIsTouchOrMobile() {
  return useSyncExternalStore(subscribeTouchOrMobile, getTouchOrMobileSnapshot, () => false)
}

function PreviewDialog({ attachment, onClose }: { attachment: MailAttachment | null; onClose: () => void }) {
  const url = attachment?.downloadUrl ? `${attachment.downloadUrl}?inline=1` : null
  const isTouchOrMobile = useIsTouchOrMobile()
  const isImage = attachment ? isImageType(attachment.detectedType) : false

  return (
    <Dialog open={Boolean(attachment)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="break-words">{attachment?.fileName ?? "Просмотр"}</DialogTitle>
          <DialogDescription>Безопасный просмотр без скачивания. Файл открывается с нашего сервера.</DialogDescription>
        </DialogHeader>
        {attachment && url ? (
          isImage ? (
            // eslint-disable-next-line @next/next/no-img-element -- вложение отдаётся защищённым маршрутом, оптимизатор Next не нужен
            <img src={url} alt={`Вложение ${attachment.fileName}`} className="max-h-[60vh] w-full rounded-lg border border-border object-contain" />
          ) : isTouchOrMobile ? (
            <div
              data-testid="pdf-mobile-fallback"
              className="flex flex-col items-center gap-4 rounded-xl border border-border bg-background/60 p-6 text-center"
            >
              <span className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true">
                <FileText className="size-6" />
              </span>
              <div className="min-w-0 max-w-full space-y-1">
                <p className="break-words font-medium text-foreground">{attachment.fileName}</p>
                <p className="text-sm text-muted-foreground tabular-nums">
                  PDF-документ · {formatFileSize(attachment.size)}
                </p>
                <p className="pt-1 text-sm text-muted-foreground">
                  На мобильных устройствах документ открывается в системном просмотрщике — так удобнее масштаб и печать.
                </p>
              </div>
              <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
                <Button asChild className="min-h-11 w-full sm:w-auto">
                  <a href={url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink aria-hidden="true" />
                    Открыть PDF
                  </a>
                </Button>
                {attachment.downloadUrl ? (
                  <Button asChild variant="outline" className="min-h-11 w-full sm:w-auto">
                    <a href={attachment.downloadUrl} download>
                      <Download aria-hidden="true" />
                      Скачать
                    </a>
                  </Button>
                ) : null}
              </div>
            </div>
          ) : (
            <iframe title={`Просмотр: ${attachment.fileName}`} src={url} className="h-[60vh] w-full rounded-lg border border-border" />
          )
        ) : null}
        <DialogFooter>
          {attachment && url && !isImage && !isTouchOrMobile ? (
            <Button asChild variant="outline" className="min-h-11">
              <a href={url} target="_blank" rel="noopener noreferrer">
                <ExternalLink aria-hidden="true" />
                Открыть PDF
              </a>
            </Button>
          ) : null}
          <Button type="button" variant="outline" className="min-h-11" onClick={onClose}>
            Закрыть
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
