"use client"

import { useMemo } from "react"
import {
  InlineDocumentViewerDialog,
  type InlineDocumentFile,
} from "@/components/documents/inline-document-viewer"
import { resolveInlineViewerKind } from "@/lib/documents/file-kind"

// Единый предпросмотр файлов без скачивания (ТЗ 3.1.4 и 3.4): PDF, DOCX, XLSX/XLS/CSV и изображения
// открываются локально через InlineDocumentViewerDialog; активные типы (SVG, HTML) не рендерятся.
export type PreviewKind = "image" | "pdf" | "docx" | "spreadsheet" | "other"

export type PreviewFile = {
  id: string
  url: string
  name: string
  title?: string | null
  fileName?: string | null
  kind: PreviewKind
  mimeType?: string | null
  size?: number | null
}

export function previewKindOf(name: string, hint?: string | null, mime?: string | null): PreviewKind {
  const kind = resolveInlineViewerKind({ fileName: name, hint, mimeType: mime })
  return kind === "unsupported" ? "other" : kind
}

/**
 * Диалог просмотра файлов: обёртка над единым InlineDocumentViewerDialog с сохранением
 * прежнего контракта `files / index / onIndexChange` для заявок и платных работ.
 */
export function FilePreviewDialog({
  files,
  index,
  onIndexChange,
}: {
  files: PreviewFile[]
  index: number | null
  onIndexChange: (index: number | null) => void
}) {
  const items = useMemo<InlineDocumentFile[]>(
    () =>
      files.map((file) => ({
        id: file.id,
        url: file.url,
        name: file.name,
        title: file.title,
        fileName: file.fileName ?? file.name,
        mimeType: file.mimeType,
        size: file.size,
        hint: file.kind === "image" ? "image" : undefined,
      })),
    [files],
  )

  return <InlineDocumentViewerDialog files={items} index={index} onIndexChange={onIndexChange} />
}
