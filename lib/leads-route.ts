import { NextResponse } from "next/server"
import { requireCapability } from "@/lib/route-guards"

const noStore = { "Cache-Control": "no-store" }

export type LeadRow = {
  id: string
  name: string
  phone: string
  email?: string | null
  premiseId?: string | null
  comment?: string | null
  status: "NEW" | "PROCESSED"
  createdAt: Date
  processedAt?: Date | null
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
  listLeads: () => Promise<LeadRow[]>
  markProcessed: (id: string) => Promise<LeadRow | null>
  requireUser: (request: Request) => Promise<{ id: string; role: string } | null>
  writeAudit: (event: { type: string; success: boolean }) => Promise<void>
}) {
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
      return NextResponse.json({ error: "RATE_LIMITED" }, { status: 429, headers: { ...noStore, "Retry-After": String(limit.retryAfterSeconds) } })
    }
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const name = String(body.name ?? "").trim()
    const phone = String(body.phone ?? "").trim()
    const consent = body.consent === true
    if (!name || !phone || !consent) {
      return NextResponse.json({ error: "CONSENT_REQUIRED" }, { status: 400, headers: noStore })
    }
    const email = String(body.email ?? "").trim() || null
    const comment = String(body.comment ?? body.message ?? "").trim() || null
    const premiseId = String(body.premiseId ?? "").trim() || null
    await deps.createLead({ name, phone, email, premiseId, comment, consent: true })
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
    if (user.role !== "ADMIN" && user.role !== "EMPLOYEE") {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403, headers: noStore })
    }
    const leads = (await deps.listLeads()).map(serialize)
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

  return { POST, GET, PATCH }
}
