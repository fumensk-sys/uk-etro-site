import type {
  LeadEventTypeValue,
  LeadSourceValue,
  ServiceCategoryValue,
  ServiceScopeValue,
} from "./labels"
import { routeInquiry, type RoutingRuleCandidate } from "./routing"

/**
 * Регистрация обращения из любого канала: публичная форма (SERVICE), письмо
 * (EMAIL, коннектор чата 6), звонок (PHONE, сотрудник). Обращение получает
 * номер, ответственного по правилам маршрутизации и первые записи истории.
 * Договор и доступ в кабинеты при этом не создаются (ТЗ 3.1.2).
 */

export type NewInquiry = {
  source: LeadSourceValue
  name: string
  organization: string
  phone: string
  email: string | null
  objectAddress: string
  comment: string | null
  premiseId: string | null
  serviceOfferId: string | null
  serviceTitle: string
  category: ServiceCategoryValue | null
  scope: ServiceScopeValue | null
  consent: boolean
  consentVersion: string
  consentAt: Date | null
  /** Сотрудник, зарегистрировавший обращение; null для формы на сайте и писем. */
  actorId: string | null
}

export type InquiryEventDraft = {
  type: LeadEventTypeValue
  actorId: string | null
  comment?: string | null
  metadata?: Record<string, string | number | boolean | null>
}

export type InquiryInsert = Omit<NewInquiry, "actorId"> & {
  status: "NEW"
  departmentId: string | null
  assigneeId: string | null
  routingRuleId: string | null
}

export type InquiryCreateStore = {
  loadRoutingCandidates(): Promise<RoutingRuleCandidate[]>
  /** Обращение и его события пишутся одной транзакцией. */
  insert(data: InquiryInsert, events: InquiryEventDraft[]): Promise<{ id: string; number: number; createdAt: Date }>
}

export type CreatedInquiry = {
  id: string
  number: number
  createdAt: Date
  status: "NEW"
  departmentId: string | null
  assigneeId: string | null
  routingRuleId: string | null
}

export async function createInquiry(store: InquiryCreateStore, input: NewInquiry): Promise<CreatedInquiry> {
  const target = routeInquiry(await store.loadRoutingCandidates(), {
    source: input.source,
    serviceOfferId: input.serviceOfferId,
    category: input.category,
    scope: input.scope,
  })

  const events: InquiryEventDraft[] = [
    { type: "CREATED", actorId: input.actorId, metadata: { source: input.source } },
  ]
  if (target) {
    events.push({
      type: "ROUTED",
      actorId: null,
      metadata: {
        routingRuleId: target.routingRuleId,
        departmentId: target.departmentId,
        assigneeId: target.assigneeId,
      },
    })
  }

  const created = await store.insert(
    {
      source: input.source,
      name: input.name,
      organization: input.organization,
      phone: input.phone,
      email: input.email,
      objectAddress: input.objectAddress,
      comment: input.comment,
      premiseId: input.premiseId,
      serviceOfferId: input.serviceOfferId,
      serviceTitle: input.serviceTitle,
      category: input.category,
      scope: input.scope,
      consent: input.consent,
      consentVersion: input.consentVersion,
      consentAt: input.consentAt,
      status: "NEW",
      departmentId: target?.departmentId ?? null,
      assigneeId: target?.assigneeId ?? null,
      routingRuleId: target?.routingRuleId ?? null,
    },
    events,
  )

  return {
    ...created,
    status: "NEW",
    departmentId: target?.departmentId ?? null,
    assigneeId: target?.assigneeId ?? null,
    routingRuleId: target?.routingRuleId ?? null,
  }
}
