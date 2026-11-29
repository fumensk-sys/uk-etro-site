import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { appendFeedbackRecord } from "@/lib/feedback-storage"
import { requireSameOrigin, makeRateLimiter, RATE_LIMITS, getClientAddress } from "@/lib/security/request-security"
import { createPrismaRateLimitRepository } from "@/lib/security/rate-limit-repository"
import { isSmtpConfigured, sendMailBackground } from "@/lib/mailer"
import { createLeadHandlers } from "@/lib/leads-route"
import { LEASE_LEAD_TEMPLATE, buildLeadTaskDescription } from "@/lib/lead-task"
import { RequestPriority, RequestStatus } from "@prisma/client"
import { isStaffRole } from "@/lib/role-policy"

const limiter = makeRateLimiter({ repository: createPrismaRateLimitRepository() })

export const leadHandlers = createLeadHandlers({
  requireSameOrigin: (request) => requireSameOrigin(request),
  async consumeRateLimit(request) {
    const ip = getClientAddress(request) ?? "unknown"
    return limiter.consumeRateLimit({
      scope: "feedback-ip",
      key: ip,
      limit: RATE_LIMITS.feedbackIp.limit,
      windowSeconds: RATE_LIMITS.feedbackIp.windowSeconds,
    })
  },
  createLead: (input) => prisma.lead.create({
    data: {
      name: input.name,
      phone: input.phone,
      email: input.email,
      premiseId: input.premiseId,
      comment: input.comment,
      consent: true,
    },
    select: { id: true },
  }),
  async appendJournal(record) {
    const directory = process.env.FEEDBACK_DIR?.trim()
    if (!directory) return
    try {
      await appendFeedbackRecord({ directory, record })
    } catch {
      // journal is best-effort; Lead row is the source of truth
    }
  },
  async sendMail(message) {
    sendMailBackground({ to: "operations", subject: message.subject, text: "Новая заявка." })
  },
  smtpConfigured: isSmtpConfigured(),
  listLeads: (where) => prisma.lead.findMany({ where, orderBy: { createdAt: "desc" } }),
  findVisibleLead: (id, where) => prisma.lead.findFirst({ where: { AND: [{ id }, where] }, select: { id: true } }),
  async markProcessed(id) {
    const existing = await prisma.lead.findUnique({ where: { id } })
    if (!existing) return null
    return prisma.lead.update({
      where: { id },
      data: { status: "PROCESSED", processedAt: new Date() },
    })
  },
  async convertLead(input) {
    const lead = await prisma.lead.findUnique({ where: { id: input.leadId } })
    // В задачу переводится только новое обращение, ещё не связанное с заявкой
    if (!lead || lead.status !== "NEW" || lead.requestId) return null
    const premiseId = input.premiseId || lead.premiseId
    if (!premiseId) throw new Error("PREMISE_REQUIRED")
    // Исполнитель — активный сотрудник УК, помещение — существующее (аудит 3.7: значения из тела не принимаются на веру).
    const assignee = await prisma.user.findUnique({ where: { id: input.assignedToId }, select: { isActive: true, role: true } })
    if (!assignee || !assignee.isActive || !isStaffRole(assignee.role)) throw new Error("ASSIGNEE_INVALID")
    if (!(await prisma.premise.findUnique({ where: { id: premiseId }, select: { id: true } }))) throw new Error("PREMISE_REQUIRED")
    let template = input.templateId
      ? await prisma.requestTemplate.findUnique({ where: { id: input.templateId } })
      : await prisma.requestTemplate.findFirst({ where: { name: LEASE_LEAD_TEMPLATE } })
    if (!template) {
      template = await prisma.requestTemplate.create({
        data: { name: LEASE_LEAD_TEMPLATE, category: "RENT_LEAD", fields: "[]", isActive: true },
      })
    }
    const deadline = input.slaDeadline ? new Date(input.slaDeadline) : new Date(Date.now() + 48 * 60 * 60 * 1000)
    const created = await prisma.$transaction(async (tx) => {
      const request = await tx.request.create({
        data: {
          premiseId,
          authorId: input.actorId,
          assignedToId: input.assignedToId,
          type: template.category,
          priority: RequestPriority.MEDIUM,
          subject: template.name,
          description: buildLeadTaskDescription(lead),
          status: RequestStatus.IN_PROGRESS,
          slaDeadline: deadline,
          isPlanned: true,
        },
      })
      const updated = await tx.lead.update({
        where: { id: lead.id },
        data: { status: "PROCESSED", processedAt: new Date(), requestId: request.id },
      })
      return { lead: updated, requestId: request.id }
    })
    return created
  },
  requireUser: (request) => requireCurrentUser(request),
  writeAudit: async (event) => {
    await writeSecurityAudit({ type: event.type as "LEAD_CREATED" | "LEAD_PROCESSED" | "REQUEST_CREATED", success: event.success })
  },
})

export const GET = leadHandlers.GET
export const POST = leadHandlers.POST
