'use client'

import { useMemo, useState } from 'react'
import { Download, Eye, FileText, Paperclip } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { FilePreviewDialog, previewKindOf, type PreviewFile } from '@/components/tenant/file-preview'

// Вложения заявки (ТЗ 4.2 и 3.1.4): фото, PDF, DOCX и таблицы открываются во встроенном просмотрщике
// без скачивания, кнопка «Скачать» остаётся рядом. Файлы отдаёт маршрут заявки с проверкой прав.
export type RequestAttachmentItem = {
  id: string
  fileUrl: string
  fileName: string
  kind?: 'image' | 'document'
}

function extensionLabel(name: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(name)
  return match ? match[1]!.toUpperCase() : 'Файл'
}

export function RequestAttachments({ attachments }: { attachments: RequestAttachmentItem[] }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null)

  const files = useMemo<PreviewFile[]>(
    () =>
      attachments.map((item) => ({
        id: item.id,
        url: item.fileUrl,
        name: item.fileName,
        kind: previewKindOf(item.fileName, item.kind),
      })),
    [attachments],
  )

  const previewable = files

  if (attachments.length === 0) return null

  const indexOf = (file: PreviewFile) => previewable.findIndex((item) => item.id === file.id)
  const images = files.filter((file) => file.kind === 'image')
  const documents = files.filter((file) => file.kind !== 'image')

  return (
    <div className="mt-6 space-y-6" data-testid="request-attachments">
      {images.length > 0 ? (
        <div>
          <p className="mb-3 flex items-center gap-2 text-sm font-medium">
            <Paperclip className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Фотографии ({images.length})
          </p>
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {images.map((file) => (
              <li key={file.id}>
                <button
                  type="button"
                  className="group relative block aspect-[4/3] w-full overflow-hidden rounded-xl border bg-muted outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  title={file.name}
                  aria-label={`Открыть фото ${file.name}`}
                  onClick={() => setOpenIndex(indexOf(file))}
                  data-testid="request-photo"
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={file.url}
                    alt={file.name}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                    loading="lazy"
                  />
                  <span className="absolute inset-x-0 bottom-0 truncate bg-background/90 px-2 py-1 text-left text-xs backdrop-blur-md">
                    {file.name}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {documents.length > 0 ? (
        <div>
          <p className="mb-3 flex items-center gap-2 text-sm font-medium">
            <FileText className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
            Документы ({documents.length})
          </p>
          <ul className="space-y-2">
            {documents.map((file) => (
              <li
                key={file.id}
                className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-3 py-2"
                data-testid="request-document"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(indexOf(file))}
                  className="flex min-h-11 min-w-0 flex-1 basis-40 items-center gap-3 rounded-lg text-left outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <FileText className="h-5 w-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium underline-offset-4 hover:underline">{file.name}</span>
                    <span className="text-xs text-muted-foreground">{extensionLabel(file.name)}</span>
                  </span>
                </button>
                <span className="flex gap-2">
                  <Button type="button" variant="outline" className="min-h-11" onClick={() => setOpenIndex(indexOf(file))}>
                    <Eye aria-hidden="true" /> Просмотр
                  </Button>
                  <Button asChild variant="outline" className="min-h-11">
                    <a href={file.url} download={file.name}>
                      <Download aria-hidden="true" /> Скачать
                    </a>
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <FilePreviewDialog files={previewable} index={openIndex} onIndexChange={setOpenIndex} />
    </div>
  )
}
