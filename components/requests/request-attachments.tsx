'use client'

import { useState } from 'react'
import { FileText, Paperclip } from 'lucide-react'

// Вложения заявки (ТЗ 4.2 и 3.1.4): фото — миниатюры с просмотром, документы PDF и DOCX — ссылки.
// Файлы отдаёт маршрут заявки с проверкой прав, публичных адресов нет.
export type RequestAttachmentItem = {
  id: string
  fileUrl: string
  fileName: string
  kind?: 'image' | 'document'
}

export function RequestAttachments({ attachments }: { attachments: RequestAttachmentItem[] }) {
  const [lightbox, setLightbox] = useState<RequestAttachmentItem | null>(null)
  if (attachments.length === 0) return null

  const images = attachments.filter((item) => item.kind !== 'document')
  const documents = attachments.filter((item) => item.kind === 'document')

  return (
    <div className="mt-6 space-y-5" data-testid="request-attachments">
      {images.length > 0 ? (
        <div>
          <p className="mb-3 flex items-center gap-2 text-sm font-medium">
            <Paperclip className="h-4 w-4 text-muted-foreground" />
            Фотографии ({images.length})
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            {images.map((image) => (
              <button
                type="button"
                key={image.id}
                className="group relative block aspect-square overflow-hidden rounded-xl border bg-muted"
                title={image.fileName}
                aria-label={`Открыть фото ${image.fileName}`}
                onClick={() => setLightbox(image)}
                data-testid="request-photo"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={image.fileUrl}
                  alt={image.fileName}
                  className="h-full w-full object-cover transition-transform group-hover:scale-105"
                  loading="lazy"
                />
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {documents.length > 0 ? (
        <div>
          <p className="mb-3 flex items-center gap-2 text-sm font-medium">
            <FileText className="h-4 w-4 text-muted-foreground" />
            Документы ({documents.length})
          </p>
          <ul className="space-y-2">
            {documents.map((document) => (
              <li key={document.id}>
                <a
                  href={document.fileUrl}
                  download={document.fileName}
                  className="flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted"
                  data-testid="request-document"
                >
                  <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{document.fileName}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {lightbox ? (
        <button
          type="button"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          aria-label="Закрыть просмотр фото"
          onClick={() => setLightbox(null)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightbox.fileUrl} alt={lightbox.fileName} className="max-h-full max-w-full object-contain" />
        </button>
      ) : null}
    </div>
  )
}
