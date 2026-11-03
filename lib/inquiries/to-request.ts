import type { NextResponse } from "next/server"
import { z } from "zod"
import { requestCategories } from "@/lib/request-categories"
import { canViewInquiry, inquiryAccessWhere, type InquiryActor } from "./access"
import {
  apiError,
  featureGate,
  forbidden,
  jsonOk,
  readJsonObject,
  unauthorized,
  validationError,
  type Env,
} from "./http"
import { formatInquiryNumber, normalizeInquiryStatus, type LeadStatusValue, type ServiceCategoryValue, type ServiceScopeValue } from "./labels"
import type { StaffUser } from "./route"
import { issuesFromZod } from "./validation"

/**
 * POST /api/inquiries/[id]/request — рабочая заявка из согласованного обращения
 * (ТЗ 3.1.3, 3.4.4). Внешняя услуга идёт тем же маршрутом платных работ, что и
 * дополнительные работы арендатора, но без договора аренды: заявка создаётся по
 * адресу объекта с признаком «требует согласования». История обращения сохраняется.
 */

const REQUEST_TYPE_BY_CATEGORY: Record<ServiceCategoryValue, (typeof requestCategories)[number]> = {
  CLEANING: "CLEANING",
  SECURITY: "SECURITY",
  INTERNET: "GENERAL",
  ENGINEERING: "GENERAL",
  OTHER: "GENERAL",
}

const DEFAULT_SLA_HOURS = 72
const EXTERNAL_BASIS = "Внешняя услуга без договора аренды (ТЗ 3.4.4)"

export const inquiryToRequestSchema = z
  .object({
    subject: z.string().trim().max(200).optional(),
    description: z.string().trim().max(4000).optional(),
    type: z.enum(requestCategories, { message: "Неизвестная категория заявки" }).optional(),
    externalAddressNote: z.string().trim().max(300).optional(),
    slaDeadline: z
      .string()
      .refine((value) => !Number.isNaN(Date.parse(value)), "Проверьте срок выполнения")
      .transform((value) => new Date(value))
      .optional(),
  })
  .strict("Лишнее поле")

export type InquiryForRequest = {
  id: string
  number: number
  status: LeadStatusValue
  assigneeId: string | null
  departmentId: string | null
  requestId: string | null
  premiseId: string | null
  scope: ServiceScopeValue | null
  category: ServiceCategoryValue | null
  serviceTitle: string
  name: string
  organization: string
  phone: string
  email: string | null
  objectAddress: string
  comment: string | null
}

export type NewWorkRequest = {
  inquiryId: string
  authorId: string
  premiseId: string | null
  externalAddress: string
  externalAddressNote: string
  type: (typeof requestCategories)[number]
  subject: string
  description: string
  slaDeadline: Date
  /** Внешняя услуга сразу требует согласования платных работ. */
  paidWork: { basis: string } | null
}

export type InquiryToRequestDeps = {
  env?: Env
  now?: () => Date
  requireSameOrigin: (request: Request) => void
  requireUser: (request: Request) => Promise<StaffUser | null>
  findInquiry: (id: string) => Promise<InquiryForRequest | null>
  /** Создаёт заявку и связывает обращение одной транзакцией; null — обращение уже связали параллельно. */
  createWorkRequest: (input: NewWorkRequest, expectedStatus: LeadStatusValue) => Promise<{ requestId: string } | null>
}

export function workRequestDescription(inquiry: InquiryForRequest): string {
  const contact = [inquiry.organization, inquiry.name, inquiry.phone, inquiry.email].filter(Boolean).join(", ")
  return [
    `Обращение ${formatInquiryNumber(inquiry.number)}: ${inquiry.serviceTitle || "услуга"}.`,
    inquiry.comment ? `Задача: ${inquiry.comment}` : null,
    inquiry.objectAddress ? `Адрес объекта: ${inquiry.objectAddress}` : null,
    contact ? `Контакт заказчика: ${contact}` : null,
  ]
    .filter(Boolean)
    .join("\n")
}

export function createInquiryToRequestHandler(deps: InquiryToRequestDeps) {
  const now = deps.now ?? (() => new Date())

  return async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const disabled = featureGate("inquiries", deps.env)
    if (disabled) return disabled
    try {
      deps.requireSameOrigin(request)
    } catch {
      return apiError(403, "ORIGIN_DENIED", "Запрос отклонён. Обновите страницу.")
    }
    const user = await deps.requireUser(request)
    if (!user) return unauthorized()
    const actor: InquiryActor = { id: user.id, role: user.role, departmentId: user.departmentId ?? null }
    if (!inquiryAccessWhere(actor)) return forbidden()

    const { id } = await context.params
    const inquiry = await deps.findInquiry(id)
    if (!inquiry || !canViewInquiry(actor, inquiry)) return apiError(404, "NOT_FOUND", "Обращение не найдено.")

    if (normalizeInquiryStatus(inquiry.status) !== "AGREED") {
      return apiError(409, "INQUIRY_NOT_AGREED", "Заявку создают из согласованного обращения.")
    }
    if (inquiry.requestId) {
      return apiError(409, "REQUEST_EXISTS", "По обращению уже есть рабочая заявка.")
    }

    const body = (await readJsonObject(request)) ?? {}
    const parsed = inquiryToRequestSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const input = parsed.data

    const external = inquiry.scope === "EXTERNAL" || !inquiry.premiseId
    if (external && !inquiry.objectAddress.trim()) {
      return validationError([{ field: "objectAddress", message: "В обращении нет адреса объекта. Уточните его у заказчика." }])
    }
    const deadline = input.slaDeadline ?? new Date(now().getTime() + DEFAULT_SLA_HOURS * 60 * 60 * 1000)
    if (deadline.getTime() <= now().getTime()) {
      return validationError([{ field: "slaDeadline", message: "Срок выполнения должен быть в будущем" }])
    }

    const created = await deps.createWorkRequest(
      {
        inquiryId: inquiry.id,
        authorId: actor.id,
        premiseId: external ? null : inquiry.premiseId,
        externalAddress: external ? inquiry.objectAddress.trim() : "",
        externalAddressNote: external ? (input.externalAddressNote ?? "") : "",
        type: input.type ?? REQUEST_TYPE_BY_CATEGORY[inquiry.category ?? "OTHER"],
        subject: input.subject || inquiry.serviceTitle || `Обращение ${formatInquiryNumber(inquiry.number)}`,
        description: input.description || workRequestDescription(inquiry),
        slaDeadline: deadline,
        paidWork: external ? { basis: EXTERNAL_BASIS } : null,
      },
      inquiry.status,
    )
    if (!created) return apiError(409, "CONFLICT", "Обращение уже изменили. Обновите страницу.")
    return jsonOk({ requestId: created.requestId }, 201)
  }
}
