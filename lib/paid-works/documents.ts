import { FILE_POLICIES, type FilePolicy } from "@/lib/files/policies"
import { MIME } from "@/lib/files/signature"

/**
 * Документы платных работ ТЗ 3.4.2–3.4.3: согласованное предложение, договор или иной согласующий
 * документ, счёт в PDF, подтверждение оплаты. Файлы лежат в общем хранилище (lib/files) с видом
 * объекта "paidWork"; скачивают их только ADMIN и CONTRACT_OFFICER (финансовые вложения, ТЗ 3.4.3).
 */

export const PAID_WORK_DOCUMENT_KINDS = ["PROPOSAL", "CONTRACT", "INVOICE", "PAYMENT", "OTHER"] as const

export type PaidWorkDocumentKindValue = (typeof PAID_WORK_DOCUMENT_KINDS)[number]

export const PAID_WORK_DOCUMENT_LABELS: Record<PaidWorkDocumentKindValue, string> = {
  PROPOSAL: "Согласованное предложение",
  CONTRACT: "Договор или согласующий документ",
  INVOICE: "Счёт (PDF)",
  PAYMENT: "Подтверждение оплаты",
  OTHER: "Другой документ",
}

/** Вид объекта для StoredFile.ownerKind и assertCanAccess; ownerId — id согласования. */
export const PAID_WORK_FILE_OWNER = "paidWork"

const MB = 1024 * 1024

/** Счёт принимается только в PDF (ТЗ 3.4.2); остальное — документы и сканы. */
const INVOICE_POLICY: FilePolicy = { name: "paidWorkInvoice", mimes: [MIME.pdf], maxBytes: 30 * MB }

export function paidWorkDocumentPolicy(kind: PaidWorkDocumentKindValue): FilePolicy {
  return kind === "INVOICE" ? INVOICE_POLICY : FILE_POLICIES.imagesAndDocuments
}

export function isPaidWorkDocumentKind(value: unknown): value is PaidWorkDocumentKindValue {
  return typeof value === "string" && (PAID_WORK_DOCUMENT_KINDS as readonly string[]).includes(value)
}
