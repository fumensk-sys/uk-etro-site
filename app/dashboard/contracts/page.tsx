"use client"

import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { PageHeader } from "@/components/ui/page-header"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"

type Doc = { id: string; title: string; type: string; fileName: string; createdAt: string; downloadUrl: string }

export default function TenantDocumentsPage() {
  const [documents, setDocuments] = useState<Doc[]>([])
  const [type, setType] = useState("ALL")
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")

  async function downloadBlob(url: string, fileName: string) {
    const response = await fetch(url, { credentials: "include", cache: "no-store" })
    if (!response.ok) {
      setErrorMessage("Не удалось скачать PDF.")
      return
    }
    const blob = await response.blob()
    const objectUrl = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = objectUrl
    link.download = fileName
    link.click()
    URL.revokeObjectURL(objectUrl)
  }

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch("/api/tenant-documents", { credentials: "include", cache: "no-store" })
        const data = await response.json().catch(() => ({})) as { documents?: Doc[]; error?: string }
        if (cancelled) return
        if (!response.ok) {
          setErrorMessage(data.error || "Не удалось загрузить документы.")
          return
        }
        setDocuments(data.documents ?? [])
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const visible = useMemo(
    () => (type === "ALL" ? documents : documents.filter((doc) => doc.type === type)),
    [documents, type],
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Документы"
        description="Договоры, акты и счета. Новые сверху."
      />
      <select className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={type} onChange={(e) => setType(e.target.value)}>
        <option value="ALL">Все типы</option>
        <option value="CONTRACT">Договор</option>
        <option value="ACT">Акт</option>
        <option value="INVOICE">Счёт</option>
      </select>
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
      {isLoading && documents.length === 0 ? <ListRowsSkeleton rows={4} label="Загрузка документов" /> : null}
      <ul className="space-y-3">
        {visible.map((doc) => (
          <li key={doc.id} className="flex items-center justify-between rounded-xl border border-border px-4 py-3">
            <div>
              <p className="font-medium">{doc.title}</p>
              <p className="text-sm text-muted-foreground">{doc.type} · {new Date(doc.createdAt).toLocaleString("ru-RU")}</p>
            </div>
            <Button type="button" variant="outline" onClick={() => void downloadBlob(doc.downloadUrl, doc.fileName)}>Скачать</Button>
          </li>
        ))}
      </ul>
    </div>
  )
}
