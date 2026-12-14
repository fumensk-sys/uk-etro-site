import type { InlineDocumentFile } from "@/components/documents/inline-document-viewer"
import type { StatusKey } from "@/components/ui/status-badge"
import {
  EDO_DIRECTION_LABELS,
  EDO_DOC_TYPE_LABELS,
  EDO_STATUS_LABELS,
  type EdoDirectionValue,
  type EdoDocumentStatusValue,
  type EdoDocumentTypeValue,
} from "@/lib/edo/sbis/types"

export type EdoAttachmentItem = {
  id: string
  externalId: string
  fileName: string
  mimeType: string
  sizeBytes: number
  isPrintForm: boolean
  createdAt: string
  downloadUrl: string
  inlineUrl: string
}

export type EdoDocumentItem = {
  id: string
  provider: string
  externalId: string
  direction: EdoDirectionValue
  docType: EdoDocumentTypeValue
  rawDocType: string
  docNumber: string
  docDate: string | null
  totalAmount: string | null
  currency: string
  status: EdoDocumentStatusValue
  rawStatus: string
  counterpartyInn: string
  counterpartyKpp: string
  counterpartyName: string
  counterpartyId: string | null
  leaseContractId: string | null
  chargeRunId: string | null
  sbisUrl: string | null
  syncedAt: string
  createdAt: string
  updatedAt: string
  counterparty: { id: string; name: string; inn: string | null; kpp: string | null } | null
  leaseContract: { id: string; number: string; date: string | null; status?: string } | null
  chargeRun: { id: string; period: string; buildingName: string } | null
  attachments: EdoAttachmentItem[]
}

export type EdoStatusPayload = {
  config: {
    mode: "disabled" | "mock" | "live"
    modeLabel: string
    apiHost: string
    orgInn: string | null
    orgKpp: string | null
    credentialsConfigured: boolean
  }
  syncState: {
    lastStatus: "IDLE" | "RUNNING" | "OK" | "ERROR"
    lastStatusLabel: string
    lastSyncedAt: string | null
    lastError: string | null
    lastEventId: string | null
    syncedCount: number
  }
  counts: {
    total: number
    inbound: number
    outbound: number
    unlinked: number
    byStatus: Record<EdoDocumentStatusValue, number>
  }
}

export const EDO_STATUS_BADGE_KEY: Record<EdoDocumentStatusValue, StatusKey> = {
  DRAFT: "edo_draft",
  SENT: "edo_sent",
  DELIVERED: "edo_delivered",
  SIGNED: "edo_signed",
  REJECTED: "edo_rejected",
  CLARIFICATION: "edo_clarification",
  CANCELLED: "edo_cancelled",
  ERROR: "edo_error",
}

export { EDO_DIRECTION_LABELS, EDO_DOC_TYPE_LABELS, EDO_STATUS_LABELS }

const NOVOSIBIRSK_DATE_TIME = new Intl.DateTimeFormat("ru-RU", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Asia/Novosibirsk",
})

export function formatEdoDate(isoDay: string | null | undefined): string {
  if (!isoDay) return "—"
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDay)
  return match ? `${match[3]}.${match[2]}.${match[1]}` : "—"
}

export function formatEdoDateTime(iso: string | null | undefined): string {
  if (!iso) return "Ещё не выполнялась"
  const date = new Date(iso)
  return Number.isNaN(date.getTime()) ? "—" : NOVOSIBIRSK_DATE_TIME.format(date)
}

/**
 * Форматирование десятичной строки суммы без преобразования в float (строго строкой с точкой из API).
 */
export function formatEdoAmount(amount: string | null | undefined, currency = "RUB"): string {
  if (!amount || amount.trim() === "") return "—"
  const clean = amount.trim().replace(",", ".")
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(clean)
  if (!match) return amount
  const sign = match[1] === "-" ? "−" : ""
  const intPart = match[2]!.replace(/\B(?=(\d{3})+(?!\d))/g, "\u00A0")
  const fracPart = (match[3] ?? "00").padEnd(2, "0").slice(0, 2)
  const unit = currency.toUpperCase() === "RUB" ? "₽" : currency.toUpperCase()
  return `${sign}${intPart},${fracPart}\u00A0${unit}`
}

export function formatEdoDocTitle(doc: Pick<EdoDocumentItem, "docType" | "docNumber" | "docDate">): string {
  const typeLabel = EDO_DOC_TYPE_LABELS[doc.docType] ?? "Документ"
  const numberPart = doc.docNumber ? ` № ${doc.docNumber}` : ""
  const datePart = doc.docDate ? ` от ${formatEdoDate(doc.docDate)}` : ""
  return `${typeLabel}${numberPart}${datePart}`
}

export function edoDocToViewerFiles(doc: EdoDocumentItem): InlineDocumentFile[] {
  return doc.attachments.map((att) => ({
    id: att.id,
    url: att.downloadUrl,
    name: att.fileName,
    mimeType: att.mimeType,
    size: att.sizeBytes,
    hint: att.isPrintForm ? "Печатная форма СБИС" : "Вложение пакета ЭДО",
  }))
}
