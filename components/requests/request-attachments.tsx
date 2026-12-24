'use client'

import { useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { Download, Eye, FileText, Mail, Paperclip, ShieldCheck } from 'lucide-react'
import {
  InlineDocumentViewerDialog,
  type InlineDocumentFile,
} from '@/components/documents/inline-document-viewer'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { formatCompactDocumentBadge, formatDocumentSize, resolveInlineViewerKind } from '@/lib/documents/file-kind'
import { formatRequestDateTime } from '@/lib/requests/format-time'
import type { CardPerson, RequestAttachmentSource, RequestMailLinkItem, RequestPaidWorkDocumentItem } from '@/lib/requests/card'

// Вложения и материалы заявки (ТЗ 4.2, 3.1.4 и 3.4): фото, PDF, DOCX и таблицы открываются
// во встроенном `InlineDocumentViewerDialog` без скачивания, кнопка «Скачать» рядом.
export type RequestAttachmentItem = {
  id: string
  fileUrl: string
  fileName: string
  kind?: 'image' | 'document'
  mimeType?: string | null
  size?: number | null
  createdAt?: string
  uploadedBy?: CardPerson | null
  source?: RequestAttachmentSource
  sourceLabel?: string
}

function attachmentMetaLine(item: RequestAttachmentItem): string {
  const parts: string[] = []
  parts.push(formatCompactDocumentBadge({ fileName: item.fileName, mimeType: item.mimeType }))
  const size = formatDocumentSize(item.size)
  if (size) parts.push(size)
  if (item.source === 'mail') {
    parts.push(item.uploadedBy?.name ? `Из письма · ${item.uploadedBy.name}` : 'Из письма')
  } else if (item.uploadedBy?.name) {
    parts.push(
      item.uploadedBy.roleLabel
        ? `${item.uploadedBy.name} (${item.uploadedBy.roleLabel})`
        : item.uploadedBy.name,
    )
  } else if (item.sourceLabel) {
    parts.push(item.sourceLabel)
  }
  if (item.createdAt) {
    parts.push(formatRequestDateTime(item.createdAt))
  }
  return parts.join(' · ')
}

function paidWorkDocMetaLine(doc: RequestPaidWorkDocumentItem): string {
  const parts: string[] = [doc.kindLabel]
  const size = formatDocumentSize(doc.size)
  if (size) parts.push(size)
  if (doc.uploadedBy?.name) parts.push(doc.uploadedBy.name)
  parts.push(formatRequestDateTime(doc.createdAt))
  return parts.join(' · ')
}

export function RequestAttachments({
  attachments,
  paidWorkDocuments,
  mailLinks,
  showMetadata = false,
  asCard = false,
  emptyMessage,
  uploadSlot,
}: {
  attachments: RequestAttachmentItem[]
  paidWorkDocuments?: RequestPaidWorkDocumentItem[]
  mailLinks?: RequestMailLinkItem[]
  /** Показывать размер, автора/источник и время загрузки (для кабинета УК). */
  showMetadata?: boolean
  /** Оформить как отдельную карточку «Вложения и материалы». */
  asCard?: boolean
  /** Сообщение при отсутствии вложений (используется вместе с asCard). */
  emptyMessage?: string
  /** Слот для дозагрузки файлов прямо в блоке материалов. */
  uploadSlot?: ReactNode
}) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)

  const attachmentEntries = useMemo(
    () =>
      attachments.map((item) => {
        const viewerKind = resolveInlineViewerKind({
          fileName: item.fileName,
          mimeType: item.mimeType,
          hint: item.kind === 'image' ? 'image' : undefined,
        })
        const file: InlineDocumentFile = {
          id: `att:${item.id}`,
          url: item.fileUrl,
          name: item.fileName,
          fileName: item.fileName,
          mimeType: item.mimeType ?? null,
          size: item.size ?? null,
          hint: item.kind === 'image' ? 'image' : undefined,
        }
        return { item, viewerKind, file }
      }),
    [attachments],
  )

  const paidDocEntries = useMemo(
    () =>
      (paidWorkDocuments ?? []).map((doc) => {
        const file: InlineDocumentFile = {
          id: `pw:${doc.id}`,
          url: doc.url,
          name: doc.fileName,
          title: `${doc.kindLabel}: ${doc.fileName}`,
          fileName: doc.fileName,
          mimeType: doc.mime,
          size: doc.size,
        }
        return { doc, file }
      }),
    [paidWorkDocuments],
  )

  const allViewerFiles = useMemo<InlineDocumentFile[]>(
    () => [...attachmentEntries.map((entry) => entry.file), ...paidDocEntries.map((entry) => entry.file)],
    [attachmentEntries, paidDocEntries],
  )

  const indexOfId = (id: string) => allViewerFiles.findIndex((file) => file.id === id)

  const hasPaidDocs = paidDocEntries.length > 0
  const hasMailLinks = Boolean(mailLinks && mailLinks.length > 0)
  const hasAnyContent = attachments.length > 0 || hasPaidDocs || hasMailLinks || Boolean(uploadSlot)

  if (!asCard && !hasAnyContent) return null

  const images = attachmentEntries.filter((entry) => entry.viewerKind === 'image')
  const documents = attachmentEntries.filter((entry) => entry.viewerKind !== 'image')

  const body = (
    <div className={asCard ? 'space-y-5' : 'mt-6 space-y-6'} data-testid="request-attachments">
      {hasMailLinks && mailLinks ? (
        <div
          className="space-y-2 rounded-xl border border-border bg-background-secondary/60 px-3.5 py-3"
          data-testid="request-mail-links"
        >
          <p className="flex items-center gap-2 text-sm font-medium text-foreground">
            <Mail className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            {mailLinks.length === 1 ? 'Связано с письмом' : `Связанные письма (${mailLinks.length})`}
          </p>
          <ul className="space-y-1.5">
            {mailLinks.map((link) => (
              <li key={link.id} className="min-w-0">
                <Link
                  href={link.href}
                  className="inline-flex min-h-11 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-2 py-1.5 text-sm font-medium text-primary underline-offset-4 transition-colors hover:bg-accent/60 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  data-testid="request-mail-link"
                >
                  <span className="break-words [overflow-wrap:anywhere]">«{link.subject}»</span>
                  <span className="text-xs font-normal tabular-nums text-muted-foreground">
                    · {formatRequestDateTime(link.receivedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {attachments.length === 0 && !hasPaidDocs && emptyMessage ? (
        <p className="rounded-xl border border-dashed border-border bg-background-secondary/40 px-4 py-3 text-sm text-muted-foreground">
          {emptyMessage}
        </p>
      ) : null}

      {images.length > 0 ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            Фотографии во вложениях ({images.length})
          </p>
          <ul className={showMetadata ? 'grid grid-cols-1 gap-3 sm:grid-cols-2' : 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4'}>
            {images.map(({ item, file }) => (
              <li key={item.id} className="min-w-0" data-testid="request-photo">
                {showMetadata ? (
                  <div className="flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-xs">
                    <button
                      type="button"
                      className="group relative block aspect-[4/3] w-full overflow-hidden bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      aria-label={`Просмотр ${item.fileName}`}
                      onClick={() => setOpenIndex(indexOfId(file.id))}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={item.fileUrl}
                        alt={item.fileName}
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                        loading="lazy"
                      />
                    </button>
                    <div className="space-y-2 border-t border-border/70 p-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground" title={item.fileName}>
                          {item.fileName}
                        </p>
                        <p className="mt-0.5 break-words text-xs tabular-nums text-muted-foreground">
                          {attachmentMetaLine(item)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11 flex-1"
                          aria-label={`Просмотр ${item.fileName}`}
                          onClick={() => setOpenIndex(indexOfId(file.id))}
                        >
                          <Eye className="size-4" aria-hidden="true" /> Просмотр
                        </Button>
                        <Button asChild variant="outline" className="min-h-11 flex-1">
                          <a href={item.fileUrl} download={item.fileName} aria-label={`Скачать ${item.fileName}`}>
                            <Download className="size-4" aria-hidden="true" /> Скачать
                          </a>
                        </Button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="group relative block aspect-[4/3] w-full overflow-hidden rounded-xl border bg-muted outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    title={item.fileName}
                    aria-label={`Открыть фото ${item.fileName}`}
                    onClick={() => setOpenIndex(indexOfId(file.id))}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={item.fileUrl}
                      alt={item.fileName}
                      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      loading="lazy"
                    />
                    <span className="absolute inset-x-0 bottom-0 truncate bg-background/90 px-2 py-1 text-left text-xs backdrop-blur-md">
                      {item.fileName}
                    </span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {documents.length > 0 ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            Документы ({documents.length})
          </p>
          <ul className="space-y-2">
            {documents.map(({ item, file }) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-card px-3 py-2.5"
                data-testid="request-document"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(indexOfId(file.id))}
                  className="flex min-h-11 min-w-0 flex-1 basis-48 items-center gap-3 rounded-lg text-left outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words [overflow-wrap:anywhere] text-sm font-medium underline-offset-4 hover:underline">
                      {item.fileName}
                    </span>
                    <span className="mt-0.5 block break-words text-xs tabular-nums text-muted-foreground">
                      {showMetadata
                        ? attachmentMetaLine(item)
                        : formatCompactDocumentBadge({ fileName: item.fileName, mimeType: item.mimeType })}
                    </span>
                  </span>
                </button>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    aria-label={`Просмотр ${item.fileName}`}
                    onClick={() => setOpenIndex(indexOfId(file.id))}
                  >
                    <Eye className="size-4" aria-hidden="true" /> Просмотр
                  </Button>
                  <Button asChild variant="outline" className="min-h-11">
                    <a href={item.fileUrl} download={item.fileName} aria-label={`Скачать ${item.fileName}`}>
                      <Download className="size-4" aria-hidden="true" /> Скачать
                    </a>
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {hasPaidDocs ? (
        <section
          aria-labelledby="request-paid-work-docs-heading"
          className="space-y-3 border-t border-border pt-4"
          data-testid="request-paid-work-documents"
        >
          <div className="space-y-1">
            <h3 id="request-paid-work-docs-heading" className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <ShieldCheck className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              Материалы согласования ({paidDocEntries.length})
            </h3>
            <p className="text-xs text-muted-foreground">
              Финансовые документы согласования доступны только администратору и договорному отделу.
            </p>
          </div>
          <ul className="space-y-2">
            {paidDocEntries.map(({ doc, file }) => (
              <li
                key={doc.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-border bg-background-secondary/50 px-3 py-2.5"
                data-testid="request-paid-work-document"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(indexOfId(file.id))}
                  className="flex min-h-11 min-w-0 flex-1 basis-48 items-center gap-3 rounded-lg text-left outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words [overflow-wrap:anywhere] text-sm font-medium underline-offset-4 hover:underline">
                      {doc.fileName}
                    </span>
                    <span className="mt-0.5 block break-words text-xs tabular-nums text-muted-foreground">
                      {paidWorkDocMetaLine(doc)}
                    </span>
                  </span>
                </button>
                <span className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    aria-label={`Просмотр ${doc.fileName}`}
                    onClick={() => setOpenIndex(indexOfId(file.id))}
                  >
                    <Eye className="size-4" aria-hidden="true" /> Просмотр
                  </Button>
                  <Button asChild variant="outline" className="min-h-11">
                    <a href={doc.url} download={doc.fileName} aria-label={`Скачать ${doc.fileName}`}>
                      <Download className="size-4" aria-hidden="true" /> Скачать
                    </a>
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {uploadSlot}

      <InlineDocumentViewerDialog files={allViewerFiles} index={openIndex} onIndexChange={setOpenIndex} />
    </div>
  )

  if (!asCard) return body

  return (
    <Card data-testid="request-materials-card">
      <CardHeader>
        <h2 data-slot="card-title" className="flex items-center gap-2 text-lg font-semibold leading-snug">
          <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          Вложения и материалы
          {attachments.length + paidDocEntries.length > 0 ? (
            <span className="text-sm font-normal tabular-nums text-muted-foreground">
              ({attachments.length + paidDocEntries.length})
            </span>
          ) : null}
        </h2>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  )
}
