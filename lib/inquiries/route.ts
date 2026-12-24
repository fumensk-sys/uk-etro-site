import type { Prisma } from "@prisma/client"
import type { NextResponse } from "next/server"
import { siteConfig } from "@/lib/site-config"
import { inquiryAccessWhere, type InquiryActor } from "./access"
import { INQUIRY_LIMITS, contactLimitKeys, type LimitDecision } from "./antispam"
import { INQUIRY_ATTACHMENT_LIMITS } from "./attachment-limits"
import { validateAttachments, type InquiryUpload } from "./attachments"
import { INQUIRY_CONSENT } from "./consent"
import type { CreatedInquiry, NewInquiry } from "./create"
import { INQUIRY_HONEYPOT_FIELD, INQUIRY_TOKEN_FIELD, INQUIRY_TOKEN_HEADER } from "./form-fields"
import { FORM_TOKEN_MIN_FILL_MS, type FormTokenCheck, type FormTokens } from "./form-token"
import {
  apiError,
  featureGate,
  forbidden,
  jsonOk,
  readJsonObject,
  tooManyRequests,
  unauthorized,
  validationError,
  type Env,
} from "./http"
import {
  SERVICE_CATEGORY_LABELS,
  formatInquiryNumber,
  storedStatusesFor,
  type ServiceCategoryValue,
  type ServiceScopeValue,
} from "./labels"
import {
  serializeInquiry,
  serializeInquiryDetail,
  type InquiryDetailRow,
  type InquiryRow,
} from "./serializers"
import { inquiryListQuerySchema, issuesFromZod, publicInquirySchema } from "./validation"

/**
 * API обращений ТЗ 3.1.2–3.1.3:
 * - GET  /api/inquiries/form-token — токен формы (публично);
 * - POST /api/inquiries            — обращение с сайта (публично, антиспам);
 * - GET  /api/inquiries            — список для сотрудников с учётом прав;
 * - GET  /api/inquiries/[id]       — карточка с историей.
 */

/** Без вложений форма укладывается в несколько килобайт; с вложениями — лимит файлов и запас на поля. */
const MAX_FORM_BYTES = 64 * 1024
const MAX_MULTIPART_BYTES = INQUIRY_ATTACHMENT_LIMITS.maxTotalBytes + 512 * 1024

export type OfferFacts = {
  id: string
  title: string
  category: ServiceCategoryValue
  scope: ServiceScopeValue
}

export type StaffUser = { id: string; role: string; departmentId?: string | null }

export type ModuleLog = {
  warn: (message: string, fields?: Record<string, unknown>) => void
  error: (message: string, fields?: Record<string, unknown>) => void
}

export type InquiryHandlersDeps = {
  env?: Env
  now?: () => Date
  log: ModuleLog
  formTokens: FormTokens
  requireSameOrigin: (request: Request) => void
  clientAddress: (request: Request) => string | null
  consumeLimit: (input: { scope: string; key: string; limit: number; windowSeconds: number }) => Promise<LimitDecision>
  claimFormToken: (token: { nonce: string; issuedAt: number }) => Promise<boolean>
  findActiveOffer: (id: string) => Promise<OfferFacts | null>
  createInquiry: (input: NewInquiry) => Promise<CreatedInquiry>
  /** Сохраняет проверенные вложения в приватное хранилище и пишет ATTACHMENT_ADDED; возвращает число сохранённых. */
  storeAttachments: (inquiryId: string, uploads: InquiryUpload[]) => Promise<number>
  writeAudit: (event: { type: "LEAD_CREATED"; success: true; metadata: Record<string, string> }) => Promise<void>
  /** Выполняет работу после отправки ответа (next/server after). */
  afterResponse: (task: () => Promise<void>) => void
  publishCreated: (inquiry: CreatedInquiry & { source: NewInquiry["source"] }) => Promise<void>
  confirmToApplicant: (inquiry: { id: string; number: number; email: string | null; serviceLabel: string }) => Promise<unknown>
  /** Почтовый канал настроен: только тогда форма обещает письмо с номером. */
  mailEnabled: () => boolean
  requireUser: (request: Request) => Promise<StaffUser | null>
  managedDepartmentIds?: (user: StaffUser) => Promise<string[]>
  listInquiries: (
    where: Prisma.LeadWhereInput,
    page: { skip: number; take: number },
  ) => Promise<{ items: InquiryRow[]; total: number }>
  findInquiry: (where: Prisma.LeadWhereInput) => Promise<InquiryDetailRow | null>
}

type ParsedForm = { fields: Record<string, string>; files: File[] }

async function readForm(request: Request): Promise<ParsedForm | null> {
  const contentType = request.headers.get("content-type") ?? ""
  if (contentType.includes("application/json")) {
    const body = await readJsonObject(request)
    if (!body) return null
    const fields: Record<string, string> = {}
    for (const [key, value] of Object.entries(body)) {
      if (typeof value === "string") fields[key] = value
      else if (typeof value === "boolean" || typeof value === "number") fields[key] = String(value)
    }
    return { fields, files: [] }
  }
  if (contentType.includes("multipart/form-data") || contentType.includes("application/x-www-form-urlencoded")) {
    try {
      const form = await request.formData()
      const fields: Record<string, string> = {}
      const files: File[] = []
      for (const [key, value] of form.entries()) {
        if (typeof value !== "string") {
          if (value.size > 0 || value.name) files.push(value)
          continue
        }
        if (!(key in fields)) fields[key] = value
      }
      return { fields, files }
    } catch {
      return null
    }
  }
  return null
}

function searchFilter(q: string): Prisma.LeadWhereInput {
  const or: Prisma.LeadWhereInput[] = [
    { name: { contains: q, mode: "insensitive" } },
    { organization: { contains: q, mode: "insensitive" } },
    { email: { contains: q, mode: "insensitive" } },
    { phone: { contains: q } },
    { objectAddress: { contains: q, mode: "insensitive" } },
    { serviceTitle: { contains: q, mode: "insensitive" } },
  ]
  const number = q.replace(/^№\s*/, "")
  if (/^\d{1,9}$/.test(number)) or.push({ number: Number(number) })
  return { OR: or }
}

export function createInquiryHandlers(deps: InquiryHandlersDeps) {
  const now = deps.now ?? (() => new Date())

  async function GET_FORM_TOKEN(): Promise<NextResponse> {
    const disabled = featureGate("inquiries", deps.env)
    if (disabled) return disabled
    return jsonOk({ token: deps.formTokens.issue(), minFillSeconds: FORM_TOKEN_MIN_FILL_MS / 1000 })
  }

  /** Отказ по токену формы — одинаковый для заголовка (до чтения тела) и поля JSON. */
  function tokenFailure(token: Extract<FormTokenCheck, { ok: false }>): NextResponse {
    if (token.reason === "too-fast") {
      return apiError(400, "FORM_TOO_FAST", "Не удалось подтвердить отправку формы. Проверьте данные и попробуйте ещё раз.")
    }
    return apiError(400, "FORM_EXPIRED", "Форма устарела. Отправьте её ещё раз.")
  }

  async function POST(request: Request): Promise<NextResponse> {
    const disabled = featureGate("inquiries", deps.env)
    if (disabled) return disabled
    try {
      deps.requireSameOrigin(request)
    } catch {
      return apiError(403, "ORIGIN_DENIED", "Запрос отклонён. Обновите страницу и отправьте форму ещё раз.")
    }
    // Всё, что можно проверить без тела, проверяется до formData(): большое тело не читается
    // впустую (п. 5.9 handoff, защита от DoS через multipart).
    const multipart = (request.headers.get("content-type") ?? "").includes("multipart/form-data")
    const contentLength = Number(request.headers.get("content-length") ?? "")
    const limit = multipart ? MAX_MULTIPART_BYTES : MAX_FORM_BYTES
    // Chunked-multipart: размер тела заранее неизвестен и обходил бы лимит Content-Length — не читаем.
    if (multipart && (request.headers.get("transfer-encoding") ?? "").toLowerCase().includes("chunked")) {
      return apiError(411, "LENGTH_REQUIRED", "Не удалось отправить форму. Обновите страницу и попробуйте ещё раз.")
    }
    if (Number.isFinite(contentLength) && contentLength > limit) {
      if (multipart) {
        return apiError(413, "PAYLOAD_TOO_LARGE", "Файлы слишком большие. Общий размер вложений — до 25 МБ.", {
          details: [{ field: "attachments", message: "Общий размер файлов больше 25 МБ." }],
        })
      }
      return apiError(413, "PAYLOAD_TOO_LARGE", "Обращение слишком большое. Сократите описание.")
    }

    const ipLimit = await deps.consumeLimit({ ...INQUIRY_LIMITS.ip, key: deps.clientAddress(request) ?? "unknown" })
    if (!ipLimit.allowed) return tooManyRequests(ipLimit.retryAfterSeconds)

    // Токен из заголовка проверяется до чтения тела. Для multipart он обязателен: клиент витрины
    // передаёт его заголовком, а JSON-запросы Этапа 1 продолжают работать с токеном в теле.
    const headerToken = request.headers.get(INQUIRY_TOKEN_HEADER)?.trim() ?? ""
    let prechecked: Extract<FormTokenCheck, { ok: true }> | null = null
    if (multipart && !headerToken) {
      return apiError(400, "FORM_EXPIRED", "Форма устарела. Обновите страницу и отправьте её ещё раз.")
    }
    if (headerToken) {
      const checked = deps.formTokens.verify(headerToken)
      if (!checked.ok) return tokenFailure(checked)
      prechecked = checked
    }

    const form = await readForm(request)
    if (!form) {
      return apiError(400, "BAD_REQUEST", "Не удалось прочитать форму. Обновите страницу и попробуйте ещё раз.")
    }
    if ((form.fields[INQUIRY_HONEYPOT_FIELD] ?? "").trim() !== "") {
      deps.log.warn("inquiry.rejected", { reason: "honeypot" })
      return apiError(400, "SPAM_SUSPECTED", `Не удалось отправить обращение. Позвоните нам: ${siteConfig.phone}.`)
    }

    const token = prechecked ?? deps.formTokens.verify(form.fields[INQUIRY_TOKEN_FIELD])
    if (!token.ok) return tokenFailure(token)

    const parsed = publicInquirySchema.safeParse(form.fields)
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const input = parsed.data

    let offer: OfferFacts | null = null
    if (input.serviceOfferId) {
      offer = await deps.findActiveOffer(input.serviceOfferId)
      if (!offer) {
        return validationError([{ field: "serviceOfferId", message: "Эта услуга сейчас недоступна. Выберите другую." }])
      }
    }
    const category: ServiceCategoryValue = offer?.category ?? input.category ?? "OTHER"
    const scope: ServiceScopeValue = offer?.scope ?? input.scope ?? "TERRITORY"
    if (scope === "EXTERNAL" && !input.objectAddress) {
      return validationError([{ field: "objectAddress", message: "Укажите адрес объекта" }])
    }

    const attachments = await validateAttachments(form.files)
    if (!attachments.ok) {
      const { code, message, details } = attachments.failure
      return apiError(400, code, message, { details })
    }

    const email = input.email ?? null
    for (const key of contactLimitKeys({ phone: input.phone, email })) {
      const contactLimit = await deps.consumeLimit({ ...INQUIRY_LIMITS.contact, key })
      if (!contactLimit.allowed) return tooManyRequests(contactLimit.retryAfterSeconds)
    }
    if (!(await deps.claimFormToken(token))) {
      return apiError(409, "FORM_ALREADY_SENT", "Это обращение уже отправлено. Чтобы отправить новое, обновите страницу.")
    }

    const serviceTitle = offer?.title ?? SERVICE_CATEGORY_LABELS[category]
    const created = await deps.createInquiry({
      source: "SERVICE",
      name: input.name,
      organization: input.organization,
      phone: input.phone,
      email,
      objectAddress: input.objectAddress,
      comment: input.comment || null,
      premiseId: null,
      serviceOfferId: offer?.id ?? null,
      serviceTitle,
      category,
      scope,
      consent: true,
      consentVersion: INQUIRY_CONSENT.version,
      consentAt: now(),
      actorId: null,
    })

    let attached = 0
    if (attachments.uploads.length > 0) {
      try {
        attached = await deps.storeAttachments(created.id, attachments.uploads)
      } catch (error) {
        deps.log.error("inquiry.attachments_failed", { inquiryId: created.id, error: String(error) })
      }
    }

    try {
      await deps.writeAudit({ type: "LEAD_CREATED", success: true, metadata: { leadId: created.id, source: "SERVICE" } })
    } catch (error) {
      deps.log.error("inquiry.audit_failed", { inquiryId: created.id, error: String(error) })
    }

    deps.afterResponse(async () => {
      try {
        await deps.publishCreated({ ...created, source: "SERVICE" })
        await deps.confirmToApplicant({ id: created.id, number: created.number, email, serviceLabel: serviceTitle })
      } catch (error) {
        deps.log.error("inquiry.after_create_failed", { inquiryId: created.id, error: String(error) })
      }
    })

    return jsonOk(
      {
        ok: true,
        number: created.number,
        numberLabel: formatInquiryNumber(created.number),
        confirmationEmail: email !== null && deps.mailEnabled(),
        attachments: attached,
        attachmentsFailed: attachments.uploads.length - attached,
      },
      201,
    )
  }

  async function staffAccess(
    request: Request,
  ): Promise<{ error: NextResponse } | { actor: InquiryActor; where: Prisma.LeadWhereInput }> {
    const disabled = featureGate("inquiries", deps.env)
    if (disabled) return { error: disabled }
    const user = await deps.requireUser(request)
    if (!user) return { error: unauthorized() }
    const actor: InquiryActor = {
      id: user.id,
      role: user.role,
      departmentId: user.departmentId ?? null,
      managedDepartmentIds:
        user.role === "DEPT_HEAD" && deps.managedDepartmentIds ? await deps.managedDepartmentIds(user) : [],
    }
    const where = inquiryAccessWhere(actor)
    if (!where) return { error: forbidden() }
    return { actor, where }
  }

  async function GET(request: Request): Promise<NextResponse> {
    const access = await staffAccess(request)
    if ("error" in access) return access.error
    const parsed = inquiryListQuerySchema.safeParse(Object.fromEntries(new URL(request.url).searchParams))
    if (!parsed.success) return validationError(issuesFromZod(parsed.error))
    const query = parsed.data

    const filters: Prisma.LeadWhereInput[] = [access.where]
    if (query.status) filters.push({ status: { in: storedStatusesFor(query.status) } })
    if (query.source) filters.push({ source: query.source })
    if (query.category) filters.push({ category: query.category })
    if (query.scope) filters.push({ scope: query.scope })
    if (query.assignee === "me") filters.push({ assigneeId: access.actor.id })
    else if (query.assignee === "none") filters.push({ assigneeId: null })
    else if (query.assignee) filters.push({ assigneeId: query.assignee })
    if (query.q) filters.push(searchFilter(query.q))

    const { items, total } = await deps.listInquiries(
      { AND: filters },
      { skip: (query.page - 1) * query.pageSize, take: query.pageSize },
    )
    return jsonOk({ items: items.map(serializeInquiry), total, page: query.page, pageSize: query.pageSize })
  }

  async function GET_ONE(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse> {
    const access = await staffAccess(request)
    if ("error" in access) return access.error
    const { id } = await context.params
    const row = await deps.findInquiry({ AND: [{ id }, access.where] })
    if (!row) return apiError(404, "NOT_FOUND", "Обращение не найдено.")
    return jsonOk({ inquiry: serializeInquiryDetail(row) })
  }

  return { GET_FORM_TOKEN, POST, GET, GET_ONE }
}
