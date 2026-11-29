"use client"

import { useEffect, useState } from "react"
import { useParams } from "next/navigation"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

type UserRow = {
  id: string
  firstName: string
  lastName: string
  email: string
  phone: string | null
  role: string
  isActive: boolean
  premiseId?: string | null
}

type PremiseOption = { id: string; title: string }
type ContractRow = { id: string; tenantId: string; number: string; dateStart: string; dateEnd: string | null; status: string; premiseId: string }
type Doc = { id: string; title: string; fileName: string; tenantId: string; createdAt: string }
type RequestItem = { id: string; subject: string; status: string; authorId?: string; createdAt: string }

export default function AdminUserCardPage() {
  const params = useParams<{ id: string }>()
  const id = params.id
  const [user, setUser] = useState<UserRow | null>(null)
  const [premises, setPremises] = useState<PremiseOption[]>([])
  const [premiseId, setPremiseId] = useState("")
  const [contractForm, setContractForm] = useState({ number: "", dateStart: "", dateEnd: "" })
  const [contracts, setContracts] = useState<ContractRow[]>([])
  const [documents, setDocuments] = useState<Doc[]>([])
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [errorMessage, setErrorMessage] = useState("")
  const [profile, setProfile] = useState({ firstName: "", lastName: "", phone: "", email: "" })

  async function load() {
    const [usersRes, premisesRes, contractsRes, docsRes, requestsRes] = await Promise.all([
      fetch("/api/users", { credentials: "include", cache: "no-store" }),
      fetch("/api/helpdesk/premises", { credentials: "include", cache: "no-store" }),
      fetch("/api/admin/contracts", { credentials: "include", cache: "no-store" }),
      fetch("/api/tenant-documents", { credentials: "include", cache: "no-store" }),
      fetch("/api/requests", { credentials: "include", cache: "no-store" }),
    ])
    const users = (await usersRes.json().catch(() => ({}))) as { users?: UserRow[] }
    const found = (users.users ?? []).find((row) => row.id === id) ?? null
    setUser(found)
    if (found) {
      setProfile({ firstName: found.firstName, lastName: found.lastName, phone: found.phone ?? "", email: found.email })
      setPremiseId(found.premiseId ?? "")
    }
    const premisesData = (await premisesRes.json().catch(() => ({}))) as { premises?: PremiseOption[] }
    setPremises(premisesData.premises ?? [])
    const contractsData = (await contractsRes.json().catch(() => ({}))) as { contracts?: ContractRow[] }
    setContracts((contractsData.contracts ?? []).filter((row) => row.tenantId === id))
    const docsData = (await docsRes.json().catch(() => ({}))) as { documents?: Doc[] }
    setDocuments((docsData.documents ?? []).filter((row) => row.tenantId === id))
    const reqData = (await requestsRes.json().catch(() => ({}))) as { requests?: RequestItem[] }
    setRequests((reqData.requests ?? []).filter((row) => row.authorId === id))
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial fetch
    void load()
  }, [id])

  async function saveProfile() {
    const response = await fetch(`/api/users/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(profile),
    })
    if (!response.ok) setErrorMessage("Не удалось сохранить профиль.")
    else await load()
  }

  async function savePremise() {
    const response = await fetch(`/api/users/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ premiseId: premiseId || null }),
    })
    if (!response.ok) setErrorMessage("Не удалось сохранить помещение.")
    else await load()
  }

  async function createContract() {
    if (!premiseId || !contractForm.number || !contractForm.dateStart) {
      setErrorMessage("Для договора нужны помещение, номер и дата начала.")
      return
    }
    const response = await fetch("/api/admin/contracts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        tenantId: id,
        premiseId,
        number: contractForm.number,
        dateStart: contractForm.dateStart,
        dateEnd: contractForm.dateEnd || null,
      }),
    })
    if (!response.ok) setErrorMessage("Не удалось сохранить договор.")
    else {
      setContractForm({ number: "", dateStart: "", dateEnd: "" })
      await load()
    }
  }

  async function archiveContract(contractId: string) {
    await fetch(`/api/admin/contracts/${contractId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ status: "ARCHIVED" }),
    })
    await load()
  }

  async function uploadDocument(file: File) {
    const body = new FormData()
    body.set("title", file.name)
    body.set("type", "CONTRACT")
    body.set("tenantId", id)
    body.set("file", file)
    const response = await fetch("/api/tenant-documents", { method: "POST", credentials: "include", body })
    if (!response.ok) setErrorMessage("Не удалось загрузить PDF.")
    else await load()
  }

  async function deactivate() {
    const response = await fetch(`/api/users/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ isActive: false }),
    })
    if (!response.ok) setErrorMessage("Не удалось деактивировать.")
    else await load()
  }

  if (!user) {
    return <p className="p-6 text-sm text-muted-foreground">Пользователь не найден.</p>
  }

  return (
    <div className="space-y-6">
      <Link href="/admin/users" className="text-sm text-muted-foreground hover:text-foreground">
        ← К списку
      </Link>
      <h1 className="font-display text-3xl text-foreground">
        {user.firstName} {user.lastName}
      </h1>
      <p className="text-sm text-muted-foreground">
        {user.role} · {user.isActive ? "активен" : "деактивирован"}
      </p>
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}

      <section className="grid w-full min-w-0 max-w-xl gap-3 rounded-2xl border border-border p-6">
        <h2 className="font-medium">Профиль</h2>
        <Label htmlFor="user-first-name">Имя</Label>
        <Input id="user-first-name" value={profile.firstName} onChange={(e) => setProfile({ ...profile, firstName: e.target.value })} />
        <Label htmlFor="user-last-name">Фамилия</Label>
        <Input id="user-last-name" value={profile.lastName} onChange={(e) => setProfile({ ...profile, lastName: e.target.value })} />
        <Label htmlFor="user-phone">Телефон</Label>
        <Input id="user-phone" type="tel" value={profile.phone} onChange={(e) => setProfile({ ...profile, phone: e.target.value })} />
        <Label htmlFor="user-email">Электронная почта</Label>
        <Input id="user-email" type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} />
        <Button type="button" onClick={() => void saveProfile()}>
          Сохранить профиль
        </Button>
      </section>

      {user.role === "TENANT" ? (
        <>
          <section className="grid w-full min-w-0 max-w-xl gap-3 rounded-2xl border border-border p-6">
            <h2 className="font-medium">Помещение</h2>
            <select
              className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm"
              value={premiseId}
              onChange={(e) => setPremiseId(e.target.value)}
            >
              <option value="">Не привязано</option>
              {premises.map((premise) => (
                <option key={premise.id} value={premise.id}>
                  {premise.title}
                </option>
              ))}
            </select>
            <Button type="button" onClick={() => void savePremise()}>
              Сохранить привязку
            </Button>
          </section>

          <section className="grid w-full min-w-0 max-w-xl gap-3 rounded-2xl border border-border p-6">
            <h2 className="font-medium">Договор</h2>
            <Input
              placeholder="Номер"
              value={contractForm.number}
              onChange={(e) => setContractForm({ ...contractForm, number: e.target.value })}
            />
            <Input type="date" value={contractForm.dateStart} onChange={(e) => setContractForm({ ...contractForm, dateStart: e.target.value })} />
            <Input type="date" value={contractForm.dateEnd} onChange={(e) => setContractForm({ ...contractForm, dateEnd: e.target.value })} />
            <Button type="button" variant="outline" onClick={() => void createContract()}>
              Создать договор
            </Button>
            <ul className="text-sm text-muted-foreground">
              {contracts.map((row) => (
                <li key={row.id} className="flex justify-between gap-2">
                  <span>
                    {row.number} · {row.status}
                  </span>
                  {row.status !== "ARCHIVED" ? (
                    <Button type="button" variant="outline" onClick={() => void archiveContract(row.id)}>
                      В архив
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>

          <section className="grid w-full min-w-0 max-w-xl gap-3 rounded-2xl border border-border p-6">
            <h2 className="font-medium">Документы</h2>
            <Input
              type="file"
              accept="application/pdf"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void uploadDocument(file)
              }}
            />
            <ul className="text-sm text-muted-foreground">
              {documents.map((doc) => (
                <li key={doc.id}>
                  {doc.title} · {new Date(doc.createdAt).toLocaleDateString("ru-RU")}
                </li>
              ))}
            </ul>
          </section>

          <section className="grid w-full min-w-0 max-w-xl gap-3 rounded-2xl border border-border p-6">
            <h2 className="font-medium">Заявки</h2>
            <ul className="text-sm text-muted-foreground">
              {requests.map((row) => (
                <li key={row.id}>
                  <Link href={`/admin/requests/${row.id}`}>{row.subject}</Link> · {row.status}
                </li>
              ))}
              {requests.length === 0 ? <li>Заявок пока нет</li> : null}
            </ul>
          </section>
        </>
      ) : null}

      {user.isActive ? (
        <Button type="button" variant="outline" onClick={() => void deactivate()}>
          Деактивировать
        </Button>
      ) : null}
    </div>
  )
}
