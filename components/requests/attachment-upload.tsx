'use client'

import { useState, type ChangeEvent } from 'react'
import { Upload } from 'lucide-react'
import type { RequestAttachmentItem } from './request-attachments'

// Дозагрузка фото и документов в карточке заявки: автор добавляет то, что не приложил при создании.
// Тип и размер окончательно проверяет сервер (POST /api/requests/[id]/attachments).
const ACCEPT =
  'image/jpeg,image/png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.jpg,.jpeg,.png,.pdf,.docx'

export function AttachmentUpload({
  requestId,
  onUploaded,
}: {
  requestId: string
  onUploaded: (attachment: RequestAttachmentItem) => void
}) {
  const [busy, setBusy] = useState(false)
  const [errors, setErrors] = useState<string[]>([])

  const handleChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (files.length === 0) return
    setBusy(true)
    setErrors([])
    const failed: string[] = []
    for (const file of files) {
      const form = new FormData()
      form.append('file', file)
      try {
        const response = await fetch(`/api/requests/${requestId}/attachments`, { method: 'POST', body: form })
        const data = (await response.json().catch(() => ({}))) as { attachment?: RequestAttachmentItem; error?: string }
        if (response.ok && data.attachment) onUploaded(data.attachment)
        else failed.push(`«${file.name}»: ${data.error || 'не удалось загрузить'}`)
      } catch {
        failed.push(`«${file.name}»: не удалось загрузить`)
      }
    }
    setErrors(failed)
    setBusy(false)
  }

  return (
    <div className="mt-4 space-y-2">
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-primary hover:underline">
        <Upload className="h-4 w-4" />
        {busy ? 'Загрузка…' : 'Добавить фото или документ'}
        <input
          type="file"
          multiple
          className="sr-only"
          accept={ACCEPT}
          disabled={busy}
          onChange={(event) => void handleChange(event)}
          data-testid="request-attachment-upload"
        />
      </label>
      <p className="text-xs text-muted-foreground">JPG, PNG, PDF или DOCX, до 10 МБ, не больше 10 файлов в заявке</p>
      {errors.length > 0 ? (
        <ul className="space-y-1 text-sm text-destructive" role="alert">
          {errors.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
