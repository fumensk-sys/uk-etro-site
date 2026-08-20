"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { EmptyState } from "@/components/EmptyState"
import { UserPlus } from "lucide-react"

type LeadRecord = {
  id: string
  name: string
  email: string
  phone: string
  createdAt: string
}

export default function AdminLeadsPage() {
  const router = useRouter()
  const [leads, setLeads] = useState<LeadRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState("")
  const [approvingId, setApprovingId] = useState<string | null>(null)

  async function loadLeads() {
    try {
      setIsLoading(true)
      setErrorMessage("")
      const response = await fetch("/api/leads", {
        credentials: "include",
        cache: "no-store",
      })
      const data = (await response.json().catch(() => ({}))) as { leads?: LeadRecord[]; error?: string }

      if (!response.ok) {
        throw new Error(data.error || "Не удалось загрузить лиды.")
      }

      setLeads(data.leads ?? [])
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось загрузить лиды.")
      setLeads([])
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function loadInitialLeads() {
      try {
        const response = await fetch("/api/leads", {
          credentials: "include",
          cache: "no-store",
        })
        const data = (await response.json().catch(() => ({}))) as {
          leads?: LeadRecord[]
          error?: string
        }

        if (cancelled) return

        if (!response.ok) {
          throw new Error(data.error || "Не удалось загрузить лиды.")
        }

        setLeads(data.leads ?? [])
      } catch (error) {
        if (cancelled) return

        setErrorMessage(error instanceof Error ? error.message : "Не удалось загрузить лиды.")
        setLeads([])
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    void loadInitialLeads()

    return () => {
      cancelled = true
    }
  }, [])

  async function approveLead(id: string) {
    try {
      setApprovingId(id)
      const response = await fetch(`/api/leads/${id}/approve`, {
        method: "PATCH",
        credentials: "include",
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }

      if (!response.ok) {
        throw new Error(data.error || "Не удалось принять заявку.")
      }

      await loadLeads()
      router.refresh()
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Не удалось принять заявку.")
    } finally {
      setApprovingId(null)
    }
  }

  return (
    <div className="p-8">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl text-foreground">Лиды</h1>
          <p className="mt-1 text-muted-foreground">Новые заявки на регистрацию</p>
        </div>
        <Badge variant="secondary">{leads.length}</Badge>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Новые пользователи</CardTitle>
        </CardHeader>
        <CardContent>
          {errorMessage ? <p className="mb-4 text-sm text-destructive">{errorMessage}</p> : null}
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Имя</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Телефон</TableHead>
                <TableHead>Дата</TableHead>
                <TableHead className="w-[160px]"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                    Загрузка лидов...
                  </TableCell>
                </TableRow>
              ) : leads.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8">
                    <EmptyState
                      icon={UserPlus}
                      title="Лидов пока нет"
                      description="Новые заявки на регистрацию будут отображаться здесь после заполнения формы."
                    />
                  </TableCell>
                </TableRow>
              ) : (
                leads.map((lead) => (
                  <TableRow key={lead.id}>
                    <TableCell className="font-medium">{lead.name}</TableCell>
                    <TableCell>{lead.email}</TableCell>
                    <TableCell>{lead.phone}</TableCell>
                    <TableCell>{new Date(lead.createdAt).toLocaleDateString("ru-RU")}</TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        onClick={() => void approveLead(lead.id)}
                        disabled={approvingId === lead.id}
                      >
                        {approvingId === lead.id ? "Принятие..." : "Принять"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}
