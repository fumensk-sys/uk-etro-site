'use client'

import { useRef, useState } from 'react'
import type { RequestAttachmentItem } from './request-attachments'
import {
  createUploadItem,
  FilePicker,
  MAX_FILES,
  uploadFile,
  UploadList,
  validateIncoming,
  type UploadItem,
} from '@/components/tenant/upload'

// Дозагрузка фото и документов в карточке заявки: автор добавляет то, что не приложил при создании.
// Тип и размер окончательно проверяет сервер (POST /api/requests/[id]/attachments).
export function AttachmentUpload({
  requestId,
  onUploaded,
  existingCount = 0,
}: {
  requestId: string
  onUploaded: (attachment: RequestAttachmentItem) => void
  /** Сколько вложений уже в заявке: от этого зависит, сколько ещё можно добавить. */
  existingCount?: number
}) {
  const [items, setItems] = useState<UploadItem[]>([])
  const [problems, setProblems] = useState<string[]>([])
  const running = useRef(false)

  const patch = (key: string, change: Partial<UploadItem>) =>
    setItems((current) => current.map((item) => (item.key === key ? { ...item, ...change } : item)))

  const send = async (item: UploadItem) => {
    patch(item.key, { status: 'uploading', progress: 0, error: undefined })
    const result = await uploadFile<{ attachment?: RequestAttachmentItem }>(
      `/api/requests/${requestId}/attachments`,
      item.file,
      (progress) => patch(item.key, { progress }),
    )
    if (result.ok && result.data.attachment) {
      onUploaded(result.data.attachment)
      setItems((current) => current.filter((entry) => entry.key !== item.key))
      return
    }
    patch(item.key, { status: 'failed', error: result.ok ? 'не удалось загрузить' : result.error })
  }

  const sendAll = async (queue: UploadItem[]) => {
    if (running.current) return
    running.current = true
    for (const item of queue) await send(item)
    running.current = false
  }

  const pick = (files: File[]) => {
    const { accepted, problems: found } = validateIncoming(files, existingCount + items.length)
    setProblems(found)
    if (accepted.length === 0) return
    const created = accepted.map(createUploadItem)
    setItems((current) => [...current, ...created])
    void sendAll(created)
  }

  const busy = items.some((item) => item.status === 'uploading')
  const left = Math.max(MAX_FILES - existingCount - items.length, 0)

  return (
    <div className="mt-5 space-y-3" data-testid="request-attachment-upload-block">
      <p className="text-sm font-medium">Добавить фото или документ</p>
      <FilePicker
        compact
        onPick={pick}
        disabled={left === 0}
        filesTestId="request-attachment-upload"
        hint={
          left === 0
            ? `В заявке уже ${MAX_FILES} файлов: больше приложить нельзя.`
            : `JPG, PNG, PDF или DOCX, до 10 МБ. Можно добавить ещё ${left} из ${MAX_FILES}.`
        }
      />
      <UploadList
        items={items}
        busy={busy}
        onRetry={(key) => {
          const item = items.find((entry) => entry.key === key)
          if (item) void sendAll([item])
        }}
        onRemove={(key) => setItems((current) => current.filter((entry) => entry.key !== key))}
      />
      {problems.length > 0 ? (
        <ul className="space-y-1 text-sm text-destructive" role="alert">
          {problems.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
