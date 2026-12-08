"use client"

import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/ui/page-header"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"

type Doc = { id: string; title: string; type: string; fileName: string; createdAt: string; tenantId: string; downloadUrl: string }
type UserRow = { id: string; firstName: string; lastName: string; role: string }

export default function AdminDocumentsPage() {
  const [documents, setDocuments] = useState<Doc[]>([])
  const [tenants, setTenants] = useState<UserRow[]>([])
  const [title, setTitle] = useState("")
  const [type, setType] = useState("CONTRACT")
  const [tenantId, setTenantId] = useState("")
  const [errorMessage, setErrorMessage] = useState("")
  const [isLoading, setIsLoading] = useState(true)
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
      const [docsRes, usersRes] = await Promise.all([
        fetch("/api/tenant-documents", { credentials: "include", cache: "no-store" }),
        fetch("/api/users", { credentials: "include", cache: "no-store" }),
      ])
      const docs = await docsRes.json().catch(() => ({})) as { documents?: Doc[]; error?: string }
      const users = await usersRes.json().catch(() => ({})) as { users?: UserRow[] }
      if (!docsRes.ok) {
        setErrorMessage(docs.error || "Не удалось загрузить документы.")
        return
      }
      setDocuments(docs.documents ?? [])
      setTenants((users.users ?? []).filter((user) => user.role === "TENANT"))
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
    await load()
  }

  async function remove(id: string) {
    await fetch(`/api/tenant-documents/${id}`, { method: "DELETE", credentials: "include" })
    await load()
  }

  return (
    <div className="space-y-8">
      <PageHeader
        title="Документы"
        description="PDF для арендатора: договор, акт, счёт. Сортировка по дате."
      />
      <form onSubmit={handleUpload} className="grid max-w-xl gap-4 rounded-2xl border border-border p-6">
        <div className="grid gap-2">
          <Label htmlFor="title">Название</Label>
          <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="type">Тип</Label>
          <select id="type" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="CONTRACT">Договор</option>
            <option value="ACT">Акт</option>
            <option value="INVOICE">Счёт</option>
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="tenantId">Арендатор</Label>
          <select id="tenantId" className="h-10 rounded-md border border-input bg-background px-3 text-sm" value={tenantId} onChange={(e) => setTenantId(e.target.value)} required>
            <option value="">Выберите</option>
            {tenants.map((tenant) => (
              <option key={tenant.id} value={tenant.id}>{tenant.firstName} {tenant.lastName}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="file">PDF</Label>
          <Input id="file" name="file" type="file" accept="application/pdf" required />
        </div>
        <Button type="submit">Загрузить</Button>
      </form>
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
      {isLoading && documents.length === 0 ? (
        <ListRowsSkeleton rows={4} label="Загрузка документов" />
      ) : (
        <ul className="space-y-3">
          {documents.map((doc) => (
          <li key={doc.id} className="flex items-center justify-between rounded-xl border border-border px-4 py-3">
            <div>
              <p className="font-medium">{doc.title}</p>
              <p className="text-sm text-muted-foreground">{doc.type} · {new Date(doc.createdAt).toLocaleString("ru-RU")} · {doc.fileName}</p>
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => void downloadBlob(doc.downloadUrl, doc.fileName)}>Скачать</Button>
              <Button type="button" variant="outline" onClick={() => {
                const input = document.getElementById(`replace-${doc.id}`) as HTMLInputElement | null
                input?.click()
              }}>Заменить</Button>
              <input id={`replace-${doc.id}`} type="file" accept="application/pdf" className="hidden" onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void replacePdf(doc.id, file)
              }} />
              <Button type="button" variant="outline" onClick={() => void remove(doc.id)}>Удалить</Button>
            </div>
          </li>
        ))}
        </ul>
      )}
    </div>
  )
}
