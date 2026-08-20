"use client"

import { useEffect, useMemo, useState } from "react"
import { Card, CardContent, CardHeader } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Search, Plus, MoreHorizontal, FileText, Calendar, Building2 } from "lucide-react"
import { EmptyState } from "@/components/EmptyState"
import { getContractStatusLabel } from "@/lib/labels"

type ContractItem = {
  id: string
  number: string
  contractNumber: string
  startDate: string
  endDate: string
  monthlyRent: number
  status: "active" | "pending" | "expired" | "terminated"
  tenantId: string
  premiseId: string
  tenant: { id: string; name: string; email: string }
  premise: {
    id: string
    title: string
    address: string
    building: {
      id: string
      name: string
      address: string
    }
  }
  documents?: Array<{
    id: string
    fileUrl: string | null
  }>
}

type TenantOption = {
  id: string
  name: string
  email: string
}

type BuildingOption = {
  id: string
  name: string
}

type PremiseOption = {
  id: string
  buildingId: string
  number: string
  floor: number
  area: number
  monthlyRent: number
}

type ContractFormState = {
  tenantId: string
  buildingId: string
  premiseId: string
  startDate: string
  endDate: string
  monthlyRent: string
}

const emptyForm: ContractFormState = {
  tenantId: "",
  buildingId: "",
  premiseId: "",
  startDate: "",
  endDate: "",
  monthlyRent: "",
}

export default function AdminContractsPage() {
  const [contracts, setContracts] = useState<ContractItem[]>([])
  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [selectedContract, setSelectedContract] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")

  const [isFormDialogOpen, setIsFormDialogOpen] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [dialogError, setDialogError] = useState("")
  const [tenants, setTenants] = useState<TenantOption[]>([])
  const [buildings, setBuildings] = useState<BuildingOption[]>([])
  const [premises, setPremises] = useState<PremiseOption[]>([])
  const [form, setForm] = useState<ContractFormState>(emptyForm)
  const [editingContract, setEditingContract] = useState<ContractItem | null>(null)
  const [contractToDelete, setContractToDelete] = useState<ContractItem | null>(null)

  const loadContracts = async () => {
    try {
      setIsLoading(true)
      setError("")
      const response = await fetch("/api/contracts", { cache: "no-store" })
      const data = await response.json()

      if (!response.ok) {
        setError(data.error || "Не удалось загрузить договоры")
        return
      }

      const nextContracts = (data.contracts || []) as ContractItem[]
      setContracts(nextContracts)
      setSelectedContract((current) =>
        nextContracts.some((contract) => contract.id === current)
          ? current
          : nextContracts[0]?.id || null
      )
    } catch {
      setError("Не удалось загрузить договоры")
    } finally {
      setIsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false

    async function loadInitialContracts() {
      try {
        const response = await fetch("/api/contracts", { cache: "no-store" })
        const data = await response.json()

        if (cancelled) return

        if (!response.ok) {
          setError(data.error || "Не удалось загрузить договоры")
          return
        }

        const nextContracts = (data.contracts || []) as ContractItem[]
        setContracts(nextContracts)
        setSelectedContract((current) =>
          nextContracts.some((contract) => contract.id === current)
            ? current
            : nextContracts[0]?.id || null
        )
      } catch {
        if (!cancelled) setError("Не удалось загрузить договоры")
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }

    async function loadInitialReferenceData() {
      try {
        const [usersResponse, buildingsResponse] = await Promise.all([
          fetch("/api/users", { cache: "no-store" }),
          fetch("/api/buildings", { cache: "no-store" }),
        ])

        const usersData = await usersResponse.json()
        const buildingsData = await buildingsResponse.json()

        if (cancelled) return

        if (usersResponse.ok) {
          const nextTenants = (usersData.users || []).filter(
            (user: { id: string; name: string; email: string; role?: string; isActive?: boolean }) =>
              user.role === "TENANT" && user.isActive !== false
          ) as TenantOption[]
          setTenants(nextTenants)
        }

        if (buildingsResponse.ok) {
          const nextBuildings = (buildingsData.buildings || []) as BuildingOption[]
          setBuildings(nextBuildings)
        }
      } catch (referenceError) {
        if (!cancelled) {
          console.error("[admin/contracts] failed to load reference data", referenceError)
        }
      }
    }

    void loadInitialContracts()
    void loadInitialReferenceData()

    return () => {
      cancelled = true
    }
  }, [])

  const filteredContracts = useMemo(
    () =>
      contracts.filter((contract) => {
        const matchesSearch =
          contract.number.toLowerCase().includes(searchQuery.toLowerCase()) ||
          contract.tenant.name.toLowerCase().includes(searchQuery.toLowerCase())
        const matchesStatus = statusFilter === "all" || contract.status === statusFilter
        return matchesSearch && matchesStatus
      }),
    [contracts, searchQuery, statusFilter]
  )

  const loadPremises = async (buildingId: string) => {
    if (!buildingId) {
      setPremises([])
      return
    }

    const response = await fetch(`/api/buildings/${buildingId}`, { cache: "no-store" })
    const data = await response.json().catch(() => ({}))

    if (!response.ok) {
      setPremises([])
      return
    }

    setPremises((data.building?.premises || data.premises || []) as PremiseOption[])
  }

  const getStatusBadge = (status: string) => {
    const styles: Record<string, string> = {
      active: "bg-success/10 text-success",
      pending: "bg-warning/10 text-warning",
      expired: "bg-muted text-muted-foreground",
      terminated: "bg-destructive/10 text-destructive",
    }
    return (
      <Badge className={styles[status] ?? "bg-muted text-muted-foreground"}>
        {getContractStatusLabel(status)}
      </Badge>
    )
  }

  const resetForm = () => {
    setForm(emptyForm)
    setEditingContract(null)
    setDialogError("")
  }

  const openCreateDialog = () => {
    const firstTenant = tenants[0]?.id || ""
    const firstBuilding = buildings[0]?.id || ""

    setEditingContract(null)
    setForm({
      tenantId: firstTenant,
      buildingId: firstBuilding,
      premiseId: "",
      startDate: "",
      endDate: "",
      monthlyRent: "",
    })
    setDialogError("")
    setIsFormDialogOpen(true)
    void loadPremises(firstBuilding)
  }

  const openEditDialog = (contract: ContractItem) => {
    setEditingContract(contract)
    setForm({
      tenantId: contract.tenantId,
      buildingId: contract.premise.building.id,
      premiseId: contract.premiseId,
      startDate: contract.startDate.slice(0, 10),
      endDate: contract.endDate.slice(0, 10),
      monthlyRent: String(contract.monthlyRent),
    })
    setDialogError("")
    setIsFormDialogOpen(true)
    void loadPremises(contract.premise.building.id)
  }

  const handleBuildingChange = async (buildingId: string) => {
    setForm((current) => ({
      ...current,
      buildingId,
      premiseId: "",
      monthlyRent: "",
    }))
    await loadPremises(buildingId)
  }

  const handlePremiseChange = (premiseId: string) => {
    const premise = premises.find((item) => item.id === premiseId)
    setForm((current) => ({
      ...current,
      premiseId,
      monthlyRent: String(premise?.monthlyRent ?? current.monthlyRent),
    }))
  }

  const handleSaveContract = async () => {
    try {
      setIsSaving(true)
      setDialogError("")

      if (!form.tenantId || !form.buildingId || !form.premiseId || !form.startDate || !form.endDate || !form.monthlyRent.trim()) {
        setDialogError("Заполните все поля.")
        return
      }

      const payload = {
        tenantId: form.tenantId,
        premiseId: form.premiseId,
        startDate: form.startDate,
        endDate: form.endDate,
        monthlyRent: Number(form.monthlyRent),
      }

      const response = await fetch(
        editingContract ? `/api/contracts/${editingContract.id}` : "/api/contracts",
        {
          method: editingContract ? "PUT" : "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify(payload),
        }
      )

      const data = await response.json()

      if (!response.ok) {
        setDialogError(data.error || (editingContract ? "Не удалось сохранить договор" : "Не удалось создать договор"))
        return
      }

      setIsFormDialogOpen(false)
      resetForm()
      await loadContracts()
    } catch {
      setDialogError(editingContract ? "Не удалось сохранить договор" : "Не удалось создать договор")
    } finally {
      setIsSaving(false)
    }
  }

  const handleDeleteContract = async () => {
    if (!contractToDelete) return

    try {
      setIsSaving(true)
      setError("")
      const response = await fetch(`/api/contracts/${contractToDelete.id}`, {
        method: "DELETE",
        credentials: "include",
      })
      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        throw new Error(data.error || "Не удалось удалить договор")
      }

      setContractToDelete(null)
      await loadContracts()
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : "Не удалось удалить договор")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <div className="p-8">
      <div className="mb-8 flex items-center justify-between">
        <div>
          <h1 className="font-display text-3xl text-foreground">Договоры</h1>
          <p className="mt-1 text-muted-foreground">Управление договорами аренды</p>
        </div>
        <Button onClick={openCreateDialog}>
          <Plus className="mr-2 h-4 w-4" />
          Создать договор
        </Button>
      </div>

      <Dialog open={isFormDialogOpen} onOpenChange={(open) => {
        setIsFormDialogOpen(open)
        if (!open) resetForm()
      }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingContract ? "Редактирование договора" : "Создание договора"}</DialogTitle>
            <DialogDescription>
              Заполните данные арендатора, объекта, помещения и срока договора.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4 py-2">
            {dialogError && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                {dialogError}
              </div>
            )}

            <div className="grid gap-2">
              <Label>Арендатор</Label>
              <Select value={form.tenantId} onValueChange={(value) => setForm((current) => ({ ...current, tenantId: value }))}>
                <SelectTrigger>
                  <SelectValue placeholder="Выберите арендатора" />
                </SelectTrigger>
                <SelectContent>
                  {tenants.map((tenant) => (
                    <SelectItem key={tenant.id} value={tenant.id}>
                      {tenant.name} ({tenant.email})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label>Объект</Label>
              <Select value={form.buildingId} onValueChange={(value) => void handleBuildingChange(value)}>
                <SelectTrigger>
                  <SelectValue placeholder="Выберите объект" />
                </SelectTrigger>
                <SelectContent>
                  {buildings.map((building) => (
                    <SelectItem key={building.id} value={building.id}>
                      {building.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-2">
              <Label>Помещение</Label>
              <Select value={form.premiseId} onValueChange={handlePremiseChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Выберите помещение" />
                </SelectTrigger>
                <SelectContent>
                  {premises.map((premise) => (
                    <SelectItem key={premise.id} value={premise.id}>
                      {premise.number} — {premise.area} м²
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label>Дата начала</Label>
                <Input type="date" value={form.startDate} onChange={(event) => setForm((current) => ({ ...current, startDate: event.target.value }))} />
              </div>
              <div className="grid gap-2">
                <Label>Дата окончания</Label>
                <Input type="date" value={form.endDate} onChange={(event) => setForm((current) => ({ ...current, endDate: event.target.value }))} />
              </div>
            </div>

            <div className="grid gap-2">
              <Label>Арендная плата</Label>
              <Input
                type="number"
                min="1"
                value={form.monthlyRent}
                onChange={(event) => setForm((current) => ({ ...current, monthlyRent: event.target.value }))}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsFormDialogOpen(false)}>
              Отмена
            </Button>
            <Button type="button" onClick={handleSaveContract} disabled={isSaving}>
              {isSaving ? "Сохранение..." : editingContract ? "Сохранить" : "Создать"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!contractToDelete} onOpenChange={(open) => !open && setContractToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Расторгнуть договор?</AlertDialogTitle>
            <AlertDialogDescription>
              Договор будет удален из системы вместе со связанными документами.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Отмена</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleDeleteContract()} disabled={isSaving}>
              {isSaving ? "Удаление..." : "Удалить"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-4 sm:flex-row">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground/70" />
              <Input
                placeholder="Поиск по номеру или арендатору..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                className="pl-10"
              />
            </div>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-[180px]">
                <SelectValue placeholder="Все статусы" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Все статусы</SelectItem>
                <SelectItem value="active">Активные</SelectItem>
                <SelectItem value="pending">На согласовании</SelectItem>
                <SelectItem value="expired">Истекшие</SelectItem>
                <SelectItem value="terminated">Расторгнутые</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {error && (
            <div className="mb-4 rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          {isLoading ? (
            <div className="py-12 text-center text-sm text-muted-foreground">Загрузка...</div>
          ) : filteredContracts.length === 0 ? (
            <EmptyState
              icon={FileText}
              title="Договоры не найдены"
              description="Попробуйте изменить фильтры или создайте новый договор."
            />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Договор</TableHead>
                  <TableHead>Арендатор</TableHead>
                  <TableHead>Объект</TableHead>
                  <TableHead>Период</TableHead>
                  <TableHead>Сумма</TableHead>
                  <TableHead>Статус</TableHead>
                  <TableHead className="w-[50px]"></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredContracts.map((contract) => (
                  <TableRow key={contract.id}>
                    <TableCell>
                      <div className="flex items-center gap-3">
                        <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-accent">
                          <FileText className="h-5 w-5 text-accent-foreground" />
                        </div>
                        <div>
                          <p className="font-medium text-foreground">{contract.number}</p>
                          <p className="text-sm text-muted-foreground">ID: {contract.id}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className="text-foreground">{contract.tenant.name}</p>
                      <p className="text-sm text-muted-foreground">{contract.tenant.email}</p>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Building2 className="h-3.5 w-3.5" />
                        {contract.premise.title}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Calendar className="h-3.5 w-3.5" />
                        <span>
                          {new Date(contract.startDate).toLocaleDateString("ru-RU")} -{" "}
                          {new Date(contract.endDate).toLocaleDateString("ru-RU")}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <p className="font-medium text-foreground">
                        {contract.monthlyRent.toLocaleString("ru-RU")} ₽/мес
                      </p>
                    </TableCell>
                    <TableCell>{getStatusBadge(contract.status)}</TableCell>
                    <TableCell>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onClick={() => setSelectedContract(contract.id)}>Просмотр</DropdownMenuItem>
                          <DropdownMenuItem onClick={() => openEditDialog(contract)}>Редактировать</DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              const fileUrl = contract.documents?.find((document) => document.fileUrl)?.fileUrl
                              if (fileUrl) {
                                window.open(fileUrl, "_blank")
                              } else {
                                setError("Файл не загружен")
                              }
                            }}
                          >
                            Скачать PDF
                          </DropdownMenuItem>
                          <DropdownMenuItem className="text-destructive" onClick={() => setContractToDelete(contract)}>
                            Расторгнуть
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
