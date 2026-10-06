import type { Prisma, PrismaClient } from "@prisma/client"
import { prisma } from "@/lib/prisma"

// Бизнес-журнал действий (контракт платформы, раздел 5). Журнал входов — SecurityAuditEvent, отдельно.

export type AuditEntry = {
  actorId: string | null
  action: string // "<сущность>.<глагол>": "user.roleChange", "department.create"
  entity: string // "User", "Department", "Request", …
  entityId: string
  before?: Record<string, unknown> | null
  after?: Record<string, unknown> | null
  reason?: string | null
  meta?: { ip?: string | null; userAgent?: string | null }
}

type AuditDb = Pick<PrismaClient, "auditLog"> | Prisma.TransactionClient

const SECRET_KEY = /pass(word)?|token|secret|cookie|authorization|hash|session/i
const MAX_TEXT = 2000

function sanitizeValue(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(sanitizeValue)
  if (value && typeof value === "object") return sanitizeAuditPayload(value as Record<string, unknown>)
  if (typeof value === "string" && value.length > MAX_TEXT) return `${value.slice(0, MAX_TEXT)}…`
  return value
}

export function sanitizeAuditPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(payload)) {
    if (SECRET_KEY.test(key) || value === undefined) continue
    result[key] = sanitizeValue(value)
  }
  return result
}

// Если переданы и before, и after, сохраняются только изменившиеся поля.
export function diffAuditPayload(
  before: Record<string, unknown> | null | undefined,
  after: Record<string, unknown> | null | undefined,
): { before: Record<string, unknown> | null; after: Record<string, unknown> | null } {
  const cleanBefore = before ? sanitizeAuditPayload(before) : null
  const cleanAfter = after ? sanitizeAuditPayload(after) : null
  if (!cleanBefore || !cleanAfter) return { before: cleanBefore, after: cleanAfter }
  const changedBefore: Record<string, unknown> = {}
  const changedAfter: Record<string, unknown> = {}
  for (const key of new Set([...Object.keys(cleanBefore), ...Object.keys(cleanAfter)])) {
    if (JSON.stringify(cleanBefore[key] ?? null) === JSON.stringify(cleanAfter[key] ?? null)) continue
    changedBefore[key] = cleanBefore[key] ?? null
    changedAfter[key] = cleanAfter[key] ?? null
  }
  return { before: changedBefore, after: changedAfter }
}

export function buildAuditRow(entry: AuditEntry): Prisma.AuditLogUncheckedCreateInput {
  const { before, after } = diffAuditPayload(entry.before, entry.after)
  return {
    actorId: entry.actorId,
    action: entry.action,
    entity: entry.entity,
    entityId: entry.entityId,
    before: (before ?? undefined) as Prisma.InputJsonValue | undefined,
    after: (after ?? undefined) as Prisma.InputJsonValue | undefined,
    reason: entry.reason?.slice(0, MAX_TEXT) ?? null,
    ipAddress: entry.meta?.ip?.slice(0, 64) ?? null,
    userAgent: entry.meta?.userAgent?.slice(0, 512) ?? null,
  }
}

// Пишите в той же транзакции, что и изменение: prisma.$transaction(async (tx) => { …; await audit({...}, tx) }).
export async function audit(entry: AuditEntry, tx?: Prisma.TransactionClient): Promise<void> {
  const db: AuditDb = tx ?? prisma
  await db.auditLog.create({ data: buildAuditRow(entry) })
}
