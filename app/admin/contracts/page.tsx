"use client"

import { useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, Download, Eye, FileText, Plus, Search } from "lucide-react"
import { InlineDocumentViewerDialog, type InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/ui/page-header"
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"

type Doc = {
  id: string
  title: string
  type: string
  fileName: string
  mimeType?: string | null
  createdAt: string
  tenantId: string
  downloadUrl: string
}
type TenantOption = { id: string; firstName: string; lastName: string; companyName?: string }

const PAGE_SIZE = 25

const DOC_TYPE_LABELS: Record<string, string> = {
  CONTRACT: "Договор",
  ACT: "Акт",
  INVOICE: "Счёт",
}

export default function AdminDocumentsPage() {
  const [documents, setDocuments] = useState<Doc[]>([])
  const [tenants, setTenants] = useState<TenantOption[]>([])
  const [canDelete, setCanDelete] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const [page, setPage] = useState(1)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [title, setTitle] = useState("")
  const [type, setType] = useState("CONTRACT")
  const [tenantId, setTenantId] = useState("")
  const [errorMessage, setErrorMessage] = useState("")
  const [isLoading, setIsLoading] = useState(true)
  const [previewIndex, setPreviewIndex] = useState<number | null>(null)

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return documents
    return documents.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) ||
        doc.fileName.toLowerCase().includes(q) ||
        (DOC_TYPE_LABELS[doc.type] ?? doc.type).toLowerCase().includes(q),
    )
  }, [documents, searchQuery])

  const totalPages = Math.max(1, Math.ceil(filteredDocuments.length / PAGE_SIZE))
  const safePage = Math.min(page, totalPages)
  const pageDocuments = filteredDocuments.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE)

  const viewerFiles = useMemo<InlineDocumentFile[]>(
    () =>
      pageDocuments.map((doc) => ({
        id: doc.id,
        url: doc.downloadUrl,
        title: doc.title,
        fileName: doc.fileName || null,
        name: doc.fileName || doc.title || "Документ.pdf",
        mimeType: doc.mimeType ?? "application/pdf",
      })),
    [pageDocuments],
  )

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

  async function load() {
    try {
      const docsRes = await fetch("/api/tenant-documents", { credentials: "include", cache: "no-store" })
      const docs = (await docsRes.json().catch(() => ({}))) as {
        documents?: Doc[]
        tenants?: TenantOption[]
        canDelete?: boolean
        error?: string
      }
      if (!docsRes.ok) {
        setErrorMessage(docs.error || "Не удалось загрузить документы.")
        return
      }
      setDocuments(docs.documents ?? [])
      setTenants(docs.tenants ?? [])
      setCanDelete(Boolean(docs.canDelete))
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  async function replacePdf(id: string, file: File) {
    const body = new FormData()
    body.set("file", file)
    const response = await fetch(`/api/admin/documents/${id}/replace`, { method: "POST", credentials: "include", body })
    if (!response.ok) {
      setErrorMessage("Не удалось заменить PDF.")
      return
    }
    await load()
  }

  async function handleUpload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const file = (event.currentTarget.elements.namedItem("file") as HTMLInputElement).files?.[0]
    if (!file) return
    const body = new FormData()
    body.set("title", title)
    body.set("type", type)
    body.set("tenantId", tenantId)
    body.set("file", file)
    const response = await fetch("/api/tenant-documents", { method: "POST", credentials: "include", body })
    if (!response.ok) {
      setErrorMessage("Не удалось загрузить PDF.")
      return
    }
    setTitle("")
    setUploadOpen(false)
    await load()
  }

  async function remove(id: string) {
    const response = await fetch(`/api/tenant-documents/${id}`, { method: "DELETE", credentials: "include" })
    if (!response.ok) {
      setErrorMessage("Не удалось удалить документ.")
      return
    }
    await load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Документы"
        description="PDF для арендатора: договор, акт, счёт. Сортировка по дате."
        actions={
          <Button type="button" onClick={() => setUploadOpen(true)}>
            <Plus className="size-4" aria-hidden="true" />
            Загрузить документ
          </Button>
        }
      />

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            type="search"
            aria-label="Поиск документов"
            placeholder="Поиск по названию, файлу или типу…"
            className="pl-10"
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value)
              setPage(1)
            }}
          />
        </div>
        {!isLoading ? (
          <p className="text-sm text-muted-foreground tabular-nums" aria-live="polite">
            Найдено документов: <span className="font-medium text-foreground">{filteredDocuments.length}</span>
          </p>
        ) : null}
      </div>

      {errorMessage ? <p className="text-sm text-destructive" role="alert">{errorMessage}</p> : null}

      {isLoading && documents.length === 0 ? (
        <ListRowsSkeleton rows={4} label="Загрузка документов" />
      ) : filteredDocuments.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {searchQuery.trim() ? "Документов по запросу не найдено." : "Документов пока нет."}
        </p>
      ) : (
        <ul className="space-y-3">
          {pageDocuments.map((doc, index) => (
            <li key={doc.id} className="flex flex-col gap-3 rounded-xl border border-border bg-card px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => setPreviewIndex(index)}
                className="flex min-h-11 min-w-0 flex-1 items-start gap-3 text-left outline-none transition-colors hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <FileText className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block break-words font-medium underline-offset-4 hover:underline">{doc.title}</span>
                  <span className="block text-sm text-muted-foreground tabular-nums">
                    {DOC_TYPE_LABELS[doc.type] ?? doc.type} · {new Date(doc.createdAt).toLocaleString("ru-RU")} · {doc.fileName}
                  </span>
                </span>
              </button>
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => setPreviewIndex(index)}>
                  <Eye aria-hidden="true" />
                  Просмотр
                </Button>
                <Button type="button" variant="outline" onClick={() => void downloadBlob(doc.downloadUrl, doc.fileName)}>
                  <Download aria-hidden="true" />
                  Скачать
                </Button>
                <Button type="button" variant="outline" onClick={() => {
                  const input = document.getElementById(`replace-${doc.id}`) as HTMLInputElement | null
                  input?.click()
                }}>Заменить</Button>
                <input id={`replace-${doc.id}`} type="file" accept="application/pdf" className="hidden" onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void replacePdf(doc.id, file)
                }} />
                {canDelete ? (
                  <Button type="button" variant="outline" onClick={() => void remove(doc.id)}>Удалить</Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {totalPages > 1 ? (
        <nav aria-label="Страницы списка документов" className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="outline" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
            <ChevronLeft className="size-4" aria-hidden="true" />
            Назад
          </Button>
          <span className="text-sm text-muted-foreground tabular-nums">
            Страница {safePage} из {totalPages}
          </span>
          <Button type="button" variant="outline" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}>
            Далее
            <ChevronRight className="size-4" aria-hidden="true" />
          </Button>
        </nav>
      ) : null}

      <Sheet open={uploadOpen} onOpenChange={setUploadOpen}>
        <SheetContent side="right" className="flex w-full max-w-md flex-col gap-0 overflow-hidden p-0">
          <SheetHeader className="border-b border-border/70 px-5 py-4">
            <SheetTitle>Загрузить документ</SheetTitle>
            <SheetDescription>PDF станет доступен выбранному арендатору в его личном кабинете.</SheetDescription>
          </SheetHeader>
          <form onSubmit={handleUpload} className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <div className="grid gap-1.5">
                <Label htmlFor="title">Название</Label>
                <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} required />
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="type">Тип</Label>
                <select id="type" className="select-native w-full" value={type} onChange={(e) => setType(e.target.value)}>
                  <option value="CONTRACT">Договор</option>
                  <option value="ACT">Акт</option>
                  <option value="INVOICE">Счёт</option>
                </select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="tenantId">Арендатор</Label>
                <select id="tenantId" className="select-native w-full" value={tenantId} onChange={(e) => setTenantId(e.target.value)} required>
                  <option value="">Выберите</option>
                  {tenants.map((tenant) => (
                    <option key={tenant.id} value={tenant.id}>
                      {`${tenant.firstName} ${tenant.lastName}`.trim()}
                      {tenant.companyName ? ` · ${tenant.companyName}` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid gap-1.5">
                <Label htmlFor="file">PDF-файл</Label>
                <Input id="file" name="file" type="file" accept="application/pdf" required />
              </div>
            </div>
            <div className="flex gap-2 border-t border-border/70 px-5 py-3">
              <Button type="submit" className="flex-1 sm:flex-none">Загрузить</Button>
              <Button type="button" variant="outline" onClick={() => setUploadOpen(false)}>Отмена</Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>

      <InlineDocumentViewerDialog files={viewerFiles} index={previewIndex} onIndexChange={setPreviewIndex} />
    </div>
  )
}
