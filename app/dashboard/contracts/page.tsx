"use client"

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react"
import {
  Download,
  Eye,
  Pen,
  Search,
  Filter,
  Shield,
  RefreshCw,
  Upload,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { EdoDocument, SbisDocumentStatus, sbisStatusConfig, DocumentVersion } from "@/lib/edo-types"
import { DocumentSigningDialog } from "@/components/documents/document-signing-dialog"
import { DocumentVersionHistory } from "@/components/documents/document-version-history"

const contractStatusConfig = {
  active: { label: "Действует", color: "bg-success/10 text-success" },
  pending: { label: "На подписании", color: "bg-warning/10 text-warning" },
  expired: { label: "Истек", color: "bg-muted text-muted-foreground" },
  terminated: { label: "Расторгнут", color: "bg-destructive/10 text-destructive" },
}

type ContractItem = {
  id: string
  contractNumber: string
  startDate: string
  endDate: string
  monthlyRent: number
  status: keyof typeof contractStatusConfig
  premise: { title: string; address: string }
  documents: EdoDocument[]
}

export default function ContractsPage() {
  const [contracts, setContracts] = useState<ContractItem[]>([])
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState("all")
  const [selectedContract, setSelectedContract] = useState<string | null>(null)
  const [selectedDocument, setSelectedDocument] = useState<EdoDocument | null>(null)
  const [showSigningDialog, setShowSigningDialog] = useState(false)
  const [activeTab, setActiveTab] = useState("documents")
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState("")
  const uploadInputRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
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
    void loadContracts()
  }, [])

  const filteredContracts = useMemo(
    () =>
      contracts.filter((contract) => {
        const matchesSearch =
          contract.contractNumber.toLowerCase().includes(search.toLowerCase()) ||
          contract.premise.title.toLowerCase().includes(search.toLowerCase())
        const matchesStatus = statusFilter === "all" || contract.status === statusFilter
        return matchesSearch && matchesStatus
      }),
    [contracts, search, statusFilter]
  )

  const selectedContractData = contracts.find((contract) => contract.id === selectedContract) || null
  const contractDocuments = useMemo(() => selectedContractData?.documents || [], [selectedContractData])

  const statusCounts = {
    pending: contractDocuments.filter((doc) => doc.sbisStatus === "sent").length,
    signed: contractDocuments.filter((doc) => doc.sbisStatus === "signed").length,
    total: contractDocuments.length,
  }

  const versionHistory = useMemo<DocumentVersion[]>(
    () =>
      contractDocuments.map((document) => ({
        id: `${document.id}-v${document.version}`,
        documentId: document.id,
        version: document.version,
        fileUrl: document.fileUrl,
        status: document.sbisStatus,
        createdAt: document.createdAt,
        createdBy: "Система",
      })),
    [contractDocuments]
  )

  const findVersionById = (versionId: string) => {
    return versionHistory.find((version) => version.id === versionId) || null
  }

  const refreshContractDocuments = async (contractId: string) => {
    const response = await fetch(`/api/contracts/${contractId}/documents`, { cache: "no-store" })
    const data = await response.json()

    if (!response.ok) {
      throw new Error(data.error || "Не удалось обновить документы")
    }

    setContracts((prev) =>
      prev.map((contract) =>
        contract.id === contractId ? { ...contract, documents: data.documents || [] } : contract
      )
    )
  }

  const handleUploadDocument = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file || !selectedContractData) return

    try {
      setError("")
      const formData = new FormData()
      formData.append("file", file)
      formData.append("contractId", selectedContractData.id)
      formData.append("title", file.name)

      const response = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      })
      const data = await response.json()

      if (!response.ok) {
        setError(data.error || "Не удалось загрузить документ")
        return
      }

      await refreshContractDocuments(selectedContractData.id)
    } catch {
      setError("Не удалось загрузить документ")
    } finally {
      event.target.value = ""
    }
  }

  const handleSendToSign = async (documentId: string): Promise<boolean> => {
    try {
      setError("")
      const response = await fetch(`/api/documents/${documentId}/send`, { method: "POST" })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || "Не удалось отправить документ")
        return false
      }
      setContracts((prev) =>
        prev.map((contract) => ({
          ...contract,
          documents: contract.documents.map((document) =>
            document.id === documentId ? data.document : document
          ),
        }))
      )
      setSelectedDocument(data.document)
      return true
    } catch {
      setError("Не удалось отправить документ")
      return false
    }
  }

  const handleRefreshStatus = async (documentId: string): Promise<void> => {
    if (!selectedContract) return

    try {
      setError("")
      const response = await fetch(`/api/contracts/${selectedContract}/documents`, { cache: "no-store" })
      const data = await response.json()
      if (!response.ok) {
        setError(data.error || "Не удалось обновить документы")
        return
      }
      setContracts((prev) =>
        prev.map((contract) =>
          contract.id === selectedContract ? { ...contract, documents: data.documents || [] } : contract
        )
      )
      const refreshedDocument = (data.documents || []).find((document: EdoDocument) => document.id === documentId)
      if (refreshedDocument) setSelectedDocument(refreshedDocument)
    } catch {
      setError("Не удалось обновить документы")
    }
  }

  const handleOpenDocument = (fileUrl?: string | null) => {
    if (!fileUrl) {
      setError("Файл не загружен")
      return
    }

    window.open(fileUrl, "_blank")
  }

  const handleDownload = (documentId: string) => {
    window.open(`/api/documents/${documentId}/download`, "_blank", "noopener,noreferrer")
  }

  const handleViewVersion = (versionId: string) => {
    const version = findVersionById(versionId)

    if (!version?.fileUrl) {
      setError("Файл не загружен")
      return
    }

    handleOpenDocument(version.fileUrl)
  }

  const handleDownloadVersion = (versionId: string) => {
    const version = findVersionById(versionId)

    if (!version?.fileUrl) {
      setError("Файл не загружен")
      return
    }

    window.open(version.fileUrl, "_blank", "noopener,noreferrer")
  }

  const openSigningDialog = (document: EdoDocument) => {
    setSelectedDocument(document)
    setShowSigningDialog(true)
  }

  const getStatusIcon = (status: SbisDocumentStatus) => {
    const config = sbisStatusConfig[status]
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <Badge className={config.color}>{config.label}</Badge>
          </TooltipTrigger>
          <TooltipContent>
            <p>{config.description}</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Договоры и документы</h1>
        <p className="mt-1 text-muted-foreground">
          Управление договорами аренды и электронное подписание через СБИС
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-1">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-3">
                <CardTitle className="text-lg">Мои договоры</CardTitle>
                <Button
                  variant="outline"
                  onClick={() => uploadInputRef.current?.click()}
                  disabled={!selectedContractData}
                >
                  <Upload className="mr-2 h-4 w-4" />
                  Загрузить документ
                </Button>
                <input
                  ref={uploadInputRef}
                  type="file"
                  className="hidden"
                  accept=".pdf,.docx,.jpeg,.png"
                  onChange={handleUploadDocument}
                />
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input placeholder="Поиск..." value={search} onChange={(event) => setSearch(event.target.value)} className="pl-9" />
                </div>
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger className="w-[130px]">
                    <Filter className="mr-2 h-4 w-4" />
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">Все</SelectItem>
                    <SelectItem value="active">Действующие</SelectItem>
                    <SelectItem value="pending">На подписании</SelectItem>
                    <SelectItem value="expired">Истекшие</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {error && (
                <div className="rounded-lg border border-destructive/20 bg-destructive/5 px-3 py-2 text-sm text-destructive">
                  {error}
                </div>
              )}

              <div className="space-y-2">
                {isLoading && <div className="py-8 text-center text-sm text-muted-foreground">Загрузка...</div>}

                {!isLoading &&
                  filteredContracts.map((contract) => {
                    const status = contractStatusConfig[contract.status]
                    const isSelected = contract.id === selectedContract
                    const docsCount = contract.documents.length
                    const pendingDocs = contract.documents.filter((document) => document.sbisStatus === "sent").length

                    return (
                      <button
                        key={contract.id}
                        onClick={() => setSelectedContract(contract.id)}
                        className={`w-full rounded-lg border p-4 text-left transition-colors ${
                          isSelected ? "border-primary bg-primary/5" : "hover:bg-muted/50"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{contract.contractNumber}</p>
                            <p className="truncate text-sm text-muted-foreground">{contract.premise.title}</p>
                          </div>
                          <Badge className={status.color}>{status.label}</Badge>
                        </div>
                        <div className="mt-2 flex items-center justify-between text-sm text-muted-foreground">
                          <span>{contract.monthlyRent.toLocaleString("ru-RU")} ₽/мес</span>
                          <div className="flex items-center gap-2">
                            {pendingDocs > 0 && (
                              <Badge variant="secondary" className="bg-warning/10 text-warning">
                                <Pen className="mr-1 h-3 w-3" />
                                {pendingDocs}
                              </Badge>
                            )}
                            <span>{docsCount} док.</span>
                          </div>
                        </div>
                      </button>
                    )
                  })}

                {!isLoading && filteredContracts.length === 0 && (
                  <div className="py-8 text-center text-sm text-muted-foreground">Договоры не найдены</div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6 lg:col-span-2">
          {selectedContractData ? (
            <>
              <Card>
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div>
                      <CardTitle>{selectedContractData.contractNumber}</CardTitle>
                      <p className="mt-1 text-sm text-muted-foreground">{selectedContractData.premise.title}</p>
                    </div>
                    <Badge className={contractStatusConfig[selectedContractData.status].color}>
                      {contractStatusConfig[selectedContractData.status].label}
                    </Badge>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="text-sm text-muted-foreground">Дата начала</p>
                      <p className="font-medium">{new Date(selectedContractData.startDate).toLocaleDateString("ru-RU")}</p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">Дата окончания</p>
                      <p className="font-medium">{new Date(selectedContractData.endDate).toLocaleDateString("ru-RU")}</p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">Ежемесячный платеж</p>
                      <p className="font-medium">{selectedContractData.monthlyRent.toLocaleString("ru-RU")} ₽</p>
                    </div>
                    <div>
                      <p className="text-sm text-muted-foreground">Адрес объекта</p>
                      <p className="truncate font-medium">{selectedContractData.premise.address}</p>
                    </div>
                  </div>

                  <div className="mt-6 flex items-center gap-4 rounded-lg bg-muted/50 p-4">
                    <Shield className="h-5 w-5 text-primary" />
                    <div className="flex-1">
                      <p className="text-sm font-medium">Статус документов (ЭДО)</p>
                      <p className="text-sm text-muted-foreground">
                        {statusCounts.signed} из {statusCounts.total} подписано
                        {statusCounts.pending > 0 && `, ${statusCounts.pending} ожидает подписи`}
                      </p>
                    </div>
                  </div>
                </CardContent>
              </Card>

              <Card>
                <CardHeader className="flex flex-row items-center justify-between">
                  <CardTitle className="text-lg">Документы</CardTitle>
                  <Tabs value={activeTab} onValueChange={setActiveTab}>
                    <TabsList>
                      <TabsTrigger value="documents">Документы</TabsTrigger>
                      <TabsTrigger value="history">История</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </CardHeader>
                <CardContent>
                  {activeTab === "documents" ? (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Файл</TableHead>
                          <TableHead>Статус</TableHead>
                          <TableHead className="text-right">Действия</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {contractDocuments.map((document) => (
                          <TableRow key={document.id}>
                            <TableCell>
                              <button
                                type="button"
                                className="text-left font-medium text-primary hover:underline"
                                onClick={() => handleOpenDocument(document.fileUrl)}
                              >
                                {document.title}
                              </button>
                              <p className="text-xs text-muted-foreground">{document.fileUrl || "Файл не загружен"}</p>
                            </TableCell>
                            <TableCell>{getStatusIcon(document.sbisStatus)}</TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-2">
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() => handleOpenDocument(document.fileUrl)}
                                >
                                  Открыть
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  onClick={() =>
                                    document.fileUrl
                                      ? handleDownload(document.id)
                                      : setError("Файл не загружен")
                                  }
                                >
                                  Скачать
                                </Button>
                                <Button variant="outline" size="icon" onClick={() => openSigningDialog(document)}>
                                  <Eye className="h-4 w-4" />
                                </Button>
                                <Button variant="outline" size="icon" onClick={() => void handleRefreshStatus(document.id)}>
                                  <RefreshCw className="h-4 w-4" />
                                </Button>
                              </div>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  ) : (
                    <DocumentVersionHistory
                      versions={versionHistory}
                      currentVersion={contractDocuments[0]?.version || 1}
                      onViewVersion={handleViewVersion}
                      onDownloadVersion={handleDownloadVersion}
                    />
                  )}
                </CardContent>
              </Card>
            </>
          ) : (
            <Card>
              <CardContent className="py-12 text-center text-sm text-muted-foreground">
                Выберите договор, чтобы увидеть документы
              </CardContent>
            </Card>
          )}
        </div>
      </div>

      {selectedDocument && (
        <DocumentSigningDialog
          open={showSigningDialog}
          onOpenChange={setShowSigningDialog}
          document={selectedDocument}
          onSendToSign={handleSendToSign}
          onRefreshStatus={handleRefreshStatus}
          onDownload={handleDownload}
          userRole="tenant"
        />
      )}
    </div>
  )
}
