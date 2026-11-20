import {
  INQUIRY_STATUS_LABELS,
  LEAD_EVENT_LABELS,
  LEAD_SOURCE_LABELS,
  SERVICE_CATEGORY_LABELS,
  SERVICE_SCOPE_LABELS,
  formatInquiryNumber,
  normalizeInquiryStatus,
  type LeadEventTypeValue,
  type LeadSourceValue,
  type LeadStatusValue,
  type ServiceCategoryValue,
  type ServiceScopeValue,
} from "./labels"

export type InquiryPerson = { id: string; firstName: string; lastName: string }

export type InquiryRow = {
  id: string
  number: number
  status: LeadStatusValue
  source: LeadSourceValue
  name: string
  organization: string
  phone: string
  email: string | null
  objectAddress: string
  serviceOfferId: string | null
  serviceTitle: string
  category: ServiceCategoryValue | null
  scope: ServiceScopeValue | null
  departmentId: string | null
  assigneeId: string | null
  createdAt: Date
  updatedAt: Date
  assignee?: InquiryPerson | null
}

export type InquiryEventRow = {
  id: string
  type: LeadEventTypeValue
  actorId: string | null
  fromStatus: LeadStatusValue | null
  toStatus: LeadStatusValue | null
  comment: string | null
  metadata: unknown
  createdAt: Date
  actor?: InquiryPerson | null
}

export type InquiryDetailRow = InquiryRow & {
  comment: string | null
  premiseId: string | null
  requestId: string | null
  routingRuleId: string | null
  counterpartyId: string | null
  consent: boolean
  consentVersion: string
  consentAt: Date | null
  closeReason: string | null
  events: InquiryEventRow[]
  /** Вложения заявителя (StoredFile, ownerKind "inquiry"); скачиваются через /api/files/<id>. */
  attachments?: InquiryAttachmentRow[]
}

export type InquiryAttachmentRow = { id: string; originalName: string; mime: string; size: number; createdAt: Date }

function person(value: InquiryPerson | null | undefined) {
  if (!value) return null
  return { id: value.id, name: `${value.firstName} ${value.lastName}`.trim() }
}

function statusView(status: LeadStatusValue | null) {
  if (!status) return null
  const normalized = normalizeInquiryStatus(status)
  return { status: normalized, label: INQUIRY_STATUS_LABELS[normalized] }
}

export function serializeInquiry(row: InquiryRow) {
  const status = normalizeInquiryStatus(row.status)
  return {
    id: row.id,
    number: row.number,
    numberLabel: formatInquiryNumber(row.number),
    status,
    statusLabel: INQUIRY_STATUS_LABELS[status],
    source: row.source,
    sourceLabel: LEAD_SOURCE_LABELS[row.source],
    serviceOfferId: row.serviceOfferId,
    serviceTitle: row.serviceTitle,
    category: row.category,
    categoryLabel: row.category ? SERVICE_CATEGORY_LABELS[row.category] : null,
    scope: row.scope,
    scopeLabel: row.scope ? SERVICE_SCOPE_LABELS[row.scope] : null,
    name: row.name,
    organization: row.organization,
    phone: row.phone,
    email: row.email ?? "",
    objectAddress: row.objectAddress,
    departmentId: row.departmentId,
    assignee: person(row.assignee),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export function serializeInquiryDetail(row: InquiryDetailRow) {
  return {
    ...serializeInquiry(row),
    comment: row.comment ?? "",
    premiseId: row.premiseId,
    requestId: row.requestId,
    routingRuleId: row.routingRuleId,
    counterpartyId: row.counterpartyId,
    consent: row.consent,
    consentVersion: row.consentVersion,
    consentAt: row.consentAt ? row.consentAt.toISOString() : null,
    closeReason: row.closeReason,
    attachments: (row.attachments ?? []).map((file) => ({
      id: file.id,
      name: file.originalName,
      mime: file.mime,
      size: file.size,
      url: `/api/files/${file.id}`,
      createdAt: file.createdAt.toISOString(),
    })),
    events: row.events.map((event) => ({
      id: event.id,
      type: event.type,
      typeLabel: LEAD_EVENT_LABELS[event.type],
      actor: person(event.actor),
      from: statusView(event.fromStatus),
      to: statusView(event.toStatus),
      comment: event.comment,
      metadata: event.metadata ?? null,
      createdAt: event.createdAt.toISOString(),
    })),
  }
}
