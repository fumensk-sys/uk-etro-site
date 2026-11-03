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
} from "./http"
import {
  LEAD_SOURCE_LABELS,
  SERVICE_CATEGORY_LABELS,
  SERVICE_SCOPE_LABELS,
} from "./labels"
import type { OfferFacts, StaffUser } from "./route"
import { compareRules, ruleSpecificity, sameConditions, type RoutingConditions } from "./routing"
import type { InquiryPerson } from "./serializers"
import { issuesFromZod, routingRuleInputSchema } from "./validation"

/**
 * Правила маршрутизации обращений (ТЗ 3.1.3), только администратор:
 * GET/POST /api/inquiries/routing-rules, PATCH/DELETE /api/inquiries/routing-rules/[id].
 */

export type RoutingRuleData = RoutingConditions & {
  departmentId: string | null
  assigneeId: string | null
  isActive: boolean
}

export type RoutingRuleRecord = RoutingRuleData & {
  id: string
  createdAt: Date
  updatedAt: Date
  serviceOffer?: { id: string; title: string } | null
  assignee?: InquiryPerson | null
}

export type AuditEntry = {
  actorId: string
  action: string
  entity: string
  entityId: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
}

export type RoutingRuleHandlersDeps = {
  env?: Env
  requireUser: (request: Request) => Promise<StaffUser | null>
  listRules: () => Promise<RoutingRuleRecord[]>
  findRule: (id: string) => Promise<RoutingRuleRecord | null>
  createRule: (data: RoutingRuleData) => Promise<RoutingRuleRecord>
  updateRule: (id: string, data: RoutingRuleData) => Promise<RoutingRuleRecord>
  deleteRule: (id: string) => Promise<void>
  findOffer: (id: string) => Promise<OfferFacts | null>
  /** До модели Department (PR платформы) подразделений нет, и проверка всегда отказывает. */
  departmentExists: (id: string) => Promise<boolean>
  isEligibleAssignee: (userId: string) => Promise<boolean>
  audit: (entry: AuditEntry) => Promise<void>
}

export function serializeRoutingRule(rule: RoutingRuleRecord) {
  return {
    id: rule.id,
    source: rule.source,
    sourceLabel: rule.source ? LEAD_SOURCE_LABELS[rule.source] : null,
    serviceOfferId: rule.serviceOfferId,
    serviceTitle: rule.serviceOffer?.title ?? null,
    category: rule.category,
    categoryLabel: rule.category ? SERVICE_CATEGORY_LABELS[rule.category] : null,
    scope: rule.scope,
    scopeLabel: rule.scope ? SERVICE_SCOPE_LABELS[rule.scope] : null,
    departmentId: rule.departmentId,
    assignee: rule.assignee
      ? { id: rule.assignee.id, name: `${rule.assignee.firstName} ${rule.assignee.lastName}`.trim() }
      : null,
    isActive: rule.isActive,
    specificity: ruleSpecificity(rule),
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  }
}

function snapshot(rule: RoutingRuleData): Record<string, unknown> {
  return {
    source: rule.source,
    serviceOfferId: rule.serviceOfferId,
    category: rule.category,
    scope: rule.scope,
    departmentId: rule.departmentId,
    assigneeId: rule.assigneeId,
    isActive: rule.isActive,
  }
}

export function createRoutingRuleHandlers(deps: RoutingRuleHandlersDeps) {
  async function admin(request: Request): Promise<{ error: NextResponse } | { user: StaffUser }> {
    const disabled = featureGate("inquiries", deps.env)
    if (disabled) return { error: disabled }
    const user = await deps.requireUser(request)
    if (!user) return { error: unauthorized() }
    if (user.role !== "ADMIN") return { error: forbidden() }
    return { user }
  }

  /** Активное правило проверяется целиком; отключить можно любое, в том числе устаревшее. */
  async function checkRule(data: RoutingRuleData, excludeId?: string): Promise<NextResponse | null> {
    if (data.serviceOfferId) {
      const offer = await deps.findOffer(data.serviceOfferId)
      if (!offer) return apiError(422, "SERVICE_NOT_FOUND", "Услуга не найдена.")
      if ((data.category && data.category !== offer.category) || (data.scope && data.scope !== offer.scope)) {
        return validationError([
          { field: "category", message: "Категория и территория должны совпадать с услугой или оставаться пустыми" },
        ])
      }
    }
    if (!data.isActive) return null
    if (!data.departmentId && !data.assigneeId) {
      return validationError([{ field: "assigneeId", message: "Укажите подразделение или ответственного" }])
    }
    if (data.departmentId && !(await deps.departmentExists(data.departmentId))) {
      return apiError(422, "DEPARTMENT_NOT_FOUND", "Подразделение не найдено.")
    }
    if (data.assigneeId && !(await deps.isEligibleAssignee(data.assigneeId))) {
      return apiError(422, "ASSIGNEE_INVALID", "Ответственным может быть только активный сотрудник.")
    }
    const duplicate = (await deps.listRules()).find(
      (rule) => rule.isActive && rule.id !== excludeId && sameConditions(rule, data),
    )
    if (duplicate) {
      return apiError(409, "RULE_CONFLICT", "Активное правило с такими условиями уже есть. Измените его или отключите.")
    }
    return null
  }

  async function GET(request: Request): Promise<NextResponse> {
    const gate = await admin(request)
    if ("error" in gate) return gate.error
    const rules = (await deps.listRules()).sort(compareRules)
    return jsonOk({ rules: rules.map(serializeRoutingRule) })
  }

  async function POST(request: Request): Promise<NextResponse> {
    const gate = await admin(request)
    if ("error" in gate) return gate.error
    const body = await readJsonObject(request)
    if (!body) return apiError(400, "BAD_REQUEST", "Ожидается JSON-объект.")
    const parsed = routingRuleInputSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const data: RoutingRuleData = {
      source: parsed.data.source ?? null,
      serviceOfferId: parsed.data.serviceOfferId ?? null,
      category: parsed.data.category ?? null,
      scope: parsed.data.scope ?? null,
      departmentId: parsed.data.departmentId ?? null,
      assigneeId: parsed.data.assigneeId ?? null,
      isActive: parsed.data.isActive ?? true,
    }
    const problem = await checkRule(data)
    if (problem) return problem
    const rule = await deps.createRule(data)
    await deps.audit({
      actorId: gate.user.id,
      action: "routingRule.create",
      entity: "RoutingRule",
      entityId: rule.id,
      after: snapshot(rule),
    })
    return jsonOk({ rule: serializeRoutingRule(rule) }, 201)
  }

  async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const gate = await admin(request)
    if ("error" in gate) return gate.error
    const { id } = await context.params
    const existing = await deps.findRule(id)
    if (!existing) return apiError(404, "NOT_FOUND", "Правило не найдено.")
    const body = await readJsonObject(request)
    if (!body) return apiError(400, "BAD_REQUEST", "Ожидается JSON-объект.")
    const parsed = routingRuleInputSchema.safeParse(body)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const patch = parsed.data
    const data: RoutingRuleData = {
      source: patch.source !== undefined ? patch.source : existing.source,
      serviceOfferId: patch.serviceOfferId !== undefined ? patch.serviceOfferId : existing.serviceOfferId,
      category: patch.category !== undefined ? patch.category : existing.category,
      scope: patch.scope !== undefined ? patch.scope : existing.scope,
      departmentId: patch.departmentId !== undefined ? patch.departmentId : existing.departmentId,
      assigneeId: patch.assigneeId !== undefined ? patch.assigneeId : existing.assigneeId,
      isActive: patch.isActive ?? existing.isActive,
    }
    const problem = await checkRule(data, id)
    if (problem) return problem
    const rule = await deps.updateRule(id, data)
    await deps.audit({
      actorId: gate.user.id,
      action: "routingRule.update",
      entity: "RoutingRule",
      entityId: id,
      before: snapshot(existing),
      after: snapshot(rule),
    })
    return jsonOk({ rule: serializeRoutingRule(rule) })
  }

  async function DELETE(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const gate = await admin(request)
    if ("error" in gate) return gate.error
    const { id } = await context.params
    const existing = await deps.findRule(id)
    if (!existing) return apiError(404, "NOT_FOUND", "Правило не найдено.")
    await deps.deleteRule(id)
    await deps.audit({
      actorId: gate.user.id,
      action: "routingRule.delete",
      entity: "RoutingRule",
      entityId: id,
      before: snapshot(existing),
    })
    return jsonOk({ ok: true })
  }

  return { GET, POST, PATCH, DELETE }
}
