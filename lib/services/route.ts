import type { NextResponse } from "next/server"
import {
  apiError,
  featureGate,
  forbidden,
  jsonOk,
  readJsonObject,
  unauthorized,
  validationError,
  type Env,
} from "@/lib/inquiries/http"
import { SERVICE_CATEGORY_LABELS, SERVICE_SCOPE_LABELS } from "@/lib/inquiries/labels"
import type { AuditEntry } from "@/lib/inquiries/routing-rules-route"
import type { StaffUser } from "@/lib/inquiries/route"
import { issuesFromZod } from "@/lib/inquiries/validation"
import { formatServicePrice } from "./labels"
import {
  normalizeOffer,
  offerIssues,
  serviceOfferCreateSchema,
  serviceOfferPatchSchema,
  type ServiceOfferData,
} from "./validation"

/**
 * Управление витриной услуг (ТЗ 3.1.1), только администратор:
 * GET/POST /api/services, PATCH /api/services/[id]. Удаления нет — услугу отключают,
 * чтобы обращения сохранили ссылку на неё.
 */

export type ServiceOfferRecord = ServiceOfferData & { id: string; createdAt: Date; updatedAt: Date }

export class SlugTakenError extends Error {
  constructor() {
    super("SLUG_TAKEN")
    this.name = "SlugTakenError"
  }
}

export type ServiceOfferHandlersDeps = {
  env?: Env
  requireUser: (request: Request) => Promise<StaffUser | null>
  listOffers: () => Promise<ServiceOfferRecord[]>
  findOffer: (id: string) => Promise<ServiceOfferRecord | null>
  /** Бросает SlugTakenError, если адрес страницы уже занят. */
  createOffer: (data: ServiceOfferData) => Promise<ServiceOfferRecord>
  updateOffer: (id: string, data: ServiceOfferData) => Promise<ServiceOfferRecord>
  audit: (entry: AuditEntry) => Promise<void>
}

export function serializeServiceOffer(offer: ServiceOfferRecord) {
  return {
    id: offer.id,
    slug: offer.slug,
    category: offer.category,
    categoryLabel: SERVICE_CATEGORY_LABELS[offer.category],
    scope: offer.scope,
    scopeLabel: SERVICE_SCOPE_LABELS[offer.scope],
    title: offer.title,
    summary: offer.summary,
    description: offer.description,
    territory: offer.territory,
    conditions: offer.conditions,
    priceKind: offer.priceKind,
    priceAmount: offer.priceAmount,
    priceUnit: offer.priceUnit,
    priceLabel: formatServicePrice(offer),
    isActive: offer.isActive,
    sortOrder: offer.sortOrder,
    createdAt: offer.createdAt.toISOString(),
    updatedAt: offer.updatedAt.toISOString(),
  }
}

function snapshot(offer: ServiceOfferData): Record<string, unknown> {
  return {
    slug: offer.slug,
    category: offer.category,
    scope: offer.scope,
    title: offer.title,
    summary: offer.summary,
    description: offer.description,
    territory: offer.territory,
    conditions: offer.conditions,
    priceKind: offer.priceKind,
    priceAmount: offer.priceAmount,
    priceUnit: offer.priceUnit,
    sortOrder: offer.sortOrder,
    isActive: offer.isActive,
  }
}

const slugTaken = () => apiError(409, "SLUG_TAKEN", "Услуга с таким адресом страницы уже есть.")

export function createServiceOfferHandlers(deps: ServiceOfferHandlersDeps) {
  async function admin(request: Request): Promise<{ error: NextResponse } | { user: StaffUser }> {
    const disabled = featureGate("services", deps.env)
    if (disabled) return { error: disabled }
    const user = await deps.requireUser(request)
    if (!user) return { error: unauthorized() }
    if (user.role !== "ADMIN") return { error: forbidden() }
    return { user }
  }

  async function GET(request: Request): Promise<NextResponse> {
    const gate = await admin(request)
    if ("error" in gate) return gate.error
    const offers = await deps.listOffers()
    return jsonOk({ offers: offers.map(serializeServiceOffer) })
  }

  async function POST(request: Request): Promise<NextResponse> {
    const gate = await admin(request)
    if ("error" in gate) return gate.error
    const body = await readJsonObject(request)
    if (!body) return apiError(400, "BAD_REQUEST", "Ожидается JSON-объект.")
    const parsed = serviceOfferCreateSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const data = normalizeOffer(parsed.data)
    const issues = offerIssues(data)
    if (issues.length > 0) return validationError(issues)
    let offer: ServiceOfferRecord
    try {
      offer = await deps.createOffer(data)
    } catch (error) {
      if (error instanceof SlugTakenError) return slugTaken()
      throw error
    }
    await deps.audit({
      actorId: gate.user.id,
      action: "serviceOffer.create",
      entity: "ServiceOffer",
      entityId: offer.id,
      after: snapshot(offer),
    })
    return jsonOk({ offer: serializeServiceOffer(offer) }, 201)
  }

  async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const gate = await admin(request)
    if ("error" in gate) return gate.error
    const { id } = await context.params
    const existing = await deps.findOffer(id)
    if (!existing) return apiError(404, "NOT_FOUND", "Услуга не найдена.")
    const body = await readJsonObject(request)
    if (!body) return apiError(400, "BAD_REQUEST", "Ожидается JSON-объект.")
    const parsed = serviceOfferPatchSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const patch = parsed.data
    const merged: ServiceOfferData = {
      slug: patch.slug ?? existing.slug,
      category: patch.category ?? existing.category,
      scope: patch.scope ?? existing.scope,
      title: patch.title ?? existing.title,
      summary: patch.summary ?? existing.summary,
      description: patch.description ?? existing.description,
      territory: patch.territory ?? existing.territory,
      conditions: patch.conditions ?? existing.conditions,
      priceKind: patch.priceKind ?? existing.priceKind,
      priceAmount: patch.priceAmount !== undefined ? patch.priceAmount : existing.priceAmount,
      priceUnit: patch.priceUnit ?? existing.priceUnit,
      sortOrder: patch.sortOrder ?? existing.sortOrder,
      isActive: patch.isActive ?? existing.isActive,
    }
    const data = normalizeOffer(merged)
    const issues = offerIssues(data)
    if (issues.length > 0) return validationError(issues)
    let offer: ServiceOfferRecord
    try {
      offer = await deps.updateOffer(id, data)
    } catch (error) {
      if (error instanceof SlugTakenError) return slugTaken()
      throw error
    }
    await deps.audit({
      actorId: gate.user.id,
      action: existing.isActive !== offer.isActive ? (offer.isActive ? "serviceOffer.publish" : "serviceOffer.unpublish") : "serviceOffer.update",
      entity: "ServiceOffer",
      entityId: id,
      before: snapshot(existing),
      after: snapshot(offer),
    })
    return jsonOk({ offer: serializeServiceOffer(offer) })
  }

  return { GET, POST, PATCH }
}
