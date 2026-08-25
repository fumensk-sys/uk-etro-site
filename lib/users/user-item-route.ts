import { NextResponse } from "next/server"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { revokeAllUserSessions } from "@/lib/auth/session-service"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import {
  ForbiddenAccountManagementError,
  assertAdminAccountManager,
} from "@/lib/role-policy"
import { serializeUser, userRequisiteSelect } from "@/lib/user-serializers"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

type Actor = { id: string; role: string; isActive: boolean; email: string; firstName: string; lastName: string }

export function createUserItemHandlers(deps: {
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  findUserById: (id: string) => Promise<{
    id: string
    email: string
    firstName: string
    lastName: string
    phone: string
    role: string
    companyName?: string
    inn?: string
    kpp?: string
    legalAddress?: string
    isActive: boolean
    createdAt?: Date
    sessionVersion?: number
  } | null>
  setUserActive: (id: string, isActive: boolean) => Promise<{
    id: string
    email: string
    firstName: string
    lastName: string
    phone: string
    role: string
    companyName?: string
    inn?: string
    kpp?: string
    legalAddress?: string
    isActive: boolean
    createdAt?: Date
  } | null>
  revokeAllUserSessions: typeof revokeAllUserSessions
  writeSecurityAudit: typeof writeSecurityAudit
}) {
  async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
    const currentUser = await deps.requireCurrentUser(request)
    if (!currentUser) return unauthorized()
    try {
      assertAdminAccountManager(currentUser)
    } catch (error) {
      if (error instanceof ForbiddenAccountManagementError) return forbidden()
      throw error
    }

    const { id } = await context.params
    const body = (await request.json()) as Record<string, unknown>
    const keys = Object.keys(body)
    if (keys.length !== 1 || keys[0] !== "isActive" || typeof body.isActive !== "boolean") {
      return NextResponse.json({ error: "Допускается только { isActive: boolean }." }, { status: 400 })
    }

    const existing = await deps.findUserById(id)
    if (!existing) {
      return NextResponse.json({ error: "Пользователь не найден." }, { status: 404 })
    }

    const updated = await deps.setUserActive(id, body.isActive)
    if (!updated) {
      return NextResponse.json({ error: "Пользователь не найден." }, { status: 404 })
    }

    if (body.isActive === false) {
      await deps.revokeAllUserSessions(id)
      await deps.writeSecurityAudit({ type: "USER_DEACTIVATED", success: true, userId: id })
      await deps.writeSecurityAudit({ type: "SESSION_REVOKED", success: true, userId: id })
    }

    return NextResponse.json({
      user: serializeUser({
        ...updated,
        role: updated.role as "ADMIN" | "EMPLOYEE" | "TENANT" | "LANDLORD" | "LEAD",
        companyName: updated.companyName ?? "",
        inn: updated.inn ?? "",
        kpp: updated.kpp ?? "",
        legalAddress: updated.legalAddress ?? "",
        createdAt: updated.createdAt ?? new Date(0),
      }),
    })
  }

  return { PUT }
}

const production = createUserItemHandlers({
  requireCurrentUser,
  findUserById: (id) => prisma.user.findUnique({ where: { id }, select: userRequisiteSelect }),
  async setUserActive(id, isActive) {
    return prisma.user.update({
      where: { id },
      data: isActive
        ? { isActive: true }
        : { isActive: false, sessionVersion: { increment: 1 } },
      select: userRequisiteSelect,
    })
  },
  revokeAllUserSessions,
  writeSecurityAudit,
})

export const PUT = production.PUT
