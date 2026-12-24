"use client"

import { useMemo, useState } from "react"
import { Camera, CheckCircle2, CircleAlert, Image as ImageIcon } from "lucide-react"
import {
  InlineDocumentViewerDialog,
  type InlineDocumentFile,
} from "@/components/documents/inline-document-viewer"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { StatusBadge } from "@/components/ui/status-badge"
import { formatRequestDateTime } from "@/lib/requests/format-time"
import type { RequestPhotoItem, RequestPhotoReport } from "@/lib/requests/card"

export type { RequestPhotoItem, RequestPhotoReport }

const STAGE_META = {
  before: {
    title: "До начала работ",
    short: "До",
  },
  after: {
    title: "После выполнения",
    short: "После",
  },
} as const

/**
 * Фотоотчёт исполнителя (до / после) в карточке заявки `/admin/requests/[id]`.
 * Показывает все сохранённые фото из `/employee` на любом статусе заявки, с автором и точным
 * временем (Asia/Novosibirsk). Клик по любому снимку открывает единый `InlineDocumentViewerDialog`.
 */
export function RequestPhotoReportCard({ report }: { report: RequestPhotoReport }) {
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)

  const before = report.before
  const after = report.after
  const total = before.length + after.length
  const hasRequired = report.required.before || report.required.after
  const missingBefore = report.required.before && before.length === 0
  const missingAfter = report.required.after && after.length === 0
  const missingAny = missingBefore || missingAfter

  const viewerFiles = useMemo<InlineDocumentFile[]>(() => {
    const toViewer = (photo: RequestPhotoItem, stage: "before" | "after", idx: number): InlineDocumentFile => {
      const authorPart = photo.uploadedBy?.name ? ` · ${photo.uploadedBy.name}` : ""
      return {
        id: photo.id,
        url: photo.url,
        name: photo.fileName,
        title: `${STAGE_META[stage].title} — фото ${idx + 1}${authorPart} (${formatRequestDateTime(photo.createdAt)})`,
        fileName: photo.fileName,
        mimeType: photo.mime,
        size: photo.size,
        hint: "image",
      }
    }
    return [
      ...before.map((photo, idx) => toViewer(photo, "before", idx)),
      ...after.map((photo, idx) => toViewer(photo, "after", idx)),
    ]
  }, [before, after])

  const openPhoto = (photoId: string) => {
    const idx = viewerFiles.findIndex((item) => item.id === photoId)
    if (idx >= 0) setViewerIndex(idx)
  }

  const requiredSummary = [
    report.required.before ? "до начала работ" : null,
    report.required.after ? "после выполнения" : null,
  ]
    .filter(Boolean)
    .join(" и ")

  return (
    <Card data-testid="request-photo-report">
      <CardHeader className="space-y-2">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 flex-1 basis-56">
            <h2 data-slot="card-title" className="flex items-center gap-2 text-lg font-semibold leading-snug">
              <Camera className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              Фотоотчёт исполнителя (до / после)
            </h2>
            {report.required.workTypeName ? (
              <p className="mt-1 text-sm text-muted-foreground">
                Вид работ: {report.required.workTypeName}
                {requiredSummary ? ` · обязательны фото ${requiredSummary}` : " · фото не обязательны"}
              </p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className="inline-flex items-center gap-1.5 rounded-full border border-border bg-background-secondary px-3 py-1 text-sm font-medium tabular-nums text-foreground"
              data-testid="photo-report-counts"
            >
              Фото «до»: {before.length} / Фото «после»: {after.length}
            </span>
            {hasRequired ? (
              missingAny ? (
                <StatusBadge tone="warning" icon={CircleAlert} data-testid="photo-report-status">
                  Не хватает фото
                </StatusBadge>
              ) : (
                <StatusBadge tone="success" icon={CheckCircle2} data-testid="photo-report-status">
                  Обязательные есть
                </StatusBadge>
              )
            ) : null}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {total === 0 && !hasRequired ? (
          <p className="rounded-xl border border-dashed border-border bg-background-secondary/40 px-4 py-3 text-sm text-muted-foreground">
            Исполнитель ещё не загрузил фотографии. По виду работ фотоотчёт не обязателен.
          </p>
        ) : (
          <div className="space-y-5">
            {(["before", "after"] as const).map((stage) => {
              const items = stage === "before" ? before : after
              const isStageRequired = stage === "before" ? report.required.before : report.required.after
              const stageMissing = isStageRequired && items.length === 0

              return (
                <section key={stage} aria-labelledby={`photo-stage-heading-${stage}`} data-testid={`admin-photo-stage-${stage}`} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 id={`photo-stage-heading-${stage}`} className="flex items-center gap-2 text-sm font-semibold text-foreground">
                      <ImageIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span>{STAGE_META[stage].title}</span>
                      <span className="font-normal tabular-nums text-muted-foreground">({items.length})</span>
                    </h3>
                    {isStageRequired ? (
                      stageMissing ? (
                        <StatusBadge tone="warning" icon={CircleAlert}>
                          Обязательно · нет фото
                        </StatusBadge>
                      ) : (
                        <StatusBadge tone="success" icon={CheckCircle2}>
                          Обязательно · загружено
                        </StatusBadge>
                      )
                    ) : null}
                  </div>

                  {items.length > 0 ? (
                    <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                      {items.map((photo, idx) => {
                        const uploaderText = photo.uploadedBy?.name || "Исполнитель"
                        const timeText = formatRequestDateTime(photo.createdAt)
                        const label = `${STAGE_META[stage].title}, фото ${idx + 1}`
                        return (
                          <li key={photo.id} data-testid={`admin-photo-item-${stage}`} className="min-w-0">
                            <figure className="overflow-hidden rounded-xl border border-border bg-card shadow-xs">
                              <button
                                type="button"
                                onClick={() => openPhoto(photo.id)}
                                aria-label={`Открыть в просмотрщике: ${label}, ${uploaderText}, ${timeText}`}
                                className="group relative block aspect-[4/3] w-full overflow-hidden bg-muted outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                                data-testid="admin-photo-thumb"
                              >
                                {/* Превью из приватного хранилища /api/files: next/image не нужен. */}
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={photo.thumbnailUrl}
                                  alt={`${label} — ${uploaderText}`}
                                  loading="lazy"
                                  className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                                />
                              </button>
                              <figcaption className="space-y-0.5 border-t border-border/70 px-3 py-2 text-sm">
                                <p className="truncate font-medium text-foreground" title={uploaderText}>
                                  {uploaderText}
                                </p>
                                <time dateTime={photo.createdAt} className="block text-xs tabular-nums text-muted-foreground">
                                  {timeText}
                                </time>
                              </figcaption>
                            </figure>
                          </li>
                        )
                      })}
                    </ul>
                  ) : (
                    <p className="rounded-xl border border-dashed border-border bg-background-secondary/40 px-4 py-3 text-sm text-muted-foreground">
                      {stageMissing
                        ? `Фото «${STAGE_META[stage].title.toLowerCase()}» обязательны по виду работ, но ещё не загружены.`
                        : `Фото «${STAGE_META[stage].title.toLowerCase()}» пока не загружены.`}
                    </p>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </CardContent>

      <InlineDocumentViewerDialog files={viewerFiles} index={viewerIndex} onIndexChange={setViewerIndex} />
    </Card>
  )
}
