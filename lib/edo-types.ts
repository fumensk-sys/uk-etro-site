export type SbisDocumentStatus =
  | "draft"
  | "not_sent"
  | "sent"
  | "pending_signature"
  | "signed"
  | "rejected"
  | "error"

export interface SbisDocumentStatusConfig {
  label: string
  color: string
  description: string
  canSign: boolean
  canResend: boolean
}

export const sbisStatusConfig: Record<
  SbisDocumentStatus,
  SbisDocumentStatusConfig
> = {
  draft: {
    label: "Черновик",
    color: "bg-muted text-muted-foreground",
    description: "Документ подготовлен и еще не отправлен в СБИС",
    canSign: false,
    canResend: false,
  },
  not_sent: {
    label: "Черновик",
    color: "bg-muted text-muted-foreground",
    description: "Документ подготовлен и еще не отправлен в СБИС",
    canSign: false,
    canResend: false,
  },
  sent: {
    label: "Отправлен",
    color: "bg-info/10 text-info",
    description: "Документ передан в СБИС, ожидается подписание",
    canSign: false,
    canResend: false,
  },
  pending_signature: {
    label: "На подписи",
    color: "bg-warning/10 text-warning",
    description: "Ожидает подписи контрагента",
    canSign: true,
    canResend: false,
  },
  signed: {
    label: "Подписан",
    color: "bg-success/10 text-success",
    description: "Документ подписан всеми сторонами",
    canSign: false,
    canResend: false,
  },
  rejected: {
    label: "Отклонен",
    color: "bg-destructive/10 text-destructive",
    description: "Контрагент отклонил подписание",
    canSign: false,
    canResend: true,
  },
  error: {
    label: "Ошибка",
    color: "bg-destructive/10 text-destructive",
    description: "Техническая ошибка при отправке или получении",
    canSign: false,
    canResend: true,
  },
}

export interface EdoDocument {
  id: string
  contractId: string
  type: "contract" | "addendum" | "act" | "invoice"
  title: string
  fileUrl: string
  generatedPdfUrl?: string
  sbisDocumentId?: string
  sbisStatus: SbisDocumentStatus
  version: number
  parentVersionId?: string
  createdAt: string
  updatedAt: string
  signedAt?: string
  signedPdfUrl?: string
  errorMessage?: string
}

export interface DocumentVersion {
  id: string
  documentId: string
  version: number
  fileUrl: string
  status: SbisDocumentStatus
  createdAt: string
  createdBy: string
  comment?: string
}

export interface SbisSendDocumentRequest {
  documentFile: File | Blob
  documentType: string
  counterpartyInn: string
  counterpartyKpp?: string
  counterpartyEmail: string
  signatureDeadline?: string
}

export interface SbisSendDocumentResponse {
  success: boolean
  documentId?: string
  error?: string
}

export interface SbisStatusResponse {
  documentId: string
  status: SbisDocumentStatus
  signedAt?: string
  signedPdfUrl?: string
  rejectionReason?: string
}

export interface IntegrationLog {
  id: string
  service: "sbis"
  direction: "outgoing" | "incoming"
  endpoint: string
  requestBody?: Record<string, unknown>
  responseBody?: Record<string, unknown>
  httpStatus?: number
  success: boolean
  errorMessage?: string
  documentId?: string
  createdAt: string
}

export interface ContractTemplateVariables {
  contract_number: string
  contract_date: string
  tenant_name: string
  tenant_inn: string
  tenant_kpp?: string
  tenant_address: string
  property_address: string
  property_area: number
  rent_amount: number
  start_date: string
  end_date: string
  uk_name: string
  uk_inn: string
  uk_director: string
}

export interface DocumentTemplate {
  id: string
  name: string
  type: "contract" | "addendum" | "act" | "invoice"
  templateFileUrl: string
  variables: string[]
  isActive: boolean
  createdAt: string
}
