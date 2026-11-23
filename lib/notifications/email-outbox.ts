/**
 * Журнал почтовой очереди `EmailOutbox` для администратора (п. 5.2 handoff, ТЗ 3.3.6):
 * чтение с пагинацией и фильтрами, повторная постановка письма со статусом FAILED.
 *
 * Наружу отдаются только служебные поля без тела письма: получатель, тема, статус,
 * попытки, последняя ошибка и даты. Текст и HTML письма не покидают сервер.
 */
import { type EmailOutboxStatus, type Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"
import { pageResult, parsePagination } from "@/lib/api/pagination"
import { parseQuery } from "@/lib/api/validation"
import { createWithAuth, type AuthDeps } from "@/lib/api/with-auth"
import { audit } from "@/lib/audit/log"
import { ApiError } from "@/lib/api/errors"
import { prisma } from "@/lib/prisma"
import { getClientAddress } from "@/lib/security/request-security"

export const EMAIL_OUTBOX_STATUSES = ["PENDING", "SENDING", "SENT", "FAILED", "SKIPPED", "EXPIRED"] as const

const listQuery = z.object({
  status: z.enum(EMAIL_OUTBOX_STATUSES).optional(),
  q: z.string().trim().max(200).optional(),
})

const select = {
  id: true,
  to: true,
  subject: true,
  status: true,
  attempts: true,
  lastError: true,
  createdAt: true,
  sentAt: true,
  nextAttemptAt: true,
} satisfies Prisma.EmailOutboxSelect

export type EmailOutboxRow = Prisma.EmailOutboxGetPayload<{ select: typeof select }>

export function emailOutboxDto(row: EmailOutboxRow) {
  return {
    id: row.id,
    to: row.to,
    subject: row.subject,
    status: row.status,
    attempts: row.attempts,
    lastError: row.lastError,
    createdAt: row.createdAt.toISOString(),
    sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    nextAttemptAt: row.nextAttemptAt.toISOString(),
  }
}

export type EmailOutboxRouteDeps = AuthDeps & { client?: PrismaClient; now?: () => Date }

const ADMIN_ONLY = { roles: ["ADMIN"] as const }

export function createEmailOutboxRoutes(deps: EmailOutboxRouteDeps = {}) {
  const withAuth = createWithAuth(deps)
  const client = () => deps.client ?? prisma
  const clock = deps.now ?? (() => new Date())

  return {
    list: withAuth(async ({ request }) => {
      const { status, q } = parseQuery(request, listQuery)
      const page = parsePagination(request)
      const where: Prisma.EmailOutboxWhereInput = {
        ...(status ? { status: status as EmailOutboxStatus } : {}),
        ...(q
          ? {
              OR: [
                { to: { contains: q, mode: "insensitive" } },
                { subject: { contains: q, mode: "insensitive" } },
              ],
            }
          : {}),
      }
      const [rows, total] = await Promise.all([
        client().emailOutbox.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          skip: page.skip,
          take: page.take,
          select,
        }),
        client().emailOutbox.count({ where }),
      ])
      return Response.json(pageResult(rows.map(emailOutboxDto), total, page))
    }, ADMIN_ONLY),

    retry: withAuth<{ id: string }>(async ({ request, actor, params }) => {
      const now = clock()
      const meta = { ip: getClientAddress(request), userAgent: request.headers.get("user-agent") }
      const row = await client().emailOutbox.findUnique({
        where: { id: params.id },
        select: { id: true, status: true, attempts: true },
      })
      if (!row) throw new ApiError(404, "NOT_FOUND", "Письмо в очереди не найдено.")
      if (row.status !== "FAILED") {
        throw new ApiError(409, "INVALID_STATUS", "Повторить можно только письмо со статусом «ошибка отправки».")
      }
      const updated = await client().$transaction(async (tx) => {
        // Условный переход FAILED → PENDING: параллельные повторы не сбросят письмо, уже взятое в отправку.
        const moved = await tx.emailOutbox.updateMany({
          where: { id: row.id, status: "FAILED" },
          data: {
            status: "PENDING",
            attempts: 0,
            nextAttemptAt: now,
            lockedUntil: null,
          },
        })
        if (moved.count === 0) {
          throw new ApiError(409, "INVALID_STATUS", "Повторить можно только письмо в статусе «ошибка отправки».")
        }
        const next = await tx.emailOutbox.findUniqueOrThrow({ where: { id: row.id }, select })
        await audit(
          {
            actorId: actor.id,
            action: "emailOutbox.retry",
            entity: "EmailOutbox",
            entityId: row.id,
            before: { status: row.status, attempts: row.attempts },
            after: { status: next.status, attempts: next.attempts, nextAttemptAt: next.nextAttemptAt.toISOString() },
            meta,
          },
          tx,
        )
        return next
      })
      return Response.json({ item: emailOutboxDto(updated) })
    }, ADMIN_ONLY),
  }
}

export const emailOutboxRoutes = createEmailOutboxRoutes()
