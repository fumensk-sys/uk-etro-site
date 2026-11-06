import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { requireCapability } from "@/lib/route-guards"
import { requestAccessWhere } from "@/lib/access/requests"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import {
  requireSameOrigin,
  SameOriginError,
  makeRateLimiter,
  RATE_LIMITS,
  getClientAddress,
} from "@/lib/security/request-security"
import { createPrismaRateLimitRepository } from "@/lib/security/rate-limit-repository"

const limiter = makeRateLimiter({ repository: createPrismaRateLimitRepository() })

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

async function canAccessRequest(requestId: string, user: { id: string; role: string; departmentId: string | null }) {
  return prisma.request.findFirst({
    where: {
      AND: [{ id: requestId }, await requestAccessWhere(user)],
    },
    select: { id: true },
  })
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const disabled = requireCapability("helpdesk")
  if (disabled) return disabled

  try {
    requireSameOrigin(request)
  } catch (error) {
    if (error instanceof SameOriginError) {
      return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 })
    }
    throw error
  }

  const user = await requireCurrentUser(request)
  if (!user) return unauthorized()

  const ip = getClientAddress(request) ?? user.id
  const limit = await limiter.consumeRateLimit({
    scope: "mutation",
    key: ip,
    limit: RATE_LIMITS.mutation.limit,
    windowSeconds: RATE_LIMITS.mutation.windowSeconds,
  })
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "RATE_LIMITED" },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } },
    )
  }

  try {
    const { id } = await params
    const body = (await request.json()) as { comment?: string }
    const text = body.comment?.trim() ?? ""

    if (!text) {
      return NextResponse.json({ error: "Требуется комментарий." }, { status: 400 })
    }

    const requestAccess = await canAccessRequest(id, user)
    if (!requestAccess) {
      return NextResponse.json({ error: "Заявка не найдена." }, { status: 404 })
    }

    const comment = await prisma.requestComment.create({
      data: {
        requestId: id,
        userId: user.id,
        comment: text,
      },
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            role: true,
          },
        },
      },
    })

    await writeSecurityAudit({
      type: "COMMENT_ADDED",
      success: true,
      userId: user.id,
      metadata: { requestId: id },
    })

    return NextResponse.json(
      {
        comment: {
          id: comment.id,
          comment: comment.comment,
          createdAt: comment.createdAt.toISOString(),
          userId: comment.userId,
          userName: `${comment.user.firstName} ${comment.user.lastName}`.trim(),
          userRole: comment.user.role,
          user: comment.user,
        },
      },
      { status: 201 },
    )
  } catch {
    return NextResponse.json(
      { error: "Не удалось добавить комментарий." },
      { status: 500 },
    )
  }
}
