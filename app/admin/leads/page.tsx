"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { PageHeader } from "@/components/ui/page-header"
import { ListRowsSkeleton } from "@/components/dashboard/page-skeleton"
import { LEASE_LEAD_TEMPLATE } from "@/lib/lead-task"
import { legacyLeadStatusLabel, type LeadStatusValue } from "@/lib/inquiries/labels"
import { isStaffRole } from "@/lib/role-policy"

type Lead = {
  id: string
  name: string
  phone: string
  email: string
  premiseId: string
  comment: string
  status: LeadStatusValue
  createdAt: string
  requestId?: string | null
}

type Staff = { id: string; name: string; role: string }
type Template = { id: string; name: string; category: string }
type Premise = { id: string; title: string }

export default function AdminLeadsPage() {
  const [leads, setLeads] = useState<Lead[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")
  const [staff, setStaff] = useState<Staff[]>([])
  const [templates, setTemplates] = useState<Template[]>([])
  const [premises, setPremises] = useState<Premise[]>([])
  const [converting, setConverting] = useState<Lead | null>(null)
  const [assignedToId, setAssignedToId] = useState("")
  const [templateId, setTemplateId] = useState("")
  const [slaDeadline, setSlaDeadline] = useState("")
  const [premiseId, setPremiseId] = useState("")
  const [saving, setSaving] = useState(false)

  async function load() {
    try {
      const [leadsRes, usersRes, templatesRes, premisesRes] = await Promise.all([
        fetch("/api/leads", { credentials: "include", cache: "no-store" }),
        fetch("/api/users", { credentials: "include", cache: "no-store" }),
        fetch("/api/request-templates", { credentials: "include", cache: "no-store" }),
        fetch("/api/helpdesk/premises", { credentials: "include", cache: "no-store" }),
      ])
      const data = (await leadsRes.json().catch(() => ({}))) as { leads?: Lead[]; error?: string }
      if (!leadsRes.ok) {
        setErrorMessage(data.error || "Не удалось загрузить заявки.")
        return
      }
      setLeads(data.leads ?? [])
      if (usersRes.ok) {
        const users = ((await usersRes.json()) as { users?: { id: string; firstName?: string; lastName?: string; role: string; isActive?: boolean }[] }).users ?? []
        setStaff(
          users
            .filter((user) => isStaffRole(user.role) && user.isActive !== false)
            .map((user) => ({ id: user.id, name: `${user.firstName ?? ""} ${user.lastName ?? ""}`.trim(), role: user.role })),
        )
      }
      if (templatesRes.ok) {
        setTemplates(((await templatesRes.json()) as { templates?: Template[] }).templates ?? [])
      }
      if (premisesRes.ok) {
        setPremises(((await premisesRes.json()) as { premises?: Premise[] }).premises ?? [])
      }
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [])

  function openConvert(lead: Lead) {
    setConverting(lead)
    setAssignedToId(staff[0]?.id ?? "")
    const lease = templates.find((item) => item.name === LEASE_LEAD_TEMPLATE)
    setTemplateId(lease?.id ?? templates[0]?.id ?? "")
    setSlaDeadline("")
    setPremiseId(lead.premiseId || premises[0]?.id || "")
    setErrorMessage("")
  }

  async function confirmConvert() {
    if (!converting) return
    setSaving(true)
    const response = await fetch(`/api/leads/${converting.id}/convert`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assignedToId,
        templateId: templateId || undefined,
        slaDeadline: slaDeadline || undefined,
        premiseId: premiseId || undefined,
      }),
    })
    setSaving(false)
    if (!response.ok) {
      setErrorMessage("Не удалось создать задачу из заявки.")
      return
    }
    setConverting(null)
    await load()
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Входящие заявки"
        description="Публичные заявки на аренду УК ЭТРО."
        actions={
          <Button
            type="button"
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() => {
              void (async () => {
                const response = await fetch("/api/leads?format=csv", { credentials: "include" })
                const blob = await response.blob()
                const url = URL.createObjectURL(blob)
                const link = document.createElement("a")
                link.href = url
                link.download = "leads.csv"
                link.click()
                URL.revokeObjectURL(url)
              })()
            }}
          >
            Выгрузить таблицу
          </Button>
        }
      />
      {errorMessage ? <p className="text-sm text-destructive">{errorMessage}</p> : null}
      {isLoading && leads.length === 0 ? <ListRowsSkeleton rows={4} label="Загрузка входящих заявок" /> : null}
      <ul className="space-y-3">
        {leads.map((lead) => (
          <li key={lead.id} className="rounded-xl border border-border px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">
                  {lead.name} · {lead.phone}
                </p>
                <p className="text-sm text-muted-foreground">
                  {lead.email || "—"} · {lead.premiseId || "без объекта"} · {new Date(lead.createdAt).toLocaleString("ru-RU")} ·{" "}
                  {legacyLeadStatusLabel(lead.status)}
                </p>
                {lead.requestId ? (
                  <p className="mt-1 text-sm">
                    <Link href={`/admin/requests/${lead.requestId}`} className="text-primary">
                      Открыть задачу
                    </Link>
                  </p>
                ) : null}
              </div>
              {lead.status === "NEW" && !lead.requestId ? (
                <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => openConvert(lead)}>
                  В обработку
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      {converting ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-3 sm:items-center">
          <div className="w-full min-w-0 max-w-md space-y-3 rounded-2xl border border-border bg-background p-4">
            <h2 className="font-medium">Создать задачу</h2>
            <Label>Исполнитель</Label>
            <select className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm" value={assignedToId} onChange={(e) => setAssignedToId(e.target.value)}>
              {staff.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <Label>Шаблон</Label>
            <select className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm" value={templateId} onChange={(e) => setTemplateId(e.target.value)}>
              {templates.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
            <Label>Помещение</Label>
            <select className="h-10 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm" value={premiseId} onChange={(e) => setPremiseId(e.target.value)}>
              {premises.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title}
                </option>
              ))}
            </select>
            <Label>Нормативный срок</Label>
            <Input type="datetime-local" className="w-full min-w-0" value={slaDeadline} onChange={(e) => setSlaDeadline(e.target.value)} />
            <div className="flex flex-col gap-2 sm:flex-row">
              <Button type="button" className="w-full sm:w-auto" onClick={() => void confirmConvert()} disabled={saving}>
                Подтвердить
              </Button>
              <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => setConverting(null)}>
                Отмена
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
