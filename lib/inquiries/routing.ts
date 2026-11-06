import type { LeadSourceValue, ServiceCategoryValue, ServiceScopeValue } from "./labels"

/**
 * Маршрутизация обращения ТЗ 3.1.3: правило задаёт условия (источник, услуга,
 * категория, территория) и цель (подразделение и/или ответственный).
 *
 * Пустое условие совпадает с любым значением. Из совпавших правил выигрывает
 * самое точное: услуга важнее категории, категория важнее территории, территория
 * важнее источника. При равной точности — правило, созданное раньше.
 */

export type RoutingFacts = {
  source: LeadSourceValue
  serviceOfferId: string | null
  category: ServiceCategoryValue | null
  scope: ServiceScopeValue | null
}

export type RoutingConditions = {
  source: LeadSourceValue | null
  serviceOfferId: string | null
  category: ServiceCategoryValue | null
  scope: ServiceScopeValue | null
}

export type RoutingRuleCandidate = RoutingConditions & {
  id: string
  departmentId: string | null
  assigneeId: string | null
  isActive: boolean
  createdAt: Date
  /** Ответственный активен и может вести обращения; иначе правило работает только по подразделению. */
  assigneeEligible: boolean
  /** Подразделение активно; до появления модели Department всегда true. */
  departmentEligible: boolean
}

export type RoutingTarget = {
  routingRuleId: string
  departmentId: string | null
  assigneeId: string | null
}

const WEIGHTS = { serviceOfferId: 8, category: 4, scope: 2, source: 1 } as const

export function ruleSpecificity(rule: RoutingConditions): number {
  let score = 0
  if (rule.serviceOfferId) score += WEIGHTS.serviceOfferId
  if (rule.category) score += WEIGHTS.category
  if (rule.scope) score += WEIGHTS.scope
  if (rule.source) score += WEIGHTS.source
  return score
}

export function ruleMatches(rule: RoutingConditions, facts: RoutingFacts): boolean {
  if (rule.source && rule.source !== facts.source) return false
  if (rule.serviceOfferId && rule.serviceOfferId !== facts.serviceOfferId) return false
  if (rule.category && rule.category !== facts.category) return false
  if (rule.scope && rule.scope !== facts.scope) return false
  return true
}

export function sameConditions(a: RoutingConditions, b: RoutingConditions): boolean {
  return (
    (a.source ?? null) === (b.source ?? null) &&
    (a.serviceOfferId ?? null) === (b.serviceOfferId ?? null) &&
    (a.category ?? null) === (b.category ?? null) &&
    (a.scope ?? null) === (b.scope ?? null)
  )
}

export function compareRules(
  a: RoutingConditions & { id: string; createdAt: Date },
  b: RoutingConditions & { id: string; createdAt: Date },
): number {
  const bySpecificity = ruleSpecificity(b) - ruleSpecificity(a)
  if (bySpecificity !== 0) return bySpecificity
  const byAge = a.createdAt.getTime() - b.createdAt.getTime()
  if (byAge !== 0) return byAge
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

export function routeInquiry(rules: RoutingRuleCandidate[], facts: RoutingFacts): RoutingTarget | null {
  const candidates = rules
    .filter((rule) => rule.isActive && ruleMatches(rule, facts))
    .map((rule) => ({
      rule,
      departmentId: rule.departmentId && rule.departmentEligible ? rule.departmentId : null,
      assigneeId: rule.assigneeId && rule.assigneeEligible ? rule.assigneeId : null,
    }))
    .filter((candidate) => candidate.departmentId !== null || candidate.assigneeId !== null)
    .sort((a, b) => compareRules(a.rule, b.rule))

  const best = candidates[0]
  if (!best) return null
  return { routingRuleId: best.rule.id, departmentId: best.departmentId, assigneeId: best.assigneeId }
}
