"use client"

import { useEffect, useState } from "react"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { formatFileSize } from "./mail-shared"

type PublishedMail = {
  id: string
  subject: string
  publishedAt: string
  text: string | null
  attachments: Array<{ id: string; fileName: string; size: number; downloadUrl: string }>
}

/** Письма, которые управляющая компания явно опубликовала арендатору. Без публикаций блок не показывается. */
export function PublishedMailPanel() {
  const [items, setItems] = useState<PublishedMail[]>([])
  const [error, setError] = useState("")

  useEffect(() => {
    void (async () => {
      const result = await requestJson<{ items?: PublishedMail[] }>("/api/tenant/published-mail")
      if (result.ok) setItems(result.data.items ?? [])
    })()
  }, [])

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
          <li key={item.id} className="rounded-xl border border-border px-4 py-3">
            <p className="font-medium break-words">{item.subject}</p>
            <p className="text-sm text-muted-foreground">{new Date(item.publishedAt).toLocaleString("ru-RU")}</p>
            {item.text ? <p className="mt-2 whitespace-pre-wrap break-words text-sm">{item.text}</p> : null}
            {item.attachments.length > 0 ? (
              <ul className="mt-2 space-y-2">
                {item.attachments.map((file) => (
                  <li key={file.id} className="flex items-center justify-between gap-3 text-sm">
                    <span className="min-w-0 break-words">
                      {file.fileName} <span className="text-muted-foreground tabular-nums">({formatFileSize(file.size)})</span>
                    </span>
                    <Button type="button" variant="outline" className="min-h-11" onClick={() => void download(file.downloadUrl, file.fileName)}>
                      Скачать
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  )
}
