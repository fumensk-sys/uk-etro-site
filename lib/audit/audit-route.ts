import { z } from "zod"
import type { Prisma } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { pageResult, parsePagination } from "@/lib/api/pagination"
import { parseQuery } from "@/lib/api/validation"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { formatRequestNumber, parseRequestNumber } from "@/lib/requests/number"

// Просмотр бизнес-журнала (контракт платформы, раздел 5): только ADMIN, флаг audit.
// Поиск по объекту (entity + entityId), актору, действию и периоду.

const querySchema = z
  .object({
    entity: z.string().trim().max(60).optional(),
    entityId: z.string().trim().max(100).optional(),
    actorId: z.string().trim().max(100).optional(),
    action: z.string().trim().max(100).optional(),
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
    page: z.string().optional(),
    pageSize: z.string().optional(),
  })
  .strict()

export type AuditRow = {
  id: string
  createdAt: Date
  action: string
  entity: string
  entityId: string
  entityLabel?: string | null
  before: Prisma.JsonValue | null
  after: Prisma.JsonValue | null
  reason: string | null
  ipAddress: string | null
  actor: { id: string; firstName: string; lastName: string; role: string } | null
}

export type AuditDeps = AuthDeps & {
  findPage?: (where: Prisma.AuditLogWhereInput, skip: number, take: number) => Promise<{ rows: AuditRow[]; total: number }>
}

export function buildAuditWhere(query: z.infer<typeof querySchema>): Prisma.AuditLogWhereInput {
  const where: Prisma.AuditLogWhereInput = {}
  if (query.entity) where.entity = query.entity
  if (query.entityId) where.entityId = query.entityId
  if (query.actorId) where.actorId = query.actorId
  if (query.action) where.action = { startsWith: query.action }
  if (query.from || query.to) {
    where.createdAt = {
      ...(query.from ? { gte: new Date(query.from) } : {}),
      ...(query.to ? { lte: new Date(query.to) } : {}),
    }
  }
  return where
}

async function findPageInDb(where: Prisma.AuditLogWhereInput, skip: number, take: number) {
  let effectiveWhere = where
  // Поиск в журнале по порядковому номеру заявки («1024», «№ 1024», «#1024»).
  if (typeof where.entityId === "string" && (!where.entity || where.entity === "Request")) {
    const num = parseRequestNumber(where.entityId)
    if (num !== null) {
      const matched = await prisma.request.findUnique({ where: { number: num }, select: { id: true } })
      if (matched) {
        effectiveWhere = { ...where, entityId: { in: [where.entityId, matched.id] } }
      }
    }
  }
  const [rawRows, total] = await prisma.$transaction([
    prisma.auditLog.findMany({
      where: effectiveWhere,
      orderBy: { createdAt: "desc" },
      skip,
      take,
      select: {
        id: true,
        createdAt: true,
        action: true,
        entity: true,
        entityId: true,
        before: true,
        after: true,
        reason: true,
        ipAddress: true,
        actor: { select: { id: true, firstName: true, lastName: true, role: true } },
      },
    }),
    prisma.auditLog.count({ where: effectiveWhere }),
  ])
  const requestIds = [...new Set(rawRows.filter((row) => row.entity === "Request").map((row) => row.entityId))]
  const requestNumbers = new Map<string, number>()
  if (requestIds.length > 0) {
    const found = await prisma.request.findMany({
      where: { id: { in: requestIds } },
      select: { id: true, number: true },
    })
    for (const item of found) requestNumbers.set(item.id, item.number)
  }
  const rows: AuditRow[] = rawRows.map((row) => {
    const number = row.entity === "Request" ? requestNumbers.get(row.entityId) : undefined
    return {
      ...row,
      entityLabel: typeof number === "number" ? formatRequestNumber(number) : null,
    }
  })
  return { rows, total }
}

export function createAuditHandlers(deps: AuditDeps = {}) {
  const withAuth = createWithAuth(deps)
  const findPage = deps.findPage ?? findPageInDb
  const GET = withAuth(
    async ({ request }) => {
      const query = parseQuery(request, querySchema)
      const pagination = parsePagination(request)
      const { rows, total } = await findPage(buildAuditWhere(query), pagination.skip, pagination.take)
      return Response.json(
        pageResult(
          rows.map((row) => ({
            ...row,
            createdAt: row.createdAt.toISOString(),
            actor: row.actor
              ? { id: row.actor.id, name: `${row.actor.firstName} ${row.actor.lastName}`.trim(), role: row.actor.role }
              : null,
          })),
          total,
          pagination,
        ),
      )
    },
    { roles: ["ADMIN"], capability: "audit" },
  )
  return { GET }
}

export const { GET } = createAuditHandlers()
