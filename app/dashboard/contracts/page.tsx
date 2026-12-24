"use client"

import { useEffect, useId, useMemo, useState } from "react"
import { Download, Eye, FileText } from "lucide-react"
import { InlineDocumentViewerDialog, type InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import { EdoDocumentsPanel } from "@/components/edo/edo-documents-panel"
import { useTenantFeatures } from "@/components/tenant/tenant-features-context"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Label } from "@/components/ui/label"
import { SlidingTabs } from "@/components/ui/motion"
import { PageHeader } from "@/components/ui/page-header"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"

type Doc = {
  id: string
  title: string
  type: string
  fileName: string
  mimeType?: string | null
  createdAt: string
  downloadUrl: string
}
type DocsTab = "portal" | "edo"

const DOC_TYPE_LABELS: Record<string, string> = {
  CONTRACT: "Договор",
  ACT: "Акт",
  INVOICE: "Счёт",
}

export default function TenantDocumentsPage() {
  const { edoSbis } = useTenantFeatures()
  const typeSelectId = useId()
  const [activeTab, setActiveTab] = useState<DocsTab>("portal")
  const [documents, setDocuments] = useState<Doc[]>([])
  const [type, setType] = useState("ALL")
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)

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
        const data = (await response.json().catch(() => ({}))) as { documents?: Doc[]; error?: string }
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

  const viewerFiles = useMemo<InlineDocumentFile[]>(
    () =>
      visible.map((doc) => ({
        id: doc.id,
        url: doc.downloadUrl,
        title: doc.title,
        fileName: doc.fileName || null,
        name: doc.fileName || doc.title || "Документ.pdf",
        mimeType: doc.mimeType ?? "application/pdf",
      })),
    [visible],
  )

  return (
    <div className="space-y-6">
      <PageHeader
        title="Документы"
        description={
          edoSbis
            ? "Договоры, акты, счета и электронные документы из СБИС."
            : "Договоры, акты и счета. Новые сверху."
        }
      />

      {edoSbis ? (
        <SlidingTabs
          ariaCurrent="true"
          activeId={activeTab}
          items={[
            { id: "portal", label: "Документы УК" },
            { id: "edo", label: "ЭДО (СБИС)" },
          ]}
          onSelect={(next) => setActiveTab(next as DocsTab)}
        />
      ) : null}

      {activeTab === "edo" && edoSbis ? (
        <EdoDocumentsPanel scope="tenant" />
      ) : (
        <div className="space-y-4">
          <div className="max-w-xs space-y-1.5">
            <Label htmlFor={typeSelectId} className="text-sm text-muted-foreground">
              Тип документа
            </Label>
            <select
              id={typeSelectId}
              className="select-native w-full"
              value={type}
              onChange={(e) => setType(e.target.value)}
            >
              <option value="ALL">Все типы</option>
              <option value="CONTRACT">Договор</option>
              <option value="ACT">Акт</option>
              <option value="INVOICE">Счёт</option>
            </select>
          </div>
          {errorMessage ? (
            <p className="text-sm text-destructive" role="alert">
              {errorMessage}
            </p>
          ) : null}
          {isLoading && documents.length === 0 ? <ListRowsSkeleton rows={4} label="Загрузка документов" /> : null}
          {!isLoading && !errorMessage && visible.length === 0 ? (
            <Empty className="border bg-card">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <FileText aria-hidden="true" />
                </EmptyMedia>
                <EmptyTitle>Документов пока нет</EmptyTitle>
                <EmptyDescription>Договоры, акты и счета появятся здесь после загрузки управляющей компанией.</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : null}
          <ul className="space-y-3">
            {visible.map((doc, index) => (
              <li
                key={doc.id}
                className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <button
                  type="button"
                  onClick={() => setPreviewIndex(index)}
                  className="flex min-h-11 min-w-0 flex-1 items-start gap-3 text-left outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <FileText className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block break-words font-medium underline-offset-4 hover:underline">{doc.title}</span>
                    <span className="block text-sm text-muted-foreground tabular-nums">
                      {DOC_TYPE_LABELS[doc.type] ?? doc.type} · {new Date(doc.createdAt).toLocaleString("ru-RU")}
                    </span>
                  </span>
                </button>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" className="min-h-11" onClick={() => setPreviewIndex(index)}>
                    <Eye aria-hidden="true" />
                    Просмотр
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11"
                    onClick={() => void downloadBlob(doc.downloadUrl, doc.fileName)}
                  >
                    <Download aria-hidden="true" />
                    Скачать
                  </Button>
                </div>
              </li>
            ))}
          </ul>
          <InlineDocumentViewerDialog files={viewerFiles} index={previewIndex} onIndexChange={setPreviewIndex} />
        </div>
      )}
    </div>
  )
}
