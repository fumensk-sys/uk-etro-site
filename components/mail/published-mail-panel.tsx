"use client"

import { useEffect, useMemo, useState } from "react"
import { Download, Eye, Paperclip } from "lucide-react"
import { InlineDocumentViewerDialog, type InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { formatFileSize } from "./mail-shared"

type PublishedMail = {
  id: string
  subject: string
  publishedAt: string
  text: string | null
  attachments: Array<{ id: string; fileName: string; size: number; mimeType?: string | null; downloadUrl: string }>
}

/** Письма, которые управляющая компания явно опубликовала арендатору. Без публикаций блок не показывается. */
export function PublishedMailPanel() {
  const [items, setItems] = useState<PublishedMail[]>([])
  const [error, setError] = useState("")
  const [viewerIndex, setViewerIndex] = useState<number | null>(null)

  useEffect(() => {
    void (async () => {
      const result = await requestJson<{ items?: PublishedMail[] }>("/api/tenant/published-mail")
      if (result.ok) setItems(result.data.items ?? [])
    })()
  }, [])

  const allFiles = useMemo<InlineDocumentFile[]>(
    () =>
      items.flatMap((item) =>
        item.attachments.map((file) => ({
          id: `${item.id}:${file.id}`,
          url: file.downloadUrl,
          name: file.fileName,
          mimeType: file.mimeType,
          size: file.size,
        })),
      ),
    [items],
  )

  async function download(url: string, fileName: string) {
    setError("")
    const response = await fetch(url, { credentials: "include", cache: "no-store" })
    if (!response.ok) {
      setError("Не удалось скачать файл. Возможно, публикация отозвана.")
      return
    }
    const objectUrl = URL.createObjectURL(await response.blob())
    const link = document.createElement("a")
    link.href = objectUrl
    link.download = fileName
    link.click()
    URL.revokeObjectURL(objectUrl)
  }

  if (items.length === 0) return null

  return (
    <section className="mt-8 space-y-3" aria-labelledby="published-mail-title">
      <h2 id="published-mail-title" className="font-display text-2xl text-foreground">
        Сообщения от управляющей компании
      </h2>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <ul className="space-y-3">
        {items.map((item) => (
          <li key={item.id} className="rounded-xl border border-border bg-card px-4 py-3">
            <p className="break-words font-medium">{item.subject}</p>
            <p className="text-sm text-muted-foreground tabular-nums">{new Date(item.publishedAt).toLocaleString("ru-RU")}</p>
            {item.text ? <p className="mt-2 whitespace-pre-wrap break-words text-sm">{item.text}</p> : null}
            {item.attachments.length > 0 ? (
              <ul className="mt-3 space-y-2">
                {item.attachments.map((file) => {
                  const idx = allFiles.findIndex((entry) => entry.id === `${item.id}:${file.id}`)
                  return (
                    <li
                      key={file.id}
                      className="flex flex-col gap-2 rounded-lg border border-border/70 bg-background px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between"
                    >
                      <button
                        type="button"
                        onClick={() => idx >= 0 && setViewerIndex(idx)}
                        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 text-left outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="min-w-0 break-words font-medium underline-offset-4 hover:underline">
                          {file.fileName}{" "}
                          <span className="font-normal text-muted-foreground tabular-nums">({formatFileSize(file.size)})</span>
                        </span>
                      </button>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11"
                          onClick={() => idx >= 0 && setViewerIndex(idx)}
                          aria-label={`Просмотр: ${file.fileName}`}
                        >
                          <Eye aria-hidden="true" />
                          Просмотр
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          className="min-h-11"
                          onClick={() => void download(file.downloadUrl, file.fileName)}
                          aria-label={`Скачать: ${file.fileName}`}
                        >
                          <Download aria-hidden="true" />
                          Скачать
                        </Button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
      <InlineDocumentViewerDialog files={allFiles} index={viewerIndex} onIndexChange={setViewerIndex} />
    </section>
  )
}
