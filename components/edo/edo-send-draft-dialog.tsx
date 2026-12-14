"use client"

import { useEffect, useId, useState } from "react"
import { Paperclip, Search, Send } from "lucide-react"
import { toast } from "sonner"
import { requestJson } from "@/components/meters/http"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { EDO_DOCUMENT_TYPES, type EdoDocumentTypeValue } from "@/lib/edo/sbis/types"
import { cn } from "@/lib/utils"
import { EDO_DOC_TYPE_LABELS, formatEdoDate, type EdoDocumentItem } from "./edo-shared"

type CounterpartyOption = {
  id: string
  name: string
  inn: string | null
  kpp: string | null
  contractsCount: number
}

type ContractOption = {
  id: string
  number: string
  date: string | null
}

export type DraftCounterpartyPreset = {
  id: string
  name: string
  inn: string | null
  kpp: string | null
}

function todayIso(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, "0")
  const d = String(now.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

export function EdoSendDraftDialog({
  open,
  onOpenChange,
  presetCounterparty,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  presetCounterparty?: DraftCounterpartyPreset | null
  onCreated: (created: EdoDocumentItem) => void
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        className="flex max-h-[min(90dvh,780px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        {open ? (
          <EdoSendDraftForm
            presetCounterparty={presetCounterparty ?? null}
            onCancel={() => onOpenChange(false)}
            onCreated={(created) => {
              onCreated(created)
              onOpenChange(false)
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function EdoSendDraftForm({
  presetCounterparty,
  onCancel,
  onCreated,
}: {
  presetCounterparty: DraftCounterpartyPreset | null
  onCancel: () => void
  onCreated: (created: EdoDocumentItem) => void
}) {
  const cpSearchId = useId()
  const innId = useId()
  const kppId = useId()
  const nameId = useId()
  const typeId = useId()
  const numberId = useId()
  const dateId = useId()
  const amountId = useId()
  const contractId = useId()
  const noteId = useId()
  const fileId = useId()

  const [cpQuery, setCpQuery] = useState(presetCounterparty?.name ?? "")
  const [cpOptions, setCpOptions] = useState<CounterpartyOption[]>([])
  const [selectedCp, setSelectedCp] = useState<DraftCounterpartyPreset | null>(presetCounterparty)
  const [contracts, setContracts] = useState<ContractOption[]>([])

  const [counterpartyName, setCounterpartyName] = useState(presetCounterparty?.name ?? "")
  const [counterpartyInn, setCounterpartyInn] = useState(presetCounterparty?.inn ?? "")
  const [counterpartyKpp, setCounterpartyKpp] = useState(presetCounterparty?.kpp ?? "")
  const [leaseContractId, setLeaseContractId] = useState("")
  const [docType, setDocType] = useState<EdoDocumentTypeValue>("UPD")
  const [docNumber, setDocNumber] = useState("")
  const [docDate, setDocDate] = useState(todayIso)
  const [totalAmount, setTotalAmount] = useState("")
  const [note, setNote] = useState("")
  const [file, setFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (presetCounterparty) return
    let cancelled = false
    const timer = setTimeout(() => {
      void (async () => {
        const params = new URLSearchParams({ pageSize: "10" })
        if (cpQuery.trim()) params.set("q", cpQuery.trim())
        const res = await requestJson<{ items: CounterpartyOption[] }>(`/api/counterparties?${params}`)
        if (cancelled || !res.ok) return
        setCpOptions(res.data.items)
      })()
    }, 180)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [cpQuery, presetCounterparty])

  useEffect(() => {
    if (!selectedCp?.id) return
    let cancelled = false
    void (async () => {
      const res = await requestJson<{ counterparty: { contracts: ContractOption[] } }>(
        `/api/counterparties/${encodeURIComponent(selectedCp.id)}`,
      )
      if (cancelled || !res.ok) return
      setContracts(res.data.counterparty.contracts)
    })()
    return () => {
      cancelled = true
    }
  }, [selectedCp?.id])

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    if (submitting) return
    setError("")

    const cleanInn = counterpartyInn.replace(/\D+/g, "")
    if (!/^\d{10}(\d{2})?$/.test(cleanInn)) {
      setError("Укажите корректный ИНН контрагента (10 или 12 цифр).")
      return
    }
    if (!counterpartyName.trim()) {
      setError("Укажите наименование контрагента.")
      return
    }
    if (!docNumber.trim()) {
      setError("Укажите номер документа.")
      return
    }

    setSubmitting(true)
    try {
      const form = new FormData()
      if (selectedCp?.id) form.set("counterpartyId", selectedCp.id)
      form.set("counterpartyInn", cleanInn)
      if (counterpartyKpp.trim()) form.set("counterpartyKpp", counterpartyKpp.replace(/\D+/g, ""))
      form.set("counterpartyName", counterpartyName.trim())
      if (leaseContractId) form.set("leaseContractId", leaseContractId)
      form.set("docType", docType)
      form.set("docNumber", docNumber.trim())
      form.set("docDate", docDate)
      if (totalAmount.trim()) form.set("totalAmount", totalAmount.trim().replace(",", "."))
      if (note.trim()) form.set("note", note.trim())
      if (file) form.set("file", file)

      const response = await fetch("/api/edo/documents/send-draft", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        body: form,
      })
      const data = (await response.json().catch(() => ({}))) as { document?: EdoDocumentItem; error?: string }
      if (!response.ok || !data.document) {
        setError(data.error || "Не удалось отправить черновик документа в СБИС.")
        return
      }
      toast.success("Черновик документа передан в СБИС для подписания КЭП.")
      onCreated(data.document)
    } catch {
      setError("Не удалось выполнить запрос. Проверьте соединение и повторите попытку.")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col overflow-hidden" data-testid="edo-send-draft-form">
      <div className="shrink-0 min-w-0 border-b border-border/70 px-5 pt-5 pb-4 sm:px-6 sm:pt-6">
        <DialogHeader className="text-left">
          <DialogTitle>Отправить черновик в СБИС</DialogTitle>
          <DialogDescription>
            Документ создаётся в статусе «Черновик» в СБИС. Подписание усиленной КЭП выполняет бухгалтер в личном кабинете СБИС.
          </DialogDescription>
        </DialogHeader>
      </div>

      <div className="min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 sm:px-6">
        {!presetCounterparty ? (
          <div className="space-y-2">
            <Label htmlFor={cpSearchId}>Выбор контрагента из реестра 1С</Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                id={cpSearchId}
                type="search"
                value={cpQuery}
                onChange={(event) => setCpQuery(event.target.value)}
                placeholder="Начните вводить название или ИНН…"
                className="min-h-11 pl-9 text-base md:text-base"
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            {cpOptions.length > 0 ? (
              <ul className="max-h-36 space-y-1 overflow-y-auto rounded-lg border border-border bg-[var(--surface-sunken)]/40 p-1.5">
                {cpOptions.map((item) => {
                  const active = selectedCp?.id === item.id
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCp({ id: item.id, name: item.name, inn: item.inn, kpp: item.kpp })
                          setCounterpartyName(item.name)
                          setCounterpartyInn(item.inn ?? "")
                          setCounterpartyKpp(item.kpp ?? "")
                          setLeaseContractId("")
                        }}
                        className={cn(
                          "flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-3 py-1.5 text-left text-sm transition-colors outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                          active ? "bg-primary text-primary-foreground" : "hover:bg-card",
                        )}
                      >
                        <span className="truncate font-medium">{item.name}</span>
                        <span className={cn("shrink-0 text-xs tabular-nums", active ? "text-primary-foreground/85" : "text-muted-foreground")}>
                          {item.inn ? `ИНН ${item.inn}` : "без ИНН"}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : null}
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor={nameId}>Наименование контрагента *</Label>
            <Input
              id={nameId}
              required
              value={counterpartyName}
              onChange={(event) => setCounterpartyName(event.target.value)}
              placeholder="ООО «Компания»"
              className="min-h-11 text-base md:text-base"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={innId}>ИНН контрагента *</Label>
            <Input
              id={innId}
              required
              inputMode="numeric"
              maxLength={12}
              value={counterpartyInn}
              onChange={(event) => setCounterpartyInn(event.target.value.replace(/\D+/g, "").slice(0, 12))}
              placeholder="10 или 12 цифр"
              className="min-h-11 font-mono text-base tabular-nums md:text-base"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={kppId}>КПП (для юрлиц)</Label>
            <Input
              id={kppId}
              inputMode="numeric"
              maxLength={9}
              value={counterpartyKpp}
              onChange={(event) => setCounterpartyKpp(event.target.value.replace(/\D+/g, "").slice(0, 9))}
              placeholder="9 цифр"
              className="min-h-11 font-mono text-base tabular-nums md:text-base"
            />
          </div>
        </div>

        {contracts.length > 0 ? (
          <div className="space-y-1.5">
            <Label htmlFor={contractId}>Договор аренды (необязательно)</Label>
            <select
              id={contractId}
              value={leaseContractId}
              onChange={(event) => setLeaseContractId(event.target.value)}
              className="min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <option value="">Без привязки к договору</option>
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>
                  Договор № {c.number} от {formatEdoDate(c.date)}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={typeId}>Тип документа *</Label>
            <select
              id={typeId}
              value={docType}
              onChange={(event) => setDocType(event.target.value as EdoDocumentTypeValue)}
              className="min-h-11 w-full rounded-md border border-input bg-card px-3 py-2 text-base text-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              {EDO_DOCUMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {EDO_DOC_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={numberId}>Номер документа *</Label>
            <Input
              id={numberId}
              required
              maxLength={100}
              value={docNumber}
              onChange={(event) => setDocNumber(event.target.value)}
              placeholder="Например, УПД-2026-0501"
              className="min-h-11 text-base tabular-nums md:text-base"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={dateId}>Дата документа *</Label>
            <Input
              id={dateId}
              type="date"
              required
              value={docDate}
              onChange={(event) => setDocDate(event.target.value)}
              className="min-h-11 text-base tabular-nums md:text-base"
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor={amountId}>Сумма, руб.</Label>
            <Input
              id={amountId}
              type="text"
              inputMode="decimal"
              value={totalAmount}
              onChange={(event) => setTotalAmount(event.target.value)}
              placeholder="0.00"
              className="min-h-11 text-base tabular-nums md:text-base"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={noteId}>Примечание / основание</Label>
          <Textarea
            id={noteId}
            rows={2}
            maxLength={2000}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Арендная плата, возмещение коммунальных услуг или номер расчёта…"
            className="text-base md:text-base"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={fileId}>Файл вложения (до 25 МБ)</Label>
          <div className="flex flex-col gap-2 rounded-xl border border-dashed border-border bg-[var(--surface-sunken)]/45 p-3">
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Paperclip className="size-4 shrink-0" aria-hidden="true" />
              <span className="truncate">{file ? file.name : "Файл не выбран — сформируется печатная PDF-форма"}</span>
            </div>
            <input
              id={fileId}
              type="file"
              accept=".pdf,.docx,.doc,.xlsx,.xls,.xml,.png,.jpg,.jpeg"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              className="min-h-11 w-full cursor-pointer text-base text-foreground file:mr-3 file:min-h-10 file:rounded-md file:border file:border-border file:bg-card file:px-3 file:text-sm file:font-medium file:text-foreground hover:file:bg-accent"
            />
          </div>
        </div>
      </div>

      <div className="shrink-0 min-w-0 space-y-3 border-t border-border bg-popover px-5 py-3.5 sm:px-6">
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="outline" className="min-h-11" onClick={onCancel} disabled={submitting}>
            Отмена
          </Button>
          <Button type="submit" className="min-h-11 gap-2" disabled={submitting}>
            <Send className="size-4" aria-hidden="true" />
            {submitting ? "Отправляю…" : "Отправить черновик"}
          </Button>
        </DialogFooter>
      </div>
    </form>
  )
}
