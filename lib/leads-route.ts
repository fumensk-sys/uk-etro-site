import type { Prisma } from "@prisma/client"
import { NextResponse } from "next/server"
import { getCapability } from "@/lib/capabilities"
import { inquiryAccessWhere } from "@/lib/inquiries/access"
import { requireCapability } from "@/lib/route-guards"
import type { LeadStatusValue } from "@/lib/inquiries/labels"
import { canUseLeadDesk } from "@/lib/role-policy"
import {
  PUBLIC_ANTISPAM_ERROR,
  PUBLIC_FORM_HONEYPOT_FIELD,
  PUBLIC_FORM_STARTED_AT_FIELD,
  checkPublicAntispam,
  validateMeaningfulText,
  validatePublicEmail,
  validateRussianPhone,
} from "@/lib/public-form-validation"

const noStore = { "Cache-Control": "no-store" }

/** Лиды аренды и формы контактов Этапа 1, ещё не переданные ответственному или подразделению. */
const UNASSIGNED_STAGE1_LEADS: Prisma.LeadWhereInput = {
  source: { in: ["LEASE", "CONTACT"] },
  assigneeId: null,
  departmentId: null,
}

export type LeadRow = {
  id: string
  name: string
  phone: string
  email?: string | null
  premiseId?: string | null
  comment?: string | null
  status: LeadStatusValue
  createdAt: Date
  processedAt?: Date | null
  requestId?: string | null
}

function serialize(row: LeadRow) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email ?? "",
    premiseId: row.premiseId ?? "",
    comment: row.comment ?? "",
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    processedAt: row.processedAt ? row.processedAt.toISOString() : null,
    requestId: row.requestId ?? null,
  }
}

export function createLeadHandlers(deps: {
  env?: NodeJS.ProcessEnv | Record<string, string | undefined>
  requireSameOrigin: (request: Request) => void
  consumeRateLimit: (request: Request) => Promise<{ allowed: boolean; retryAfterSeconds: number }>
  createLead: (input: { name: string; phone: string; email: string | null; premiseId: string | null; comment: string | null; consent: true }) => Promise<{ id: string }>
  appendJournal: (input: Record<string, unknown>) => Promise<void>
  sendMail: (message: { subject: string }) => Promise<void>
  smtpConfigured: boolean
  listLeads: (where: Prisma.LeadWhereInput) => Promise<LeadRow[]>
  /** Обращение, которое пользователь видит по правилам доступа, иначе null. */
  findVisibleLead?: (id: string, where: Prisma.LeadWhereInput) => Promise<{ id: string } | null>
  markProcessed: (id: string) => Promise<LeadRow | null>
  convertLead?: (input: {
    leadId: string
    actorId: string
    assignedToId: string
    templateId?: string
    slaDeadline?: string
    premiseId?: string
  }) => Promise<{ lead: LeadRow; requestId: string } | null>
  requireUser: (request: Request) => Promise<{ id: string; role: string } | null>
  writeAudit: (event: { type: string; success: boolean }) => Promise<void>
}) {
  /**
   * С модулем обращений (ТЗ 3.1.3) в Lead лежат и обращения с витрины: сотрудник
   * видит назначенные ему (lib/inquiries/access.ts) и, как в Этапе 1, ещё не
   * распределённые лиды аренды и формы контактов. Без модуля — как в Этапе 1.
   */
  function leadScope(user: { id: string; role: string }): Prisma.LeadWhereInput {
    // Мастер (EMPLOYEE) видит только назначенные ему обращения: заявки с контактами заявителей
    // не раскрываются по одной роли (ТЗ 2.4; аудит 3.7).
    if (!getCapability("inquiries", deps.env).enabled) return user.role === "EMPLOYEE" ? { id: { in: [] } } : {}
    const access = inquiryAccessWhere({ id: user.id, role: user.role })
    if (!access) return { id: { in: [] } }
    if (user.role === "EMPLOYEE") return access
    if (Object.keys(access).length === 0) return access
    return { OR: [access, UNASSIGNED_STAGE1_LEADS] }
  }

  async function POST(request: Request): Promise<NextResponse> {
    const disabled = requireCapability("leads", deps.env)
    if (disabled) return disabled
    try {
      deps.requireSameOrigin(request)
    } catch {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const limit = await deps.consumeRateLimit(request)
    if (!limit.allowed) {
      return NextResponse.json(
        { error: "Слишком много обращений. Подождите немного и попробуйте снова." },
        { status: 429, headers: { ...noStore, "Retry-After": String(limit.retryAfterSeconds) } },
      )
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>

    const antispam = checkPublicAntispam({
      website: body[PUBLIC_FORM_HONEYPOT_FIELD],
      formStartedAt: body[PUBLIC_FORM_STARTED_AT_FIELD],
    })
    if (!antispam.ok) {
      return NextResponse.json({ error: PUBLIC_ANTISPAM_ERROR }, { status: 400, headers: noStore })
    }

    const consent = body.consent === true
    if (!consent) {
      return NextResponse.json(
        { error: "Подтвердите согласие на обработку персональных данных." },
        { status: 400, headers: noStore },
      )
    }

    const nameCheck = validateMeaningfulText(String(body.name ?? ""), {
      minLength: 2,
      maxLength: 120,
      minLetters: 2,
      tooShortMessage: "Укажите ваше имя (не короче 2 символов).",
    })
    if (!nameCheck.ok) {
      return NextResponse.json({ error: nameCheck.error }, { status: 400, headers: noStore })
    }

    const phoneCheck = validateRussianPhone(String(body.phone ?? ""))
    if (!phoneCheck.ok) {
      return NextResponse.json({ error: phoneCheck.error }, { status: 400, headers: noStore })
    }

    const rawEmail = String(body.email ?? "").trim()
    let email: string | null = null
    if (rawEmail) {
      const emailCheck = validatePublicEmail(rawEmail)
      if (!emailCheck.ok) {
        return NextResponse.json({ error: emailCheck.error }, { status: 400, headers: noStore })
      }
      email = emailCheck.value
    }

    const premiseId = String(body.premiseId ?? "").trim() || null
    const rawComment = String(body.comment ?? body.message ?? "")
    const commentCheck = validateMeaningfulText(rawComment, {
      minLength: 10,
      maxLength: 4000,
      tooShortMessage: premiseId
        ? "Уточните ваш вопрос или условия аренды (не короче 10 символов)."
        : "Укажите, какое помещение вас интересует и на какой срок (не короче 10 символов).",
      nonsenseMessage: "Опишите ваш запрос по аренде осмысленным текстом (не короче 10 символов).",
    })
    if (!commentCheck.ok) {
      return NextResponse.json({ error: commentCheck.error }, { status: 400, headers: noStore })
    }

    await deps.createLead({
      name: nameCheck.value,
      phone: phoneCheck.value,
      email,
      premiseId,
      comment: commentCheck.value,
      consent: true,
    })
    await deps.appendJournal({ source: body.source ?? "lead", consent: true })
    await deps.writeAudit({ type: "LEAD_CREATED", success: true })
    if (deps.smtpConfigured) {
      void deps.sendMail({ subject: "Новая заявка на аренду" })
    }
    return NextResponse.json({ ok: true }, { status: 201, headers: noStore })
  }

  async function GET(request: Request): Promise<NextResponse> {
    const disabled = requireCapability("leads", deps.env)
    if (disabled) return disabled
    const user = await deps.requireUser(request)
    if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore })
    if (!canUseLeadDesk(user.role)) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const leads = (await deps.listLeads(leadScope(user))).map(serialize)
    const format = new URL(request.url).searchParams.get("format")
    if (format === "csv") {
      const header = "id,name,phone,email,premiseId,comment,status,createdAt"
      const lines = leads.map((row) => [row.id, row.name, row.phone, row.email, row.premiseId, row.comment, row.status, row.createdAt].map((value) => `"${String(value).replaceAll('"', '""')}"`).join(","))
      return new NextResponse([header, ...lines].join("\n"), {
        headers: { ...noStore, "Content-Type": "text/csv; charset=utf-8" },
      })
    }
    return NextResponse.json({ leads }, { headers: noStore })
  }

  async function PATCH(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const disabled = requireCapability("leads", deps.env)
    if (disabled) return disabled
    const user = await deps.requireUser(request)
    if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore })
    if (user.role !== "ADMIN") return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    const { id } = await context.params
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    if (body.status !== "PROCESSED") {
      return NextResponse.json({ error: "INVALID" }, { status: 400, headers: noStore })
    }
    const row = await deps.markProcessed(id)
    if (!row) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    await deps.writeAudit({ type: "LEAD_PROCESSED", success: true })
    return NextResponse.json({ lead: serialize(row) }, { headers: noStore })
  }

  async function POST_CONVERT(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const disabled = requireCapability("leads", deps.env)
    if (disabled) return disabled
    const user = await deps.requireUser(request)
    if (!user) return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401, headers: noStore })
    if (!canUseLeadDesk(user.role)) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    if (!deps.convertLead) {
      return NextResponse.json({ error: "UNAVAILABLE" }, { status: 422, headers: noStore })
    }
    const { id } = await context.params
    const scope = leadScope(user)
    // Чужое обращение неотличимо от несуществующего.
    if (Object.keys(scope).length > 0 && !(await deps.findVisibleLead?.(id, scope))) {
      return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const assignedToId = String(body.assignedToId || user.id)
    try {
      const result = await deps.convertLead({
        leadId: id,
        actorId: user.id,
        assignedToId,
        templateId: typeof body.templateId === "string" ? body.templateId : undefined,
        slaDeadline: typeof body.slaDeadline === "string" ? body.slaDeadline : undefined,
        premiseId: typeof body.premiseId === "string" ? body.premiseId : undefined,
      })
      if (!result) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404, headers: noStore })
      await deps.writeAudit({ type: "LEAD_PROCESSED", success: true })
      await deps.writeAudit({ type: "REQUEST_CREATED", success: true })
      return NextResponse.json({ lead: serialize(result.lead), requestId: result.requestId }, { status: 201, headers: noStore })
    } catch (error) {
      if (error instanceof Error && error.message === "PREMISE_REQUIRED") {
        return NextResponse.json({ error: "PREMISE_REQUIRED" }, { status: 422, headers: noStore })
      }
      if (error instanceof Error && error.message === "ASSIGNEE_INVALID") {
        return NextResponse.json({ error: "ASSIGNEE_INVALID" }, { status: 422, headers: noStore })
      }
      throw error
    }
  }

  return { POST, GET, PATCH, POST_CONVERT }
}
