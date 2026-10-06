import { after } from "next/server"
import { requireCurrentUser } from "@/lib/auth-server"
import { isSmtpConfigured, sendMailSafe } from "@/lib/mailer"
import { prisma } from "@/lib/prisma"
import { managedDepartmentIds } from "@/lib/access/departments"
import { audit } from "@/lib/audit/log"
import { isStaffRole } from "@/lib/role-policy"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { createPrismaRateLimitRepository } from "@/lib/security/rate-limit-repository"
import { getClientAddress, requireSameOrigin } from "@/lib/security/request-security"
import { claimFormToken, consumeWindowLimit } from "./antispam"
import { createInquiry, type InquiryCreateStore } from "./create"
import { inquiryCreatedEvent } from "./events"
import { createFormTokens, resolveFormTokenSecret } from "./form-token"
import { moduleLog } from "./log"
import { sendInquiryConfirmation } from "./notify"
import { createInquiryHandlers, type StaffUser } from "./route"
import { createRoutingRuleHandlers, type AuditEntry } from "./routing-rules-route"
import { createInquiryUpdateHandler } from "./update-route"

const log = moduleLog("inquiries")
const rateLimits = createPrismaRateLimitRepository()
const personSelect = { id: true, firstName: true, lastName: true } as const

export const inquiryStore: InquiryCreateStore = {
  async loadRoutingCandidates() {
    const rules = await prisma.routingRule.findMany({
      where: { isActive: true },
      include: {
        assignee: { select: { isActive: true, role: true } },
        department: { select: { isActive: true } },
      },
    })
    return rules.map((rule) => ({
      id: rule.id,
      source: rule.source,
      serviceOfferId: rule.serviceOfferId,
      category: rule.category,
      scope: rule.scope,
      departmentId: rule.departmentId,
      assigneeId: rule.assigneeId,
      isActive: rule.isActive,
      createdAt: rule.createdAt,
      assigneeEligible: Boolean(rule.assignee?.isActive && isStaffRole(rule.assignee.role)),
      departmentEligible: Boolean(rule.department?.isActive),
    }))
  },
  async insert(data, events) {
    return prisma.lead.create({
      data: {
        ...data,
        events: {
          create: events.map((event) => ({
            type: event.type,
            actorId: event.actorId,
            comment: event.comment ?? null,
            metadata: event.metadata ?? undefined,
          })),
        },
      },
      select: { id: true, number: true, createdAt: true },
    })
  },
}

/** Бизнес-журнал платформы (lib/audit/log.ts). */
async function auditEntry(entry: AuditEntry) {
  await audit(entry)
}

/** Сотрудник с подразделением: в сессии его нет, берём из базы. */
async function staffUser(request: Request): Promise<StaffUser | null> {
  const user = await requireCurrentUser(request)
  if (!user) return null
  const row = await prisma.user.findUnique({ where: { id: user.id }, select: { departmentId: true } })
  return { id: user.id, role: user.role, departmentId: row?.departmentId ?? null }
}

const managedDepartments = (user: StaffUser) =>
  managedDepartmentIds({ id: user.id, role: user.role, departmentId: user.departmentId ?? null })

export const inquiryHandlers = createInquiryHandlers({
  log,
  formTokens: createFormTokens({ secret: resolveFormTokenSecret() }),
  requireSameOrigin: (request) => requireSameOrigin(request),
  clientAddress: (request) => getClientAddress(request),
  consumeLimit: (input) => consumeWindowLimit(rateLimits, input),
  claimFormToken: (token) => claimFormToken(rateLimits, token),
  findActiveOffer: (id) =>
    prisma.serviceOffer.findFirst({
      where: { id, isActive: true },
      select: { id: true, title: true, category: true, scope: true },
    }),
  createInquiry: (input) => createInquiry(inquiryStore, input),
  writeAudit: (event) => writeSecurityAudit(event),
  afterResponse: (task) => after(task),
  async publishCreated(inquiry) {
    // Чат 4 подключает здесь notify(): уведомление ответственному, подразделению или администраторам.
    log.info("event", { ...inquiryCreatedEvent(inquiry) })
  },
  confirmToApplicant: (inquiry) =>
    sendInquiryConfirmation(
      {
        sendMail: sendMailSafe,
        async recordConfirmation(inquiryId, outcome) {
          await prisma.leadEvent.create({
            data: { leadId: inquiryId, type: "CONFIRMATION", metadata: { channel: "email", outcome } },
          })
        },
      },
      inquiry,
    ),
  mailEnabled: () => isSmtpConfigured(),
  requireUser: staffUser,
  managedDepartmentIds: managedDepartments,
  async listInquiries(where, page) {
    const [items, total] = await prisma.$transaction([
      prisma.lead.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: page.skip,
        take: page.take,
        include: { assignee: { select: personSelect } },
      }),
      prisma.lead.count({ where }),
    ])
    return { items, total }
  },
  findInquiry: (where) =>
    prisma.lead.findFirst({
      where,
      include: {
        assignee: { select: personSelect },
        events: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          include: { actor: { select: personSelect } },
        },
      },
    }),
})

const ruleInclude = {
  serviceOffer: { select: { id: true, title: true } },
  assignee: { select: personSelect },
} as const

export const routingRuleHandlers = createRoutingRuleHandlers({
  requireUser: staffUser,
  listRules: () => prisma.routingRule.findMany({ include: ruleInclude }),
  findRule: (id) => prisma.routingRule.findUnique({ where: { id }, include: ruleInclude }),
  createRule: (data) => prisma.routingRule.create({ data, include: ruleInclude }),
  updateRule: (id, data) => prisma.routingRule.update({ where: { id }, data, include: ruleInclude }),
  async deleteRule(id) {
    await prisma.routingRule.delete({ where: { id } })
  },
  findOffer: (id) =>
    prisma.serviceOffer.findUnique({ where: { id }, select: { id: true, title: true, category: true, scope: true } }),
  async departmentExists(id) {
    return (await prisma.department.count({ where: { id, isActive: true } })) > 0
  },
  async isEligibleAssignee(userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { isActive: true, role: true } })
    return Boolean(user?.isActive && isStaffRole(user.role))
  },
  audit: auditEntry,
})

export const inquiryUpdateHandler = createInquiryUpdateHandler({
  requireSameOrigin: (request) => requireSameOrigin(request),
  requireUser: staffUser,
  managedDepartmentIds: managedDepartments,
  findState: (id) =>
    prisma.lead.findUnique({
      where: { id },
      select: { id: true, status: true, assigneeId: true, departmentId: true, counterpartyId: true, requestId: true },
    }),
  async applyChange(id, expectedStatus, change, event) {
    return prisma.$transaction(async (tx) => {
      // Условие по статусу отсекает параллельное изменение обращения. Действие без смены
      // статуса (комментарий) записывает прежний статус: updateMany с пустыми данными
      // возвращает count 0 и выглядел бы как гонка.
      const updated = await tx.lead.updateMany({
        where: { id, status: expectedStatus },
        data: { ...change, status: change.status ?? expectedStatus },
      })
      if (updated.count === 0) return false
      await tx.leadEvent.create({
        data: {
          leadId: id,
          type: event.type,
          actorId: event.actorId,
          fromStatus: event.fromStatus ?? null,
          toStatus: event.toStatus ?? null,
          comment: event.comment ?? null,
          metadata: event.metadata ?? undefined,
        },
      })
      return true
    })
  },
  async isEligibleAssignee(userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { isActive: true, role: true } })
    return Boolean(user?.isActive && isStaffRole(user.role))
  },
  async isCounterparty(userId) {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    return user?.role === "TENANT"
  },
  async requestExists(requestId) {
    return (await prisma.request.count({ where: { id: requestId } })) > 0
  },
  findInquiry: (id) =>
    prisma.lead.findUnique({
      where: { id },
      include: {
        assignee: { select: personSelect },
        events: {
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          include: { actor: { select: personSelect } },
        },
      },
    }),
  audit: auditEntry,
})
