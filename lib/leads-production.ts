import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { appendFeedbackRecord } from "@/lib/feedback-storage"
import { requireSameOrigin, makeRateLimiter, RATE_LIMITS, getClientAddress } from "@/lib/security/request-security"
import { createPrismaRateLimitRepository } from "@/lib/security/rate-limit-repository"
import { isSmtpConfigured, sendMailBackground } from "@/lib/mailer"
import { createLeadHandlers } from "@/lib/leads-route"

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
  listLeads: () => prisma.lead.findMany({ orderBy: { createdAt: "desc" } }),
  async markProcessed(id) {
    const existing = await prisma.lead.findUnique({ where: { id } })
    if (!existing) return null
    return prisma.lead.update({
      where: { id },
      data: { status: "PROCESSED", processedAt: new Date() },
    })
  },
  requireUser: (request) => requireCurrentUser(request),
  writeAudit: async (event) => {
    await writeSecurityAudit({ type: event.type as "LEAD_CREATED", success: event.success })
  },
})

export const GET = leadHandlers.GET
export const POST = leadHandlers.POST
