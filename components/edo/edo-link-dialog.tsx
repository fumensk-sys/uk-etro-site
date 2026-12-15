"use client"

import { useEffect, useId, useState } from "react"
import { Link2, Search, Unlink2 } from "lucide-react"
import { toast } from "sonner"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { cn } from "@/lib/utils"
import { formatEdoDate, formatEdoDocTitle, type EdoDocumentItem } from "./edo-shared"

type CounterpartySearchItem = {
  id: string
  name: string
  inn: string | null
  kpp: string | null
  contractsCount: number
  isArchived?: boolean
}

type ContractOption = {
  id: string
  number: string
  date: string | null
  status: string
}

export function EdoLinkDialog({
  open,
  onOpenChange,
  document,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  document: EdoDocumentItem | null
  onSaved: (updated: EdoDocumentItem) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(88dvh,740px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        {open && document ? (
          <EdoLinkForm
            document={document}
            onCancel={() => onOpenChange(false)}
            onSaved={(updated) => {
              onSaved(updated)
              onOpenChange(false)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function EdoLinkForm({
  document,
  onCancel,
  onSaved,
}: {
  document: EdoDocumentItem
  onCancel: () => void
  onSaved: (updated: EdoDocumentItem) => void
}) {
  const searchId = useId()
  const contractId = useId()
  const [query, setQuery] = useState(document.counterpartyInn || document.counterpartyName || "")
  const [options, setOptions] = useState<CounterpartySearchItem[]>([])
  const [searching, setSearching] = useState(false)
  const [selectedCounterpartyId, setSelectedCounterpartyId] = useState<string | null>(document.counterpartyId)
  const [selectedCounterpartyLabel, setSelectedCounterpartyLabel] = useState<string>(
    document.counterparty?.name ?? "",
  )
  const [contracts, setContracts] = useState<ContractOption[]>([])
  const [loadingContracts, setLoadingContracts] = useState(false)
  const [selectedContractId, setSelectedContractId] = useState<string>(document.leaseContractId ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(() => {
      void (async () => {
        setSearching(true)
        const params = new URLSearchParams({ includeArchived: "true", pageSize: "15" })
        if (query.trim()) params.set("q", query.trim())
        const res = await requestJson<{ items: CounterpartySearchItem[] }>(`/api/counterparties?${params}`)
        if (cancelled) return
        setSearching(false)
        if (res.ok) setOptions(res.data.items)
      })()
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [query])

  useEffect(() => {
    if (!selectedCounterpartyId) return
    let cancelled = false
    void (async () => {
      setLoadingContracts(true)
      const res = await requestJson<{ counterparty: { name: string; contracts: ContractOption[] } }>(
        `/api/counterparties/${encodeURIComponent(selectedCounterpartyId)}`,
      )
      if (cancelled) return
      setLoadingContracts(false)
      if (res.ok) {
        setContracts(res.data.counterparty.contracts)
        setSelectedCounterpartyLabel(res.data.counterparty.name)
        setSelectedContractId((prev) =>
          res.data.counterparty.contracts.some((c) => c.id === prev) ? prev : "",
        )
      }
    })()
    return () => {
      cancelled = true
    }
  }, [selectedCounterpartyId])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (saving) return
    setSaving(true)
    setError("")
    const res = await requestJson<{ document: EdoDocumentItem }>(
      `/api/edo/documents/${encodeURIComponent(document.id)}/link`,
      {
        method: "PATCH",
        body: {
          counterpartyId: selectedCounterpartyId,
          leaseContractId: selectedCounterpartyId && selectedContractId ? selectedContractId : null,
        },
      },
    )
    setSaving(false)
    if (!res.ok) {
      setError(res.error)
      return
    }
    toast.success(
      selectedCounterpartyId
        ? "Привязка документа ЭДО сохранена."
        : "Привязка документа к контрагенту снята.",
    )
    onSaved(res.data.document)
  }

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 min-w-0 border-b border-border/70 px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
        <DialogHeader className="text-left">
          <DialogTitle>Привязка документа ЭДО</DialogTitle>
          <DialogDescription>
            {formatEdoDocTitle(document)} · {document.counterpartyName || "Контрагент из СБИС"}
            {document.counterpartyInn ? ` (ИНН ${document.counterpartyInn})` : ""}
          </DialogDescription>
        </DialogHeader>
      </div>

      <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
        <div className="rounded-xl border border-border bg-[var(--surface-sunken)]/60 p-3.5 text-sm">
          <p className="text-xs font-medium text-muted-foreground">Текущая привязка</p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-foreground">
              {selectedCounterpartyId
                ? selectedCounterpartyLabel || "Выбран контрагент"
                : "Не привязан к контрагенту"}
            </span>
            {selectedCounterpartyId ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="min-h-11 gap-1.5"
                onClick={() => {
                  setSelectedCounterpartyId(null)
                  setSelectedCounterpartyLabel("")
                  setContracts([])
                  setSelectedContractId("")
                }}
              >
                <Unlink2 className="size-4" aria-hidden="true" />
                Снять привязку
              </Button>
            ) : null}
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={searchId}>Поиск контрагента по названию или ИНН</Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              id={searchId}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Название организации или ИНН…"
              className="min-h-11 pl-9 text-base md:text-base"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">
            {searching ? "Ищем контрагентов…" : `Найдено в реестре: ${options.length}`}
          </p>
          {options.length === 0 && !searching ? (
            <p className="rounded-lg border border-dashed border-border p-3 text-sm text-muted-foreground">
              Контрагенты по запросу не найдены. Уточните название или ИНН.
            </p>
          ) : (
            <ul className="max-h-48 space-y-1.5 overflow-y-auto pr-1" role="listbox" aria-label="Выбор контрагента">
              {options.map((item) => {
                const selected = item.id === selectedCounterpartyId
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => {
                        setSelectedCounterpartyId(item.id)
                        setSelectedCounterpartyLabel(item.name)
                      }}
                      className={cn(
                        "flex min-h-11 w-full flex-col items-start justify-center rounded-lg border px-3 py-2 text-left transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        selected
                          ? "border-primary bg-primary/10 text-foreground"
                          : "border-border bg-card hover:bg-accent/60",
                      )}
                    >
                      <span className="text-sm font-medium text-foreground">
                        {item.name}
                        {item.isArchived ? " (архив)" : ""}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {item.inn ? `ИНН ${item.inn}` : "ИНН не указан"}
                        {item.kpp ? ` · КПП ${item.kpp}` : ""}
                        {` · договоров: ${item.contractsCount}`}
                      </span>
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {selectedCounterpartyId ? (
          <div className="space-y-1.5">
            <Label htmlFor={contractId}>Договор аренды (необязательно)</Label>
            <select
              id={contractId}
              value={selectedContractId}
              onChange={(event) => setSelectedContractId(event.target.value)}
              disabled={loadingContracts}
              className="min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <option value="">Без привязки к договору</option>
              {contracts.map((contract) => (
                <option key={contract.id} value={contract.id}>
                  Договор № {contract.number} от {formatEdoDate(contract.date)}
                </option>
              ))}
            </select>
          </div>
        ) : null}
      </div>

      <div className="shrink-0 min-w-0 space-y-3 border-t border-border bg-popover px-5 py-3.5 sm:px-6">
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={onCancel} disabled={saving}>
            Отмена
          </Button>
          <Button type="submit" className="min-h-11 gap-2" disabled={saving}>
            <Link2 className="size-4" aria-hidden="true" />
            {saving ? "Сохраняю…" : "Сохранить привязку"}
          </Button>
        </DialogFooter>
      </div>
    </form>
  )
}
