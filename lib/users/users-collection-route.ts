import { NextResponse } from "next/server"
import { UserRole, type Prisma } from "@prisma/client"
import { pageResult } from "@/lib/api/pagination"
import { prisma } from "@/lib/prisma"
import { hashPassword } from "@/lib/auth"
import { requireCurrentUser } from "@/lib/auth-server"
import { writeSecurityAudit } from "@/lib/security/audit-log"
import {
  ForbiddenAccountManagementError,
  assertAdminAccountManager,
} from "@/lib/role-policy"
import { serializeUser, splitFullName, userRequisiteSelect, type SerializedUser } from "@/lib/user-serializers"
import { createManagedUserAccount, generateTemporaryPassword } from "@/lib/users/create-account"
import { parseUserCreate } from "@/lib/users/user-create"
import { parseUserListRequest, userListOrderBy, userListWhere } from "@/lib/users/user-list-query"
import { setPremiseTenant } from "@/lib/premises/tenancy"
import { revalidateCatalog } from "@/lib/premises/revalidate"
import {
  sendPortalUserInvite,
  type AccountInviteResult,
  type PortalUserInviteInput,
} from "@/lib/auth/password-reset-service"

function unauthorized() {
  return NextResponse.json({ error: "Требуется авторизация." }, { status: 401 })
}

function forbidden() {
  return NextResponse.json({ error: "Доступ запрещен." }, { status: 403 })
}

export function activeUsersWhere() {
  return { isActive: true } as const
}

type Actor = { id: string; role: string; isActive: boolean; email: string; firstName: string; lastName: string }

type UserListArgs = { where: Prisma.UserWhereInput; skip?: number; take?: number }

export function createUsersCollectionHandlers(deps: {
  requireCurrentUser: (request: Request) => Promise<Actor | null>
  /** Без skip и take — весь список (выпадающие списки на других экранах). */
  listUsers: (args: UserListArgs) => Promise<SerializedUser[]>
  countUsers: (where: Prisma.UserWhereInput) => Promise<number>
  findUserByEmail: (email: string) => Promise<{ id: string } | null>
  bindTenant?: (input: {
    userId: string
    premiseId: string
    contract?: { number: string; dateStart: string; dateEnd?: string | null }
    actorId?: string
  }) => Promise<{ premiseId: string; contractCreated: boolean }>
  createUser: (input: {
    email: string
    firstName: string
    lastName: string
    phone: string
    role: string
    passwordHash: string
    isActive: boolean
  }) => Promise<{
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
    createdAt: Date
  }>
  writeSecurityAudit: typeof writeSecurityAudit
  hashPassword: typeof hashPassword
  sendInvite?: (input: PortalUserInviteInput) => Promise<AccountInviteResult>
}) {
  async function GET(request: Request) {
    const currentUser = await deps.requireCurrentUser(request)
    if (!currentUser) return unauthorized()
    try {
      assertAdminAccountManager(currentUser)
    } catch (error) {
      if (error instanceof ForbiddenAccountManagementError) return forbidden()
      throw error
    }
    const list = parseUserListRequest(request)
    if (list.kind === "invalid") return NextResponse.json({ error: list.error }, { status: 400 })
    if (list.kind === "all") {
      return NextResponse.json({ users: await deps.listUsers({ where: activeUsersWhere() }) })
    }
    const where = userListWhere(list.filters)
    const [items, total] = await Promise.all([
      deps.listUsers({ where, skip: list.pagination.skip, take: list.pagination.take }),
      deps.countUsers(where),
    ])
    return NextResponse.json(pageResult(items, total, list.pagination))
  }

  async function POST(request: Request) {
    const currentUser = await deps.requireCurrentUser(request)
    if (!currentUser) return unauthorized()
    try {
      assertAdminAccountManager(currentUser)
    } catch (error) {
      if (error instanceof ForbiddenAccountManagementError) return forbidden()
      throw error
    }

    const body = (await request.json()) as Record<string, unknown>
    const parsed = parseUserCreate(body)
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.error }, { status: parsed.status })
    }

    const derived = splitFullName(parsed.value.name ?? "")
    const firstName = parsed.value.firstName?.trim() || derived.firstName
    const lastName = parsed.value.lastName?.trim() || derived.lastName

    const initialPassword =
      parsed.value.sendInvite && !parsed.value.password
        ? generateTemporaryPassword(20)
        : parsed.value.password

    const account = await createManagedUserAccount(
      currentUser,
      {
        email: parsed.value.email,
        firstName,
        lastName,
        phone: parsed.value.phone,
        role: parsed.value.role,
        password: initialPassword,
        requirePhoneAndLastName: true,
      },
      {
        findUserByEmail: deps.findUserByEmail,
        createUser: deps.createUser,
        writeSecurityAudit: deps.writeSecurityAudit,
        hashPassword: deps.hashPassword,
      },
    )
    if (!account.ok) {
      return NextResponse.json({ error: account.error }, { status: account.status })
    }
    const created = account.user

    let premiseId: string | null = null
    if (parsed.value.premiseId) {
      if (!deps.bindTenant) {
        return NextResponse.json({ error: "BINDING_UNAVAILABLE" }, { status: 422 })
      }
      try {
        const bound = await deps.bindTenant({
          userId: created.id,
          premiseId: parsed.value.premiseId,
          contract: parsed.value.contract,
          actorId: currentUser.id,
        })
        premiseId = bound.premiseId
        if (bound.contractCreated) {
          await deps.writeSecurityAudit({ type: "CONTRACT_CREATED", success: true, userId: created.id })
        }
      } catch (error) {
        if (error instanceof Error && error.message === "PREMISE_NOT_FOUND") {
          return NextResponse.json({ error: "PREMISE_NOT_FOUND" }, { status: 422 })
        }
        throw error
      }
    }

    let inviteStatus: AccountInviteResult | undefined
    if (parsed.value.sendInvite) {
      inviteStatus = deps.sendInvite
        ? await deps.sendInvite({
            userId: created.id,
            email: created.email,
            firstName: created.firstName,
            lastName: created.lastName,
            role: created.role,
            actorId: currentUser.id,
          })
        : "not-configured"
    }

    return NextResponse.json({
      user: serializeUser({
        ...created,
        role: created.role as UserRole,
        companyName: created.companyName ?? "",
        inn: created.inn ?? "",
        kpp: created.kpp ?? "",
        legalAddress: created.legalAddress ?? "",
        createdAt: created.createdAt ?? new Date(0),
        premiseId,
      }),
      ...(inviteStatus ? { inviteStatus } : {}),
    }, { status: 201 })
  }

  return { GET, POST }
}

const production = createUsersCollectionHandlers({
  requireCurrentUser,
  async listUsers({ where, skip, take }) {
    const users = await prisma.user.findMany({ where, orderBy: userListOrderBy, skip, take, select: userRequisiteSelect })
    const bound = users.length
      ? await prisma.premise.findMany({
          where: { tenantId: { in: users.map((user) => user.id) } },
          select: { id: true, tenantId: true },
        })
      : []
    const premiseByTenant = new Map(
      bound.flatMap((row) => (row.tenantId ? [[row.tenantId, row.id] as const] : [])),
    )
    return users.map((user) => serializeUser({ ...user, premiseId: premiseByTenant.get(user.id) ?? null }))
  },
  countUsers: (where) => prisma.user.count({ where }),
  findUserByEmail: (email) => prisma.user.findUnique({ where: { email }, select: { id: true } }),
  async createUser(input) {
    return prisma.user.create({
      data: {
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
        role: input.role as UserRole,
        password: input.passwordHash,
        isActive: input.isActive,
      },
      select: userRequisiteSelect,
    })
  },
  async bindTenant(input) {
    const exists = await prisma.premise.findFirst({ where: { id: input.premiseId, isArchived: false }, select: { id: true } })
    if (!exists) throw new Error("PREMISE_NOT_FOUND")
    await prisma.$transaction(async (tx) => {
      // Новый арендатор закрывает цикл готовности помещения (чат 5, ТЗ 3.7).
      await setPremiseTenant(tx, input.premiseId, input.userId, input.actorId ?? null)
      if (input.contract) {
        const premise = await tx.premise.findUnique({ where: { id: input.premiseId }, select: { monthlyRent: true } })
        await tx.contract.create({
          data: {
            contractNumber: input.contract.number,
            premiseId: input.premiseId,
            tenantId: input.userId,
            startDate: new Date(input.contract.dateStart),
            endDate: input.contract.dateEnd ? new Date(input.contract.dateEnd) : null,
            monthlyRent: premise?.monthlyRent ?? 0,
            status: "ACTIVE",
          },
        })
      }
    })
    // Помещение стало занятым: сброс кеша каталога после фиксации (ТЗ 3.7).
    revalidateCatalog()
    return { premiseId: input.premiseId, contractCreated: Boolean(input.contract) }
  },
  writeSecurityAudit,
  hashPassword,
  sendInvite: sendPortalUserInvite,
})

export const GET = production.GET
export const POST = production.POST
