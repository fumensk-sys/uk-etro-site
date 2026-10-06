import { NextResponse } from "next/server"
import type { UserRole } from "@prisma/client"
import { prisma } from "@/lib/prisma"
import { requireCurrentUser } from "@/lib/auth-server"
import { hashPassword } from "@/lib/auth"
import { revokeAllUserSessions } from "@/lib/auth/session-service"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import { audit as writeAudit, type AuditEntry } from "@/lib/audit/log"
import {
  ForbiddenAccountManagementError,
  assertAdminAccountManager,
} from "@/lib/role-policy"
import { serializeUser, userRequisiteSelect } from "@/lib/user-serializers"
import { parseUserUpdate, type UserUpdatePatch } from "@/lib/users/user-update"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

type Actor = { id: string; role: string; isActive: boolean; email: string; firstName: string; lastName: string }

type StoredUser = {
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
  premiseId?: string | null
  departmentId?: string | null
}

function auditAction(existing: StoredUser, patch: UserUpdatePatch): string | null {
  if (patch.role !== undefined && patch.role !== existing.role) return "user.roleChange"
  if (patch.departmentId !== undefined && patch.departmentId !== (existing.departmentId ?? null)) {
    return "user.departmentChange"
  }
  if (patch.isActive !== undefined && patch.isActive !== existing.isActive) {
    return patch.isActive ? "user.activate" : "user.deactivate"
  }
  return null
}

export function createUserItemHandlers(deps: {
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  findUserById: (id: string) => Promise<StoredUser | null>
  updateUser: (id: string, patch: UserUpdatePatch) => Promise<StoredUser | null>
  findPremiseById: (id: string) => Promise<{ id: string } | null>
  findUserByEmail?: (email: string) => Promise<{ id: string } | null>
  findActiveDepartmentById?: (id: string) => Promise<{ id: string } | null>
  audit?: (entry: AuditEntry) => Promise<void>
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
    const existing = await deps.findUserById(id)
    if (!existing) {
      return NextResponse.json({ error: "Пользователь не найден." }, { status: 404 })
    }

    const parsed = parseUserUpdate(body, existing.role)
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status })
    }

    if (parsed.patch.email && deps.findUserByEmail) {
      const clash = await deps.findUserByEmail(parsed.patch.email)
      if (clash && clash.id !== id) return NextResponse.json({ error: "EMAIL_TAKEN" }, { status: 422 })
    }

    if (parsed.patch.role && parsed.patch.role !== existing.role && id === currentUser.id) {
      return NextResponse.json({ error: "SELF_ROLE_CHANGE" }, { status: 400 })
    }

    if (parsed.patch.departmentId && deps.findActiveDepartmentById) {
      const department = await deps.findActiveDepartmentById(parsed.patch.departmentId)
      if (!department) return NextResponse.json({ error: "DEPARTMENT_NOT_FOUND" }, { status: 422 })
    }

    if (parsed.patch.premiseId) {
      const premise = await deps.findPremiseById(parsed.patch.premiseId)
      if (!premise) {
        return NextResponse.json({ error: "PREMISE_NOT_FOUND" }, { status: 422 })
      }
    }

    // Снимок «до» и вид действия — до записи: хранилище может вернуть тот же объект.
    const action = auditAction(existing, parsed.patch)
    const before = { role: existing.role, departmentId: existing.departmentId ?? null, isActive: existing.isActive }
    const updated = await deps.updateUser(id, parsed.patch)
    if (!updated) {
      return NextResponse.json({ error: "Пользователь не найден." }, { status: 404 })
    }

    if (action && deps.audit) {
      await deps.audit({
        actorId: currentUser.id,
        action,
        entity: "User",
        entityId: id,
        before,
        after: { role: updated.role, departmentId: updated.departmentId ?? null, isActive: updated.isActive },
      })
    }

    if (parsed.patch.newPassword) {
      await deps.revokeAllUserSessions(id)
      await deps.writeSecurityAudit({ type: "SESSION_REVOKED", success: true, userId: id })
    }

    if (parsed.patch.isActive === false) {
      await deps.revokeAllUserSessions(id)
      await deps.writeSecurityAudit({ type: "USER_DEACTIVATED", success: true, userId: id })
      await deps.writeSecurityAudit({ type: "SESSION_REVOKED", success: true, userId: id })
    }

    if (parsed.patch.premiseId !== undefined) {
      await deps.writeSecurityAudit({ type: "PREMISE_TENANT_CHANGED", success: true, userId: id })
    }
    await deps.writeSecurityAudit({
      type: "USER_UPDATED",
      success: true,
      userId: id,
      metadata: {
        fields: Object.keys(parsed.patch).filter((key) => key !== "newPassword"),
        credentialRotated: Boolean(parsed.patch.newPassword),
      },
    })

    return NextResponse.json({
      user: serializeUser({
        ...updated,
        role: updated.role as UserRole,
        companyName: updated.companyName ?? "",
        inn: updated.inn ?? "",
        kpp: updated.kpp ?? "",
        legalAddress: updated.legalAddress ?? "",
        createdAt: updated.createdAt ?? new Date(0),
        premiseId: updated.premiseId ?? null,
        departmentId: updated.departmentId ?? null,
      }),
    })
  }

  return { PUT }
}

const production = createUserItemHandlers({
  requireCurrentUser,
  async findUserById(id) {
    const user = await prisma.user.findUnique({ where: { id }, select: userRequisiteSelect })
    if (!user) return null
    const bound = await prisma.premise.findFirst({ where: { tenantId: id }, select: { id: true } })
    return { ...user, premiseId: bound?.id ?? null }
  },
  async updateUser(id, patch) {
    const data: {
      firstName?: string
      lastName?: string
      phone?: string
      email?: string
      passwordHash?: string
      isActive?: boolean
      sessionVersion?: { increment: number }
      role?: UserRole
      departmentId?: string | null
    } = {}
    if (patch.role !== undefined) data.role = patch.role
    if (patch.departmentId !== undefined) data.departmentId = patch.departmentId
    if (patch.firstName !== undefined) data.firstName = patch.firstName
    if (patch.lastName !== undefined) data.lastName = patch.lastName
    if (patch.phone !== undefined) data.phone = patch.phone
    if (patch.email !== undefined) data.email = patch.email
    if (patch.newPassword !== undefined) {
      data.passwordHash = await hashPassword(patch.newPassword)
      data.sessionVersion = { increment: 1 }
    }
    if (patch.isActive !== undefined) {
      data.isActive = patch.isActive
      if (patch.isActive === false) data.sessionVersion = { increment: 1 }
    }
    const user = Object.keys(data).length
      ? await prisma.user.update({
          where: { id },
          data,
          select: userRequisiteSelect,
        })
      : await prisma.user.findUnique({
          where: { id },
          select: userRequisiteSelect,
        })
    if (!user) return null
    if (patch.premiseId !== undefined) {
      await prisma.premise.updateMany({ where: { tenantId: id }, data: { tenantId: null, status: "FREE" } })
      if (patch.premiseId) {
        await prisma.premise.update({
          where: { id: patch.premiseId },
          data: { tenantId: id, status: "OCCUPIED" },
        })
      }
    }
    const bound = await prisma.premise.findFirst({ where: { tenantId: id }, select: { id: true } })
    return { ...user, premiseId: bound?.id ?? null }
  },
  findPremiseById: (id) => prisma.premise.findFirst({ where: { id, isArchived: false }, select: { id: true } }),
  findUserByEmail: (email) => prisma.user.findFirst({ where: { email }, select: { id: true } }),
  findActiveDepartmentById: (id) => prisma.department.findFirst({ where: { id, isActive: true }, select: { id: true } }),
  audit: (entry) => writeAudit(entry),
  revokeAllUserSessions,
  writeSecurityAudit,
})

export const PUT = production.PUT
